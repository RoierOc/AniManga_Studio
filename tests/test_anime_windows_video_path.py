import pytest

from api import anime


@pytest.mark.parametrize('converted,expected', [
    (r'E:\Anime\01.mkv', r'E:\Anime\01.mkv'),
    ('E:\\' + 'a' * 260 + '\\01.mkv', '\\\\?\\E:\\' + 'a' * 260 + '\\01.mkv'),
    ('\\\\server\\share\\' + 'a' * 260 + '.mkv', '\\\\?\\UNC\\server\\share\\' + 'a' * 260 + '.mkv'),
    ('\\\\?\\E:\\' + 'a' * 260 + '.mkv', '\\\\?\\E:\\' + 'a' * 260 + '.mkv'),
    ('/home/user/' + 'a' * 260 + '.mkv', '/home/user/' + 'a' * 260 + '.mkv'),
])
def test_windows_video_paths_support_long_names(monkeypatch, converted, expected):
    monkeypatch.setattr(anime.subprocess, 'check_output', lambda *args, **kwargs: converted.encode())
    assert anime._video_to_win('/mnt/e/video.mkv') == expected


def test_conversion_failure_keeps_original_path(monkeypatch):
    def unavailable(*args, **kwargs):
        raise FileNotFoundError('wslpath')
    monkeypatch.setattr(anime.subprocess, 'check_output', unavailable)
    assert anime._video_to_win('/home/video.mkv') == '/home/video.mkv'
