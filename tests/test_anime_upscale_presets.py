"""Contratos de los perfiles de escalado guardado."""
from pathlib import Path

from api import anime_upscale as bake


def test_alta_calidad_restaura_la_cadena_a_mas_a_de_ctrl9():
    alta = bake.PRESETS['maxima']
    assert bake.PRESET_POR_DEFECTO == 'maxima'
    assert alta['etiqueta'] == 'Alta calidad · A+A'
    assert alta['cadena'] == [
        'Anime4K_Clamp_Highlights',
        'Anime4K_Restore_CNN_UL',
        'Anime4K_Upscale_CNN_x2_UL',
        'Anime4K_AutoDownscalePre_x2',
        'Anime4K_AutoDownscalePre_x4',
        'Anime4K_Restore_CNN_M',
        'Anime4K_Upscale_CNN_x2_M',
        'Anime4K_Thin_HQ',
    ]


def test_maxima_ignora_un_shader_cacheado_de_la_cadena_antigua(tmp_path, monkeypatch):
    monkeypatch.setattr(bake, '_dir_shaders', lambda: str(tmp_path))
    chain = bake.PRESETS['maxima']['cadena']
    for name in set(chain):
        (tmp_path / f'{name}.glsl').write_text(name)
    (tmp_path / '_animanga_maxima.glsl').write_text('cadena anterior')

    assert Path(bake._shader_unido('maxima')).read_text().splitlines() == chain


def test_status_publica_alta_calidad(monkeypatch):
    from flask import Flask

    monkeypatch.setattr(bake, 'disponible', lambda: (True, ''))
    app = Flask(__name__)
    app.register_blueprint(bake.anime_upscale_bp)
    data = app.test_client().get('/status').get_json()

    profiles = {p['id']: p for p in data['calidades']}
    assert data['por_defecto'] == 'maxima'
    assert profiles['maxima']['min_por_min'] is None
    assert profiles['rapida']['min_por_min'] > 0
    assert profiles['equilibrada']['min_por_min'] > 0


def test_ffmpeg_detecta_winget_si_el_path_del_lanzador_no_lo_incluye(tmp_path, monkeypatch):
    from types import SimpleNamespace
    from api import anime

    exe = tmp_path / 'Microsoft/WinGet/Packages/Gyan.FFmpeg_Source/ffmpeg-9.0-full_build/bin/ffmpeg.exe'
    exe.parent.mkdir(parents=True)
    exe.touch()
    monkeypatch.setattr(bake, '_ffmpeg_cache', None)
    monkeypatch.setattr(anime, '_repair_win_env', lambda: None)
    monkeypatch.setattr(bake.shutil, 'which', lambda _: None)
    monkeypatch.setattr(anime, '_win_to_wsl', lambda _: str(tmp_path))

    def run(args, **kwargs):
        return SimpleNamespace(stdout='C:\\Users\\Test\\AppData\\Local\n' if args[0].endswith('cmd.exe') else '')

    monkeypatch.setattr(bake.subprocess, 'run', run)
    assert bake._ffmpeg() == str(exe)
