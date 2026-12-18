from test_import_cbz_write import setup_import, spec


def test_reports_existing_new_and_incoming_conflicts_without_writes(monkeypatch,tmp_path):
    client,library=setup_import(monkeypatch,tmp_path)
    folder=library/'Existing';folder.mkdir();(folder/'ch0039_001.jpg').write_bytes(b'original')
    result=client.post('/api/import/impact',json={'files':[spec('a',38),spec('b',39)]})
    assert result.status_code==200 and result.json['counts']=={'new':1,'existing':1,'conflict':0,'invalid':0}
    assert (folder/'ch0039_001.jpg').read_bytes()==b'original' and not (folder/'ch0038_001.jpg').exists()
    duplicate=client.post('/api/import/impact',json={'files':[spec('a','038.0'),spec('b','38')]})
    assert duplicate.json['counts']['conflict']==2
    invalid=client.post('/api/import/impact',json={'files':[spec('a','1e99999999')]})
    assert invalid.json['counts']['invalid']==1


def test_stale_preview_cannot_bypass_commit_revalidation(monkeypatch,tmp_path):
    client,library=setup_import(monkeypatch,tmp_path);payload={'files':[spec('a',38)]}
    assert client.post('/api/import/impact',json=payload).json['counts']['new']==1
    folder=library/'Existing';folder.mkdir();(folder/'ch0038_001.jpg').write_bytes(b'new arrival')
    assert client.post('/api/import/commit',json=payload).status_code==409
    assert (folder/'ch0038_001.jpg').read_bytes()==b'new arrival'
