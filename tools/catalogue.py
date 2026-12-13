"""Build the public concept index from project media and independent reviews."""
import csv
import hashlib
import json
import os
from urllib.parse import unquote
import re
from collections import Counter, defaultdict
from pathlib import Path

ATTEMPT = re.compile(r"attempt[-_ ]*0*(\d+)", re.I)
UUID = re.compile(r"\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b", re.I)
PUBLIC_DOCUMENT_ID = re.compile(r"https://(?:www\.egger\.com/get_download/|media\.cdn\.festool\.io/productmedia/Images/attachment/)" + UUID.pattern, re.I)
EMAIL = re.compile(r"[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}")
ACCOUNT = [v for v in re.split(r"\W+", Path.home().name) if len(v) > 2]
COLOURS = "olive ivory walnut sage clay oak teak ash linen brass cream taupe bronze blue grey greige charcoal black white sand ochre coral terracotta green graphite peach beige".split()
AREA = {"wardrobe": "Wardrobe", "tv_wall": "Television wall", "desk_window": "Desk and window seat",
        "bed_wall": "Bed wall", "whole_room": "Whole room", "loft": "Loft and ceiling",
        "paint": "Paint and colour", "base": "References and site photos", "research": "Research"}


def read(path):
    return json.loads(path.read_text()) if path.is_file() else {}


def public(value):
    if isinstance(value, dict):
        return {public(k): public(v) for k, v in value.items()}
    if isinstance(value, list):
        return [public(x) for x in value]
    if not isinstance(value, str):
        return value
    value = re.sub(r"/(?:Users|home)/[^/\s]+/(?:Desktop/Home/)?", "", value)
    value = re.sub(r"(?:~/?|[\w./-]*/)?\.(?:codex|t3)/[^\s,;)\"']+", "private source", value)
    if UUID.search(value):
        public_ids = {m.end() for m in PUBLIC_DOCUMENT_ID.finditer(value)}
        value = UUID.sub(lambda m: m[0] if m.end() in public_ids else "source-" + hashlib.sha256(m[0].encode()).hexdigest()[:10], value)
    for word in ACCOUNT:
        value = re.sub(r"(?i)(?<![a-z])" + re.escape(word) + r"(?![a-z0-9])", "owner", value)
    return EMAIL.sub("[contact removed]", value)


def source_coverage(home, roots, inventory, extensions):
    counts = Counter()
    excluded = Counter()
    for root in roots:
        for directory, _, files in os.walk(home / root):
            for name in files:
                p = Path(directory) / name
                ext = p.suffix.lower()
                if ext not in extensions | {".exr", ".hdr", ".icns", ".ico", ".jfif", ".psd", ".tga"}:
                    continue
                rel = p.relative_to(home)
                if str(rel) in inventory:
                    counts[root] += 1
                elif "node_modules" in rel.parts:
                    excluded["Node dependency graphics"] += 1
                elif ".venv" in rel.parts:
                    excluded["Python environment graphics"] += 1
                elif "Blender.app" in rel.parts:
                    excluded["Blender application resources (" + ext + ")"] += 1
                elif p.is_symlink():
                    excluded["Links to files kept outside the project"] += 1
                else:
                    raise ValueError(f"Unindexed source image: {rel}")
    return {"included": dict(counts), "excluded": dict(excluded)}


def strings(value):
    if isinstance(value, list):
        return [s for v in value for s in strings(v)]
    if isinstance(value, dict):
        return [f"{k.replace('_', ' ')}: {s}" for k,v in value.items() for s in strings(v)]
    return [str(value)] if value not in (None, "", False) else []


def number(value):
    if isinstance(value, int):
        return value
    m = ATTEMPT.search(str(value))
    return int(m[1]) if m else None


def review_order(path):
    later = re.fullmatch(r"(R15-.+?)(?:-repair(\d+))?", path.stem)
    if later:
        return (2, later[1], int(later[2] or 0))
    return ("recheck" in path.name, path.name, 0)


def reviews(studio):
    result = defaultdict(dict)
    for folder in (studio/"reviews", studio/"phase2/reviews"):
        for f in sorted(folder.glob("*.json"), key=review_order):
            data = read(f)
            if not isinstance(data, dict):
                continue

            def entry(job, row, attempt=None, score=None, maximum=100, scope=None, parent=None):
                if not job:
                    return
                ancestor = parent or {}
                verdict = next((row.get(k) or ancestor.get(k) for k in ("verdict", "disposition", "overall_status", "result") if row.get(k) or ancestor.get(k)), "")
                faults = [s for key in ("faults","extra_faults","design_faults","drawing_faults","defects","criticisms","blocking","site_drifts","three_weakest","gate_note","verdict_reason")
                          for s in strings(row.get(key) or ancestor.get(key))]
                if not faults:
                    for detail in row.values():
                        if isinstance(detail,dict) and detail.get("result") and detail.get("result")!="pass" and detail.get("evidence"):
                            faults.append(detail["evidence"])
                    for key in ("colour_balance", "board_vs_room", "verdict_reason"):
                        faults.extend(strings(row.get(key)))
                if isinstance(verdict, dict):
                    verdict = "; ".join(strings(verdict))
                result[job][attempt] = {"verdict": verdict or "Reviewed", "faults": faults,
                    "source": f.name, "scope": scope or ("Attempt" if attempt is not None else "Concept")}
                if type(score) in (float,int) and 0 <= score <= maximum:
                    result[job][attempt].update(mark=score, maximum=maximum, score=round(100*score/maximum, 1))

            def parse(job,row,images=None,forced=None):
                if not isinstance(row,dict):
                    return
                img=row.get("image") or row.get("candidate_image")
                if isinstance(img,str) and "/candidates/" in img:
                    job=img.split("/candidates/")[1].split("/")[0]
                a=forced if forced is not None else number(img) or number(row.get("attempt"))
                images=row.get("images_reviewed") or row.get("images") or images or []
                if isinstance(images,str):
                    images=[images]
                if isinstance(images,dict) and any(ATTEMPT.match(k) for k in images):
                    for k,v in images.items():
                        if isinstance(v,dict):
                            entry(job,v,number(k),v.get("total_as_drawn",v.get("total_100")),parent=row)
                    return
                if isinstance(images,dict):
                    images=list(images.values())
                images=[i for i in images if isinstance(i,str)]
                indexed=[(number(i),i) for i in images if number(i)]
                scores=row.get("total_100")
                if isinstance(scores,dict):
                    for key,value in scores.items():
                        if number(key):
                            entry(job,row,number(key),value)
                    return
                if any(k.startswith("total_100_") for k in row):
                    for n,label in indexed:
                        for view in ["day","evening","dusk","night"]:
                            if view in label.lower() and "total_100_"+view in row:
                                entry(job,row,n,row["total_100_"+view])
                    return
                maximum=100
                if scores is None and (row.get("total") is not None or row.get("total_score") is not None):
                    scores=row.get("total",row.get("total_score"))
                    maximum=60 if re.match("R[267]-",job or "") else 100
                if scores is None and (job or "").startswith("R2-"):
                    components=row.get("scores") or {}
                    if isinstance(components,dict) and set(components)==set("aesthetic originality coordination function durability buildability".split()) and all(type(v) in (int,float) and 0<=v<=10 for v in components.values()):
                        scores,maximum=sum(components.values()),60
                if a is None and len(indexed)==1:
                    a=indexed[0][0]
                if a is None and "evening_note" in row and indexed:
                    a=next((n for n,i in indexed if "(day)" in i),None)
                if (row.get("verdict") or row.get("disposition") or row.get("overall_status") or scores is not None):
                    entry(job,row,a,scores,maximum)
                    for n,_ in indexed:
                        if n!=a:
                            entry(job,row,n,scope="Reviewed with concept; no separate mark")
                    if row.get("total_uncapped_hero_only") is not None:
                        for n,i in indexed:
                            if "hero" in i.lower():
                                entry(job,row,n,row["total_uncapped_hero_only"],scope="Hero alone; set has a separate capped mark")

            if "-attempt-" in f.stem:
                job=f.stem.split("-attempt-")[0]
                parse(job,data,forced=number(f.stem))
                continue
            concepts=data.get("concepts",{})
            if isinstance(concepts,list):
                for row in concepts:
                    if isinstance(row,dict):
                        parse(row.get("id"),row)
                        dusk=row.get("dusk")
                        if isinstance(dusk,dict) and number(dusk.get("attempt")):
                            entry(row.get("id"),dusk,number(dusk.get("attempt")),dusk.get("total_100",dusk.get("score")),parent=row)
                        if str(row.get("id") or "").startswith("R15-"):
                            views=dict(row.get("views") or {})
                            views.update({k:row[k] for k in ("dusk_L2","day","wide_dusk","close_dusk_L1","close_dusk_L2") if isinstance(row.get(k),dict)})
                            for name,view in views.items():
                                if isinstance(view,dict) and number(view.get("attempt")):
                                    entry(row["id"],view,number(view.get("attempt")),view.get("total_100"),scope="View · "+name.replace("_"," "),parent=row)
                            entry(row["id"],row,None,row.get("total_100"),scope="Whole design, all views")
                concepts={}
            for key,row in {**data, **concepts, **data.get("themes",{})}.items():
                if re.fullmatch(r"R\d+-[\w-]+",key):
                    refs=data.get("images_reviewed",{})
                    room_attempt=None
                    if f.stem=="R7-PAL":
                        summary=f.with_name("R7-PAL-summary.md")
                        if summary.is_file() and "six `attempt_02.png` room images" in summary.read_text():
                            room_attempt=2
                    parse(key,row,refs.get(key) if isinstance(refs,dict) else None,forced=room_attempt)
            for row in data.get("designs",[]):
                if isinstance(row,dict):
                    parse(row.get("id"),row)
            for key,row in data.items():
                if ATTEMPT.fullmatch(key):
                    parse(f.stem,row,forced=number(key))
            for key,row in (data.get("images") or {}).items() if isinstance(data.get("images"),dict) else []:
                if "/attempt" in key and isinstance(row,dict):
                    parse(key.split("/")[0],row,forced=number(key))
            parse(f.stem,data)
            for light,path in data.get("other_lights",{}).items() if isinstance(data.get("other_lights"),dict) else []:
                review=data.get("lights",{}).get(light,{})
                if isinstance(path,str) and isinstance(review,dict) and review.get("result"):
                    entry(Path(path).parent.name,review,number(path))
    return result


def infer_area(job, source, section, family=""):
    if section.startswith("Research"): return AREA["research"]
    if section=="Reference material": return AREA["base"]
    if section=="Catalogue artwork" or re.fullmatch(r"\d\d-\d\d",job): return AREA["wardrobe"]
    view=re.search(r"(?:T\d\d)-([ARBLHNW])(?:-|$)",job)
    if view:
        return AREA[{"A":"desk_window","R":"tv_wall","B":"wardrobe","L":"bed_wall"}.get(view[1],"whole_room")]
    if job.startswith("R13-BASE-"):return AREA["base"]
    legacy=re.search(r"(?:^|_)(DK|WN|TV|VR|VL|VB|WD|WI|LO|MB|NT|MD|VA|B|L|R)_T",Path(source).stem,re.I)
    if legacy:
        return AREA[{"DK":"desk_window","WN":"desk_window","TV":"tv_wall","VR":"tv_wall","R":"tv_wall","VL":"bed_wall","L":"bed_wall","MB":"bed_wall","VB":"wardrobe","B":"wardrobe","WI":"wardrobe","WD":"wardrobe","LO":"loft"}.get(legacy[1].upper(),"whole_room")]
    key=f"{job} {family} {Path(source).stem}".lower()
    for area,pattern in [
        ("paint",r"\bpal\b|paint|palette|colour|color|swatch|matrix"),
        ("wardrobe",r"ward|cupboard|mirror|closed|open.ward|pull|cabinet|catalogue"),
        ("desk_window",r"desk|window.seat|\bseat\b|window.desk|wall.a\b"),
        ("tv_wall",r"television|\btv\b|tv_|wall.r\b"),
        ("loft",r"loft|ceil|junction|soffit"),("bed_wall",r"bedside|bed.wall|\bbed\b")]:
        if re.search(pattern,key):return AREA[area]
    return AREA["whole_room"]


def round_tab(job, source, old):
    if "/phase2/" not in source: return old
    path=source.split("/phase2/")[1]
    m=re.search(r"(?:^|[/_-])(?:round[_ -]?|r)(\d+)(?=[/_ .-]|$)",job+"/"+path,re.I)
    if m:return "Round "+str(int(m[1]))
    if "theme_cards_r2" in path or job.startswith("R2-"):return "Round 2"
    if "theme_cards/" in path or job.startswith(("P2-","PILOT")):return "Round 1"
    if "options_r3" in path:return "Round 3"
    if "renders/contact_sheets/T" in path or "renders/contact_sheets/W1" in path:return "Round 2"
    return old


def feedback(job,source):
    if job.startswith("R6-ROOM-C-"):return "Owner liked with changes","this is coming correctly tv unit still needs to be imrpoved and make it 100x better"
    if job=="R7-TV-09":return "Changes requested","why you're giving too much right side white space of the TV unit"
    if job=="R7-ROOM-F-day":return "Changes requested","sitting bay window the cupboard will intercept or will make issues on sitting area"
    if job in {"R8-WARD-06","R8-WARD-07"}:return "Durability concern","my brother telling this multi color and gold beeding or beeding which is coming --> he's telling the finishing is not coming correctly"
    if job=="R8-WARD-09":return "Owner rejected","these are not looking good or attractive instead of this the plain one even look better"
    if job=="R14-TV-22": return "Owner rejected","this is very very simple and i don't like this at all, 0 out of 100 mark"
    if re.fullmatch(r"R14-TV-(3[5-9]|40)",job): return "Owner rejected","0 for this as well"
    if job=="R12-TV-05": return "Owner rejected", "this is overshadowing or not neccessary for bedrooms i guess, too many things already"
    if job in {"R12-WARD-13","R12-WARD-14","R12-WARD-08"}: return "More options requested","need more options and desighns themes and color ideas , multiple combitionations, plain ones, etc"
    if job=="R8-TV-09": return "Owner liked with changes","like this mixed we can go but the problem is the tv unit is not well center area looking not proper and we can even imrpove this 1000X better"
    if re.fullmatch(r"R9-WARD-1[1-6]",job):return "Owner rejected direction","this is not attractive"
    if re.fullmatch(r"R10-WARD-(0[1-9]|1[0-2])",job):return "Owner rejected direction","if you ask me a mark, I'll give less than 10 for this"
    filename=Path(source).name.upper()
    for pattern,label in [("OWNER_LIK","Owner liked"),("OWNER_FIXED","Owner fixed"),("OWNER_FEEDBACK","Owner feedback")]:
        if pattern in filename:return label,""
    return "No recorded verdict",""


def build_cards(records, studio):
    indexed=reviews(studio)
    themes={r['id']:r for r in read(studio/"phase2/THEME_LIBRARY_PHASE2_R2.json").get("themes",[])}
    # A few concepts have finished design notes but no render yet.
    occupied={Path(r["source"]).parent for r in records if "/candidates/" in r["source"]}
    for f in sorted((studio/"phase2/renders/candidates").glob("*/concept.md")):
        source=f.relative_to(studio.parent)
        if source.parent not in occupied:
            records.append({"source":str(source),"title":f.parent.name,"media":"note","status":"Design notes",
                            "section":"Generated designs","round":"Phase 2 · design development","group":"Unrendered concepts","job":f.parent.name})
    proposal={}
    for f in (studio/"phase2/DESIGN_RANKINGS_PHASE2.csv",studio/"phase2/reviews/DESIGN_RANKINGS_PHASE2.csv"):
        if f.is_file():
            with f.open() as stream:
                for row in csv.DictReader(stream):
                    proposal[row.get("id")]=row
    ranked_themes={}
    ranking=studio/"DESIGN_RANKINGS.csv"
    if ranking.is_file():
        with ranking.open() as f:
            ranked_themes={row["id"]:row for row in csv.DictReader(f)}
    legacy_reviews={}
    log=studio.parent/"bedroom-kit/logs/astra_reviews.md"
    if log.is_file():
        for line in log.read_text().splitlines():
            m=re.match(r"^- (?:\d+ Nov\s*·\s*)?([A-Za-z0-9_-]+) v(\d+)\s*(?:·|—)\s*(.+)",line)
            if not m:continue
            key=m[1]+"_v"+m[2]
            text=m[3]
            verdict="Not passed" if re.search(r"not passed",text,re.I) else ("Passed" if re.search(r"\bpassed\b",text,re.I) else "Reviewed")
            # Several passes through the same named version can disagree.
            a=legacy_reviews.setdefault(key,{"verdict":verdict,"scope":"Named version","source":log.name,"faults":[]})
            if a["verdict"]!=verdict:a["verdict"]="Multiple review outcomes"
            if text not in a["faults"]:a["faults"].append(text)
    selection=studio.parent/"bedroom-kit/outputs/PHOTO_SELECTION_15NOV.md"
    if selection.exists():
        for line in selection.read_text().splitlines():
            m=re.search(r"\]\((photo_selection_15Nov/[^)]+)\)\s*\|\s*([^|]+)\|\s*(PASS|FLAG)\s*·\s*([^|]+)",line)
            if m:
                a={"verdict":m[3],"faults":[m[4].strip()],"scope":"File","source":selection.name}
                legacy_reviews[Path(unquote(m[1])).stem]=a
                # Photo-selection rows refer to this exact exported image.
    by_media={}
    for r in records:
        if r["source"].startswith("bedroom-kit/outputs/"):
            a=legacy_reviews.get(Path(r["source"]).stem)
            if a:by_media[r.get("url")]=a
    grouped=defaultdict(list)
    for i,r in enumerate(records):
        job=r.get("job","")
        if not job:
            match=re.search(r"/(?:rejected_kept_for_reference|accepted)/([^/]+?)_attempt",r["source"],re.I)
            if match:
                job=r["job"]=match[1]
        design=bool(job) or r["section"] in {"Generated designs","Catalogue artwork"} or "/options_r3/OPT-" in r["source"] or bool(re.search(r"/theme_cards(?:_r2)?/T\d",r["source"]))
        group=job
        if design and not group:
            stem=Path(r["source"]).stem
            group=re.sub(r"(?:[_-](?:v\d+|fixed|on|off))+$","",stem,flags=re.I)
        root=r["source"].split("/")[0]
        namespace=root if job else (root,round_tab("",r["source"],r["round"]))
        key=(namespace,group) if group else ("item",i)
        grouped[key].append(i)
    cards=[]
    for (_,key),indices in grouped.items():
        r=records[indices[0]]
        candidate=next((records[i] for i in indices if "/candidates/" in records[i]["source"]),r)
        source=candidate["source"];job=candidate.get("job","");design=isinstance(key,str)
        directory=studio.parent/Path(source).parent if "/candidates/" in source else None
        meta=read(directory/"meta.json") if directory else {}
        latest=job.startswith("R15-")
        if directory and latest:
            repairs=sorted(directory.glob("meta_repair[0-9]*.json"),key=lambda p:int(re.search(r"(\d+)$",p.stem)[1]))
            for repair in repairs[-1:]:
                extra=read(repair)
                chosen=extra.get("best")
                if isinstance(chosen,dict) and all((directory/str(v)).is_file() for v in chosen.values()):
                    meta={**meta,"best":chosen,**({"summary":extra["summary"]} if extra.get("summary") else {})}
        path=directory/"concept.md" if directory else None
        notes=path.read_text(errors="replace") if path and path.is_file() else ""
        heading=next((line.lstrip("# ").strip() for line in notes.splitlines() if line.startswith("#")),"")
        title=meta.get("name") or re.sub(r"^"+re.escape(job)+r"\s*[·:–—-]?\s*","",heading) or candidate["title"]
        rr=indexed.get(job,{})
        local={}
        for i in indices:
            item=records[i];n=item.get("attempt")
            if n is not None and n in rr:local[i]=rr[n];item["assessment"]=rr[n]
            if not job and item["source"].startswith("bedroom-kit/outputs/"):
                legacy=legacy_reviews.get(Path(item["source"]).stem) or by_media.get(item.get("url"))
                if legacy:local[i]=legacy;item["assessment"]=legacy
            if n is not None and n in rr:
                item["status"]=str(rr[n]["verdict"])
        concept_review=rr.get(None)
        choices=[(v.get("score",-1),i,v) for i,v in local.items()]
        if concept_review: choices.append((concept_review.get("score",-1),None,concept_review))
        choices.sort(key=lambda x:(-x[0],x[1] is not None))
        best_score,hero,assessment=choices[0] if choices else (-1,None,None)
        selected=meta.get("best") or {}
        hero=next((i for i in indices if isinstance(selected,dict) and Path(records[i]["source"]).name==selected.get("day")),hero)
        if latest and isinstance(selected,dict):
            for view in ("wide_dusk_L2","close_dusk_L2","dusk_L2"):
                cover=next((i for i in indices if selected.get(view) and Path(records[i]["source"]).name==selected[view] and Path(records[i]["source"]).parent.name==job),None)
                if cover is not None:
                    hero=cover
                    break
            if concept_review and "score" in concept_review:
                assessment=concept_review
        if hero is None:
            hero=next((i for i in indices if records[i].get("attempt") is not None and records[i].get("assessment")),indices[0])
        tab=round_tab(job,source,candidate["round"])
        if meta.get("round"):tab=f"Round {meta['round']}"
        theme=meta.get("theme") or candidate.get("theme")
        tid=re.search(r"(?:^|[-/])(T\d\d)(?:[-_]|$)",job or source)
        library=themes.get(tid[1],{}) if tid and ("R2-" in job or "theme_cards" in source) else {}
        palette=meta.get("colours") or [z["name"] for z in library.get("palette_hex_targets",[]) if "name" in z]
        colour_text=" ".join([title,theme or "",notes[:1250]])
        if not palette:palette=[v.title() for v in COLOURS if re.search(r"\b"+v+r"\b",colour_text,re.I)][:6]
        if isinstance(palette,str):palette=[s.strip() for s in palette.split(",") if s.strip()]
        if not theme:theme=library.get("name") or (title if design and job and notes else candidate.get("group"))
        families=[v.title() for v in COLOURS if re.search(r"\b"+v+r"\b"," ".join(palette),re.I)]
        area=AREA.get(meta.get("area")) or infer_area(job,source,candidate["section"],candidate.get("family") or "")
        mix=meta.get("plain_or_mixed")
        if not mix and job.startswith("R9-WARD-"):mix="Plain fronts"
        if not mix and (job.startswith(("R8-WARD-","R10-WARD-","R11-WARD-","R12-WARD-"))):mix="Mixed"
        owner,quote=feedback(job,source)
        card={"title":title,"job":job,"design":design,"tab":tab,"area":area,"theme":theme or "Unspecified","colours":palette,"families":families or palette,
              "finish":str(mix).capitalize() if mix else "Unspecified","owner":owner,"quote":quote,
              "role":{"R12-WARD-13":"Current lead","R12-WARD-14":"Alternate"}.get(job,""),"members":indices,
              "hero":hero,"notes":notes,"summary":meta.get("summary",""),"structure":meta.get("structure",""),"best":selected}
        if tid and "/phase2/theme_cards/" in source and tid[1] in proposal:
            prop=proposal[tid[1]]
            card["proposal"]={"marks":[prop.get(k+"_total") for k in ("C1","C2","C3")],
                              "decision":prop.get("director_decision"),"reason":prop.get("director_reason")}
        if assessment:
            card["assessment"]=assessment
        if concept_review:card["conceptReview"]=concept_review
        cards.append(card)
    return cards


def summary(cards, records, field):
    totals = {}
    for c in cards:
        dimension = c[field] if field else "All"
        row = totals.setdefault(dimension, dict(designs=0, attempts=0, images=0, reviewed=0, scored=0))
        row["designs"] += int(c["design"])
        row["reviewed"] += int(c["design"] and "assessment" in c)
        row["scored"] += int(c["design"] and "score" in c.get("assessment", {}))
        for index in c["members"]:
            r = records[index]
            row["images"] += int(r["media"] == "image")
            row["attempts"] += int(r.get("attempt") is not None and "/candidates/" in r["source"] and r["media"] == "image")
    return totals
