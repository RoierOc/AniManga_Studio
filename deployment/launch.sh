#!/usr/bin/env bash
set -eu
base=http://127.0.0.1:5111
systemctl --user start animanga-server.service
for i in {1..40}; do
  if curl --noproxy '*' -fs --max-time 1 "$base/health" | grep -q '"manga-upscaler"'; then
    exec /usr/bin/brave --app="$base/" --user-data-dir="$HOME/.local/share/animanga-prisma" \
      --no-first-run --no-default-browser-check --class=animanga-prisma \
      --disable-features=MediaVideoVisibilityTracker,PauseMutedVideos
  fi
  sleep 0.3
done
notify-send 'AniManga Studio' 'No se pudo iniciar el servidor local. Consulta data/flask.log.'
exit 1
