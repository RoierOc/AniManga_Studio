"""Expone el render de laboratorio a través del acceso remoto existente."""
import re

import requests
from api.runtime import get_library_mode
from flask import Blueprint, Response, jsonify, request

anime_directo_bp = Blueprint("anime_directo", __name__)
_BRIDGE = "http://127.0.0.1:5195"


def _relay(path, video=False):
    try:
        upstream = requests.request(
            request.method, _BRIDGE + path, params=request.args.to_dict(),
            headers={
                "X-Auth-Token": request.headers.get("X-Auth-Token", ""),
                "X-Animanga-Library-Mode": get_library_mode(),
            },
            json=request.get_json(silent=True) if request.method == "POST" else None,
            timeout=(2, 65), stream=video,
        )
    except requests.RequestException:
        return jsonify(error="El servicio de shaders del PC no está disponible"), 503
    headers = {key: val for key, val in upstream.headers.items()
               if key.lower() in {"content-type", "x-stream-position"}}
    if video and upstream.ok:
        def packets():
            with upstream:
                yield from upstream.iter_content(64 * 1024)
        return Response(packets(), status=upstream.status_code, headers=headers)
    with upstream:
        return Response(upstream.content, status=upstream.status_code, headers=headers)


@anime_directo_bp.post("/directo/<int:anime>/<int:episode>")
def start(anime, episode):
    return _relay(f"/directo/{anime}/{episode}")


@anime_directo_bp.route("/sesion/<session>/<path:action>", methods=["GET", "POST"])
def session(session, action):
    if not re.fullmatch(r"[A-Za-z0-9_-]{32}", session):
        return "", 404
    if request.method == "POST":
        allowed = action in {"pause", "resume", "stop", "seek", "anime4k"}
    else:
        allowed = action in {"directo.ts", "anime4k", "subtitles"} or re.fullmatch(r"subtitles/[0-9]+\.ass", action)
    if not allowed:
        return "", 404
    return _relay(f"/sesion/{session}/{action}", video=action == "directo.ts")
