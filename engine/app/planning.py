"""Versioned inputs, equipment selection, production, costs and facility checks."""
import hashlib
import json
from datetime import date, datetime
from zoneinfo import ZoneInfo
from pathlib import Path

from .geometry import number

DATA=Path(__file__).with_name("data")
CATEGORIES={"mixer":"ミキサー","bench":"成形作業台","proof":"発酵機器","oven":"オーブン","rack":"放冷ラック",
            "pack":"包装台","sink":"器具洗浄","handwash":"専用手洗い","cold":"冷蔵・冷凍",
            "storage":"保管棚","softener":"軟水器"}
LAW="https://www.reiki.metro.tokyo.lg.jp/reiki/reiki_honbun/g101RG00000895.html"
OFFICE="https://www.hokeniryo.metro.tokyo.lg.jp/shisetsu/jigyosyo/hokenjyo/tamafuchu/shokuhin/jigyosha"
GUIDE="https://www.hokeniryo.metro.tokyo.lg.jp/shisetsu/jigyosyo/hokenjyo/tamafuchu/shokuhin/onestoplink"
RULES=[
 ("R01","作業区画と工程","第一の二・第二の十一イ","区画・洗浄消毒・動線の対応について確認してください。"),
 ("R02","従事者専用の手洗い","第一の三チ","流水、洗浄消毒設備、個数と再汚染防止の水栓構造を確認してください。"),
 ("R03","食品・器具の洗浄","第一の三レ","洗浄対象の大きさ・用途に対し、必要な設備を確認してください。"),
 ("R04","給排水と給湯","第一の三ヘ・リ","給排水経路、容量、給湯・逆流防止の設計を確認してください。"),
 ("R05","冷蔵・冷凍と温度計","第一の三ヌ・ワ、第一の四ヘ、第二の十一ハ","製品別の保管条件、容量と温度計を確認してください。"),
 ("R06","床・壁・天井と換気","第一の三ロ・ハ・ニ","清掃可能な仕上げ、換気と結露対策を確認してください。"),
 ("R07","従事者の便所","第一の三ヲ","作業場との関係、便所の専用手洗いと配置を確認してください。"),
 ("R08","収納と廃棄物","第一の三ワ・カ・タ、第一の四ト","食品、薬剤、清掃用具、更衣、廃棄物の区画と仕様を確認してください。"),
 ("R09","清掃と保守","第一の四イ・ニ","保守資料および清掃・点検作業の確保を確認してください。"),
 ("R10","製造工程の設備","第二の十一イ・ロ、第一の三ヨ","製造・発酵・焼成・放冷・包装に必要な設備と作業場所を確認してください。"),
]

CHECK_ITEMS={
    "R01":["工程と作業区画","食品・従事者の経路","交互利用時の衛生措置"],
    "R02":["専用流水手洗いの位置・必要数","手指の洗浄消毒装置","再汚染を防ぐ水栓構造"],
    "R03":["洗浄対象の用途・寸法","必要な洗浄設備・個数"],
    "R04":["水の供給と必要容量","排水・逆流防止","必要な給湯"],
    "R05":["製品・原材料の保管条件","冷蔵・冷凍設備容量","温度計または計測"],
    "R06":["床・壁・天井の清掃可能な仕上げ","換気と結露防止"],
    "R07":["衛生上の便所の配置","便所の専用手洗い"],
    "R08":["原材料・薬剤・清掃用具の収納","更衣と廃棄物設備"],
    "R09":["機器の洗浄・分解と点検","保守や床清掃のスペース"],
    "R10":["品目と製造工程の対応","必要な作業場所と設備"],
}
EVIDENCE_EQUIPMENT={"R02":{"handwash"},"R03":{"sink"},"R05":{"cold"},"R10":{"oven","rack","bench"}}

def digest(data):
    return hashlib.sha256(json.dumps(data,ensure_ascii=False,sort_keys=True,separators=(",",":"),
                                     allow_nan=False).encode()).hexdigest()


def string(value, limit=250):
    return str(value or "").strip()[:limit]


def integer(value,low=0,high=1000000000):
    if isinstance(value,bool) or not isinstance(value,int):
        raise ValueError("整数を入力してください。")
    return number(value,low,high)


def local_date(value):
    return date.fromisoformat(value).isoformat() if value else None


def missing(value,fn):
    return None if value in (None,"") else fn(value)


def safe_url(value):
    from urllib.parse import urlsplit
    value=string(value,2048)
    if not value:
        return None
    parts=urlsplit(value)
    if parts.scheme not in {"https","http"} or not parts.hostname or parts.username or parts.password:
        raise ValueError("出典は HTTPS または HTTP の URL を指定してください。")
    return value


def select_catalog(demo=False):
    result=json.loads((DATA/"catalog.json").read_text())
    if demo:
        result+=json.loads((DATA/"demo_catalog.json").read_text())
    return [clean_equipment(x) for x in result]


def clean_equipment(e):
    kind=e["kind"]
    if kind not in CATEGORIES or not string(e.get("model")) or not string(e.get("id")):
        raise ValueError("機器区分、型式、IDが必要です。")
    price=e.get("price")
    price_type=e.get("price_type","reference" if price is not None else "unpriced")
    if price_type not in {"reference","dealer","quote","owned","used","unpriced","example"}:
        raise ValueError("価格種別が無効です。")
    if price_type=="owned":
        price=0
    if price_type=="unpriced":
        price=None
    rates=e.get("rate",10)
    clear=e.get("clearance")
    if clear is not None and (not isinstance(clear,list) or len(clear)!=4):
        raise ValueError("左・手前・右・背面の離隔を入力してください。")
    power=e.get("power")
    fixed=e.get("fixed_position")
    if fixed is not None:
        fixed={"x":number(fixed["x"],-100,50000),"y":number(fixed["y"],-100,50000),"angle":integer(fixed["angle"])}
        if fixed["angle"] not in (0,90,180,270):
            raise ValueError("向きは90度単位で指定してください。")
    needs=list(dict.fromkeys(e.get("needs",[])))
    if not set(needs)<={"power","water","drain","gas","exhaust"}:
        raise ValueError("機器の接続種別が無効です。")
    if price_type in {"quote","dealer","used"} and (price is None or not (e.get("quote_ref") or e.get("source"))):
        raise ValueError("提示・見積価格には税抜金額と原本の参照を入力してください。")
    if e.get("mix_min") is not None and e.get("mix_max") is not None and e["mix_min"]>e["mix_max"]:
        raise ValueError("最小仕込量が最大仕込量を上回っています。")
    if e.get("expires") and e.get("as_of") and e["expires"]<e["as_of"]:
        raise ValueError("価格資料の取得日と有効期限を確認してください。")
    return {"id":string(e["id"],100),"model":string(e["model"]),"maker":string(e.get("maker")),
            "kind":kind,"label":CATEGORIES[kind],"w":number(e["w"],100,6000),"d":number(e["d"],100,6000),
            "h":missing(e.get("h"),lambda v:number(v,50,6000)),
            "price":missing(price,integer),"price_type":price_type,"rate":integer(rates,0,100),
            "version":string(e.get("version","catalog-2026-11-26"),80),"source":safe_url(e.get("source")),
            "provider":string(e.get("provider",e.get("maker"))),"as_of":local_date(e.get("as_of")),
            "expires":local_date(e.get("expires")),"scope":string(e.get("scope","機器本体・税抜")),
            "quote_ref":string(e.get("quote_ref")),
            "clearance":[number(v,0,5000) for v in clear] if clear is not None else None,
            "clearance_source":string(e.get("clearance_source")),"fixed_position":fixed,
            "tray":string(e.get("tray"),40),"trays":missing(e.get("trays"),lambda v:integer(v,1,120)),
            "mix_min":missing(e.get("mix_min"),lambda v:number(v,.1,500)),
            "mix_max":missing(e.get("mix_max"),lambda v:number(v,.1,500)),
            "power":{"voltage":integer(power["voltage"],50,480),"amps":number(power["amps"],.1,300),
                     "phase":"three" if power["phase"]=="three" else "single"} if power else None,
            "utilities_note":string(e.get("utilities_note")),"needs":needs,
            "utility_reach":{k:number(v,1,30000) for k,v in e.get("utility_reach",{}).items() if k in needs},
            "accessories":[string(v,100) for v in e.get("accessories",[])[:8]]}


def clean_inputs(raw, demo=False):
    products=[]
    for p in raw.get("products",[])[:20]:
        if not string(p.get("name")):
            raise ValueError("製品群名を入力してください。")
        qty=integer(p["qty"],1,200000)
        products.append({"name":string(p["name"]),
                         "qty":qty,"grams":integer(p["grams"],5,10000),
                         "per_tray":integer(p["per_tray"],1,120),
                         "bake":integer(p["bake"],1,600),"handling":integer(p.get("handling",5),0,120),
                         "proof":integer(p.get("proof",60),1,1440),
                         "cool":integer(p.get("cool",40),1,1440),"mix":integer(p.get("mix",14),1,120),
                         "pack":integer(p.get("pack",12),0,600),
                         "warmup":integer(p.get("warmup",20),0,180),
                         "tray":string(p.get("tray"),30),"deadline":local_time(p.get("deadline"))})
    checks={}
    for key,_,_,_ in RULES:
        val=raw.get("facts",{}).get(key)
        if val:
            status=val.get("status","unknown")
            if status not in {"unknown","met","fix","consult","na"}:
                raise ValueError("資料確認の状態が無効です。")
            checks[key]={"status":status,"evidence":string(val.get("evidence"),1200),
                         "checks":[i for i in range(len(CHECK_ITEMS[key])) if i in val.get("checks",[])]}
    costs={}
    for key in COSTS:
        val=raw.get("costs",{}).get(key)
        if val:
            lo=integer(val["min"])
            hi=integer(val.get("max",lo),lo)
            note=string(val.get("basis"),600)
            if not note:
                raise ValueError("工事費の見積・推計根拠を入力してください。")
            costs[key]={"min":lo,"max":hi,"basis":note}
    custom=[clean_equipment(e) for e in raw.get("custom",[])[:30]]
    if len({e["id"] for e in custom})!=len(custom):
        raise ValueError("機器 ID が重複しています。")
    if any(not e["id"].startswith("local-") for e in custom):
        raise ValueError("案件内の設備 ID は local- で始めてください。")
    chosen=list(dict.fromkeys(string(x,100) for x in raw.get("required",[])[:30]))
    bounds=lambda k,lo,hi:missing(raw.get(k),lambda x:integer(x,lo,hi))
    return {"address":string(raw.get("address")),"district":string(raw.get("district"),50),
            "target_date":local_date(raw.get("target_date")),"business":string(raw.get("business","bread"),32),
            "operation":string(raw.get("operation","scratch"),32),
            "work_type":string(raw.get("work_type","new"),32),"eat_in":raw.get("eat_in") is True,
            "prepared_food":raw.get("prepared_food") is True,"packaging":raw.get("packaging") is True,
            "menu_notes":string(raw.get("menu_notes"),1500),
            "budget":bounds("budget",0,1000000000),"equipment_budget":bounds("equipment_budget",0,1000000000),
            "aisle":bounds("aisle",350,3000),"ceiling":bounds("ceiling",1000,12000),
            "loading":string(raw.get("loading"),600),"floor_load":string(raw.get("floor_load"),600),
            "utilities_complete":raw.get("utilities_complete") is True,"hours":bounds("hours",1,24),
            "workers":bounds("workers",1,50),"contingency":bounds("contingency",0,100) or 0,
            "products":products,"facts":checks,"costs":costs,"custom":custom,"required":chosen,"demo":demo}


def local_time(v):
    from datetime import time
    if not v:
        return None
    t=time.fromisoformat(v)
    if t.tzinfo:
        raise ValueError("販売時刻は日本時間の時分で指定してください。")
    return t.strftime("%H:%M")


def assortment(inputs,catalog):
    by_id={m["id"]:m for m in catalog}
    by_id.update({e["id"]:e for e in inputs["custom"]})
    selected=[]
    for variant_id in inputs["required"]:
        if variant_id not in by_id:
            raise ValueError(f"機器仕様 {variant_id} が見つかりません。")
        selected.append(by_id[variant_id])
    wanted=["bench","oven","rack","sink","handwash","storage"]
    if inputs["operation"]=="scratch":
        wanted+=["mixer","proof"]
    if inputs["operation"] in {"frozen","bakeoff"} or inputs["prepared_food"]:
        wanted.append("cold")
    if inputs["packaging"]:
        wanted.append("pack")
    catalog_set=[x for x in by_id.values() if not inputs["demo"] or x["id"].startswith(("demo-","local-"))]
    fillings={kind:[m for m in catalog_set if m["kind"]==kind] for kind in wanted}
    estimates=[]
    for mode in ("cost","flow","capacity"):
        models=selected.copy()
        unresolved=[]
        rejections=[]
        for kind in wanted:
            if kind in {m["kind"] for m in models}:
                continue
            available=fillings[kind]
            trays={p["tray"] for p in inputs["products"] if p["tray"]}
            for m in available:
                if len(trays)==1 and m.get("tray") and not any(t in m["tray"].split("|") for t in trays) and kind in {"oven","proof","rack"}:
                    rejections.append(f'{m["model"]}：指定天板 {next(iter(trays))} の互換性を確認できない')
            available=[m for m in available if not (kind in {"oven","proof","rack"} and len(trays)==1 and m.get("tray")
                                                      and not any(t in m["tray"].split("|") for t in trays))]
            if not available:
                unresolved.append(CATEGORIES[kind])
                continue
            def rank(m):
                cost=m["price"] if m["price"] is not None else 10**10
                size=m["w"]*m["d"]
                return {"cost":(cost,size),"flow":(size,cost),
                        "capacity":(-(m.get("trays") or m.get("mix_max") or 0),cost,size)}[mode]
            models.append(min(available,key=rank))
        accessories=[]
        for variant_id in dict.fromkeys(a for m in models for a in m["accessories"]):
            if variant_id in by_id and variant_id not in {m["id"] for m in models}:
                accessories.append(by_id[variant_id])
            elif variant_id not in by_id:
                unresolved.append(f"必須付属品 {variant_id}")
        models+=accessories
        if len(models)>30:
            raise ValueError("一つの案に配置できる機器は30台までです。")
        instances=[dict(m,variant_id=m["id"],id=f"E{i:02d}") for i,m in enumerate(models,1)]
        estimates.append({"mode":mode,"equipment":instances,"missing":unresolved,"rejected":list(dict.fromkeys(rejections))})
    return estimates


COSTS={"ship":"送料・荷下ろし・搬入","install":"据付・試運転・既存機器整備","electrical":"電気工事",
       "water":"給排水・給湯工事","vent":"排気・換気工事","gas":"ガス工事","remove":"撤去・処分"}


def estimate(equipment,inputs,missing_equipment):
    lines=[]
    today=inputs.get("target_date") or datetime.now(ZoneInfo("Asia/Tokyo")).date().isoformat()
    for e in equipment:
        expired=e["expires"] is not None and e["expires"]<today
        amount=None if expired else e["price"]
        lines.append({"equipment_id":e["id"],"variant_id":e["variant_id"],"label":e["model"],"qty":1,
                      "version":e["version"],"type":"unpriced" if amount is None else e["price_type"],
                      "provider":e["provider"],"source":e["source"],"date":e["as_of"],"expires":e["expires"],
                      "min":amount,"max":amount,"rate":e["rate"],
                      "basis":"有効期限切れ" if expired else ("保有済み" if e["price_type"]=="owned" else e["scope"]),
                      "unknown":"期限切れ" if expired else ("有効な価格資料がありません" if amount is None else None)})
    eq_min=sum(l["min"] or 0 for l in lines)
    eq_max=sum(l["max"] or 0 for l in lines)
    eq_complete=not missing_equipment and all(l["min"] is not None for l in lines)
    for label in missing_equipment:
        lines.append({"label":label,"min":None,"max":None,"type":"unpriced","rate":10,"unknown":"機種・仕様が未決定"})
    for key,label in COSTS.items():
        cost=inputs["costs"].get(key)
        lines.append({"label":label,"min":cost["min"] if cost else None,"max":cost["max"] if cost else None,
                      "rate":10,"type":"estimated" if cost else "unpriced","basis":cost["basis"] if cost else "",
                      "unknown":None if cost else "工事範囲・見積書を確認"})
    known=sum(l["min"] for l in lines if l["min"] is not None and l["type"]!="estimated")
    lo=sum(l["min"] for l in lines if l["min"] is not None and l["type"]=="estimated")
    hi=sum(l["max"] for l in lines if l["max"] is not None and l["type"]=="estimated")
    unresolved=[l["label"] for l in lines if l["min"] is None]
    total=None
    if not unresolved:
        pct=inputs["contingency"]
        reserved=((known+lo)*pct//100,(known+hi)*pct//100)
        if pct:
            lines.append({"label":"予備費","min":reserved[0],"max":reserved[1],
                          "rate":10,"type":"estimated","basis":f"税抜小計の {pct}%","unknown":None})
        def gross(field):
            total=sum(l[field] for l in lines)
            tax=sum(sum(l[field] for l in lines if l["rate"]==rate)*rate//100
                    for rate in {l["rate"] for l in lines})
            return total+tax
        total={"min":known+lo+reserved[0],"max":known+hi+reserved[1],
               "gross_min":gross("min"),"gross_max":gross("max")}
    def compare(budget,lo,hi,complete):
        if budget is None or not complete:
            return "unknown"
        return "over" if lo>budget else ("within" if hi<=budget else "range")
    return {"lines":lines,"known":known,"estimate_range":[lo,hi],"unknown":unresolved,"total":total,
            "budget":compare(inputs["budget"],total["min"] if total else 0,total["max"] if total else 0,total is not None),
            "equipment_budget":compare(inputs["equipment_budget"],eq_min,eq_max,eq_complete)}


def batches(inputs,equipment):
    """Required machine minutes accumulated across every product; no duplicated time."""
    products=inputs["products"]
    results=[]
    active_minutes=inputs["hours"]*60 if inputs["hours"] else None
    kinds=["mixer","proof","oven","rack","pack"]
    process=[k for k in kinds if (k not in {"mixer","proof"} or inputs["operation"]=="scratch")
             and (k!="pack" or inputs["packaging"])]
    for k in process:
        machines=[m for m in equipment if m["kind"]==k]
        time=[0]*len(machines)
        rows,unknown,short=[],[],[]
        for p in products:
            quantity=p["qty"]
            n_trays=(quantity+p["per_tray"]-1)//p["per_tray"]
            grams=quantity*p["grams"]
            options=[]
            for idx,m in enumerate(machines):
                if k=="mixer":
                    if m["mix_min"] is None or m["mix_max"] is None:
                        continue
                    count=int(-(-grams//int(m["mix_max"]*1000)))
                    if grams<int(m["mix_min"]*1000)*count:
                        continue
                    duration=p["mix"]*count
                elif k=="pack":
                    count=1
                    duration=p["pack"]
                else:
                    if not p["tray"] or not m["tray"] or p["tray"] not in m["tray"].split("|") or not m["trays"]:
                        continue
                    count=(n_trays+m["trays"]-1)//m["trays"]
                    duration={"oven":(p["bake"]+p["handling"])*count+p["warmup"],
                              "proof":p["proof"]*count,"rack":p["cool"]*count}[k]
                options.append((time[idx]+duration,duration,idx,count))
            if not options:
                unknown.append(p["name"])
                continue
            _,duration,idx,count=min(options)
            time[idx]+=duration
            rows.append({"product":p["name"],"dough_kg":grams/1000,"trays":n_trays,"batches":count,
                         "minutes":duration,"equipment":machines[idx]["id"]})
        if active_minutes:
            short=[m["id"] for m,t in zip(machines,time) if t>active_minutes]
        status="shortfall" if short else ("unknown" if not machines or unknown or not active_minutes or not products else "capacity")
        results.append({"kind":k,"label":CATEGORIES[k],"status":status,"minutes":sum(time),
                        "available":None if active_minutes is None else active_minutes*len(machines),
                        "peak":max(time,default=0),"spare":None if active_minutes is None else active_minutes-max(time,default=0),
                        "unknown":unknown,"short":short,"products":rows})
    return {"stages":results,"pieces":sum(p["qty"] for p in products),"minutes_per_machine":active_minutes,
            "answers_needed":["販売時刻・品目別の製造開始・温度切替・作業員の重複は工程表で確認"]}


def applicable_rules(records,as_of):
    if not as_of:
        return {}
    groups={}
    for r in records:
        if r.get("approved_by") and r.get("effective_from","9999")<=as_of and (not r.get("effective_to") or as_of<=r["effective_to"]):
            groups.setdefault(r["id"],[]).append(r)
    return groups


def facility(inputs,equipment,published,actor,geometric_issues):
    in_scope=inputs["district"]=="三鷹市" and "三鷹市" in inputs["address"] and inputs["business"]=="bread"
    active=applicable_rules(published,inputs["target_date"])
    findings=[]
    for key,label,clause,question in RULES:
        state="unknown"
        reason=question
        versions=active.get(key,[])
        ev=inputs["facts"].get(key,{})
        if not inputs["district"] or not inputs["address"] or not inputs["target_date"]:
            reason="所在地・営業予定日を確認してください。"+question
        elif not in_scope:
            state="unsupported"
            reason="対応地域・業態の範囲外です。"+question
        elif len(versions)==1:
            if ev.get("evidence") and ev.get("status") in {"fix","consult"}:
                state=ev["status"]
                reason="案件資料に記録された指摘です。"+question
            elif ev.get("evidence") and ev.get("status")=="met" and versions[0].get("predicate") in {"documented_handwash","verified_documents"}:
                groups={e["kind"] for e in equipment}
                missing=list(CHECK_ITEMS[key][i] for i in range(len(CHECK_ITEMS[key])) if i not in ev.get("checks",[]))
                missing += [CATEGORIES[k] for k in sorted(EVIDENCE_EQUIPMENT.get(key, set())-groups)]
                if missing:
                    reason="追加で資料照合が必要です。"+"、".join(missing)
                elif geometric_issues and key in {"R01","R09","R10"}:
                    reason="配置上の指摘解消後に、資料を再確認してください。"
                else:
                    state="met"
                    reason="必要な資料と該当機器を、案件版の確認記録で照合しました。"
            elif ev.get("evidence") and ev.get("status") in {"met","na"}:
                reason="案件の確認記録があります。対象条件の専門家照合を待っています。"+question
        elif in_scope and inputs["target_date"]:
            reason=("有効なルール版が競合しています。" if versions else "レビュー済みの有効なルール版がありません。")+question
        if state=="unknown" and in_scope and key=="R01" and (inputs["eat_in"] or inputs["prepared_food"]):
            state="consult"
            reason="イートイン・具材調理の提供方法を所管保健所に相談してください。"
        findings.append({"id":key,"label":label,"status":state,"clause":"別表第二 "+clause,"source":LAW,
                         "source_kind":"条例","version":versions[0]["version"] if len(versions)==1 else None,
                         "effective_from":versions[0]["effective_from"] if len(versions)==1 else None,
                         "approved_by":versions[0]["approved_by"] if len(versions)==1 else None,
                         "reason":reason,"evidence":ev.get("evidence"),"recorded_by":actor if ev else None})
    return {"findings":findings,"office":"武蔵野三鷹地域センター 食品衛生第二担当（0422-54-2209）" if in_scope else None,
            "office_url":OFFICE if in_scope else None,"guide":GUIDE if in_scope else None,
            "consult": ["メニュー、製造工程、提供方法から営業区分を確認",
                       "区画・手洗い・給排水・換気の資料と図面版を持参",
                       "日常の衛生管理計画に製造・保管と清掃工程を記録"] if in_scope else []}
