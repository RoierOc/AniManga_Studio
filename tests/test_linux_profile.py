import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from api import history_store, sync


class RestoreTest(unittest.TestCase):
    def test_restore_keeps_newest_read_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            newer = dict(title='A', chapter='2', read_at=200)
            older = dict(title='A', chapter=2, read_at=100)
            other = dict(title='B', chapter=1, read_at=150)
            (root/'reading.json').write_text(json.dumps([older, other]))
            (root/'reading_history.json').write_text(json.dumps([newer]))
            with patch.object(sync, '_PROFILE_DIR', root), patch.object(history_store, 'manga_dir', return_value=root), patch('api.backup.apply_payload', return_value={}):
                sync._apply_profile()
                sync._apply_profile()
                self.assertEqual(history_store.read_live('reading'), [newer, other])
