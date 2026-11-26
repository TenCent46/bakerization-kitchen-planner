"""Run a repeatable extraction evaluation against authorized ground-truth images."""
import argparse
import json
import math
import statistics
import tempfile
import time
from pathlib import Path

from .drawings import extract, parse_input


def compare(document,root,directory):
    source=(root/document["path"]).resolve()
    expected=document["dimensions_px"]
    kind,pages=parse_input(source)
    page=document.get("page",1)
    if not 1<=page<=pages:
        raise ValueError("ページ番号を確認してください。")
    start=time.monotonic()
    result=extract(source,kind,page,directory/"preview.png")
    elapsed=time.monotonic()-start
    size=document["preview_size_px"]
    sx,sy=result["width"]/size[0],result["height"]/size[1]
    by_method={}
    toler_px=document.get("match_radius_px",60)
    for method in ("pdf_text","ocr"):
        evidence=[r for r in result["evidence"] if r["kind"]=="dimension" and r["method"]==method]
        stats={"expected":len(expected),"correct":0,"missing":0,"incorrect":0,"ambiguous":0,"evidence_count":len(evidence)}
        for target in expected:
            x,y=target["center_px"]
            near=[r for r in evidence if math.dist((x*sx,y*sy),((r["box"][0]+r["box"][2])/2,(r["box"][1]+r["box"][3])/2))<toler_px]
            candidates={r["mm"] for r in near}
            key="missing" if not near else "ambiguous" if len(candidates)>1 else "correct" if target["mm"] in candidates else "incorrect"
            stats[key]+=1
        by_method[method]=stats
    return {"id":document["id"],"group":document["group"],"real":document.get("real",False),"seconds":round(elapsed,3),
            "reading":by_method,"warnings":result["warnings"],
            "correction_minutes":document.get("correction_minutes"),
            "authorized":document.get("permission_record"),"independent_ground_truth":document.get("reviewer")}


def main():
    p=argparse.ArgumentParser()
    p.add_argument("manifest",type=Path)
    p.add_argument("--out",type=Path,required=True)
    args=p.parse_args()
    docs=json.loads(args.manifest.read_text())
    cases=docs["cases"]
    if not cases:
        p.error("評価ファイルが必要です。")
    if len(cases)!=len({row["id"] for row in cases}):
        p.error("評価 ID が重複しています。")
    develop={v.get("site_id") for v in cases if v.get("split")=="dev"}
    holdout={v.get("site_id") for v in cases if v.get("split")=="holdout"}
    if (develop & holdout)-{None}:
        p.error("同じ店舗が開発・評価の両方に含まれています。")
    if any(v.get("real") and not (v.get("permission_record") and v.get("site_id") and v.get("reviewer"))
           for v in cases):
        p.error("実店舗データには利用許諾、匿名店舗ID、正解の確認者を記録してください。")
    with tempfile.TemporaryDirectory() as folder:
        measurements=[compare(v,args.manifest.parent,Path(folder)) for v in cases]
    times=sorted(r["seconds"] for r in measurements)
    report={"engine":"Poppler + Tesseract / v1","manifest_version":docs["version"],"cases":measurements,
            "counts":{"measured":len(times),"real":sum(bool(r["real"]) for r in measurements)},
            "median_s":statistics.median(times),"p95_s":times[math.ceil(len(times)*.95)-1]}
    args.out.write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n")

if __name__=="__main__":
    main()
