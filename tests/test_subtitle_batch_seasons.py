from api import subtitle_batch as sb


def test_batch_updates_each_season_independently(monkeypatch):
    items = [{'episode': 1, 'season': 1}, {'episode': 1, 'season': 2}]
    batch = {'batch_id': 'season-fixture', 'policy': 'solo_buscar', 'target_lang': 'spa',
             'force': False, 'done': 0, '_items': items,
             'items': [{**item, 'status': 'pending'} for item in items]}
    monkeypatch.setitem(sb._batches, 'season-fixture', batch)
    monkeypatch.setattr(sb, '_save_batches', lambda: None)
    def process(current, item, *args):
        assert current['current_season'] == item['season']
        return {'status': 'done', 'message': f"season-{item['season']}"}
    monkeypatch.setattr(sb, '_process_episode', process)
    sb._run_batch('season-fixture')
    assert batch['status'] == 'done'
    assert [item['message'] for item in batch['items']] == ['season-1', 'season-2']
    assert batch['done'] == 2


def test_scan_keeps_episode_identity(monkeypatch):
    monkeypatch.setattr(sb, '_resolve_item_path', lambda item: None)
    result = sb._scan_one({'episode': 1, 'season': 2, 'episode_key': 's02e001', 'ep_type': 'special'})
    assert result['season'] == 2
    assert result['episode_key'] == 's02e001'
    assert result['ep_type'] == 'special'


def test_selected_anime_rejects_other_season_even_in_shared_folder(monkeypatch, tmp_path):
    from api import anime, subtitle
    root = tmp_path / 'Package'
    s1 = root / 'S1' / '01.mkv'; s1.parent.mkdir(parents=True); s1.touch()
    s2 = root / 'S2' / '01.mkv'; s2.parent.mkdir(); s2.touch()
    entries = {aid: {'local_paths': [str(tmp_path)], 'episodes': {'1': {
        'episode': 1, 'from_batch_selection': True, 'info_hash': 'shared',
        'file_index': index, 'relative_path': f'Package/{season}/01.mkv',
    }}} for aid, season, index in [('11771', 'S1', 0), ('16894', 'S2', 1)]}
    monkeypatch.setattr(anime, '_lib_read', lambda: entries)
    monkeypatch.setattr(anime, '_local_relative_file', lambda entry, rel: str(tmp_path / rel))
    # The legacy resolver accepts anything under the shared folder.
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (str(s2), None))
    assert subtitle._resolve_video_path('shared', 1, '11771', str(s2), 'Package/S2/01.mkv', '1') is None
    assert subtitle._resolve_video_path('shared', 1, '11771', str(tmp_path), 'Package/S1/01.mkv', '1') == str(s1)
    assert subtitle._resolve_video_path('shared', 1, '16894', str(tmp_path), 'Package/S2/01.mkv', '1') == str(s2)


def test_prepare_deduplicates_exact_file_not_episode_number(monkeypatch):
    monkeypatch.setattr('api.auth.peticion_local', lambda: True)
    items = [{'episode': 1, 'season': season, 'path': path} for season, path in
             [(1, '/v/S1/01.mkv'), (1, '/v/S1/./01.mkv'), (2, '/v/S2/01.mkv')]]
    result, error = sb._prepare_request_items(items)
    assert error is None
    assert len(result) == 2


def test_prepare_keeps_legacy_episodes_sharing_a_folder(monkeypatch):
    monkeypatch.setattr('api.auth.peticion_local', lambda: True)
    monkeypatch.setattr('api.anime._lib_read', lambda: {})
    items = [{'anime_id': 'legacy', 'episode': i, 'local_path': '/shared/folder'} for i in (1, 2)]
    result, error = sb._prepare_request_items(items)
    assert error is None and len(result) == 2


def test_prepare_removes_cross_season_rows_and_deduplicates_selected_file(monkeypatch):
    from api import anime
    monkeypatch.setattr('api.auth.peticion_local', lambda: True)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'11771': {'episodes': {'1': {
        'episode': 1, 'from_batch_selection': True, 'relative_path': 'Package/S1/01.mkv',
        'file_index': 9, 'info_hash': 'shared',
    }}}})
    monkeypatch.setattr(anime, '_local_relative_file', lambda *args: '')
    good = {'anime_id': '11771', 'episode': 1, 'relative_path': 'Package/S1/01.mkv', 'info_hash': 'shared'}
    wrong = {**good, 'relative_path': 'Package/S2/01.mkv'}
    result, error = sb._prepare_request_items([good, wrong, dict(good)])
    assert error is None and len(result) == 1
    assert result[0]['file_index'] == 9
    assert result[0]['relative_path'] == 'Package/S1/01.mkv'


def test_selected_original_caller_accepts_its_a4k_but_not_other_season(monkeypatch, tmp_path):
    from api import anime, subtitle
    original = tmp_path / 'Package' / 'S1' / '01.mkv'
    original.parent.mkdir(parents=True); original.touch()
    scaled = original.with_name('01.a4k.mkv'); scaled.touch()
    other = tmp_path / 'Package' / 'S2' / '01.mkv'
    other.parent.mkdir(); other.touch()
    monkeypatch.setattr(anime, '_lib_read', lambda: {'11771': {'episodes': {'1': {
        'episode': 1, 'from_batch_selection': True, 'relative_path': 'Package/S1/01.mkv',
        'file_index': 9, 'info_hash': 'shared',
    }}}})
    monkeypatch.setattr(anime, '_local_relative_file', lambda *args: str(scaled))
    assert subtitle._resolve_video_path('shared', 1, '11771', str(original)) == str(scaled)
    assert subtitle._resolve_video_path('shared', 1, '11771', str(other)) is None
    monkeypatch.setattr('api.auth.peticion_local', lambda: True)
    items = [{'anime_id': '11771', 'episode': 1, 'local_path': str(original)},
             {'anime_id': '11771', 'episode': 1, 'local_path': str(scaled)},
             {'anime_id': '11771', 'episode': 1, 'local_path': str(other)}]
    prepared, error = sb._prepare_request_items(items)
    assert error is None and len(prepared) == 1


def test_selected_qbt_fallback_accepts_only_a4k_of_exact_original(monkeypatch, tmp_path):
    from api import anime, subtitle
    original = tmp_path / 'Package' / 'S1' / '01.mkv'
    original.parent.mkdir(parents=True); original.touch()
    scaled = original.with_name('01.a4k.mkv'); scaled.touch()
    wrong = tmp_path / 'Package' / 'S2' / '01.a4k.mkv'
    wrong.parent.mkdir(); wrong.touch()
    wrong.with_name('01.mkv').touch()
    monkeypatch.setattr(anime, '_lib_read', lambda: {'11771': {'episodes': {'1': {
        'episode': 1, 'from_batch_selection': True, 'relative_path': 'Package/S1/01.mkv',
        'file_index': 9, 'info_hash': 'shared',
    }}}})
    monkeypatch.setattr(anime, '_local_relative_file', lambda *args: '')
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (str(scaled), None))
    assert subtitle._resolve_video_path('shared', 1, '11771') == str(scaled)
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (str(wrong), None))
    assert subtitle._resolve_video_path('shared', 1, '11771') is None


def test_selected_batch_allows_only_persisted_local_outside_package(monkeypatch, tmp_path):
    from api import anime, subtitle
    selected = tmp_path / 'Package' / 'S1' / '01.mkv'
    selected.parent.mkdir(parents=True); selected.touch()
    omitted = tmp_path / 'Package' / 'S2' / '01.mkv'
    omitted.parent.mkdir(); omitted.touch()
    local = tmp_path / 'Independent' / '02.mkv'
    local.parent.mkdir(); local.touch()
    entry = {'episodes': {
        '1': {'episode': 1, 'from_batch_selection': True, 'relative_path': 'Package/S1/01.mkv',
              'file_index': 9, 'info_hash': 'shared'},
        '2': {'episode': 2, 'from_import_review': True, 'local_path': str(local)},
        '3': {'episode': 3, 'from_import_review': True, 'local_path': str(omitted)},
    }}
    monkeypatch.setattr(anime, '_lib_read', lambda: {'11771': entry})
    monkeypatch.setattr('api.auth.peticion_local', lambda: True)
    monkeypatch.setattr(anime, 'resolve_episode_video', lambda data: (data.get('local_path'), None))
    assert subtitle._resolve_video_path('', 2, '11771', str(local)) == str(local)
    assert subtitle._resolve_video_path('', 2, '11771') == str(local)
    assert subtitle._resolve_video_path('shared', 2, '11771', str(omitted)) is None
    assert subtitle._resolve_video_path('shared', 3, '11771', str(omitted)) is None
    item = {'anime_id': '11771', 'episode': 2, 'episode_key': '2', 'local_path': str(local)}
    prepared, error = sb._prepare_request_items([item])
    assert error is None and prepared[0]['local_path'] == str(local)
    prepared, error = sb._prepare_request_items([{**item, 'local_path': str(omitted)}])
    assert prepared is None and error


def test_stale_single_work_marker_resolves_only_its_unique_selected_episode(monkeypatch):
    import pytest
    from api import anime, subtitle
    entry = {'total_episodes': 1, 'format': 'OVA', 'episodes': {
        '0': {'info_hash': 'shared', 'from_batch_selection': True},
        '1': {'info_hash': 'shared', 'relative_path': 'Film.mkv', 'file_index': 0, 'from_batch_selection': True}}}
    monkeypatch.setattr(anime, '_lib_read', lambda: {'42': entry})
    _, key, record = subtitle._selected_subtitle_record('42', 1, episode_key='0')
    assert key == '1' and record['file_index'] == 0
    entry['total_episodes'] = 2
    with pytest.raises(ValueError):
        subtitle._selected_subtitle_record('42', 1, episode_key='0')
