from flask import Flask
from api import upscale
from PIL import Image


def test_catalog_requires_every_weight_file_for_adaptive_models(monkeypatch, tmp_path):
    existing = tmp_path / 'weights.pth'
    existing.write_bytes(b'test')
    monkeypatch.setattr(upscale, 'MODEL_REGISTRY', {
        'ready': {'label': 'Installed', 'models': [{'file': str(existing)}], 'color': True},
        'missing': {'label': 'Adaptive', 'models': [{'file': str(existing)}, {'file': str(tmp_path / 'missing.pth')}]},
        'empty': {'label': 'Empty', 'models': []},
    })
    app = Flask(__name__)
    app.register_blueprint(upscale.upscale_bp, url_prefix='/api/upscale')
    result = app.test_client().get('/api/upscale/models').get_json()
    assert result['available'] == {'ready': True, 'missing': False, 'empty': False}
    assert result['color']['ready'] is True


def test_preview_catalog_and_images_are_local_and_bounded(monkeypatch, tmp_path):
    from api import model_previews
    monkeypatch.setattr(model_previews, 'PREVIEW_DIR', tmp_path)
    monkeypatch.setattr(upscale, 'MODEL_REGISTRY', {'sample': {'label': 'Sample', 'models': []}})
    for view in ('detail', 'page'):
        for side in ('before', 'after'):
            Image.new('RGB', (12, 12), 'white').save(tmp_path / f'sample-{view}-{side}.webp')
    app = Flask(__name__)
    app.register_blueprint(upscale.upscale_bp, url_prefix='/api/upscale')
    client = app.test_client()
    previews = client.get('/api/upscale/models').get_json()['previews']
    assert 'sample' in previews
    image = client.get(previews['sample']['detail']['before'])
    assert image.status_code == 200
    assert image.mimetype == 'image/webp'
    assert client.get('/api/upscale/preview/unknown/detail/before').status_code == 404
    assert client.get('/api/upscale/preview/sample/secret/before').status_code == 404
    outside = tmp_path.parent / 'outside.webp'
    Image.new('RGB', (12, 12), 'black').save(outside)
    (tmp_path / 'sample-detail-before.webp').unlink()
    (tmp_path / 'sample-detail-before.webp').symlink_to(outside)
    assert client.get('/api/upscale/preview/sample/detail/before').status_code == 404
    assert client.get('/api/upscale/models').get_json()['previews'] == {}
