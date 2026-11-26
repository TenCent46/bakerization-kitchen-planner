"""Build the public synthetic example from the kitchen solver."""
import json
import sys
from pathlib import Path

web=Path(__file__).resolve().parents[1]
root=web.parent
sys.path.insert(0,str(root/"engine"))
from app import exports, planning, sample, solver

asset=web/"public"/"demo"
asset.mkdir(parents=True,exist_ok=True)
source=asset/"source.pdf"
preview=asset/"source.png"
profile,geometry,reading=sample.create_sample(source,preview)
snapshot={"geometry":geometry,"inputs":profile,"catalog":planning.select_catalog(True),"rules":[]}
result=solver.generate(snapshot,"sample")
plans=result["plans"]
if {plan["mode"] for plan in plans}!={"cost","flow","capacity"}:
    raise RuntimeError(f"Sample validation failed: {result['run']['reasons']}")
for i,plan in enumerate(plans,1):
    rid="sample-"+plan["mode"]
    asset.joinpath(f"{plan['mode']}.pdf").write_bytes(
        exports.make_report("三鷹ベーカリー・設計サンプル",i,rid,plan,profile,{"name":"sample-mitaka.pdf","page":1}))
    asset.joinpath(f"{plan['mode']}.csv").write_bytes(exports.csv_bytes(plan,i,rid))
data={"profile":profile,"reading":reading,"plans":plans,"run":result["run"],"source":"source.pdf"}
(web/"lib"/"demo-data.json").write_text(json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n")
print(f"{len(plans)} verified sample plans, {len(reading['evidence'])} source annotations")
