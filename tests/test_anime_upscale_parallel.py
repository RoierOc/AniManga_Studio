"""Dos horneados simultáneos con estado y cancelación por episodio."""
from queue import Queue
from threading import Event
from unittest.mock import Mock

from flask import Flask

from api import anime_upscale as bake


def test_cola_ejecuta_dos_y_deja_el_tercero_en_espera(monkeypatch):
    class EndOfQueue(Exception):
        pass

    class TestQueue(Queue):
        def get(self):
            task = super().get()
            if task is None:
                raise EndOfQueue
            return task

    queue = TestQueue()
    started = {tid: Event() for tid in ('1', '2', '3')}
    release = {tid: Event() for tid in started}
    jobs = {tid: {'id': tid, 'estado': 'en cola'} for tid in started}
    for tid in jobs:
        queue.put((tid, tid, 'maxima'))

    def run_job(tid, *_):
        bake._pon(tid, estado='horneando')
        started[tid].set()
        assert release[tid].wait(3)
        bake._pon(tid, estado='hecho')

    run_worker = bake._bucle

    def run_until_closed():
        try:
            run_worker()
        except EndOfQueue:
            pass

    monkeypatch.setattr(bake, '_hilos', [], raising=False)
    monkeypatch.setattr(bake, '_cola', queue)
    monkeypatch.setattr(bake, '_trabajos', jobs)
    monkeypatch.setattr(bake, '_orden', list(jobs))
    monkeypatch.setattr(bake, '_bucle', run_until_closed)
    monkeypatch.setattr(bake, '_hornear', run_job)
    monkeypatch.setattr(bake, '_manga_ocupado', lambda: False)
    monkeypatch.setattr(bake, 'disponible', lambda: (True, ''))
    app = Flask(__name__)
    app.register_blueprint(bake.anime_upscale_bp)
    bake._arranca_hilo()
    try:
        assert started['1'].wait(1) and started['2'].wait(1)
        status = app.test_client().get('/status').json
        assert [t['id'] for t in status['activos']] == ['1', '2']
        assert [t['id'] for t in status['cola']] == ['3']
        assert not started['3'].is_set()
        release['1'].set()
        assert started['3'].wait(1)
        assert not release['2'].is_set()
    finally:
        for event in release.values():
            event.set()
        for _ in range(2):
            queue.put(None)
        for hilo in bake._hilos:
            hilo.join(timeout=2)


def test_cancelar_mata_solo_el_ffmpeg_del_episodio_indicado(monkeypatch):
    first, second = Mock(), Mock()
    monkeypatch.setattr(bake, '_procesos', {'1': first, '2': second}, raising=False)
    monkeypatch.setattr(bake, '_trabajos', {
        tid: {'id': tid, 'estado': 'horneando'} for tid in ('1', '2')
    })
    monkeypatch.setattr(bake, '_cancelados', set())
    app = Flask(__name__)
    app.register_blueprint(bake.anime_upscale_bp)

    assert app.test_client().post('/cancel', json={'id': '2'}).status_code == 200
    assert bake._cancelados == {'2'}
    first.kill.assert_not_called()
    second.kill.assert_called_once()


def test_enviar_dos_veces_el_mismo_episodio_conserva_un_solo_trabajo(tmp_path, monkeypatch):
    video = tmp_path / '1.mkv'
    video.touch()
    reserve = Mock(return_value='reserva')
    monkeypatch.setattr(bake, '_video_pedido', lambda data: (str(video), None))
    monkeypatch.setattr(bake, 'disponible', lambda: (True, ''))
    monkeypatch.setattr(bake, 'acquire_usage', reserve)
    monkeypatch.setattr(bake, '_trabajos', {})
    monkeypatch.setattr(bake, '_orden', [])
    monkeypatch.setattr(bake, '_cola', Queue())
    monkeypatch.setattr(bake, '_arranca_hilo', lambda: None)
    app = Flask(__name__)
    app.register_blueprint(bake.anime_upscale_bp)
    client = app.test_client()

    first = client.post('/start', json={'calidad': 'maxima'}).json
    second = client.post('/start', json={'calidad': 'maxima'}).json

    assert second == {'id': first['id'], 'ya': True}
    assert bake._cola.qsize() == 1
    reserve.assert_called_once()


def test_ffmpeg_puede_escribir_errores_antes_de_enviar_progreso(tmp_path, monkeypatch):
    import subprocess
    import sys
    from threading import Thread

    video = tmp_path / '1.mkv'
    output = tmp_path / '1.a4k.parcial'
    jobs = {'1': {'id': '1'}}
    processes = []
    commands = []
    real_popen = subprocess.Popen

    def simulate_ffmpeg(*args, **kwargs):
        commands.append(args[0])
        proc = real_popen([sys.executable, '-c',
            "import sys; from pathlib import Path; "
            "sys.stderr.write('diagnóstico de ffmpeg\\n' * 15000); sys.stderr.flush(); "
            "print('out_time_us=10000000', flush=True); Path(sys.argv[1]).touch()",
            str(output)], **kwargs)
        processes.append(proc)
        return proc

    monkeypatch.setattr(bake, '_pistas_de_video', lambda _: ([2], 20))
    monkeypatch.setattr(bake, '_shader_unido', lambda _: str(tmp_path / '1.glsl'))
    monkeypatch.setattr(bake, '_ffmpeg', lambda: 'ffmpeg')
    monkeypatch.setattr(bake, '_a_windows', lambda path: str(path))
    monkeypatch.setattr(bake, '_trabajos', jobs)
    monkeypatch.setattr(bake, '_procesos', {})
    monkeypatch.setattr(bake.subprocess, 'Popen', simulate_ffmpeg)
    from api import anime, runtime
    monkeypatch.setattr(anime, 'invalidar_escaneo', lambda _: None)
    monkeypatch.setattr(runtime, 'push_sse_event', lambda *args, **kwargs: None)

    worker = Thread(target=bake._hornear, args=('1', str(video), 'maxima'), daemon=True)
    worker.start()
    try:
        worker.join(timeout=2)
        assert not worker.is_alive()
        assert jobs['1']['estado'] == 'hecho'
        assert jobs['1']['segundos'] == 10
        cmd, = commands
        assert cmd[cmd.index('-map') + 1] == '0'
        assert cmd[cmd.index('-c') + 1] == 'copy'
        assert cmd[cmd.index('-c:2') + 1] == 'hevc_nvenc'
        assert 'libplacebo=' in cmd[cmd.index('-filter:2') + 1]
        assert [flag for flag in cmd if flag.startswith('-c:')] == ['-c:2']
    finally:
        for proc in processes:
            if proc.poll() is None:
                proc.kill()
        worker.join(timeout=2)


def test_vulkan_reintenta_el_mismo_perfil_una_vez_en_serie(monkeypatch):
    import pytest

    monkeypatch.setattr(bake, '_en_gpu', 0)
    monkeypatch.setattr(bake, '_limite_gpu', 2)
    monkeypatch.setattr(bake, '_trabajos', {'1': {'id': '1'}})
    monkeypatch.setattr(bake, '_manga_ocupado', lambda: False)
    limits = []

    def run_job(tid, video, preset):
        assert (tid, video, preset) == ('1', '1.mkv', 'maxima')
        assert bake._en_gpu == 1
        limits.append(bake._limite_gpu)
        raise bake._SinMemoriaGPU('Vulkan se quedó sin memoria de vídeo.')

    monkeypatch.setattr(bake, '_hornear', run_job)
    with pytest.raises(bake._SinMemoriaGPU):
        bake._hornear_con_turno('1', '1.mkv', 'maxima')
    assert limits == [2, 1]
    assert bake._limite_gpu == 1
    assert bake._en_gpu == 0
