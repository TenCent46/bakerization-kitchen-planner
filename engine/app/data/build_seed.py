"""Curated facts from the product links retained in each row."""
import json
from pathlib import Path

DEST=Path(__file__).parent
DATE="2026-11-26"
M="https://www.maruzen-kitchen.co.jp"
O=M+"/catalog/pdf/46001.pdf"
T=M+"/product/work-equipment/cooking-table/item-ct_010/"
S=M+"/product/work-equipment/sink/item-snk_010/"
H=M+"/product/cleaning-all/automatic-hand-wash/item-bshd_010/"
D="https://www.hoshizaki.co.jp/p/bakery/dough-conditioner/lineup.html"
R=M+"/product/catalog/catalog_pdf/bakery-patisserie.pdf"
C="https://www.hoshizaki.co.jp/p/f-refrigerator/table/rt-120mtc/"
A="https://aicohsha.co.jp/mixer/spiral-mixer/as/"


def model(code,kind,shape,price,source,maker="マルゼン",**kw):
    w,d,h=shape
    return dict(id=code.lower(),model=code,kind=kind,maker=maker,w=w,d=d,h=h,price=price,source=source,
                as_of=DATE,**kw)


def create():
    entries=[
        model("MBCO-4ME","oven",(700,700,580),734000,O,needs=["power","water","drain"],
              power={"voltage":200,"phase":"single","amps":20},tray="400×300",trays=4,
              accessories=["maruzen-softener-required"],utilities_note="単相200V・3.1kW。軟水器必須。架台・設置条件は要確認。"),
        model("MBCO-5E","oven",(900,800,705),860000,R,needs=["power","water","drain"],
              tray="600×400|540×390",trays=5,utilities_note="9.5kW・手元開閉器40A。メーカーの設置図・軟水器の要否を確認。"),
        model("BPR-096","storage",(900,600,1800),102000,M+"/product/work-equipment/shelf/item-tn_050/"),
        model("BW-096T","pack",(900,600,800),57000,M+"/product/catalog/catalog_pdf/48010.pdf"),
        model("AS25C","mixer",(566,847,1055),None,A,"愛工舎製作所",needs=["power"],
              utilities_note="三相200V。ボール満容量45L。配合別の最小・最大仕込量は要確認。"),
        model("HDC-7S1TA","proof",(900,800,850),1734000,D,"ホシザキ",needs=["power"],
              tray="600×400|540×390",trays=7,utilities_note="単相100V。天板仕様の組み合わせを確認。"),
        model("MBRC-620","rack",(495,620,1705),85000,R,tray="600×400|540×390",trays=20),
        model("BSHDX-044H","handwash",(450,400,850),315000,H,needs=["water","drain","power"],utilities_note="自動水栓・石けん液・消毒液ディスペンサー。"),
        model("BSHD-044H","handwash",(450,400,850),295000,H,needs=["water","drain","power"],utilities_note="自動水栓。"),
        model("BSHDX-064H","handwash",(600,450,850),326000,H,needs=["water","drain","power"],utilities_note="自動水栓。"),
        model("BSHD-064H","handwash",(600,450,850),306000,H,needs=["water","drain","power"],utilities_note="自動水栓。"),
        model("RT-120MTCJ","cold",(1200,450,800),590000,C,"ホシザキ",needs=["power"],utilities_note="テーブル形冷蔵庫、定格内容積165L。"),
    ]
    for tail,w,d,price in [
        ("094",900,450,41000),("124",1200,450,44000),("154",1500,450,53000),("066",600,600,41000),
        ("076",750,600,45000),("096",900,600,47000),("106",1000,600,54000),("126",1200,600,57000),
        ("156",1500,600,68000),("097",900,750,56000),("127",1200,750,67000),("157",1500,750,81000)]:
        entries.append(model("BW-T"+tail,"bench",(w,d,800),price,T))
    for tail,w,d,price in [
        ("044",450,450,63000),("046",450,600,70000),("064",600,450,65000),("066",600,600,75000),
        ("067",600,750,89000),("074",750,450,68000),("076",750,600,79000),("077",750,750,97000),
        ("094",900,450,78000),("096",900,600,86000),("097",900,750,103000)]:
        entries.append(model("BS1-"+tail,"sink",(w,d,800),price,S,needs=["water","drain"]))
    (DEST/"catalog.json").write_text(json.dumps(entries,ensure_ascii=False,indent=2)+"\n")
    scenarios=[]
    for kind,label,w,d,h,price,trays in [
        ("mixer","MX-20",600,850,1100,360000,None),("bench","WT-120",1200,650,800,58000,None),
        ("proof","PR-12",800,850,1500,330000,12),("proof","PR-20",950,950,1750,510000,20),
        ("oven","OV-06",900,900,1500,680000,6),("oven","OV-12",1200,1000,1850,980000,12),
        ("rack","RK-16",600,700,1700,82000,16),("pack","PK-90",900,650,800,58000,None),
        ("sink","SN-75",750,650,800,75000,None),("handwash","HW-45",500,450,860,70000,None),
        ("cold","CL-120",1200,690,820,225000,None),("storage","SH-90",900,450,1500,None,None)]:
        scenarios.append(dict(id="demo-"+label.lower(),model=label,maker="架空の設備仕様",kind=kind,w=w,d=d,h=h,
                              price=price,price_type="example" if price is not None else "unpriced",
                              clearance=[70,650,70,80],clearance_source="サンプルの設計条件",version="sample-v1",
                              tray="600×400" if trays else None,trays=trays,
                              mix_min=4 if kind=="mixer" else None,mix_max=21 if kind=="mixer" else None,
                              utilities_note="デモ用寸法・価格。実案件には使用できません。"))
    (DEST/"demo_catalog.json").write_text(json.dumps(scenarios,ensure_ascii=False,indent=2)+"\n")


if __name__=="__main__":
    create()
