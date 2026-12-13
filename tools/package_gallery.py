"""Export the complete gallery as a self-contained ZIP and validate its media."""

import argparse
import json
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile


def gallery_members(gallery):
    inventory = json.loads((gallery / "inventory.json").read_text(encoding="utf-8"))
    pages = ("index.html", "collections.html", "collections.js", "gallery.css", "gallery.js", "archive-data.js", "inventory.json", "README.md")
    assets = set()
    for record in inventory["records"]:
        if record["media"] not in {"link","note"}:
            assets.add(record["url"])
        assets.update(record[key] for key in ("thumb", "preview") if record.get(key))
        assets.update(ref["url"] for ref in record.get("refs", []) if ref.get("url"))
    for source in inventory["archives"]:
        assets.update(source["members"].values())
    for asset in assets:
        path = Path(asset)
        if path.is_absolute() or ".." in path.parts or path.parts[:1] != ("media",):
            raise ValueError(f"Unexpected media path {asset}")
    return pages, sorted(assets)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    gallery = Path(__file__).resolve().parents[1]
    pages, assets = gallery_members(gallery)
    destination = args.destination.resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=destination.parent, prefix="gallery-") as temporary:
        staged = Path(temporary) / destination.name
        with ZipFile(staged, "w") as archive:
            for page in pages:
                archive.write(gallery / page, page, compress_type=ZIP_DEFLATED)
            for asset in assets:
                archive.write(gallery / asset, asset, compress_type=ZIP_STORED)
        with ZipFile(staged) as archive:
            expected = set(pages) | set(assets)
            if set(archive.namelist()) != expected:
                raise ValueError("ZIP membership differs from the gallery inventory.")
            error = archive.testzip()
            if error:
                raise ValueError(f"ZIP integrity check failed for {error}.")
        staged.replace(destination)
    print(f"{destination} — {len(assets):,} media files, {destination.stat().st_size:,} bytes")


if __name__ == "__main__":
    main()
