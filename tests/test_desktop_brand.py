from pathlib import Path
from struct import unpack_from


def test_windows_brand_assets():
    root = Path(__file__).resolve().parents[1]
    native = root / "desktop/native"
    mark = (root / "frontend/public/favicon.svg").read_bytes()
    assert mark == (root / "static/favicon.svg").read_bytes()
    assert mark == (native / "src/ao.svg").read_bytes()
    assert (native / "src/startup.html").read_text().count("<!--ao-->") == 1

    icon = (native / "animanga.ico").read_bytes()
    reserved, kind, count = unpack_from("<HHH", icon)
    assert (reserved, kind) == (0, 1)
    sizes = set()
    for index in range(count):
        width, height, length, offset = unpack_from("<BB6xII", icon, 6 + 16 * index)
        png = icon[offset:offset + length]
        assert len(png) == length and png.startswith(b"\x89PNG\r\n\x1a\n")
        assert unpack_from(">II", png, 16) == (width or 256, height or 256)
        sizes.add(width or 256)
    assert {16, 20, 24, 32, 40, 48, 64, 96, 128, 256} <= sizes
