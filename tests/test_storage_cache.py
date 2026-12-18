import pytest
from api import storage_cache as cache


@pytest.fixture(autouse=True)
def isolated_export_state(monkeypatch):
    from api import export
    monkeypatch.setattr(export, '_export_tasks', {})
    monkeypatch.setattr(export, '_sync_export_active', 0)



def test_summary_separa_temporales_protegidos_de_huerfanos(monkeypatch, tmp_path):
    image = tmp_path / "images"
    export = tmp_path / "exports"
    image.mkdir()
    export.mkdir()
    (image / "cover.jpg").write_bytes(b"1234")
    keep = export / "active.cbz"
    keep.write_bytes(b"12")
    (export / "orphan.cbz").write_bytes(b"123456")
    monkeypatch.setattr(cache, "_category_roots", lambda: {"image_cache": image, "export_temp": export})
    monkeypatch.setattr(cache, "_protected_export_paths", lambda root: {keep.resolve()})

    assert cache.summary() == {
        "image_cache": 4, "export_temp": 8, "export_orphan": 6, "total": 12,
    }


def test_purge_export_no_toca_un_temporal_de_una_tarea(monkeypatch, tmp_path):
    root = tmp_path / "exports"
    root.mkdir()
    keep = root / "active.cbz"
    orphan = root / "orphan.cbz"
    keep.write_bytes(b"keep")
    orphan.write_bytes(b"drop")
    monkeypatch.setattr(cache, "_category_roots", lambda: {"image_cache": tmp_path / "images", "export_temp": root})
    monkeypatch.setattr(cache, "_protected_export_paths", lambda _, *args: {keep.resolve()})

    result = cache.purge("export_temp")

    assert result == {"ok": True, "target": "export_temp", "freed": 4}
    assert keep.exists()
    assert not orphan.exists()


def test_purge_rechaza_categorias_de_contenido(monkeypatch, tmp_path):
    monkeypatch.setattr(cache, "_category_roots", lambda: {})
    try:
        cache.purge("original")
    except ValueError as exc:
        assert str(exc) == "target inválido"
    else:
        raise AssertionError("la limpieza de originales no debe estar disponible")


def test_partial_failure_reports_only_verified_deletion(monkeypatch,tmp_path):
    root=tmp_path/'images';root.mkdir();(root/'ok').write_bytes(b'ok');blocked=root/'blocked';blocked.write_bytes(b'keep')
    monkeypatch.setattr(cache,'_category_roots',lambda:{'image_cache':root})
    unlink=type(blocked).unlink
    def fail(path,*args,**kwargs):
        if path.name=='blocked':raise PermissionError('in use')
        return unlink(path,*args,**kwargs)
    monkeypatch.setattr(type(blocked),'unlink',fail)
    result=cache.purge('image_cache')
    assert result['ok'] is False and result['freed']==2 and result['errors']==['blocked']
    assert blocked.read_bytes()==b'keep'


def test_nested_export_in_a_protected_folder_survives_cleanup(monkeypatch,tmp_path):
    root=tmp_path/'exports';root.mkdir();nested=root/'job';nested.mkdir();archive=nested/'ready.cbz';archive.write_bytes(b'keep')
    (root/'orphan.cbz').write_bytes(b'drop')
    monkeypatch.setattr(cache,'_category_roots',lambda:{'export_temp':root})
    monkeypatch.setattr(cache,'_protected_export_paths',lambda _, *args: {archive.resolve()})
    assert cache.purge('export_temp')['freed']==4
    assert archive.read_bytes()==b'keep'


def test_cleanup_does_not_remove_an_archive_before_its_path_is_registered(monkeypatch,tmp_path):
    from api import export
    root=tmp_path/'exports';root.mkdir();archive=root/'building.cbz';archive.write_bytes(b'keep')
    monkeypatch.setattr(cache,'_category_roots',lambda:{'export_temp':root})
    monkeypatch.setattr(export,'_export_tasks',{'job':{'status':'running','tmp_path':None}})
    assert cache.purge('export_temp')['freed']==0 and archive.exists()
    monkeypatch.setattr(export,'_export_tasks',{})
    monkeypatch.setattr(export,'_sync_export_active',1)
    assert cache.purge('export_temp')['freed']==0 and archive.exists()
