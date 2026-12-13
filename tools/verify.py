"""Verify public assets, coverage, review joins and future-round discovery."""
import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path
from PIL import Image
from catalogue import EMAIL, UUID, PUBLIC_DOCUMENT_ID, summary
from package_gallery import gallery_members


def verify(site):
    data=json.loads((site/"inventory.json").read_text())
    cards,records=data["cards"],data["records"]
    pages,assets=gallery_members(site)
    actual={p.relative_to(site).as_posix() for p in (site/"media").rglob("*") if p.is_file() and not p.name.startswith(".")}
    assert actual==set(assets), "Media directory differs from the inventory"
    assert sorted(i for c in cards for i in c["members"])==list(range(len(records)))
    for c in cards:
        assert c["hero"] in c["members"]
        for i in c["members"]:
            a=records[i].get("assessment",{})
            if "score" in a:
                assert a["score"]==round(a["mark"]/a["maximum"]*100,1)
    assert summary(cards,records,None)==data["counts"]["total"]
    indexed_sources={r["source"] for r in records if r["media"]=="image" and "!/" not in r["source"]}
    assert len(indexed_sources)==sum(data["coverage"]["included"].values())
    total=0
    for name in list(pages)+assets:
        p=site/name
        size=p.stat().st_size
        assert 0<size<100_000_000, name
        total+=size
        if p.suffix==".webp":
            with Image.open(p) as image:
                assert not image.getexif() and not image.info.get("xmp"), name
                image.verify()
        elif p.suffix in {".html",".js",".md",".json",".svg"}:
            text=p.read_text()
            text=PUBLIC_DOCUMENT_ID.sub("public manufacturer document",text)
            for pattern in (EMAIL,UUID,re.compile(r"/(?:Users|home)/[^/\s]+/|(?:~|/)\.(?:codex|t3)/|AGENT_WORK_LOG|OPERATOR_")):
                assert not pattern.search(text), f"Private text in {name}"
    assert total<1_000_000_000, "Move or further optimize media before publishing"
    print(f"Verified {len(cards):,} cards, {len(assets):,} media files and thumbnails, {total:,} gallery bytes.")
    print(json.dumps(data["counts"]["total"]))
    print(json.dumps(data["coverage"]))


def fixture():
    with tempfile.TemporaryDirectory() as tmp:
        tmp=Path(tmp)
        studio=tmp/"sources/Bedroom_Design_Studio_V2"
        f=studio/"phase2/renders/candidates/R13-TV-TEST"
        f.mkdir(parents=True)
        for i in range(1,4):
            image=Image.new("RGB",(16,12),(i,0,0))
            exif=Image.Exif()
            exif[315]="Private photographer"
            image.save(f/f"attempt_{i:02}.png",exif=exif)
        meta=dict(round=13,area="tv_wall",name="Fixture",theme="Quiet olive",colours=["Olive"],structure="Ledge",
                  plain_or_mixed="plain",best={"day":"attempt_02.png"},summary="Test concept")
        (f/"meta.json").write_text(json.dumps(meta))
        reviews=studio/"phase2/reviews"
        reviews.mkdir()
        (reviews/"R13-TV-TEST-attempt-01.json").write_text(json.dumps(dict(total_100=76,verdict="REPAIR",faults=["Test fault"])))
        site=tmp/"site"
        subprocess.run([sys.executable,str(Path(__file__).with_name("build.py")),"--sources",str(tmp/"sources"),"--output",str(site)],check=True,stdout=subprocess.DEVNULL)
        d=json.loads((site/"inventory.json").read_text())
        c,=d["cards"]
        assert (c["tab"],c["area"],c["title"],c["theme"],c["finish"],c["structure"],c["summary"])==("Round 13","Television wall","Fixture","Quiet olive","Plain","Ledge","Test concept")
        assert c["assessment"]["score"]==76 and c["colours"]==["Olive"] and len(c["members"])==3
        assert d["records"][c["hero"]]["source"].endswith("attempt_02.png")
        best=d["records"][c["hero"]]
        assert "assessment" not in best and not Image.open(site/best["url"]).getexif()
        print("Temporary Round 13 fixture passed.")


if __name__=="__main__":
    verify(Path(__file__).resolve().parents[1])
    fixture()
