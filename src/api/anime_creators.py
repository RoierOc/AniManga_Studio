"""Créditos y catálogos de estudios, dirección y música."""
from flask import Blueprint, jsonify, request
from api.anilist import _cover
from api.resilient_http import http
from api.runtime import cache_get, cache_set
from api.observability import record_error

anime_creators_bp = Blueprint('anime_creators', __name__)
TTL = 7 * 86400
SORTS = {'score': 'SCORE_DESC', 'popularity': 'POPULARITY_DESC', 'newest': 'START_DATE_DESC'}
ROLES = {'Director': 'Dirección', 'Chief Director': 'Dirección', 'Series Director': 'Dirección', 'Music': 'Música'}
FIELDS = '''id idMal type isAdult title{romaji english native} genres episodes format status seasonYear
averageScore coverImage{extraLarge large medium} bannerImage'''


def _query(query, variables):
    try:
        response = http.post('https://graphql.anilist.co', json={'query': query, 'variables': variables}, timeout=15)
        response.raise_for_status()
        body = response.json()
        if body.get('errors'):
            raise ValueError(body['errors'][0].get('message') or 'AniList no pudo resolver la consulta.')
        return body.get('data') or {}
    except Exception as error:
        record_error('anime_creators', error, op='query')
        return {'_error': str(error)}


@anime_creators_bp.get('/creators/<int:al_id>')
def creators(al_id):
    if al_id < 1:
        return jsonify(error='Referencia inválida.'), 400
    key = f'people:v3:{al_id}'
    cached = cache_get('anime_creators', key, TTL)
    if cached is not None:
        return jsonify(cached)
    query = '''query($id:Int!,$page:Int!){Media(id:$id,type:ANIME){idMal
      characters(role:MAIN,perPage:8,sort:RELEVANCE){nodes{id name{full} image{medium}}}
      studios(isMain:true){nodes{id name}}
      staff(page:$page,perPage:25,sort:RELEVANCE){pageInfo{hasNextPage} edges{role node{id name{full} image{large}}}}
    }}'''
    data = _query(query, {'id': al_id, 'page': 1})
    if '_error' in data:
        return jsonify(error=data['_error']), 502
    media = data.get('Media')
    if media is None:
        return jsonify(error='La obra no está disponible en AniList.'), 404
    people = [{'kind': 'studio', 'id': studio['id'], 'name': studio['name'], 'role': 'Estudio'}
              for studio in (media.get('studios') or {}).get('nodes') or []]
    edges = list((media.get('staff') or {}).get('edges') or [])
    connection = media.get('staff') or {}
    page = 1
    while (connection.get('pageInfo') or {}).get('hasNextPage'):
        page += 1
        if page > 20:
            return jsonify(error='Los créditos son demasiado extensos; no se guardó una lista incompleta.'), 502
        more = _query(query, {'id': al_id, 'page': page})
        if '_error' in more:
            return jsonify(error=more['_error']), 502
        if not more.get('Media'):
            return jsonify(error='No se pudieron completar los créditos.'), 502
        connection = more['Media'].get('staff') or {}
        edges.extend(connection.get('edges') or [])
    for edge in edges:
        role = ROLES.get(edge.get('role'))
        if not role:
            continue
        person = edge.get('node') or {}
        if person.get('id') and not any(entry['kind'] == 'staff' and entry['id'] == person['id'] and entry['role'] == role for entry in people):
            people.append({'kind': 'staff', 'id': person['id'], 'name': (person.get('name') or {}).get('full') or '',
                           'image': (person.get('image') or {}).get('large'), 'role': role})
    characters = [{'id': c['id'], 'name': c['name']['full'], 'image': (c.get('image') or {}).get('medium')}
                  for c in (media.get('characters') or {}).get('nodes') or []
                  if c and c.get('id') and (c.get('name') or {}).get('full')]
    result = {'creators': people, 'mal_id': media.get('idMal'), 'characters': characters}
    cache_set('anime_creators', key, result, ttl=TTL)
    return jsonify(result)


@anime_creators_bp.get('/creators/<int:al_id>/studio-images')
def studio_images(al_id):
    credits = cache_get('anime_creators', f'people:v3:{al_id}', TTL)
    if not credits:
        return jsonify(error='Carga primero los créditos de la obra.'), 409
    key = f'studio-images:{al_id}'
    cached = cache_get('anime_creators', key, TTL)
    if cached is not None:
        return jsonify(cached)
    images = {}
    try:
        if credits.get('mal_id'):
            response = http.get(f"https://api.jikan.moe/v4/anime/{int(credits['mal_id'])}", timeout=8)
            response.raise_for_status()
            studios = response.json().get('data', {}).get('studios') or []
            for studio in credits['creators']:
                if studio['kind'] != 'studio':
                    continue
                matches = [row for row in studios if row.get('name', '').casefold() == studio['name'].casefold()]
                if len(matches) != 1:
                    continue
                producer_id = int(matches[0]['mal_id'])
                producer_key = f'producer-image:{producer_id}'
                image = cache_get('anime_creators', producer_key, TTL)
                if image is None:
                    response = http.get(f'https://api.jikan.moe/v4/producers/{producer_id}', timeout=8)
                    response.raise_for_status()
                    producer = response.json().get('data') or {}
                    image = ((producer.get('images') or {}).get('jpg') or {}).get('image_url') or ''
                    if 'questionmark' in image:
                        image = ''
                    cache_set('anime_creators', producer_key, image, ttl=TTL)
                if image:
                    images[str(studio['id'])] = image
    except Exception as error:
        record_error('anime_creators', error, op='studio_images', al_id=al_id)
        return jsonify(error='No se pudieron cargar los logotipos de los estudios.'), 502
    result = {'images': images}
    cache_set('anime_creators', key, result, ttl=TTL)
    return jsonify(result)


@anime_creators_bp.get('/creator/<kind>/<int:creator_id>')
def catalogue(kind, creator_id):
    try:
        page = int(request.args.get('page', 1))
    except ValueError:
        return jsonify(error='Página inválida.'), 400
    sort = request.args.get('sort', 'score')
    role = request.args.get('role', '')
    if kind not in {'studio', 'staff'} or creator_id < 1 or not 1 <= page <= 100 or sort not in SORTS or role not in ('', 'music') or (role and kind != 'staff'):
        return jsonify(error='Creador, página u orden inválido.'), 400
    key = f'{kind}:{creator_id}:{sort}:{page}:{role}'
    cached = cache_get('anime_creators', key, TTL)
    if cached is not None:
        return jsonify(cached)
    if kind == 'studio':
        selection = 'Studio(id:$id){name works:media(sort:$sort,isMain:true,page:$page,perPage:25){pageInfo{hasNextPage} edges{node{FIELDS}}}}'
    else:
        selection = 'Staff(id:$id){name{full} image{large} works:staffMedia(type:ANIME,sort:$sort,page:$page,perPage:25){pageInfo{hasNextPage} edges{staffRole node{FIELDS}}}}'
    query = 'query($id:Int!,$sort:[MediaSort],$page:Int){' + selection.replace('FIELDS', FIELDS) + '}'
    data = _query(query, {'id': creator_id, 'sort': [SORTS[sort]], 'page': page})
    if '_error' in data:
        return jsonify(error=data['_error']), 502
    entity = data.get('Studio' if kind == 'studio' else 'Staff')
    if entity is None:
        return jsonify(error='El creador no está disponible en AniList.'), 404
    connection = entity.get('works') or {}
    works = {}
    for edge in connection.get('edges') or []:
        if role == 'music' and edge.get('staffRole') != 'Music':
            continue
        node = edge.get('node') or {}
        if not node.get('id') or node.get('type') != 'ANIME' or node.get('isAdult'):
            continue
        title = node.get('title') or {}
        item = works.setdefault(node['id'], {'al_id': node['id'], 'mal_id': node.get('idMal'),
            'title': title.get('english') or title.get('romaji') or title.get('native') or '', 'title_romaji': title.get('romaji'),
            'cover': _cover(node), 'banner': node.get('bannerImage'), 'genres': node.get('genres') or [],
            'episodes': node.get('episodes'), 'format': node.get('format'), 'status': node.get('status'),
            'score': node.get('averageScore'), 'seasonYear': node.get('seasonYear'), 'roles': []})
        staff_role = edge.get('staffRole')
        if staff_role and staff_role not in item['roles']:
            item['roles'].append(staff_role)
    result = {'name': entity.get('name') if kind == 'studio' else (entity.get('name') or {}).get('full'),
              'results': list(works.values()), 'hasNextPage': bool((connection.get('pageInfo') or {}).get('hasNextPage'))}
    cache_set('anime_creators', key, result, ttl=TTL)
    return jsonify(result)
