"""Resumen de visionado de biblioteca sin depender del historial paginado."""


def library_progress(progress):
    out = {}
    for key, value in progress.items():
        parts = key.split(":")
        if parts[0] not in ("series", "movie") or len(parts) != (3 if parts[0] == "series" else 2):
            continue
        identity = ":".join(parts[:2])
        summary = out.setdefault(identity, {"watched_count": 0, "last_watched_at": 0, "in_progress": False})
        summary["watched_count"] += int(bool(value.get("watched")))
        summary["last_watched_at"] = max(summary["last_watched_at"], value.get("at") or 0)
        summary["in_progress"] |= bool(value.get("pos") and not value.get("watched"))
    return out
