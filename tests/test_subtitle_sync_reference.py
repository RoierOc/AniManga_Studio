from pathlib import Path

import pytest

from api import subtitle


@pytest.mark.parametrize('tracks,stream,vad', [
    ([{'sub_index': 0, 'title': 'Signs & Songs', 'forced': False},
      {'sub_index': 1, 'title': 'Dialogue', 'forced': False}], 's:1', None),
    ([{'sub_index': 0, 'title': '', 'forced': True},
      {'sub_index': 2, 'title': 'English Full', 'forced': False}], 's:2', None),
    ([{'sub_index': 0, 'title': 'Signs & Songs', 'forced': False}], 'a:0', 'webrtc'),
    ([], 'a:0', 'webrtc'),
])
def test_sync_never_uses_signs_as_dialogue(tmp_path, monkeypatch, tracks, stream, vad):
    from ffsubsync import ffsubsync
    source = tmp_path / 'external.srt'
    source.write_text('original')
    monkeypatch.setattr(subtitle, '_ffprobe_tracks', lambda path: tracks)

    def run(args):
        assert args.reference_stream == stream
        assert args.vad == vad
        Path(args.srtout).write_text('aligned dialogue')
        return {'exc': None, 'retval': 0, 'sync_was_successful': True, 'offset_seconds': 1.93}

    monkeypatch.setattr(ffsubsync, 'run', run)
    output = subtitle._sync_sub_to_reference(str(source), 'video.mkv', str(tmp_path))
    assert Path(output).read_text() == 'aligned dialogue'
    assert source.read_text() == 'original'


def test_failed_alignment_does_not_replace_original(tmp_path, monkeypatch):
    from ffsubsync import ffsubsync
    source = tmp_path / 'external.srt'
    source.write_text('original')
    monkeypatch.setattr(subtitle, '_ffprobe_tracks', lambda path: [])
    def run(args):
        Path(args.srtout).write_text('bad alignment')
        return {'exc': None, 'retval': 1, 'sync_was_successful': False, 'offset_seconds': 0}
    monkeypatch.setattr(ffsubsync, 'run', run)
    assert subtitle._sync_sub_to_reference(str(source), 'video.mkv', str(tmp_path)) == str(source)
