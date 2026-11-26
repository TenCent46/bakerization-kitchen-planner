"""PDF drawn in points with a Japanese CJK font and an explicit A4 scale."""
import csv
import io
import math
from datetime import datetime
from zoneinfo import ZoneInfo

from .geometry import footprints

STAGES={"concept":"寸法未確定の概念図","reference":"実寸の参考配置","consultation":"事前相談用配置",
        "editing_invalid":"要修正・編集検討版"}
STATUS={"unsupported":"未対応","unknown":"未確認","met":"資料上充足","fix":"要修正","consult":"個別相談","na":"非該当"}
PRICE={"unpriced":"要見積り","reference":"メーカー標準価格","quote":"正式見積価格","dealer":"販売店提示",
       "used":"中古価格","owned":"保有済み","estimated":"推計","example":"サンプル参考額"}
COLORS={"oven":(.94,.77,.64),"mixer":(.82,.82,.97),"proof":(.99,.86,.72),"cold":(.79,.88,.99),
        "sink":(.79,.91,.94),"handwash":(.79,.91,.94),"bench":(.81,.9,.82),"rack":(.94,.85,.91)}
PT_PER_MM=72/25.4

def jst():
    return datetime.now(ZoneInfo("Asia/Tokyo")).strftime("%Y-%m-%d %H:%M JST")


def wrap(text,limit=78):
    lines=[]
    for part in str(text).splitlines() or [""]:
        current=""
        length=0
        for ch in part:
            n=1 if ch.isascii() else 2
            if length+n>limit:
                lines.append(current)
                current=ch
                length=n
            else:
                current+=ch
                length+=n
        lines.append(current)
    return lines


class Page:
    def __init__(self):
        self.commands=[]

    def text(self,x,y,text,size=11,color="0.1 0.18 0.16"):
        value=str(text).encode("utf-16-be",errors="replace").hex().upper()
        self.commands.append(f"{color} rg BT /F1 {size} Tf 1 0 0 1 {x:.2f} {y:.2f} Tm <{value}> Tj ET")

    def box(self,x,y,w,h,fill=None,stroke=True,dash=False):
        color=" ".join(map(str,fill))+" rg " if fill else ""
        mode="B" if fill and stroke else ("f" if fill else "S")
        self.commands.append(f"q {color} 0.32 0.43 0.39 RG 0.55 w {'[3 3] 0 d ' if dash else ''}{x:.3f} {y:.3f} {w:.3f} {h:.3f} re {mode} Q")

    def line(self,coords,close=False,stroke="0.18 0.34 0.29",width=1.25,dash=False):
        if not coords:
            return
        points=" ".join(f"{x:.3f} {y:.3f} {'m' if i==0 else 'l'}" for i,(x,y) in enumerate(coords))
        self.commands.append(f"q {stroke} RG {width} w {'[4 3] 0 d ' if dash else ''}{points} {'h' if close else ''} S Q")


def make_pdf(pages):
    objects=[b"<< /Type /Catalog /Pages 2 0 R >>",b"",
             b"<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiKakuGo-W5 /Encoding /UniJIS-UTF16-H /DescendantFonts [4 0 R] >>",
             b"<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiKakuGo-W5 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 6 >> /DW 1000 /FontDescriptor 5 0 R >>",
             b"<< /Type /FontDescriptor /FontName /HeiseiKakuGo-W5 /Flags 4 /FontBBox [-92 -250 1010 922] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 760 /StemV 75 >>"]
    kids=[]
    for page in pages:
        n=len(objects)+1
        kids.append(f"{n} 0 R")
        objects.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.2756 841.8898] /Resources << /Font << /F1 3 0 R >> >> /Contents {n+1} 0 R >>".encode())
        data=("\n".join(page.commands)+"\n").encode()
        objects.append(f"<< /Length {len(data)} >>\nstream\n".encode()+data+b"endstream")
    objects[1]=f"<< /Type /Pages /Count {len(kids)} /Kids [{' '.join(kids)}] >>".encode()
    output=bytearray(b"%PDF-1.7\n%\xE2\xE3\xCF\xD3\n")
    marks=[]
    for i,o in enumerate(objects,1):
        marks.append(len(output))
        output.extend(f"{i} 0 obj\n".encode()+o+b"\nendobj\n")
    start=len(output)
    output.extend(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode())
    for off in marks:
        output.extend(f"{off:010d} 00000 n \n".encode())
    output.extend(f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode())
    return bytes(output)


def csv_bytes(plan,version,revision_id):
    f=io.StringIO(newline="")
    w=csv.writer(f)
    w.writerow(["案件版","配置ID","図面状態","機器ID","仕様ID","型式・項目","数量","仕様版","税抜単価・下限（円）",
                "税抜上限（円）","税率（%）","価格種別","未価格の理由","提供者","出典URL","確認日",
                "有効期限","範囲・根拠","X mm","Y mm","回転度"])
    positions={p["id"]:p for p in plan["positions"]}
    def neutralize(v):
        if isinstance(v,str) and v.lstrip().startswith(("=","+","-","@","\t","\r")):
            return "'"+v
        return v
    for row in plan["estimate"]["lines"]:
        pos=positions.get(row.get("equipment_id"),{})
        w.writerow([neutralize(x) for x in [version,revision_id,STAGES[plan["stage"]],row.get("equipment_id"),
                   row.get("variant_id"),row["label"],row.get("qty"),row.get("version"),row["min"],row["max"],
                   row["rate"],PRICE.get(row["type"],row["type"]),row.get("unknown"),row.get("provider"),
                   row.get("source"),row.get("date"),row.get("expires"),row.get("basis"),pos.get("x"),pos.get("y"),pos.get("angle")]])
    return ("\ufeff"+f.getvalue()).encode()


def money(x):
    return "要見積り" if x is None else f"{x:,} 円"


def make_report(name,version,revision_id,plan,inputs,drawing=None,reviews=()):
    pages=[]
    def add(title):
        p=Page()
        pages.append(p)
        p.text(42,804,"BAKERIZATION  /  KITCHEN PLANNER",10)
        p.text(42,776,title,18)
        p.line([(42,762),(553,762)],width=.45)
        p.text(42,31,f"案件版 {version}   |   {revision_id[:12]}   |   {jst()}   |   {len(pages)}",8)
        return p
    p=add("厨房配置・費用検討資料")
    p.text(42,737,("［サンプル・架空店舗］ " if inputs["demo"] else "")+STAGES[plan["stage"]],13)
    p.text(42,715,name[:55],12)
    p.text(42,695,(inputs["address"] or "所在地未確認")[:70],10)
    p.text(42,677,f"原図 {drawing['name'][:38]} / p.{drawing['page']}" if drawing else "原図の添付なし",9)
    p.text(42,659,f"開業予定日 {inputs['target_date'] or '未入力'}  /  {plan['title']}",9)
    s=plan.get("scene")
    if s and plan["positions"]:
        allowed=max(s["width"]*PT_PER_MM/485,s["depth"]*PT_PER_MM/385)
        scale=next((v for v in [10,15,20,25,30,40,50,75,100,150,200,250,500] if v>=allowed),math.ceil(allowed))
        factor=PT_PER_MM/scale
        origin=(55,612)
        point=lambda x,y:(origin[0]+x*factor,origin[1]-y*factor)
        p.line([point(x,y) for x,y in s["poly"]],close=True)
        for e in s["elements"]:
            x,y=point(e["x"],e["y"]+e["d"])
            p.box(x,y,max(e["w"]*factor,2),max(e["d"]*factor,2),(.87,.89,.88))
        for seg in plan["check"]["walking"]["segments"]:
            p.line([point(a,b) for a,b in seg],stroke="0.40 0.53 0.32",width=.65,dash=True)
        placed={v["id"]:v for v in plan["positions"]}
        for e in plan["equipment"]:
            body,clear,_=footprints(placed[e["id"]],e)
            for i,(x,y,w,d) in enumerate((clear,body)):
                a,b=point(x,y+d)
                p.box(a,b,w*factor,d*factor,COLORS.get(e["kind"],(.88,.91,.84)) if i else None,dash=not i)
                if i:
                    p.text(a+2,b+3,e["id"],7)
        below=612-s["depth"]*factor-24
        p.line([(55,below),(55+1000*factor,below)],width=1.8)
        p.text(55,below-14,"1 m",8)
        p.text(57,below-35,f"外接寸法 {s['width']:,} × {s['depth']:,} mm   縮尺 1:{scale}   A4・実際のサイズ（100%）で印刷",9)
    else:
        p.text(42,599,"工程の関係",12)
        sequence=["保管","仕込み","成形","発酵","焼成","放冷","包装・販売"]
        for i,label in enumerate(sequence):
            x=42+i*73
            p.box(x,541,67,38,(.9,.94,.90))
            p.text(x+5,556,label,9)
        p.text(42,503,"実寸配置には原図からの縦横の校正と厨房内法の確認が必要です。",10)
    p.text(42,112,f"金額が分かっている部分（税抜）  {money(plan['estimate']['known'])}",11)
    p.text(42,93,f"要見積り {len(plan['estimate']['unknown'])} 件   ／   未確認・個別相談を次ページに記載",9)
    p.text(42,74,"対象は厨房機器・搬入据付・設備工事。家賃・客席内装・運転資金は集計対象外。",9)
    y=0
    def row(text,header="機器・見積り明細",size=10):
        nonlocal p,y
        for line in wrap(text,112 if size<9 else 94):
            if y<62:
                p=add(header)
                y=733
            p.text(42,y,line,size)
            y-=size+6
    for r in plan["estimate"]["lines"]:
        e=next((e for e in plan["equipment"] if e["id"]==r.get("equipment_id")),None)
        amount=money(r["min"]) if r["min"]==r["max"] else f"{money(r['min'])} ～ {money(r['max'])}"
        row(f"{r.get('equipment_id','')} {r['label']}  |  {amount}  |  {PRICE.get(r['type'],r['type'])}")
        if e:
            row(f"  {e['w']}×{e['d']}×{e['h'] if e['h'] is not None else '?'} mm　仕様 {e['version']}  {e['utilities_note']}",size=8)
        if r.get("basis") or r.get("unknown"):
            row(f"  {r.get('unknown') or r.get('basis')}  {r.get('date') or ''}",size=8)
        if r.get("source"):
            row(f"  {r['source']}",size=8)
    total=plan["estimate"]["total"]
    row("税込総額: "+(f"{money(total['gross_min'])} ～ {money(total['gross_max'])}" if total else "未確定"))
    header="施設基準・事前相談の論点"
    y=0
    if plan["facility"]["office"]:
        row(plan["facility"]["office"],header)
        row(plan["facility"]["office_url"],header,8)
    for r in plan["facility"]["findings"]:
        row(f"{r['id']} {r['label']}  /  {STATUS[r['status']]}  /  {r['clause']}",header)
        row(f"  {r['reason']}  ルール版: {r['version'] or '未適用'}",header,9)
        if r.get("evidence"):
            row(f"  案件資料: {r['evidence']}",header,8)
    row(plan["facility"]["findings"][0]["source"],header,8)
    for label in plan["check"]["violations"]+plan["check"]["unknown"]+plan["check"]["installation_unknown"]+plan["facility"]["consult"]:
        row("□ "+label,header,9)
    header="製造能力・案件の確認記録"
    y=0
    row(f"日産計画 {plan['production']['pieces']:,} 個 / 工程別の共有機器稼働時間",header)
    for thing in inputs["products"]:
        row(f"{thing['name']}  {thing['qty']} 個 × {thing['grams']} g　販売予定 {thing['deadline'] or '未確認'}",header,9)
    for stage in plan["production"]["stages"]:
        active=stage["available"]
        status={"unknown":"未確認","shortfall":"時間不足","capacity":"概算時間枠内"}[stage["status"]]
        row(f"{stage['label']}  {stage['minutes']} 分 / {active if active is not None else '未確認'} 分  {status}",header,9)
    for a in plan["production"]["answers_needed"]:
        row(a,header,9)
    for review in reviews:
        row(f"{review['date']}  {review['authority']}  {review['note']}",header,9)
        if review.get("conditions"):
            row("適用条件  "+review["conditions"],header,9)
    return make_pdf(pages)


def sample_pdf():
    p=Page()
    p.text(42,790,"BREAD STUDIO  /  SAMPLE FLOOR PLAN",17)
    p.text(42,762,"架空店舗・サンプル平面図　単位 mm　厨房内法",10)
    p.box(55,415,480,300,None)
    p.box(289,677,20,20,(.83,.86,.83))
    p.text(313,682,"COLUMN",9)
    p.box(72,415,71,61,None,dash=True)
    p.text(80,478,"DOOR",9)
    for x,y,t in [(78,666,"WATER"),(80,644,"DRAIN"),(440,667,"POWER"),(439,641,"EXHAUST")]:
        p.box(x,y,8,8,(.85,.87,.88))
        p.text(x+12,y,t,8)
    p.line([(55,733),(535,733)],width=.55)
    p.text(280,739,"9600",10)
    p.line([(41,415),(41,715)],width=.55)
    p.text(8,564,"6000",10)
    p.text(55,379,"厨房計画範囲  57.6 m²",11)
    return make_pdf([p])
