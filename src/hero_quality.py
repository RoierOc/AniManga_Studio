"""Compare only artwork belonging to one TMDB entry."""
import re
from concurrent.futures import ThreadPoolExecutor, wait
from functools import lru_cache

from PIL import Image

_workers = ThreadPoolExecutor(max_workers=3, thread_name_prefix='hero')


def backdrop_quality(image):
    """Prioriza arte horizontal limpio y resolución útil tras recortar a 16:9."""
    w, h = image.get('width') or 0, image.get('height') or 0
    usable = min(w, h * 16 / 9)
    fits = bool(w and h and 1.4 <= w / h <= 2.2)
    return fits, image.get('iso_639_1') is None, usable, image.get('vote_average') or 0


def blank_share(image):
    """Detect white studio backgrounds and black mattes on promotional art."""
    import numpy as np
    gray = np.asarray(image.resize((96, 54)).convert('L'))
    return float(max((gray > 245).mean(), (gray < 9).mean()))


def artwork_score(image):
    empty = blank_share(image)
    # El título ocupa el tercio izquierdo. A nitidez similar, favorecer el detalle
    # a la derecha y dejar aire para el logo, sin premiar los fondos planos.
    import numpy as np
    gray = np.asarray(image.resize((192, 108)).convert('L'), dtype=np.float32)
    edges = np.minimum(np.abs(np.diff(gray, axis=1)), 48)
    left, subject = edges[:, :66].mean(), edges[:, 76:168].mean()
    space = max(0., float(subject - left)) / max(4., float(subject))
    return clarity(image) + .16 * space - max(0, empty - .20) * 1.65


def clarity(image):
    """Measure edge definition and periodic discontinuities, ignoring flat fills."""
    import numpy as np
    image.thumbnail((780, 780))
    pixels = np.asarray(image.convert('L'), dtype=np.float32)
    scores = []
    for plane in (pixels, pixels.T):
        edges = np.abs(np.diff(plane, axis=1))
        energy = edges.sum()
        if energy < 1 or edges.shape[1] < 32:
            continue
        sharp = (edges * edges).sum() / energy
        # A block grid concentrates most variation in one phase, unlike smooth line art.
        profile = edges.sum(axis=0)
        grid = max(max(profile[i::step].sum() for i in range(step)) / energy - 1 / step
                   for step in (2, 3, 4, 5, 6, 8, 12, 16))
        scores.append(min(float(sharp) / 55, 1) * (1 - min(1, float(grid) * 1.8)))
    return sum(scores) / len(scores) if scores else 0


@lru_cache(maxsize=512)
def _preview(path):
    from api.imgproxy import _fetch_and_cache
    file = _fetch_and_cache('https://image.tmdb.org/t/p/w780' + path)
    if file is None:
        raise OSError('Missing preview')
    with Image.open(file) as im:
        return artwork_score(im)


def select_backdrop(pool, quality=backdrop_quality, *, measure=None, timeout=2, limit=3):
    ordered = sorted(pool, key=quality, reverse=True)
    first = ordered[0]
    fits, clean, width, _ = quality(first)
    choices = {}
    for item in ordered:
        path = item['file_path']
        if (quality(item)[:2] == (fits, clean) and quality(item)[2] >= min(width, 1280)
                and re.fullmatch(r'/[a-zA-Z0-9_-]+\.(jpg|png|webp)', path)):
            choices.setdefault(path, item)
        if len(choices) == limit:
            break
    if len(choices) < 2:
        return first
    jobs = {path: _workers.submit(measure or _preview, path) for path in choices}
    _, pending = wait(jobs.values(), timeout=timeout)
    for future in pending:
        future.cancel()
    def score(item):
        future = jobs.get(item['file_path'])
        if not future or future in pending or future.exception():
            return None
        return future.result() + .35 * quality(item)[2] / max(width, 1)
    if score(first) is None:
        return first
    return max((item for item in choices.values() if score(item) is not None), key=score)


@lru_cache(maxsize=256)
def focus(path, revision):
    """Largest detected face or the most detailed region for illustrated artwork."""
    import numpy as np
    with Image.open(path) as im:
        im.thumbnail((360, 240))
        gray = np.asarray(im.convert('L'))
    h, w = gray.shape
    if min(h, w) < 32:
        return {}
    # Oscurecer más el borde inferior cuando la ilustración compite con los títulos.
    wash = round(36 + 32 * float(gray[3*h//4:].mean()) / 255)
    try:
        import cv2
    except ImportError:
        cv2 = None
    if cv2 and hasattr(cv2, 'data'):
        detector = cv2.CascadeClassifier(cv2.data.haarcascades + 'haarcascade_frontalface_default.xml')
        if not detector.empty():
            faces = detector.detectMultiScale(gray, 1.15, 5, minSize=(24, 24))
            if len(faces):
                x, y, a, b = max(faces, key=lambda f: f[2])
                return dict(wash=wash, x=float((x+a/2)/w), y=float((y+b/2)/h))
    dy, dx = np.gradient(gray.astype('float32'))
    detail = np.minimum(np.abs(dx) + np.abs(dy), 65)
    cells = detail[:h//6*6, :w//9*9].reshape(6,h//6,9,w//9).mean(axis=(1,3))
    cells[:, :3] *= .72
    cells[[0,-1]] *= .65
    if cells.max() < max(3, cells.mean()*1.3):
        return dict(wash=wash)
    y, x = np.unravel_index(cells.argmax(), cells.shape)
    return dict(wash=wash, x=float((x+.5)/9), y=float((y+.5)/6))
