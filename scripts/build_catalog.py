#!/usr/bin/env python3
"""
Genera el catálogo de Filmin España con su disponibilidad en México.

Fuente: API de TMDB (https://www.themoviedb.org). Los datos de "dónde ver"
los proporciona JustWatch a través de TMDB.

Uso:
    TMDB_API_KEY=xxxx python3 scripts/build_catalog.py
    TMDB_API_KEY=xxxx python3 scripts/build_catalog.py --limit 50   # prueba rápida

Variables opcionales:
    SOURCE_REGION   país del catálogo de origen        (por defecto ES)
    TARGET_REGION   país donde buscas verlo             (por defecto MX)
    PROVIDER_MATCH  texto que identifica a la plataforma (por defecto "filmin")
    WORKERS         peticiones en paralelo              (por defecto 12)

Sin dependencias externas: sólo la biblioteca estándar de Python 3.9+.
"""
import argparse
import datetime as dt
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed

API = "https://api.themoviedb.org/3"
KEY = os.environ.get("TMDB_API_KEY", "").strip()
SOURCE = os.environ.get("SOURCE_REGION", "ES").upper()
TARGET = os.environ.get("TARGET_REGION", "MX").upper()
MATCH = os.environ.get("PROVIDER_MATCH", "filmin").lower()
WORKERS = int(os.environ.get("WORKERS", "12"))
LANG = "es-MX"
MAX_PAGES = 500  # límite de /discover en TMDB

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# --------------------------------------------------------------------------
# HTTP
# --------------------------------------------------------------------------
def get(path, **params):
    params = {k: v for k, v in params.items() if v is not None}
    headers = {"accept": "application/json", "user-agent": "filmin-mx-catalogo/1.0"}
    if KEY.startswith("eyJ"):  # token de lectura v4
        headers["Authorization"] = "Bearer " + KEY
    else:  # clave v3
        params["api_key"] = KEY
    url = f"{API}{path}?{urllib.parse.urlencode(params)}"
    for attempt in range(7):
        try:
            req = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(req, timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if e.code == 401:
                sys.exit("TMDB respondió 401: revisa TMDB_API_KEY.")
            if e.code == 429 or e.code >= 500:
                time.sleep(min(2 ** attempt, 30))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(min(2 ** attempt, 30))
    raise RuntimeError("Demasiados fallos en " + path)


# --------------------------------------------------------------------------
# 1. Identificar los proveedores "Filmin" en España
# --------------------------------------------------------------------------
def find_provider_ids():
    ids, names = set(), set()
    for kind in ("movie", "tv"):
        data = get(f"/watch/providers/{kind}", watch_region=SOURCE, language="es-ES")
        for p in data.get("results", []):
            if MATCH in p["provider_name"].lower():
                ids.add(str(p["provider_id"]))
                names.add(p["provider_name"])
    if not ids:
        sys.exit(f"No encontré ningún proveedor que contenga '{MATCH}' en {SOURCE}.")
    log(f"Proveedores de origen en {SOURCE}: {', '.join(sorted(names))} → ids {sorted(ids)}")
    return sorted(ids)


# --------------------------------------------------------------------------
# 2. Listar todo el catálogo con /discover (partiendo por fechas si pasa de 10 000)
# --------------------------------------------------------------------------
def discover_all(kind, provider_ids, limit=None):
    date_field = "primary_release_date" if kind == "movie" else "first_air_date"
    base = {
        "watch_region": SOURCE,
        "with_watch_providers": "|".join(provider_ids),
        "with_watch_monetization_types": "flatrate|free|ads",
        "sort_by": "popularity.desc",
        "include_adult": "false",
        "language": LANG,
    }
    found = {}  # id -> popularity

    def pages(extra, total_pages):
        todo = range(2, min(total_pages, MAX_PAGES) + 1)
        with ThreadPoolExecutor(WORKERS) as ex:
            futs = [ex.submit(get, f"/discover/{kind}", page=p, **base, **extra) for p in todo]
            for f in as_completed(futs):
                for r in (f.result() or {}).get("results", []):
                    found[r["id"]] = r.get("popularity", 0)

    def fetch_range(gte, lte):
        extra = {f"{date_field}.gte": gte.isoformat(), f"{date_field}.lte": lte.isoformat()}
        first = get(f"/discover/{kind}", page=1, **base, **extra) or {}
        tp = first.get("total_pages", 0)
        for r in first.get("results", []):
            found[r["id"]] = r.get("popularity", 0)
        if tp > MAX_PAGES and (lte - gte).days > 1:
            mid = gte + (lte - gte) / 2
            fetch_range(gte, mid)
            fetch_range(mid + dt.timedelta(days=1), lte)
        elif tp > 1:
            pages(extra, tp)

    first = get(f"/discover/{kind}", page=1, **base) or {}
    total = first.get("total_results", 0)
    log(f"  {kind}: {total} títulos según TMDB")
    for r in first.get("results", []):
        found[r["id"]] = r.get("popularity", 0)
    if limit:
        return dict(list(found.items())[:limit])
    if first.get("total_pages", 0) <= MAX_PAGES:
        pages({}, first.get("total_pages", 0))
    else:
        fetch_range(dt.date(1874, 1, 1), dt.date.today() + dt.timedelta(days=730))
    return found


# --------------------------------------------------------------------------
# 3. Ficha + disponibilidad por título
# --------------------------------------------------------------------------
def translation(tr, lang, region):
    for t in (tr or {}).get("translations", []):
        if t.get("iso_639_1") == lang and t.get("iso_3166_1") == region:
            return t.get("data") or {}
    return {}


def provider_ids(block, providers_meta):
    out = []
    for p in block or []:
        pid = str(p["provider_id"])
        providers_meta.setdefault(pid, {"n": p["provider_name"], "l": p.get("logo_path")})
        out.append(pid)
    return out


def fetch_title(kind, tmdb_id, providers_meta):
    append = "watch/providers,translations,external_ids," + ("credits" if kind == "movie" else "")
    d = get(f"/{kind}/{tmdb_id}", language=LANG, append_to_response=append.rstrip(","))
    if not d:
        return None
    wp = (d.get("watch/providers") or {}).get("results", {})
    tr = d.get("translations")
    es, mx = translation(tr, "es", "ES"), translation(tr, "es", "MX")

    title_key = "title" if kind == "movie" else "name"
    title_mx = mx.get(title_key) or d.get(title_key) or ""
    title_es = es.get(title_key) or title_mx
    latin = lambda x: bool(x) and any(ch.isalpha() and ch.isascii() or "\u00c0" <= ch <= "\u00ff" for ch in x)
    if not latin(title_mx):  # sin traducción mexicana TMDB devuelve el original (p. ej. en chino)
        title_mx = title_es if latin(title_es) else (d.get("original_title") or d.get("original_name") or title_mx)
    overview = mx.get("overview") or es.get("overview") or d.get("overview") or ""

    if kind == "movie":
        crew = (d.get("credits") or {}).get("crew", [])
        people = [c["name"] for c in crew if c.get("job") == "Director"]
        date = d.get("release_date") or ""
        countries = [c["iso_3166_1"] for c in d.get("production_countries", [])]
        runtime = d.get("runtime") or 0
    else:
        people = [c["name"] for c in d.get("created_by", [])]
        date = d.get("first_air_date") or ""
        countries = d.get("origin_country", [])
        runtime = d.get("number_of_seasons") or 0

    src = wp.get(SOURCE, {})
    tgt = wp.get(TARGET, {})
    item = {
        "k": ("m" if kind == "movie" else "t") + str(tmdb_id),
        "t": title_mx,
        "y": int(date[:4]) if date[:4].isdigit() else None,
        "g": [g["id"] for g in d.get("genres", [])],
        "c": countries,
        "l": d.get("original_language"),
        "d": people[:3],
        "r": runtime,
        "p": d.get("poster_path"),
        "b": d.get("backdrop_path"),
        "v": round(d.get("vote_average") or 0, 1),
        "n": d.get("vote_count") or 0,
        "pop": round(d.get("popularity") or 0, 2),
        "imdb": (d.get("external_ids") or {}).get("imdb_id"),
        # disponibilidad en el país de origen (Filmin ES)
        "src": provider_ids(src.get("flatrate", []) + src.get("free", []) + src.get("ads", []), providers_meta),
        # disponibilidad en México
        "mx": {},
    }
    if title_es and title_es != title_mx:
        item["te"] = title_es
    ot = d.get("original_title") or d.get("original_name")
    if ot and ot not in (title_mx, title_es):
        item["o"] = ot
    for kind_mx, key in (("flatrate", "s"), ("free", "f"), ("ads", "a"), ("rent", "r"), ("buy", "b")):
        ids = provider_ids(tgt.get(kind_mx), providers_meta)
        if ids:
            item["mx"][key] = ids
    return item, overview


# --------------------------------------------------------------------------
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, help="sólo N títulos por tipo (para probar)")
    args = ap.parse_args()
    if not KEY:
        sys.exit("Falta la variable de entorno TMDB_API_KEY.")
    os.makedirs(DATA, exist_ok=True)

    # fechas de alta de la versión anterior, para la sección "Novedades"
    prev_first_seen = {}
    prev_path = os.path.join(DATA, "catalog.json")
    if os.path.exists(prev_path):
        try:
            with open(prev_path, encoding="utf-8") as f:
                for it in json.load(f).get("items", []):
                    prev_first_seen[it["k"]] = it.get("fs")
        except Exception:
            pass
    first_run = not prev_first_seen
    today = dt.date.today().isoformat()

    pids = find_provider_ids()
    providers_meta = {}
    items, synopses = [], {}

    genres = {}
    for kind in ("movie", "tv"):
        for g in (get(f"/genre/{kind}/list", language=LANG) or {}).get("genres", []):
            genres[str(g["id"])] = g["name"]

    for kind in ("movie", "tv"):
        ids = discover_all(kind, pids, args.limit)
        log(f"  {kind}: descargando {len(ids)} fichas…")
        done = 0
        with ThreadPoolExecutor(WORKERS) as ex:
            futs = {ex.submit(fetch_title, kind, i, providers_meta): i for i in ids}
            for f in as_completed(futs):
                done += 1
                if done % 500 == 0:
                    log(f"    {done}/{len(ids)}")
                try:
                    res = f.result()
                except Exception as e:  # un título roto no tumba todo
                    log(f"    error en {kind} {futs[f]}: {e}")
                    continue
                if not res:
                    continue
                item, overview = res
                item["fs"] = prev_first_seen.get(item["k"]) or ("" if first_run else today)
                items.append(item)
                if overview:
                    synopses[item["k"]] = overview

    items.sort(key=lambda x: -x["pop"])
    used = {p for it in items for p in it["src"]} | {
        p for it in items for v in it["mx"].values() for p in v
    }
    catalog = {
        "generated": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "source_region": SOURCE,
        "target_region": TARGET,
        "source_providers": pids,
        "providers": {k: v for k, v in providers_meta.items() if k in used},
        "genres": genres,
        "items": items,
    }
    with open(os.path.join(DATA, "catalog.json"), "w", encoding="utf-8") as f:
        json.dump(catalog, f, ensure_ascii=False, separators=(",", ":"))
    with open(os.path.join(DATA, "synopses.json"), "w", encoding="utf-8") as f:
        json.dump(synopses, f, ensure_ascii=False, separators=(",", ":"))

    in_mx = sum(1 for it in items if it["mx"])
    log(f"Listo: {len(items)} títulos, {in_mx} con alguna opción en {TARGET}.")


if __name__ == "__main__":
    main()
