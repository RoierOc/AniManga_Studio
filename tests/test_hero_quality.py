from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))


def test_hero_geometry_before_votes():
    from api.anime import _backdrop_quality
    hd = dict(width=1920, height=1080, vote_average=9)
    uhd = dict(width=3840, height=2160, vote_average=6)
    ribbon = dict(width=4000, height=600, vote_average=10)
    assert max([hd, uhd, ribbon], key=_backdrop_quality) == uhd
    assert max([hd, dict(uhd, iso_639_1='en')], key=_backdrop_quality) == hd


def test_compare_real_pixels(monkeypatch):
    import hero_quality as h
    from api.anime import _backdrop_quality
    from PIL import Image, ImageDraw, ImageFilter
    im = Image.new('L', (768, 432), 30)
    draw = ImageDraw.Draw(im)
    for i in range(14):
        draw.ellipse((13*i, 7*i, 760-i*13, 430-i*7), outline=210, width=3)
    pixel = im.resize((96, 54)).resize(im.size, Image.Resampling.NEAREST)
    assert h.clarity(im) > h.clarity(im.filter(ImageFilter.GaussianBlur(3)))
    assert h.clarity(im) > h.clarity(pixel)
    bad = dict(width=3840, height=2160, file_path='/bad.jpg')
    good = dict(width=1920, height=1080, file_path='/good.jpg')
    monkeypatch.setattr(h, '_preview', lambda path: h.clarity(pixel if path == '/bad.jpg' else im))
    assert h.select_backdrop([bad, good], _backdrop_quality) == good
    monkeypatch.setattr(h, '_preview', lambda path: 1/0)
    assert h.select_backdrop([bad, good], _backdrop_quality) == bad


def test_focus_cached_and_flat_art(tmp_path):
    from hero_quality import focus
    from PIL import Image, ImageDraw
    path = tmp_path / 'frame.png'
    im = Image.new('L', (360, 180), 40)
    im.save(path)
    assert focus(path, 1) == {'wash': 41}
    draw = ImageDraw.Draw(im)
    for i in range(260, 310, 4):
        draw.line((i, 35, i, 110), fill=220)
    im.save(path)
    assert focus(path, 2)['x'] > .65
    assert focus(path, 1) == {'wash': 41}


def test_tmdb_uses_same_winner_for_hero_and_picker(monkeypatch):
    from api import anime
    import hero_quality
    from types import SimpleNamespace
    items = [dict(file_path=f'/{i}.jpg', width=1920, height=1080) for i in range(5)]
    data = dict(backdrops=items, logos=[dict(file_path='/logo.png', width=700, height=230)])
    seen = set()
    def sample(path):
        seen.add(path)
        return float(path == '/1.jpg')
    monkeypatch.setattr(hero_quality, '_preview', sample)
    monkeypatch.setattr(anime, '_tmdb_key', lambda: '')
    monkeypatch.setattr(anime._http, 'get', lambda *a, **kw: SimpleNamespace(json=lambda: data))
    result = anime._tmdb_images(42)
    assert result['backdrop'].endswith('/original/1.jpg')
    assert result['logo'].endswith('/original/logo.png')
    assert anime._ranked_backdrops(data)[0] == items[1]
    assert seen == {'/0.jpg', '/1.jpg', '/2.jpg'}


def test_hero_prefers_full_art_over_white_studio_background():
    from hero_quality import artwork_score
    from PIL import Image, ImageDraw
    art = Image.new('RGB', (640, 360), 'navy')
    studio = Image.new('RGB', art.size, 'white')
    for im in (art, studio):
        ImageDraw.Draw(im).ellipse((250, 60, 450, 280), fill='orange')
    assert artwork_score(art) > artwork_score(studio)


def test_prefers_clear_space_for_logo():
    from hero_quality import artwork_score
    from PIL import Image, ImageDraw, ImageOps
    image = Image.new('L', (384, 216), 80)
    draw = ImageDraw.Draw(image)
    for x in range(200, 330, 8):
        draw.line((x, 20, x, 190), fill=190, width=3)
    assert artwork_score(image) > artwork_score(ImageOps.mirror(image))


def test_hero_uses_confirmed_series_and_keeps_pinned_background(monkeypatch):
    from api import anime, media_art
    from flask import Flask
    entry = dict(tmdb_id=42, tmdb_type='tv', banner_locked=True)
    monkeypatch.setattr(anime, '_lib_read', lambda: {'1': entry})
    monkeypatch.setattr(anime, '_tmdb_key', lambda: 'test')
    def art(kind, ident):
        assert (kind, ident) == ('series', 42)
        return dict(logo='logo', backdrop='wide')
    monkeypatch.setattr(media_art, '_art_de', art)
    with Flask(__name__).app_context():
        assert anime.anime_hero_art('1').json == dict(logo='logo', banner=None)
        entry['banner_locked'] = False
        assert anime.anime_hero_art('1').json['banner'] == 'wide'
        assert anime.anime_hero_art('2')[1] == 404
