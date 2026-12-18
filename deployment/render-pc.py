"""Renderizador Anime4K para Linux con el mismo contrato que el laboratorio de Windows.

Escucha solo en 127.0.0.1:5195. Flask lo alcanza a través de src/api/anime_directo.py, que
ya aplica el token y el modo de biblioteca. Un único FFmpeg decodifica el episodio, calcula
en Vulkan la rama original y la rama A+A, y streamselect elige cuál se codifica en NVENC.
Así el cambio de perfil ocurre en vivo, sin reabrir el flujo, como hace mpv en Windows.
"""
import hashlib
import hmac
import json
import logging
import math
import os
import queue
import secrets
import signal
import subprocess
import threading
import time
from contextlib import suppress
from pathlib import Path

from flask import Flask, Response, abort, jsonify, request

from api.anime import video_de_biblioteca
from api.auth import token_actual
from api.runtime import set_request_library_mode

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("DATA_ROOT") or ROOT / "data")
CACHE = DATA / "_stream_cache" / "render-pc"
SHADERS = Path(os.environ.get("ANIMANGA_SHADER_DIR") or Path.home() / ".config/mpv/shaders")

# Orden de la cadena A+A medida en la RTX 3050 (39,7 FPS sola, 33,3 FPS junto a la rama original).
AA_M = ["Clamp_Highlights", "Restore_CNN_M", "Upscale_CNN_x2_M", "Restore_CNN_M",
        "AutoDownscalePre_x2", "AutoDownscalePre_x4", "Upscale_CNN_x2_M"]
# Prueba: 22,5 FPS medidos, por debajo de los 23,976 del episodio. Se esperan pausas de carga.
AA_VL = ["Clamp_Highlights", "Restore_CNN_VL", "Upscale_CNN_x2_VL", "Restore_CNN_M",
         "AutoDownscalePre_x2", "AutoDownscalePre_x4", "Upscale_CNN_x2_M"]
# Conserva las etapas VL principales; la segunda restauración y el segundo escalado pasan a S.
# 25,6-26,1 FPS sostenidos con la GPU caliente.
AA_VL_LITE = ["Clamp_Highlights", "Restore_CNN_VL", "Upscale_CNN_x2_VL", "Restore_CNN_S",
              "AutoDownscalePre_x2", "AutoDownscalePre_x4", "Upscale_CNN_x2_S"]
PROFILES = [{"id": "off", "label": "Desactivado"}, {"id": "aa_m", "label": "A+A · M"},
            {"id": "aa_vl_lite", "label": "A+A · VL ligero"}]
# off y aa_m comparten un grafo y se alternan en vivo con streamselect. VL ligero va solo, porque
# calcularlo junto a los otros excede la GPU; cambiar hacia o desde él empalma un FFmpeg nuevo.
# El VL completo (AA_VL, 22,1 FPS) se retiró tras la prueba: no llega al tiempo real.
BRANCH = {"off": 0, "aa_m": 1}
SOLO = {"aa_vl_lite": AA_VL_LITE}
# Ritmo sostenido medido en la RTX 3050 enchufada (FPS). Con él se calcula cuánta ventaja
# acumular antes de soltar el flujo para llegar al final del episodio sin pausas.
SUSTAINED_FPS = {"aa_vl_lite": 25.6}


def preload_floor():
    # En batería la GPU puede bajar de 24 FPS. Conservar el margen anterior.
    for status in Path("/sys/class/power_supply").glob("BAT*/status"):
        with suppress(OSError):
            if status.read_text().strip() == "Discharging":
                return 10.0
    return 2.5



PRELOAD_MAX = 45
QUEUE_CAP = 400 * 1024 * 1024  # ~110 s de vídeo a 30 Mb/s
DEFAULT_PROFILE = "aa_vl_lite"
TEXT_CODECS = {"ass", "ssa", "subrip", "webvtt", "mov_text", "text"}
TS_PACKET = 188
NULL_PACKET = b"\x47\x1f\xff\x10" + b"\xff" * 184
IDLE_LIMIT = 25        # segundos sin reproductor conectado
PAUSE_LIMIT = 30 * 60  # una pausa olvidada no retiene la GPU indefinidamente
KEEPALIVE = 10         # Flask corta el reenvío tras 65 s sin datos

app = Flask(__name__)
logging.getLogger("waitress").setLevel(logging.WARNING)
log = logging.getLogger("render-pc")
lock = threading.RLock()
current = None


def probe_json(*args, timeout=15):
    return json.loads(subprocess.check_output(["ffprobe", "-v", "error", *args, "-of", "json"],
                                              timeout=timeout))


def shader_file(label, chain):
    CACHE.mkdir(parents=True, exist_ok=True)
    parts = [(SHADERS / f"Anime4K_{name}.glsl").read_text(encoding="utf-8") for name in chain]
    body = "\n".join(parts) + "\n"
    target = CACHE / f"{label}-{hashlib.sha256(body.encode()).hexdigest()[:12]}.glsl"
    if not target.is_file():
        tmp = target.with_suffix(".tmp")
        tmp.write_text(body, encoding="utf-8")
        os.replace(tmp, target)
    return target


SUB_FONT = "Roboto"  # incluida en Android; evita sustituciones sin espacios en la tablet


def force_font(path):
    """Reescribe la fuente de cada «Style:». Las etiquetas \\fn de carteles se conservan."""
    lines = path.read_text(encoding="utf-8-sig", errors="replace").splitlines()
    for i, line in enumerate(lines):
        if line.startswith("Style:"):
            fields = line.split(",")
            if len(fields) > 2:
                fields[1] = SUB_FONT
                lines[i] = ",".join(fields)
    tmp = path.with_suffix(".tmp")
    tmp.write_text("\n".join(lines) + "\n", encoding="utf-8")
    os.replace(tmp, path)


def prepare_tracks(video):
    source = Path(video)
    stat = source.stat()
    key = hashlib.sha256(f"{source}|{stat.st_size}|{stat.st_mtime_ns}|{SUB_FONT}".encode()).hexdigest()[:16]
    folder = CACHE / "pistas" / key
    manifest = folder / "manifest.json"
    if manifest.is_file():
        return folder, json.loads(manifest.read_text(encoding="utf-8"))
    folder.mkdir(parents=True, exist_ok=True)
    streams = probe_json("-select_streams", "s", "-show_streams", video, timeout=20)["streams"]
    tracks, args = [], ["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", video]
    for stream in streams:
        if stream.get("codec_name") not in TEXT_CODECS:
            continue
        tags = stream.get("tags", {})
        tracks.append({"id": stream["index"], "language": tags.get("language", ""),
                       "title": tags.get("title", "")})
        args += ["-map", f"0:{stream['index']}", "-c:s", "ass", str(folder / f"{stream['index']}.ass")]
    if tracks:
        subprocess.run(args, check=True, timeout=90)
        for track in tracks:
            force_font(folder / f"{track['id']}.ass")
    tmp = manifest.with_suffix(".tmp")
    tmp.write_text(json.dumps(tracks, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, manifest)
    return folder, tracks


class Render:
    """Un FFmpeg en marcha. Su salida MPEG-TS se lee en paquetes completos de 188 bytes."""

    def __init__(self, session, position, offset=0.0):
        self.session = session
        self.position = position  # segundo del episodio donde empieza este proceso
        self.offset = offset      # segundo del flujo HTTP donde empieza este proceso
        self.profile = session.profile
        self.dual = self.profile in BRANCH
        self.replies = queue.Queue()
        self.chunks = queue.Queue()
        self.queued = 0
        self.queued_lock = threading.Lock()
        rate = SUSTAINED_FPS.get(self.profile)
        if rate:
            remaining = max(0.0, session.duration - position)
            needed = remaining * max(0.0, 1 - rate / session.fps) * 1.1
            self.preload = min(PRELOAD_MAX, max(preload_floor(), needed))
        else:
            self.preload = 0.0
        self.paused = False
        self.frames = 0
        self.first_pts = None
        self.video_end = None
        self.audio_end = None
        self.successor = None
        self.splicing = False
        self.handoff = threading.Event()
        self.stdout_done = threading.Event()
        if self.dual:
            graph = (
                "[0:v]format=yuv420p10le,hwupload,split=2[a][b];"
                "[a]libplacebo=w=2560:h=1440:format=nv12,hwdownload,format=nv12[o];"
                f"[b]libplacebo=w=2560:h=1440:format=nv12:custom_shader_path={session.shaders['aa_m']},"
                "hwdownload,format=nv12[m];"
                f"[o][m]streamselect@sel=inputs=2:map={BRANCH[self.profile]}[v]"
            )
        else:
            graph = (
                "[0:v]format=yuv420p10le,hwupload,"
                f"libplacebo=w=2560:h=1440:format=nv12:custom_shader_path={session.shaders[self.profile]},"
                "hwdownload,format=nv12[v]"
            )
        command = [
            "ffmpeg", "-hide_banner", "-nostats", "-loglevel", "error",
            "-progress", "pipe:2", "-stats_period", "1",
            "-readrate", "1", "-readrate_initial_burst", "2",
            "-init_hw_device", "vulkan=vk:NVIDIA", "-filter_hw_device", "vk",
            "-ss", f"{position:.3f}", "-i", session.video,
            "-filter_complex", graph, "-map", "[v]", "-map", "0:a?",
            "-c:v", "hevc_nvenc", "-preset", "p1", "-tune", "ll", "-bf", "0",
            "-b:v", "30M", "-maxrate", "36M", "-bufsize", "12M",
            "-c:a", "aac", "-ar", "48000", "-q:a", "2",
            "-output_ts_offset", f"{offset:.6f}", "-pes_payload_size", "0",
            "-f", "mpegts", "-flush_packets", "1", "pipe:1",
        ]
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                        stderr=subprocess.PIPE, start_new_session=True)
        threading.Thread(target=self._read_stdout, daemon=True).start()
        self.stderr_thread = threading.Thread(target=self._read_stderr, daemon=True)
        self.stderr_thread.start()
        log.warning("FFmpeg %s desde %.3f s (flujo %.3f s) con %s, precarga %.1f s",
                    self.process.pid, position, offset, self.profile, self.preload)

    def _read_stdout(self):
        rest = b""
        out = self.process.stdout
        while True:
            data = out.read1(256 * 1024)
            if not data:
                break
            data = rest + data
            cut = len(data) - len(data) % TS_PACKET
            rest = data[cut:]
            if cut:
                self._scan_pts(data, cut)
                while self.queued > QUEUE_CAP and self.process.poll() is None:
                    time.sleep(0.05)
                with self.queued_lock:
                    self.queued += cut
                self.chunks.put((data[:cut], self.video_end))
        self.stdout_done.set()
        self.chunks.put(None)

    def taken(self, size):
        with self.queued_lock:
            self.queued -= size

    def _scan_pts(self, data, cut):
        """Anota la última marca de vídeo y de audio emitidas. Solo mira inicios de PES."""
        for i in range(0, cut, TS_PACKET):
            if not data[i + 1] & 0x40:
                continue
            start = i + 4
            if data[i + 3] & 0x20:
                start += 1 + data[i + 4]
            p = data[start:start + 14]
            if len(p) < 14 or p[:3] != b"\x00\x00\x01" or not p[7] & 0x80:
                continue
            pts = (((p[9] >> 1) & 7) << 30 | p[10] << 22 | (p[11] >> 1) << 15
                   | p[12] << 7 | p[13] >> 1) / 90000
            if 0xE0 <= p[3] <= 0xEF:
                if self.first_pts is None:
                    self.first_pts = pts
                self.video_end = pts + 1 / self.session.fps
            elif 0xC0 <= p[3] <= 0xDF:
                self.audio_end = pts + 1024 / 48000

    def emitted(self):
        """Segundos de episodio ya enviados por este proceso, hasta el final del más largo."""
        if self.first_pts is None:
            return 0.0
        return max(self.video_end or 0, self.audio_end or 0) - self.first_pts

    def _read_stderr(self):
        for raw in self.process.stderr:
            line = raw.decode(errors="replace").rstrip()
            if line.startswith("Command reply"):
                self.replies.put("ret:0" in line)
            elif line.startswith("frame="):
                with suppress(ValueError):
                    self.frames = int(line[6:])
            elif "=" in line.split(" ", 1)[0]:
                continue  # resto de claves de -progress («speed=   1x» incluido)
            elif line and not line.startswith("Enter command"):
                log.warning("ffmpeg: %s", line)

    def _signal(self, number):
        try:
            os.killpg(self.process.pid, number)
        except ProcessLookupError:
            pass

    def select(self, profile):
        """Cambia la rama en vivo. FFmpeg responde «Command reply ... ret:0» por stderr."""
        if self.process.poll() is not None:
            return False
        was_paused = self.paused
        if was_paused:
            self._signal(signal.SIGCONT)
        try:
            while not self.replies.empty():
                self.replies.get_nowait()
            self.process.stdin.write(f"cstreamselect@sel -1 map {BRANCH[profile]}\n".encode())
            self.process.stdin.flush()
            # FFmpeg reparte el comando a cada grafo: el de audio contesta -38 (ENOSYS) y solo
            # el de vídeo, que contiene streamselect, confirma con ret:0.
            deadline = time.monotonic() + 4
            while (left := deadline - time.monotonic()) > 0:
                if self.replies.get(timeout=left):
                    return True
            return False
        except (OSError, queue.Empty):
            return False
        finally:
            if was_paused:
                self._signal(signal.SIGSTOP)

    def pause(self, value):
        if self.process.poll() is None and value != self.paused:
            self._signal(signal.SIGSTOP if value else signal.SIGCONT)
            self.paused = value

    def stop(self):
        if self.process.poll() is None:
            self._signal(signal.SIGCONT)
            self._signal(signal.SIGTERM)
            try:
                self.process.wait(timeout=4)
            except subprocess.TimeoutExpired:
                self._signal(signal.SIGKILL)
                self.process.wait(timeout=4)


class Session:
    def __init__(self, video, duration, position):
        self.id = secrets.token_urlsafe(24)
        self.video = video
        self.duration = duration
        self.shaders = {"aa_m": shader_file("aa_m", AA_M)}
        self.shaders.update({name: shader_file(name, chain) for name, chain in SOLO.items()})
        stream = probe_json("-select_streams", "v:0", "-show_entries", "stream=r_frame_rate",
                            video)["streams"][0]
        num, den = stream["r_frame_rate"].split("/")
        self.fps = float(num) / float(den)
        if not math.isfinite(self.fps) or not 1 <= self.fps <= 120:
            raise ValueError("Frecuencia de fotogramas inválida")
        self.profile = DEFAULT_PROFILE
        self.track_folder, self.tracks = prepare_tracks(video)
        self.reader = 0
        self.connected = False
        self.idle_since = time.monotonic()
        self.paused_since = None
        self.closed = False
        self.render = Render(self, position)

    def restart(self, position):
        """Salto: el cliente reabre directo.ts, y el flujo nuevo vuelve a empezar en 0."""
        self.render.stop()
        self.paused_since = None
        self.render = Render(self, position)
        return position

    def splice(self, profile):
        """Cambia de grafo sin que el cliente reabra el flujo.

        El proceso nuevo arranca justo después del último fotograma emitido y desplaza sus
        marcas de tiempo para que el MPEG-TS continúe en la misma conexión HTTP.
        """
        old = self.render
        old.splicing = True
        was_paused = old.paused
        old.stop()
        old.stderr_thread.join(timeout=3)
        old.stdout_done.wait(timeout=3)
        produced = old.emitted()
        position = min(old.position + produced, self.duration - 1)
        self.profile = profile
        new = Render(self, position, old.offset + produced)
        if was_paused:
            new.pause(True)
        old.successor = new
        old.handoff.set()
        self.render = new
        log.warning("Empalme: %.3f s emitidos, sigue en %.3f s", produced, position)

    def close(self):
        self.closed = True
        self.render.stop()
        log.warning("Sesión cerrada; GPU liberada")


def authorized():
    expected = token_actual()
    key = request.headers.get("X-Auth-Token", "")
    return bool(expected) and hmac.compare_digest(key, expected)


def finish(state):
    global current
    with lock:
        if current is state:
            current = None
    state.close()


def watchdog():
    while True:
        time.sleep(2)
        with lock:
            state = current
        if not state:
            continue
        now = time.monotonic()
        idle = not state.connected and now - state.idle_since > IDLE_LIMIT
        paused = state.paused_since and now - state.paused_since > PAUSE_LIMIT
        if idle or paused:
            log.warning("Cerrando sesión por %s", "inactividad" if idle else "pausa prolongada")
            finish(state)


@app.post("/directo/<int:anime>/<int:episode>")
def start(anime, episode):
    global current
    if not authorized():
        abort(401)
    if request.headers.get("Origin") or request.headers.get("Referer"):
        abort(403)
    mode = "hidden" if request.headers.get("X-Animanga-Library-Mode") == "hidden" else "normal"
    set_request_library_mode(mode)
    try:
        path, error = video_de_biblioteca(str(anime), episode, request.args.get("episode_key", ""))
    finally:
        set_request_library_mode(None)
    if error or not path:
        abort(error[1] if error else 404)
    try:
        duration = float(probe_json("-show_entries", "format=duration", path, timeout=8)
                         ["format"]["duration"])
        body = request.get_json(silent=True)
        position = float(body.get("position", 0)) if isinstance(body, dict) else 0.0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError):
        abort(422)
    if not math.isfinite(duration) or duration < 1 or not math.isfinite(position):
        abort(422)
    position = min(max(position, 0.0), duration - 1)
    with lock:
        if current and current.connected:
            return jsonify(error="Ya hay una transmisión activa en el portátil"), 409
        previous, current = current, None
    if previous:
        previous.close()
    try:
        state = Session(path, duration, position)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        log.warning("No se pudo iniciar el renderizador: %s", exc)
        return jsonify(error="No se pudo iniciar el renderizador del portátil"), 503
    with lock:
        current = state
    return jsonify(session=state.id, duration=duration, position=position)


def session_or_404(session):
    with lock:
        state = current
    if not state or not hmac.compare_digest(state.id, session):
        abort(404)
    return state


def stream(state):
    with lock:
        state.reader += 1
        ticket = state.reader
        state.connected = True
    render = state.render

    def packets():
        source = render
        sent_end = None
        released = source.preload <= 0
        hold_since = None
        last_null = 0.0
        try:
            while state.reader == ticket and not state.closed:
                if state.render is not source and not source.splicing:
                    break  # salto: el cliente abre un flujo nuevo
                if not released and source.first_pts is not None and sent_end is not None \
                        and sent_end - source.first_pts >= 0.5:
                    # Ya se mostró el primer fotograma: retener hasta acumular ventaja.
                    now = time.monotonic()
                    hold_since = hold_since or now
                    backlog = (source.video_end or 0) - sent_end
                    if backlog >= source.preload or source.process.poll() is not None \
                            or now - hold_since > source.preload * 1.5 + 10:
                        released = True
                        log.warning("Precarga lista: %.1f s de ventaja en %.1f s",
                                    backlog, now - hold_since)
                    else:
                        if now - last_null >= 1:
                            last_null = now
                            yield NULL_PACKET
                        time.sleep(0.2)
                        continue
                try:
                    item = source.chunks.get(timeout=KEEPALIVE)
                except queue.Empty:
                    yield NULL_PACKET
                    continue
                if item is None:
                    if not source.splicing or not source.handoff.wait(10) or not source.successor:
                        break
                    source = source.successor  # empalme: misma conexión, marcas continuas
                    released = source.preload <= 0
                    hold_since = None
                    continue
                data, video_end = item
                source.taken(len(data))
                if video_end is not None:
                    sent_end = video_end
                yield data
        finally:
            with lock:
                if state.reader == ticket:
                    state.connected = False
                    state.idle_since = time.monotonic()

    return Response(packets(), mimetype="video/mp2t", direct_passthrough=True)


@app.route("/sesion/<session>/<path:action>", methods=["GET", "POST"])
def session_route(session, action):
    state = session_or_404(session)
    if request.method == "GET":
        if action == "directo.ts":
            return stream(state)
        if action == "anime4k":
            return jsonify(active=state.profile, profiles=PROFILES)
        if action == "subtitles":
            return jsonify(state.tracks)
        if action.startswith("subtitles/") and action.endswith(".ass"):
            ident = action[len("subtitles/"):-len(".ass")]
            if ident.isdigit() and any(track["id"] == int(ident) for track in state.tracks):
                data = (state.track_folder / f"{ident}.ass").read_bytes()
                return Response(data, mimetype="text/x-ssa")
        abort(404)
    if action == "stop":
        finish(state)
        return "", 204
    if action in {"pause", "resume"}:
        with lock:
            state.render.pause(action == "pause")
            state.paused_since = time.monotonic() if action == "pause" else None
        return "", 204
    if action == "anime4k":
        profile = request.args.get("profile", "")
        if profile not in BRANCH and profile not in SOLO:
            abort(400)
        with lock:
            if profile != state.profile:
                if profile in BRANCH and state.render.dual:
                    if not state.render.select(profile):
                        abort(503)
                    state.profile = profile
                else:
                    try:
                        state.splice(profile)
                    except (OSError, ValueError, subprocess.SubprocessError) as exc:
                        log.warning("No se pudo empalmar %s: %s", profile, exc)
                        abort(503)
        log.warning("Anime4K confirmado: %s", profile)
        return "", 204
    if action == "seek":
        try:
            target = float(request.args["seconds"])
            if not math.isfinite(target):
                raise ValueError
        except (KeyError, ValueError):
            abort(400)
        with lock:
            position = state.restart(min(max(target, 0.0), state.duration - 1))
        response = Response(status=204)
        response.headers["X-Stream-Position"] = f"{position:.3f}"
        return response
    abort(404)


def main():
    from waitress import serve
    logging.basicConfig(level=logging.WARNING, format="%(asctime)s %(name)s %(message)s")
    threading.Thread(target=watchdog, daemon=True).start()
    serve(app, host="127.0.0.1", port=5195, threads=8, channel_timeout=3600)


if __name__ == "__main__":
    main()
