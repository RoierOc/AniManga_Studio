from flask import Flask
from types import SimpleNamespace
import pytest

from api import upscale


@pytest.fixture
def profiles(monkeypatch, tmp_path):
    from api import upscale_profiles as profiles
    from api import roots, manga_covers
    weights = tmp_path / 'weights.pth'
    weights.write_bytes(b'not loaded')
    monkeypatch.setattr(upscale, 'MODEL_REGISTRY', {
        key: {'label': key, 'color': key == 'color', 'models': [{'file': str(weights)}]}
        for key in ('general', 'mono', 'color')
    })
    monkeypatch.setattr(upscale, '_general_model_key', ['general'])
    monkeypatch.setattr(roots, 'series_titles', lambda: {'Manga': []})
    monkeypatch.setattr(manga_covers, 'tracked_entry', lambda _: {})
    mode = ['normal']
    monkeypatch.setattr(profiles, 'manga_dir', lambda: tmp_path / mode[0])
    monkeypatch.setattr(upscale, '_switch_model', lambda *_: pytest.fail('GPU must not load'))
    app = Flask(__name__)
    app.register_blueprint(profiles.upscale_profiles_bp, url_prefix='/api/upscale')
    return profiles, app.test_client(), mode


PROFILE = {'model': 'mono', 'color_model': 'color', 'eco': True}
URL = '/api/upscale/profile?title=Manga'


def test_profile_round_trip_and_library_isolation(profiles):
    module, client, mode = profiles
    assert client.get(URL).json == {'profile': None}
    assert client.post(URL, json=PROFILE).json == {'profile': PROFILE}
    mode[0] = 'hidden'
    assert client.get(URL).json == {'profile': None}
    mode[0] = 'normal'
    assert client.get(URL).json == {'profile': PROFILE}
    assert client.delete(URL).json == {'profile': None}
    assert module.get_profile('Manga') is None


@pytest.mark.parametrize('bad', [
    {'model': 'unknown'}, {'color_model': 'mono'}, {'eco': 'false'},
])
def test_invalid_settings_do_not_overwrite_profile(profiles, bad):
    _, client, _ = profiles
    client.post(URL, json=PROFILE)
    assert client.post(URL, json={**PROFILE, **bad}).status_code == 400
    assert client.get(URL).json['profile'] == PROFILE
    assert client.post('/api/upscale/profile?title=../Manga', json=PROFILE).status_code == 404


def test_corrupt_profile_is_not_absence_or_overwritten(profiles):
    module, client, _ = profiles
    path = module._path()
    path.parent.mkdir(parents=True)
    path.write_text('{broken', encoding='utf-8')
    assert client.get(URL).status_code == 500
    assert client.post(URL, json=PROFILE).status_code == 500
    assert path.read_text() == '{broken'


def test_rename_and_immutable_job_settings(profiles):
    module, client, _ = profiles
    client.post(URL, json=PROFILE)
    settings = module.job_settings('Manga', {'eco': False}, 'general')
    client.post(URL, json={**PROFILE, 'model': 'general', 'eco': False})
    assert settings == PROFILE
    module.rename_profile('Manga', 'Renamed')
    assert module.get_profile('Manga') is None
    assert module.get_profile('Renamed')['model'] == 'general'


def test_unprofiled_job_uses_general_not_loaded_model(profiles, monkeypatch):
    module, _, _ = profiles
    monkeypatch.setattr(upscale, '_active_model_key', ['mono'])
    assert module.job_settings('Manga', {'eco': True}, 'general') == {
        'model': 'general', 'color_model': 'color', 'eco': True,
    }


def test_removed_weights_fail_before_enqueue(profiles, monkeypatch):
    module, client, _ = profiles
    client.post(URL, json=PROFILE)
    monkeypatch.setitem(upscale.MODEL_REGISTRY['mono'], 'models', [])
    with pytest.raises(ValueError, match='instalado'):
        module.job_settings('Manga', {}, 'general')


@pytest.mark.parametrize('endpoint,extra,color', [
    ('upscale_chapter', {'chapter': 1}, False),
    ('repair_chapter', {'chapter': 1}, False),
    ('upscale_pages', {'chapter': 1, 'pages': ['ch0001_001.jpg']}, True),
    ('upscale_pages_multi', {'selections': [{'chapter': 1, 'pages': ['ch0001_001.jpg']}]}, True),
    ('upscale_color', {'chapter': 1}, True),
])
def test_every_queue_entry_captures_profile_without_gpu(profiles, monkeypatch, tmp_path, endpoint, extra, color):
    _, client, _ = profiles
    from api import library
    client.post(URL, json=PROFILE)
    monkeypatch.setattr(library, 'find_manga_folder', lambda _: 'Manga')
    monkeypatch.setattr(upscale, '_folders_for', lambda _: (tmp_path / 'in', tmp_path / 'out'))
    monkeypatch.setattr(upscale, 'series_dirs', lambda *_: [tmp_path / 'in'])
    monkeypatch.setattr(upscale, '_pages_for', lambda *_, **kw: [] if kw.get('upscaled') else [tmp_path / 'ch0001_001.jpg'])
    monkeypatch.setattr(upscale, '_detect_color', lambda pages: pages)
    monkeypatch.setattr(upscale, 'get_upscale_status', lambda _: {})
    monkeypatch.setattr(upscale, 'set_upscale_status', lambda *_: None)
    monkeypatch.setattr(upscale, '_clear_status_files', lambda *_: None)
    queued = []

    class Thread:
        def __init__(self, **kwargs):
            queued.append(kwargs)

        def start(self):
            pass

    monkeypatch.setattr(upscale, 'threading', SimpleNamespace(Thread=Thread))
    app = Flask(__name__)
    app.register_blueprint(upscale.upscale_bp, url_prefix='/api/upscale')
    result = app.test_client().post('/api/upscale/' + endpoint, json={'title': 'Manga', 'eco': False, **extra})
    assert result.status_code == 200, result.json
    assert result.json['status'] == 'started'
    client.post(URL, json={**PROFILE, 'model': 'general', 'eco': False})
    assert len(queued) == 1
    if color:
        assert queued[0]['args'][-2:] == ('color', True)
    else:
        assert queued[0]['kwargs']['model_key'] == 'mono'
        assert queued[0]['kwargs']['eco'] is True
    assert upscale._general_model_key == ['general']


def test_explicit_general_change_is_not_overwritten_by_loaded_model(profiles, monkeypatch):
    monkeypatch.setattr(upscale, '_switch_model', lambda _: (True, ''))
    app = Flask(__name__)
    app.register_blueprint(upscale.upscale_bp, url_prefix='/api/upscale')
    client = app.test_client()
    assert client.post('/api/upscale/set_model', json={'model': 'mono'}).status_code == 200
    monkeypatch.setattr(upscale, '_active_model_key', ['color'])
    assert client.get('/api/upscale/models').json['active'] == 'mono'


def test_failed_profile_rename_rolls_back_folder_move(profiles, monkeypatch, tmp_path):
    module, client, _ = profiles
    from api import roots, library
    client.post(URL, json=PROFILE)
    original = tmp_path / 'downloads' / 'Manga'
    original.mkdir(parents=True)
    monkeypatch.setattr(roots, 'roots', lambda: [{'manga': original.parent, 'upscaled': tmp_path / 'upscaled'}])
    monkeypatch.setattr(roots, 'series_dirs', lambda _: [original])
    monkeypatch.setattr(roots, 'series_dir', lambda _: original)

    def fail(*_, **__):
        raise OSError('No se pudo guardar el perfil')

    monkeypatch.setattr(module, 'write_json_atomic', fail)
    app = Flask(__name__)
    app.register_blueprint(library.library_bp, url_prefix='/api/library')
    result = app.test_client().put('/api/library/meta/Manga', json={'new_title': 'Renamed'})
    assert result.status_code == 500
    assert original.is_dir()
    assert not (original.parent / 'Renamed').exists()
    assert module.get_profile('Manga') == PROFILE


def test_activity_keeps_chapter_identity_through_gpu_slot(monkeypatch):
    monkeypatch.setattr(upscale, 'upscale_status', {})
    monkeypatch.setattr(upscale, '_persist_upscale_status', lambda: None)
    monkeypatch.setattr(upscale, '_set_gpu_mode', lambda *_: None)

    def process(*args):
        assert not upscale.get_upscale_status('task')['waiting']
        upscale.set_upscale_status('task', dict(status='upscaling', progress=2, total=4))
        assert upscale.get_upscale_status('task')['title'] == 'Jardín'
        upscale.set_upscale_status('task', dict(status='complete', progress=4, total=4))

    monkeypatch.setattr(upscale, '_run_upscale_chapter_locked', process)
    upscale.set_upscale_status('task', dict(status='upscaling', waiting=True, title='Jardín', chapter='2.5', color=True))
    upscale.run_upscale_chapter(None, None, [], 'task')
    done = upscale.get_upscale_status()['task']
    assert (done['title'], done['chapter'], done['color']) == ('Jardín', '2.5', True)
    upscale.set_upscale_status('task', dict(status='upscaling', waiting=True, title='Otra', chapter='7'))
    assert 'color' not in upscale.get_upscale_status('task')
