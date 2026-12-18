import hashlib
import sys
from pathlib import Path
from unittest.mock import Mock

import pytest
from flask import Flask

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
from api import media_batch as B, media_batch_jobs as J


def encode(value):
    if isinstance(value, int): return b'i' + str(value).encode() + b'e'
    if isinstance(value, bytes): return str(len(value)).encode() + b':' + value
    if isinstance(value, list): return b'l' + b''.join(map(encode, value)) + b'e'
    return b'd' + b''.join(encode(k) + encode(value[k]) for k in sorted(value)) + b'e'


class Response:
    status_code = 200
    text = 'Ok.'
    def __init__(self, data=None, content=b'json'):
        self.data, self.content = data, content
    def json(self): return self.data
    def raise_for_status(self): pass


@pytest.fixture
def system(monkeypatch, tmp_path):
    info = {b'name': b'Fixture', b'piece length': 16384, b'pieces': b'0' * 20,
            b'files': [{b'length': 16, b'path': [b'Season 1', b'S01E01.mkv']},
                       {b'length': 16, b'path': [b'Season 2', b'S02E01.mkv']}]}
    raw = encode({b'info': info})
    info_hash = hashlib.sha1(encode(info)).hexdigest()
    names = ['Fixture/Season 1/S01E01.mkv', 'Fixture/Season 2/S02E01.mkv']
    metadata = {'hash': info_hash, 'info': {'files': [{'length': 16, 'path': n} for n in names]}}
    state = {'added': False, 'started': False, 'priorities': [1, 1], 'calls': [], 'tag': ''}
    def torrent():
        return {'hash': info_hash, 'state': 'stoppedDL', 'tags': state['tag'], 'save_path': str(tmp_path)} if state['added'] else None
    def rows():
        return [{'index': i, 'name': n, 'size': 16, 'priority': state['priorities'][i], 'progress': 0} for i, n in enumerate(names)]
    def q(method, path, **kw):
        state['calls'].append(path)
        data = kw.get('data') or {}
        if path.endswith('/fetchMetadata'): return Response(metadata)
        if path.endswith('/saveMetadata'): return Response(content=raw)
        if path == '/app/preferences': return Response({'save_path': str(tmp_path)})
        if path == '/torrents/add':
            assert data['stopped'] == 'true' and data['paused'] == 'true'
            state.update(added=True, tag=data['tags'])
        if path == '/torrents/filePrio':
            for i in data['id'].split('|'): state['priorities'][int(i)] = int(data['priority'])
        if path == '/torrents/start': state['started'] = True
        return Response({})
    def get(app, path, **kw):
        if path == 'downloadclient': return []
        if path == 'episode': return [{'id': 21, 'seasonNumber': 2, 'episodeNumber': 1, 'hasFile': False}]
        if path == 'parse': return {'parsedEpisodeInfo': {'seasonNumber': 2, 'episodeNumbers': [1]}}
        if path == 'series/3': return {'id': 3, 'title': 'Fixture', 'path': str(tmp_path)}
        raise AssertionError(path)
    monkeypatch.setattr(B.anime, '_q', q)
    monkeypatch.setattr(B.anime_batch, '_torrent_info', lambda h: torrent())
    monkeypatch.setattr(B.anime_batch, '_raw_files', lambda h: (torrent(), rows()))
    monkeypatch.setattr(B.media, '_get', get)
    monkeypatch.setattr(B, '_free_space', lambda p: 100000)
    monkeypatch.setattr(J, 'PATH', tmp_path / 'jobs.json')
    monkeypatch.setattr(J, 'start_worker', Mock())
    app = Flask(__name__)
    app.register_blueprint(B.media_batch_bp, url_prefix='/batch')
    release = {'title': 'Fixture S01-S02', 'download_url': 'magnet:?xt=urn:btih:' + info_hash}
    B.offer_release(release, 'season', 3, 2)
    return app.test_client(), release['selection_token'], state, info_hash


def test_preparar_no_anade_ni_descarga_y_preselecciona_solo_s2(system):
    client, token, state, _ = system
    result = client.post('/batch/' + token).get_json()
    assert [f['id'] for f in result['files'] if f['selected']] == [1]
    assert state['calls'] == ['/torrents/fetchMetadata']
    assert not state['added'] and not state['started']


def test_metadatos_pendientes_con_hash_no_se_confunden_con_inventario(system, monkeypatch):
    client, token, state, info_hash = system
    response = Response({'hash': info_hash})
    response.status_code = 202
    monkeypatch.setattr(B.anime, '_q', lambda *a, **kw: response)
    result = client.post('/batch/' + token)
    assert result.status_code == 202 and result.get_json()['metadata_pending']
    assert not state['added']


def test_confirmar_verifica_prioridades_antes_de_iniciar_y_persiste(system):
    client, token, state, info_hash = system
    client.post('/batch/' + token)
    response = client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    assert response.status_code == 200, response.get_json()
    assert state['priorities'] == [0, 1] and state['started']
    assert state['calls'].index('/torrents/filePrio') < state['calls'].index('/torrents/start')
    assert J._read()[info_hash]['files'][0]['episode_ids'] == [21]
    assert J.queue_items()[0]['size'] == 16


@pytest.mark.parametrize('ids', [[0], [99], [], ['1']])
def test_rechaza_seleccion_invalida_sin_anadir(system, ids):
    client, token, state, _ = system
    client.post('/batch/' + token)
    assert client.post('/batch/' + token + '/apply', json={'selected_file_ids': ids}).status_code == 400
    assert not state['added']


def test_sin_espacio_no_anade_el_torrent(system, monkeypatch):
    client, token, state, _ = system
    monkeypatch.setattr(B, '_free_space', lambda p: 1)
    client.post('/batch/' + token)
    assert client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]}).status_code == 400
    assert not state['added']


def test_reserva_espacio_por_disco_y_no_duplica_el_temporal(monkeypatch):
    monkeypatch.setattr(B, '_free_space', lambda p: 20)
    monkeypatch.setattr(B, '_volume', lambda p: 'library' if p == '/library' else 'download')
    B._check_space({'save_path': '/downloads', 'temp_path_enabled': True, 'temp_path': '/temp'}, '/library', 16)
    with pytest.raises(ValueError, match='Espacio insuficiente'):
        B._check_space({'save_path': '/downloads'}, '/downloads/library', 16)


def test_prioridades_no_confirmadas_no_inician(system, monkeypatch):
    client, token, state, _ = system
    monkeypatch.setattr(B.anime_batch, '_priority', lambda *args: None)
    client.post('/batch/' + token)
    assert client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]}).status_code == 502
    assert state['added'] and not state['started']


def test_torrent_existente_no_se_modifica(system, monkeypatch):
    client, token, state, _ = system
    monkeypatch.setattr(B.anime_batch, '_torrent_info', lambda h: {'tags': 'ajeno', 'state': 'downloading'})
    client.post('/batch/' + token)
    assert client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]}).status_code == 400
    assert '/torrents/add' not in state['calls'] and '/torrents/stop' not in state['calls']


def test_trabajos_se_recuperan_despues_de_reiniciar(system):
    client, token, _, _ = system
    client.post('/batch/' + token)
    client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    J.start_worker.reset_mock()
    J.resume_jobs()
    J.start_worker.assert_called_once()


@pytest.mark.parametrize('confirmed', [True, False])
@pytest.mark.parametrize('recover_command', [True, False])
def test_importa_solo_el_archivo_y_los_ids_confirmados(system, monkeypatch, tmp_path, confirmed, recover_command):
    client, token, state, info_hash = system
    client.post('/batch/' + token)
    client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    job = J._read()[info_hash]
    file = tmp_path / job['files'][0]['name']
    file.parent.mkdir(parents=True)
    file.write_bytes(b'0' * 16)
    rows = [{'index': 0, 'name': 'Fixture/Season 1/S01E01.mkv', 'size': 16, 'priority': 0, 'progress': 0},
            {'index': 1, 'name': job['files'][0]['name'], 'size': 16, 'priority': 1, 'progress': 1}]
    info = {'tags': job['tag'], 'save_path': str(tmp_path)}
    monkeypatch.setattr(J.anime_batch, '_raw_files', lambda h: (info, rows))
    monkeypatch.setattr(J, '_verify_import', Mock(side_effect=[False, False, True, True] if confirmed else [False, False, False]))
    get = B.media._get
    candidate = {'path': str(file), 'quality': {'quality': {'id': 7}}, 'rejections': []}
    existing = [{'id': 5, 'name': 'ManualImport', 'status': 'started', 'body': {'files': [{'path': str(file), 'episodeIds': [21]}]}}] if recover_command else []
    monkeypatch.setattr(J.media, '_get', lambda app, path, **kw: [candidate] if path == 'manualimport' else existing if path == 'command' else {'status': 'started' if confirmed else 'completed'} if path == 'command/5' else get(app, path, **kw))
    calls = []
    def post(app, path, body):
        calls.append((path, body))
        return [candidate] if path == 'manualimport' else {'id': 5}
    monkeypatch.setattr(J.media, '_post', post)
    J._tick(info_hash, job)
    assert job['status'] == 'importing'
    assert J._read()[info_hash]['import_command'] == {'id': 5, 'file_id': 1}
    if confirmed:
        J._tick(info_hash, job)  # Un comando largo sigue pendiente, no falla ni se vuelve a lanzar.
        assert job['status'] == 'importing'
        J._tick(info_hash, job)
        assert job['status'] == 'imported'
    else:
        with pytest.raises(RuntimeError, match='no confirmó'):
            J._tick(info_hash, job)
        assert job['status'] != 'imported'
    commands = [body for path, body in calls if path == 'command']
    assert len(commands) == (0 if recover_command else 1)
    if commands:
        assert commands[0]['importMode'] == 'copy'
        assert commands[0]['files'][0]['episodeIds'] == [21]
        assert commands[0]['files'][0]['path'] == str(file)
        assert len(commands[0]['files']) == 1
    assert file.exists()


def test_fallo_al_cancelar_se_mantiene_visible_y_no_reanuda_importacion(system, monkeypatch):
    client, token, state, info_hash = system
    client.post('/batch/' + token)
    client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    q = B.anime._q
    def fail_delete(method, path, **kw):
        if path == '/torrents/delete': raise RuntimeError('offline')
        return q(method, path, **kw)
    monkeypatch.setattr(B.anime, '_q', fail_delete)
    assert client.post('/batch/jobs/' + info_hash + '/cancel').status_code == 502
    assert J._read()[info_hash]['status'] == 'cancel_error'
    assert J.queue_items()[0]['status'] == 'cancel_error'


def test_no_borra_fuentes_mientras_sonarr_copia_un_episodio(system, monkeypatch):
    client, token, state, info_hash = system
    client.post('/batch/' + token)
    client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    job = J._read()[info_hash]
    job.update(status='importing', import_command={'id': 5, 'file_id': 1})
    J.save_job(info_hash, job)
    get = B.media._get
    monkeypatch.setattr(J.media, '_get', lambda app, path, **kw: {'status': 'started'} if path == 'command/5' else get(app, path, **kw))
    assert client.post('/batch/jobs/' + info_hash + '/cancel').status_code == 409
    with pytest.raises(RuntimeError, match='copiando'):
        J.cancel_for(3)
    assert J._read()[info_hash]['status'] == 'importing'
    assert '/torrents/delete' not in state['calls']


def test_reutiliza_paquete_importado_de_la_misma_serie_sin_anadir_ni_mover(system, monkeypatch, tmp_path):
    client, token, state, info_hash = system
    state.update(added=True, tag='animanga-cine-anterior')
    J.save_job(info_hash, {'series_id': 3, 'season': 1, 'status': 'imported', 'tag': state['tag']})
    space = Mock()
    monkeypatch.setattr(B, '_check_space', space)
    client.post('/batch/' + token)
    response = client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    assert response.status_code == 200, response.get_json()
    assert state['started'] and state['priorities'] == [0, 1]
    assert '/torrents/add' not in state['calls']
    assert J._read()[info_hash]['season'] == 2
    assert J._read()[info_hash]['tag'] == 'animanga-cine-anterior'
    assert space.call_args.args[0]['save_path'] == str(tmp_path)


@pytest.mark.parametrize('status,series', [('downloading', 3), ('importing', 3), ('error', 3), ('imported', 99)])
def test_no_sustituye_otro_trabajo_o_serie_del_mismo_paquete(system, status, series):
    client, token, state, info_hash = system
    state.update(added=True, tag='animanga-cine-anterior')
    J.save_job(info_hash, {'series_id': series, 'status': status, 'tag': state['tag']})
    client.post('/batch/' + token)
    response = client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    assert response.status_code in (400, 409)
    assert not state['started']
    assert not {'/torrents/add', '/torrents/filePrio', '/torrents/stop'} & set(state['calls'])


def test_nueva_seleccion_respeta_destino_de_sonarr(system, monkeypatch):
    client, token, state, _ = system
    get = B.media._get
    q = B.anime._q
    def configured_get(app, path, **kwargs):
        if path == 'downloadclient':
            return [{'enable': True, 'implementation': 'QBittorrent', 'fields': [{'name': 'tvCategory', 'value': 'tv-sonarr'}]}]
        return get(app, path, **kwargs)
    def configured_q(method, path, **kwargs):
        if path == '/torrents/categories': return Response({'tv-sonarr': {'savePath': 'D:/Media/downloads/tv'}})
        if path == '/torrents/add': assert kwargs['data']['savepath'] == 'D:/Media/downloads/tv'
        return q(method, path, **kwargs)
    monkeypatch.setattr(B.media, '_get', configured_get)
    monkeypatch.setattr(B.anime, '_q', configured_q)
    monkeypatch.setattr(B, '_check_space', Mock())
    client.post('/batch/' + token)
    response = client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    assert response.status_code == 200, response.get_json()
    assert state['started']


def test_reutilizacion_cuenta_solo_bytes_pendientes_y_reserva_copia(system, monkeypatch):
    client, token, state, info_hash = system
    state.update(added=True, tag='animanga-cine-anterior')
    J.save_job(info_hash, {'series_id': 3, 'status': 'imported', 'tag': state['tag']})
    original = B.anime_batch._raw_files
    def complete(h):
        info, rows = original(h)
        return info, [{**f, 'progress': 1} for f in rows]
    monkeypatch.setattr(B.anime_batch, '_raw_files', complete)
    space = Mock()
    monkeypatch.setattr(B, '_check_space', space)
    client.post('/batch/' + token)
    response = client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    assert response.status_code == 200, response.get_json()
    assert space.call_args.args[2] == 16
    assert space.call_args.kwargs == {'download_size': 0}


def test_espacio_de_archivos_existentes_no_reserva_descarga_duplicada(monkeypatch):
    monkeypatch.setattr(B, '_free_space', lambda p: 20)
    monkeypatch.setattr(B, '_volume', lambda p: 'same-drive')
    B._check_space({'save_path': '/downloads'}, '/library', 16, download_size=0)
    with pytest.raises(ValueError, match='Espacio insuficiente'):
        B._check_space({'save_path': '/downloads'}, '/library', 16, download_size=16)


def test_tag_sin_registro_de_propiedad_no_autoriza_reutilizar(system):
    client, token, state, _ = system
    state.update(added=True, tag='animanga-cine-ajeno')
    client.post('/batch/' + token)
    response = client.post('/batch/' + token + '/apply', json={'selected_file_ids': [1]})
    assert response.status_code == 400
    assert '/torrents/filePrio' not in state['calls'] and not state['started']


@pytest.mark.parametrize('clients,categories,error', [
    ([], {}, None),
    ([{'enable': True, 'implementation': 'QBittorrent', 'fields': [{'name': 'tvCategory', 'value': 'missing'}]}], {}, 'categoría'),
    ([{'enable': True, 'implementation': 'QBittorrent'}] * 2, {}, 'varios clientes'),
])
def test_destino_no_adivina_categorias_o_clientes(monkeypatch, clients, categories, error):
    monkeypatch.setattr(B.media, '_get', lambda *a, **kw: clients)
    monkeypatch.setattr(B.anime, '_q', lambda *a, **kw: Response(categories))
    if error:
        with pytest.raises(ValueError, match=error):
            B._download_destination({'save_path': '/downloads'})
    else:
        assert B._download_destination({'save_path': '/downloads'}) == '/downloads'


def test_idle_worker_exits_and_new_job_restarts_it(monkeypatch, tmp_path):
    from types import SimpleNamespace
    from api import media_batch_jobs as jobs

    monkeypatch.setattr(jobs, 'PATH', tmp_path / 'batch.json')
    monkeypatch.setattr(jobs, '_worker', None)
    monkeypatch.setattr(jobs, 'time', SimpleNamespace(sleep=lambda seconds: None))
    monkeypatch.setattr(jobs, '_tick', lambda key, job: job.update(status='imported'))
    for key in ('first', 'second'):
        jobs.save_job(key, {'status': 'downloading'})
        with jobs.lock:
            jobs.start_worker()
            worker = jobs._worker
        worker.join(timeout=3)
        assert not worker.is_alive()
        assert jobs._worker is None
        assert jobs._read()[key]['status'] == 'imported'
