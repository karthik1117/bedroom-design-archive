"""Build a portable gallery from the saved bedroom project files."""
import argparse
import csv
import hashlib
import io
import json
import os
import re
import zipfile
import zlib
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import urlparse

from PIL import Image, ImageOps
from catalogue import build_cards, public, source_coverage, summary

parser = argparse.ArgumentParser()
parser.add_argument("--sources", type=Path, default=Path(__file__).resolve().parents[2])
parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parents[1])
args = parser.parse_args()
output = args.output.resolve()
home = args.sources.resolve()
studio = home / "Bedroom_Design_Studio_V2"
root_info = {
    "Bedroom_Design_Studio_V2": "Studio V2",
    "Bedroom_Studio_Kit": "Wardrobe toolkit",
    "bedroom-kit": "November bedroom kit",
    "_ARCHIVE_bedroom_old_wrong_layout_14Nov": "14 Nov · earlier layout",
    "_ARCHIVE_bedroom_superseded_14Nov_B": "14 Nov · superseded layout B",
}
image_types = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".heic", ".tif", ".tiff", ".bmp"}
file_types = image_types | {".mp4", ".mov", ".m4v", ".webm", ".pdf", ".svg"}
asset_dir = output / "media"
(asset_dir / "thumb").mkdir(parents=True, exist_ok=True)
assets = {}
records = []
by_relative = {}
by_basename = defaultdict(list)
by_crc = {}
archives = []
review_index = {}
reference_catalogs = []


def load_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return {}


queues = {}
for name in ("GENERATION_QUEUE.json", "phase2/GENERATION_QUEUE.json"):
    for row in load_json(studio / name).get("jobs", []):
        identifier = row.get("job_id", row.get("id"))
        queues[identifier] = row

r1_themes = {t["id"]: t["name"] for t in load_json(studio / "THEME_LIBRARY.json").get("themes", [])}
r2_themes = {t["id"]: t for t in load_json(studio / "phase2/THEME_LIBRARY_PHASE2_R2.json").get("themes", [])}
for prefix in (studio, studio / "phase2"):
    for path in (prefix / "reviews").glob("*-attempt-*.json"):
        row = load_json(path)
        if row.get("job_id") and row.get("attempt") is not None:
            review_index[(row["job_id"], int(row["attempt"]))] = row

room_views = {
    "A": "Desk and window seat", "R": "TV wall", "B": "Closed wardrobe", "L": "Bed wall",
    "H": "Whole room · day", "N": "Whole room · night", "W": "Designer’s cut",
    "OPEN": "Open wardrobe", "CLOSED": "Closed wardrobe", "LOFT": "Loft",
    "DESK": "Desk and window seat", "TV": "TV wall", "BED": "Bed wall", "JUNCTION": "Loft junction",
    "PULL": "Hardware", "MIRROR": "Mirror", "DAY": "Whole room · day", "NIGHT": "Whole room · night",
}


def browse_dirs(root):
    for directory, subdirs, files in os.walk(root):
        subdirs[:] = sorted(d for d in subdirs if not d.startswith(".") and d not in {"node_modules", "__pycache__"})
        for fn in sorted(files):
            path = Path(directory) / fn
            if not fn.startswith(".") and not path.is_symlink():
                yield path


def asset_for(payload, suffix):
    digest = hashlib.sha256(payload).hexdigest()
    if digest not in assets:
        mime = "image" if suffix in image_types | {".svg"} else ("video" if suffix != ".pdf" else "document")
        ext = ".webp" if suffix in image_types else suffix
        web_path = f"media/{digest[:24]}{ext}"
        thumb = f"media/thumb/{digest[:24]}.webp" if ext == ".webp" else None
        assets[digest] = {"url": web_path, "thumb": thumb, "media": mime, "sha256": digest, "bytes": len(payload)}
    return digest, assets[digest]


def convert(digest, asset, payload, suffix):
    dest = output / asset["url"]
    preview = output / asset["thumb"] if asset["thumb"] else None
    if preview:
        with Image.open(io.BytesIO(payload)) as source:
            orientation = source.getexif().get(274, 1)
            native_size = source.size[::-1] if orientation in (5, 6, 7, 8) else source.size
            needs_full = True
            if dest.exists():
                with Image.open(dest) as cached:
                    needs_full = cached.size != native_size or bool(cached.getexif() or cached.info.get("xmp"))
            if needs_full or not preview.exists():
                image = ImageOps.exif_transpose(source)
                image = image.convert("RGBA" if "A" in image.getbands() else "RGB")
                image.info.clear()
                if needs_full:
                    staged = dest.with_suffix(".partial")
                    # The slowest encoder setting gives about a quarter less weight at the same quality.
                    image.save(staged, "WEBP", quality=75, method=6)
                    staged.replace(dest)
                if not preview.exists():
                    image.thumbnail((440, 380), Image.Resampling.LANCZOS)
                    image.save(preview, "WEBP", quality=67, method=1)
    elif not dest.exists():
        dest.write_bytes(payload)
    return digest


def brief(path):
    return path.stem.replace("_", " ").replace(" - ", " · ")


def rel_safe(value):
    if not isinstance(value, str):
        return None
    p = Path(value)
    if not p.is_absolute():
        return value
    try:
        return p.relative_to(home).as_posix()
    except ValueError:
        return p.name


def phase2_group(parts, row):
    stage = parts[2] if len(parts) > 2 else ""
    if parts[1] in {"bases", "refs", "confirm"}:
        return "Reference material", "Phase 2 · site and styling", stage
    if parts[1] == "research":
        topic = {"r4_ambition": "Round 4 · Pinterest and design research", "tv_wall": "TV wall", "window_desk": "Desk and window seat", "bed_lounge": "Bed and seating", "materials": "Materials and hardware", "pinterest": "Pinterest research"}.get(stage, stage)
        return "Research references", "Phase 2 · research", topic
    if parts[1] in {"theme_cards", "theme_cards_r2", "options_r3", "drawings", "jobs"}:
        group = {"theme_cards": "Round 1 · theme cards", "theme_cards_r2": "Round 2 · 35 theme cards", "options_r3": "Round 3 · layout options", "drawings": "Technical drawings", "jobs": "Perspective guides"}
        return "Design boards", "Phase 2 · design development", group[parts[1]]
    if parts[1] == "renders" and stage.endswith("_matrix"):
        return "Design boards", "Phase 2 · colour studies", "Colour charts"
    if parts[1] == "renders" and stage == "contact_sheets":
        return "Design boards", "Phase 2 · reviews", "Contact sheets"
    job = row.get("job", "")
    later = re.match(r"R(\d+)-", job)
    if later and int(later[1]) >= 6:
        return "Generated designs", f"Phase 2 · round {later[1]}", row.get("theme") or job
    if job.startswith("R5-"):
        return "Generated designs", "Phase 2 · TV-led refinement", row.get("theme") or "Round 5 studies"
    if job.startswith("R2-"):
        return "Generated designs", "Phase 2 · round 2 and later", row.get("theme") or "Whole-room themes"
    return "Generated designs", "Phase 2 · round 1 and pilots", row.get("theme") or stage


def classify(root, parts, row):
    if root == "Bedroom_Design_Studio_V2":
        if parts[0] == "phase2" and len(parts) > 2:
            return phase2_group(parts, row)
        if parts[0] == "renders":
            return "Generated designs", "Studio V2 · 120-design catalogue" if row.get("track") == "catalogue" else "Studio V2 · whole room", row.get("theme") or row.get("family") or "Studio render archive"
        if parts[0] in {"reference_material", "survey"}:
            topic = parts[1] if len(parts) > 2 else "Room survey"
            return "Reference material", "Studio V2 · visual references", topic.replace("_", " ")
        if parts[0] == "research_notes":
            return "Research references", "Studio V2 · research", "Materials and form"
        return "Design boards", "Studio V2 · technical", "Drawings and guides"
    if root == "Bedroom_Studio_Kit":
        if "catalogue" in parts:
            return "Catalogue artwork", "Wardrobe toolkit · artwork catalogues", "Original catalogue" if "original" in parts else "Flat colour studies" if "mockup" in "/".join(parts) else parts[-2].replace("_", " ")
        if "site" in "/".join(parts) or "assets" in parts:
            return "Reference material", "Wardrobe toolkit · source assets", parts[-2].replace("_", " ")
        return "Design boards", "Wardrobe toolkit · drawings and notes", parts[-2].replace("_", " ")
    if root == "bedroom-kit":
        if parts[0] == "outputs":
            return ("Films" if row["media"] == "video" else "Generated designs"), "November bedroom kit", row.get("theme") or (parts[1].replace("_", " ") if len(parts) > 2 else "Design studies")
        if parts[0] in {"inputs", "reference_only", "refs_style", "research"}:
            return "Reference material", "November bedroom kit · references", parts[-2].replace("_", " ")
        return "Design boards", "November bedroom kit · drawings and models", parts[-2].replace("_", " ")
    return ("Films" if row["media"] == "video" else "Generated designs"), root_info.get(root, root), parts[-2].replace("_", " ") if len(parts) > 1 else "Early models"


def add(path, payload, source, pool, pending, *, root=None, parts=None, archive=False):
    suffix = path.suffix.lower()
    is_existing = hashlib.sha256(payload).hexdigest() in assets
    digest, asset = asset_for(payload, suffix)
    length_crc = (len(payload), zlib.crc32(payload))
    if not is_existing:
        pending.append(pool.submit(convert, digest, asset, payload, suffix))
    if len(pending) >= 24:
        pending.pop(0).result()
    row = dict(asset)
    row.update(title=brief(path), source=source, status="Unreviewed", refs=[])
    recognized = (
        root == "Bedroom_Design_Studio_V2" and parts and
        ((parts[0] == "renders") or (parts[:2] == ("phase2", "renders")))
    )
    if recognized and not archive:
        sidecar = load_json(path.with_suffix(".json"))
        job = sidecar.get("job_id")
        attempt = sidecar.get("attempt")
        if "candidates" in parts:
            job = parts[parts.index("candidates") + 1]
        if not job and "accepted" in parts:
            match = re.match(r"(.+?)_(?:attempt|accepted)(\d+)$", path.stem)
            job = match[1] if match else path.stem
            if match:
                attempt = int(match[2])
        match = re.match(r"attempt[-_](\d+)", path.stem)
        if match and attempt is None:
            attempt = int(match[1])
        job_data = queues.get(job, {})
        if job:
            row.update(job=job, track=job_data.get("track"), family=job_data.get("group"))
            code = re.match(r"(?:(?:R2|R5|P2)-)?(T\d\d|BD\d\d)(?:-|$)", job)
            if code:
                theme = code[1]
                row["theme"] = f"{theme} · {r2_themes[theme]['name']}" if theme in r2_themes else f"{theme} · {r1_themes.get(theme,theme)}"
                if theme in r2_themes and job.startswith("R2-"):
                    row["wave"] = f"Wave {r2_themes[theme].get('render_wave', '?')}"
                view = job.split("-")[-2] if len(job.split("-")[-1]) == 1 and job.split("-")[-1].islower() else job.split("-")[-1]
                row["title"] = f"{row['theme']} · {room_views.get(view, job_data.get('view', view))}"
            elif job_data.get("title"):
                row["title"] = f"{job} · {job_data['title']}"
                row["theme"] = job_data.get("group")
            else:
                row["title"] = job
            if job.startswith("R5-"):
                row["theme"] = sidecar.get("theme") or row.get("theme")
                row["title"] = sidecar.get("purpose") or row["title"]
                row["revision"] = "Round 5"
        if attempt is not None:
            row["attempt"] = int(attempt)
        independent = review_index.get((job, int(attempt))) if attempt is not None else None
        verdict = (independent or {}).get("verdict", (independent or {}).get("overall_status"))
        check = (independent or {}).get("defects", [])
        if isinstance(check, list):
            row["review"] = [str(s)[:270] for s in check[:5]]
        if verdict:
            state = str(verdict).upper()
            row["status"] = {"ACCEPT": "Passed visual review", "ACCEPTED": "Passed visual review", "REJECT": "Rejected", "REJECTED": "Rejected", "CONDITIONAL": "Conditional", "PASS": "Passed visual review", "FAIL": "Rejected"}.get(state, str(verdict))
        if "accepted" in parts:
            row["status"] = "Accepted archive copy"
        if "withdrawn" in parts:
            row["status"] = "Withdrawn"
        if "rejected_kept_for_reference" in parts:
            row["status"] = "Rejected"
        p = sidecar.get("prompt_file", sidecar.get("prompt_path"))
        check = sidecar.get("self_check") or {}
        faults = sidecar.get("faults") or (check.get("faults") if isinstance(check, dict) else None)
        if faults:
            row["attemptFaults"] = faults
        rev = re.search(r"rev(\d+)", str(p))
        if rev:
            row["revision"] = f"Prompt revision {rev[1]}"
        if sidecar.get("repair_of"):
            row["repair"] = str(sidecar["repair_of"])
        refs = [sidecar.get("base_image") or job_data.get("base_image") or job_data.get("geometry_input"), *list(sidecar.get("reference_images") or job_data.get("reference_images") or [])]
        if job_data.get("art_input"):
            refs.append(job_data["art_input"])
        inp = sidecar.get("inputs")
        if isinstance(inp, dict):
            refs.extend(x for x in inp.values() if isinstance(x, str))
        elif isinstance(inp, list):
            refs.extend(x if isinstance(x, str) else x.get("path") for x in inp if isinstance(x, (str, dict)))
        row["refs"] = list(dict.fromkeys(rel_safe(v) for v in refs if isinstance(v, str)))
        row["detail"] = str(sidecar.get("view") or sidecar.get("purpose") or job_data.get("purpose") or job_data.get("view") or "")[:260]
    if archive:
        row.update(section="Generated designs" if "render" in source.lower() else "Design boards", round="ZIP archives · additional saved files", group=path.parent.name)
    else:
        row["section"], row["round"], row["group"] = classify(root, parts, row)
        if root.startswith("_ARCHIVE"):
            row["status"] = "Superseded"
        elif "approved" in parts and row["status"] == "Unreviewed":
            row["status"] = "Previously approved"
        elif "rejected" in parts or "not_passed" in parts:
            row["status"] = "Rejected"
    records.append(row)
    by_crc.setdefault(length_crc, row)
    by_relative[source] = row
    by_basename[path.name].append(row)
    return row


def abs_source(path):
    if path.is_relative_to(home):
        return path.relative_to(home).as_posix()
    raise ValueError("Source outside project roots")


def source_url(value):
    parsed = urlparse(value or "")
    return value if parsed.scheme in {"https", "http"} and parsed.netloc else ""


def cite_record(row, catalog):
    url = source_url(row.get("source_url") or row.get("url") or row.get("link"))
    visual_url = source_url(row.get("visual_url"))
    if not url and not visual_url:
        return None
    source = row.get("source") or row.get("creator") or ""
    group = row.get("discipline") or row.get("zone") or row.get("type") or (row.get("file", "").split("_")[0]) or "Inspiration"
    visual_name = row.get("local_image") or row.get("file") or ""
    attached = None
    if visual_name:
        candidates = by_basename.get(Path(visual_name).name, [])
        attached = next((x for x in candidates if str(catalog.parent.relative_to(home)) in x["source"]), None)
        attached = attached or (candidates[0] if len(candidates) == 1 else None)
    record = {
        "title": row.get("title") or row.get("site_caption") or row.get("query_or_page") or source or urlparse(url or visual_url).netloc,
        "url": url or visual_url, "visual_url": visual_url, "credit": source,
        "inspection": row.get("inspection") or row.get("access_status") or row.get("status") or "",
        "note": row.get("visual_observation") or row.get("lesson") or row.get("motif") or "",
        "section": "Research sources", "round": f"{root_info[catalog.relative_to(home).parts[0]]} · research sources",
        "group": group, "source": abs_source(catalog), "media": "link", "status": "Source",
    }
    if attached:
        record.update(thumb=attached.get("thumb"), preview=attached["url"], attachment=attached["source"])
        attached.setdefault("links", [])
        if record["url"] not in attached["links"]:
            attached["links"].append(record["url"])
    return record


def write_js(name, data):
    (output / name).write_text("window.ARCHIVE = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/") + ";\n", encoding="utf-8")


with ThreadPoolExecutor(max_workers=7) as pool:
    pending = []
    zip_paths = []
    for root in root_info:
        for path in browse_dirs(home / root):
            ext = path.suffix.lower()
            parts = path.relative_to(home / root).parts
            if ext == ".zip":
                zip_paths.append(path)
            if ext == ".csv" and ("research" in parts or path.name == "RESEARCH_CATALOGUE.csv"):
                reference_catalogs.append(path)
            if ext not in file_types:
                continue
            add(path, path.read_bytes(), abs_source(path), pool, pending, root=root, parts=parts)
        print(f"Indexed {root}: {len(records)} visual entries so far", flush=True)
    for path in zip_paths:
        with zipfile.ZipFile(path) as z:
            members = {}
            for entry in z.infolist():
                suffix = Path(entry.filename).suffix.lower()
                if entry.is_dir() or suffix not in file_types:
                    continue
                item = by_crc.get((entry.file_size, entry.CRC))
                if item is None:
                    item = add(Path(entry.filename), z.read(entry), f"{abs_source(path)}!/{entry.filename}", pool, pending, root=path.relative_to(home).parts[0], archive=True)
                members[entry.filename] = item["url"]
            if members:
                archives.append({"name": path.name, "source": abs_source(path), "members": members})
    for submitted in pending:
        submitted.result()

link_records = []
for catalog in reference_catalogs:
    with catalog.open(encoding="utf-8-sig", errors="replace", newline="") as f:
        try:
            for row in csv.DictReader(f):
                item = cite_record(row, catalog)
                if item:
                    link_records.append(item)
        except csv.Error as error:
            raise RuntimeError(f"{abs_source(catalog)}: {error}") from error

# References also appear in prose syntheses and in the latest material checks.
catalogued = {r["url"] for r in link_records} | {r["visual_url"] for r in link_records}
notes_dirs = [
    studio / "phase2/research", studio / "research_notes",
    home / "Bedroom_Studio_Kit/research", home / "bedroom-kit/research",
]
notes_paths = [p for directory in notes_dirs for p in directory.rglob("*.md")]
notes_paths.extend((studio / "phase2/renders/candidates").rglob("resume_review_*.json"))
for note_path in sorted(notes_paths):
    short_path = note_path.relative_to(home)
    contents = note_path.read_text(encoding="utf-8", errors="replace")
    heading = next((line.lstrip("# ").strip() for line in contents.splitlines() if line.startswith("# ")), brief(note_path))
    topic = short_path.parts[-2].replace("_", " ")
    if note_path.suffix == ".json":
        topic = "Sit-stand desk and monitor arms"
    for candidate in re.findall(r'https?://[^<>"\s\]\)]+', contents):
        href = source_url(candidate.rstrip('.,;'))
        host = urlparse(href).hostname
        if not host or "." not in host or href in catalogued:
            continue
        catalogued.add(href)
        link_records.append({
            "title": host + " · " + heading,
            "url": href, "credit": host, "section": "Research sources",
            "round": f"{root_info[short_path.parts[0]]} · research notes",
            "group": topic, "source": short_path.as_posix(), "media": "link",
            "status": "Source",
        })


for record in records:
    refs = []
    for raw in record["refs"]:
        item = by_relative.get(raw)
        if item is None:
            options = by_basename.get(Path(raw).name, [])
            item = options[0] if options else None
        refs.append({"label": raw, "url": item["url"] if item else None})
    record["refs"] = refs
    for key in ("bytes", "sha256"):
        del record[key]

items = records + link_records
cards = build_cards(items, studio)
catalogue = {
    "records": items,
    "archives": archives,
    "cards": cards,
    "counts": {key: summary(cards, items, field) for key, field in (("total",None),("round","tab"),("area","area"))},
    "coverage": source_coverage(home, root_info, by_relative, image_types | {".svg"}),
    "stats": {"visualEntries": len(records), "uniqueMedia": len(assets), "referenceEntries": len(link_records), "zipCount": len(archives)},
}
assert all((output / x["url"]).is_file() for x in assets.values())
assert all(not x["thumb"] or (output / x["thumb"]).is_file() for x in assets.values())
assert all(ref["url"] is None or (output / ref["url"]).is_file() for rec in records for ref in rec["refs"])
assert all((output / url).is_file() for a in archives for url in a["members"].values())
catalogue = public(catalogue)
write_js("archive-data.js", catalogue)
(output / "inventory.json").write_text(json.dumps(catalogue,ensure_ascii=False,indent=2) + "\n")
print(json.dumps(catalogue["stats"]), flush=True)

# Only remove generated, content-addressed exports absent from this publication.
used = {name for asset in assets.values() for name in (asset["url"], asset["thumb"]) if name}
for p in asset_dir.rglob("*"):
    if p.is_file() and re.fullmatch(r"[0-9a-f]{24}\.\w+",p.name) and p.relative_to(output).as_posix() not in used:
        p.unlink()

# Version the data URL in both entry points so a shared link picks up new rounds.
version = hashlib.sha256((output/"archive-data.js").read_bytes()).hexdigest()[:12]
for name in ("index.html", "collections.html"):
    page = output/name
    if page.is_file():
        page.write_text(re.sub(r'archive-data\.js(?:\?v=[\w-]+)?', "archive-data.js?v="+version, page.read_text()))
