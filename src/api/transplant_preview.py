"""Read-only comparison of preserved artwork and published translated pages."""
import json
import re
from urllib.parse import quote

from flask import Blueprint, jsonify, request

preview_bp = Blueprint('transplant_preview', __name__)


@preview_bp.get('/result_preview')
def result_preview():
    from api.download import _chapter_file_prefix
    from api.roots import series_pages, titulo_en_disco
    from api.runtime import normalize_chapter
    from api.transplant import _meta_path, original_art_files
    from api.observability import record_error

    title = request.args.get('title', '')
    chapter = request.args.get('chapter', '')
    if not title or not chapter:
        return jsonify(error='title and chapter required'), 400
    try:
        # Reject paths rather than silently resolving a different work for this preview.
        if not title.strip('. ') or titulo_en_disco(title) != title:
            return jsonify(error='invalid title'), 400
        chapter = chapter.strip()
        if len(chapter) > 64 or not re.fullmatch(r'(?:one_shot|(?:ch)?\d+(?:\.\d+)?)', chapter, re.I):
            return jsonify(error='invalid chapter'), 400
        chapter = normalize_chapter(chapter)
        prefix = _chapter_file_prefix(chapter)
        try:
            meta = json.loads(_meta_path(title).read_text(encoding='utf-8'))
        except FileNotFoundError:
            meta = {}
        if chapter not in {str(c) for c in meta.get('translated', [])}:
            return jsonify(pairs=[], reason='not_translated')
        originals = original_art_files(title, prefix)
        current = series_pages(title, prefix=prefix)
        by_stem = {p.stem: p for p in current.values()}
        pairs = []
        revisions = {}
        def revision(folder):
            if folder not in revisions:
                revisions[folder] = folder.stat().st_mtime_ns
            return revisions[folder]
        for original in originals:
            result = by_stem.get(original.stem)
            if not result:
                continue
            before = f'{title}/.original_art/{original.name}'
            after = f'{title}/{result.name}'
            pairs.append({
                'page': original.stem,
                'before': f"/uploads/original/{quote(before, safe='/')}?v={revision(original.parent)}",
                'after': f"/uploads/original/{quote(after, safe='/')}?v={revision(result.parent)}",
            })
        return jsonify(pairs=pairs, reason=None if pairs else 'original_unavailable')
    except Exception as exc:
        record_error('transplant', exc, op='result_preview')
        return jsonify(error='No se pudo cargar el resultado guardado'), 500
