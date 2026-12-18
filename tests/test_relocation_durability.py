"""Atomic JSON publication must retain its primary and persist directory entries."""
import os
from pathlib import Path

import pytest

from api import runtime
from api.anime_storage import read_document


def test_failed_primary_publication_keeps_previous_document(tmp_path, monkeypatch):
    path = tmp_path / 'state.json'
    runtime.write_json_atomic(path, {'state': 'previous'})
    original = os.replace
    def interrupted(source, destination):
        if Path(destination) == path:
            raise OSError('interrupted before publication')
        return original(source, destination)
    monkeypatch.setattr(os, 'replace', interrupted)
    with pytest.raises(OSError):
        runtime.write_json_atomic(path, {'state': 'new'}, keep_backup=True)
    assert read_document(path) == {'state': 'previous'}


def test_durable_json_syncs_directory_after_publication(tmp_path, monkeypatch):
    import stat
    path = tmp_path / 'state.json'
    original = os.fsync
    synced = []
    def observe(descriptor):
        if stat.S_ISDIR(os.fstat(descriptor).st_mode):
            synced.append(read_document(path))
        return original(descriptor)
    monkeypatch.setattr(os, 'fsync', observe)
    runtime.write_json_atomic(path, {'state': 'new'}, sync_dir=True)
    assert synced == [{'state': 'new'}]
