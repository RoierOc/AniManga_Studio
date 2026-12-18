from flask import Flask
from api import anime, roots


def test_browse_reports_capacity_of_the_selected_folder(tmp_path, monkeypatch):
    (tmp_path / 'Anime').mkdir()
    monkeypatch.setattr(anime, '_is_wsl', lambda: False)
    monkeypatch.setattr(roots, '_usage', lambda path: {'free':1234,'total':4567})
    app=Flask(__name__);app.register_blueprint(anime.anime_bp)
    result=app.test_client().get('/browse',query_string={'path':str(tmp_path)})
    assert result.status_code==200
    assert result.json['free']==1234 and result.json['total']==4567
    assert result.json['items'][0]['name']=='Anime'
