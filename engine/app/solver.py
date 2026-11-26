import itertools
import math
import time

from .geometry import POINTS, area, contained, footprints, grow, inspect, overlap, rect, scene, utility_match
from .planning import assortment, batches, digest, estimate, facility

ENGINE="discrete-beam/1.1"
TITLES={"cost":"初期費用を抑える案","flow":"作業動線を重視する案","capacity":"生産余力を確保する案"}
ORDER={"storage":0,"cold":1,"mixer":2,"bench":3,"proof":4,"oven":5,"rack":6,"pack":7,"sink":8,"handwash":9}


def anchors(s, machine, inputs, step):
    if machine["fixed_position"]:
        variants=[machine["fixed_position"]]
    else:
        variants=[]
        for angle in (0,90,180,270):
            _,env,_=footprints({"x":0,"y":0,"angle":angle},machine)
            left,top,w,d=grow(env,s["error_mm"] or 0)
            x_low=math.ceil(-left)
            y_low=math.ceil(-top)
            x_hi=math.floor(s["width"]-left-w)
            y_hi=math.floor(s["depth"]-top-d)
            if x_hi<x_low or y_hi<y_low:
                continue
            xs=sorted(set(range(x_low,x_hi+1,step))|{x_hi})
            ys=sorted(set(range(y_low,y_hi+1,step))|{y_hi})
            for i,x in enumerate(xs):
                for j,y in enumerate(ys):
                    if i in (0,1,len(xs)-2,len(xs)-1) or j in (0,1,len(ys)-2,len(ys)-1) or (i%2==0 and j%2==0):
                        variants.append({"x":x,"y":y,"angle":angle})
    out=[]
    error=s["error_mm"] or 0
    fixed=[grow(rect(e),error) for e in s["elements"] if e["kind"] not in POINTS]
    for raw in variants:
        p=dict(raw,id=machine["id"],locked_position=bool(machine["fixed_position"]))
        body,reserve,action=footprints(p,machine)
        if not contained(grow(reserve,error),s["poly"]) or any(overlap(grow(reserve,error),f) for f in fixed):
            continue
        safety=grow(body,error)
        separation=grow(reserve,error)
        if inputs.get("aisle"):
            x,y,dx,dy=action
            side=inputs["aisle"]/2+error
            forward=inputs["aisle"]+2*error+10
            a=(x-side if not dx else min(x,x+dx*forward),
               y-side if not dy else min(y,y+dy*forward),
               2*side if not dx else forward,2*side if not dy else forward)
            if not contained(a,s["poly"]) or any(overlap(a,f) for f in fixed):
                continue
            u,v,w,d=separation
            r,t,k,n=a
            separation=(min(u,r),min(v,t),max(u+w,r+k)-min(u,r),max(v+d,t+n)-min(v,t))
        x,y,w,d=safety
        wall=min(x,y,s["width"]-x-w,s["depth"]-y-d)
        if inputs["utilities_complete"]:
            incompatible=False
            for kind,reach in machine.get("utility_reach",{}).items():
                points=[e for e in s["elements"] if e["kind"]==kind]
                values=[utility_match(machine,e) for e in points if math.dist((x+w/2,y+d/2),(e["x"],e["y"]))+2*error<=reach]
                if points and not any(v is not False for v in values):
                    incompatible=True
                    break
            if incompatible:
                continue
        out.append((p,safety,separation,action,wall))
    return out


def search(s,equipment,inputs,mode,deadline,cancelled,step):
    ordered=sorted(equipment,key=lambda m:(not bool(m["fixed_position"]),
                   ORDER.get(m["kind"],10) if mode=="flow" else -m["w"]*m["d"],m["id"]))
    candidates={m["id"]:anchors(s,m,inputs,step) for m in ordered}
    unavailable=[m["model"] for m in ordered if not candidates[m["id"]]]
    if unavailable:
        return [],[f"{v}：探索格子の候補位置に収まりません" for v in unavailable],"no_solution_on_grid"
    beam=[(0,[])]
    beam_limit=20
    for m in ordered:
        if time.monotonic()>=deadline or cancelled():
            return [],[],"time_limit" if not cancelled() else "cancelled"
        best=[]
        for cost,previous in beam:
            for choice in candidates[m["id"]]:
                p,body,clearance,action,wall=choice
                if any(overlap(body,other[2]) or overlap(clearance,other[1]) for other in previous):
                    continue
                spread=(abs(action[0]-previous[-1][3][0])+abs(action[1]-previous[-1][3][1])) if previous else 0
                center_x,center_y=s["width"]/2,s["depth"]/2
                facing=-(center_x-action[0])*action[2]-(center_y-action[1])*action[3]
                direction_penalty=max(0,facing)
                center_bias=(p["x"] if mode=="cost" else (s["width"]-p["x"] if mode=="capacity" else p["y"]))*0.015
                value=cost+wall*(2.4 if mode!="flow" else 1.5)+spread*(.23 if mode!="flow" else .9)+direction_penalty+center_bias
                best.append((value,previous+[choice]))
        if not best:
            return [],[f'周辺の障害物・機器の必要領域と {m["model"]} の組み合わせを確認してください。'],"no_solution_on_grid"
        best.sort(key=lambda v:v[0])
        beam=[]
        used=set()
        for score,layout in best:
            last=layout[-1][0]
            key=(last["x"]//max(step*2,1),last["y"]//max(step*2,1),last["angle"])
            if key in used:
                continue
            used.add(key)
            beam.append((score,layout))
            if len(beam)==beam_limit:
                break
    proposals=[]
    failures=set()
    for _,layout in beam[:18]:
        if time.monotonic()>=deadline or cancelled():
            return proposals,sorted(failures),"time_limit" if not cancelled() else "cancelled"
        positions=[p[0] for p in layout]
        lookup={p["id"]:p for p in positions}
        positions=[lookup[m["id"]] for m in equipment]
        verification=inspect(s,equipment,positions,inputs)
        if verification["violations"]:
            failures.update(verification["violations"])
        else:
            proposals.append((positions,verification))
            if len(proposals)>=3:
                break
    return proposals,sorted(failures)[:10],"feasible" if proposals else "independent_check_rejected"


def evaluate(plan, snapshots, actor, *, rerun=True):
    inputs=snapshots["inputs"]
    s=scene(snapshots["geometry"])
    equipment=plan["equipment"]
    positions=plan["positions"]
    if s is None:
        check={"violations":[],"unknown":["縦横の基準寸法と厨房内法を確認してください"],
               "walking":{"segments":[],"distance_m":None},"installation_unknown":[]}
    elif not positions:
        raise ValueError("機器の配置がありません。")
    else:
        check=inspect(s,equipment,positions,inputs) if rerun else plan["check"]
    budget=estimate(equipment,inputs,plan["missing"])
    production=batches(inputs,equipment)
    verdict=facility(inputs,equipment,snapshots["rules"],actor,check["violations"])
    ready=s is not None and not check["unknown"] and not check["violations"] and not plan["missing"]
    status="concept" if s is None else ("consultation" if ready else "reference")
    if check["violations"]:
        status="editing_invalid"
    return dict(plan,check=check,estimate=budget,production=production,facility=verdict,stage=status,
                scene=s,room_area=round(area(s["poly"])/1000000,2) if s else None)


def generate(snapshot,actor,cancelled=lambda:False,progress=lambda *_:None,budget_seconds=22):
    start=time.monotonic()
    s=scene(snapshot["geometry"])
    inputs=snapshot["inputs"]
    states=[]
    errors=[]
    passes=[]
    published=[]
    keys=set()
    options=assortment(inputs,snapshot["catalog"])
    for i,item in enumerate(options):
        if cancelled():
            break
        progress(20+24*i,f'{TITLES[item["mode"]]}を探索中')
        eq=item["equipment"]
        plan=dict(item,title=TITLES[item["mode"]],positions=[])
        if s is None:
            key=tuple(m["variant_id"] for m in eq)
            if key not in keys:
                keys.add(key)
                published.append(evaluate(plan,snapshot,actor))
            states.append("concept")
            continue
        if not eq:
            states.append("input_missing")
            errors.append("配置可能な仕様の機器を登録してください。")
            continue
        step=max(175,math.ceil(max(s["width"],s["depth"])/36))
        deadline=min(start+budget_seconds,time.monotonic()+budget_seconds/3)
        attempts,why,state=search(s,eq,inputs,item["mode"],deadline,cancelled,step)
        passes.append({"objective":item["mode"],"ordering":item["mode"],"grid_mm":step,"state":state})
        if not attempts and state not in {"time_limit","cancelled"}:
            alternate="flow" if item["mode"]!="flow" else "cost"
            offset_step=max(125,step*3//4)
            attempts,second_reason,state=search(s,eq,inputs,alternate,deadline,cancelled,offset_step)
            passes.append({"objective":item["mode"],"ordering":alternate,"grid_mm":offset_step,"state":state})
            why+=second_reason
        states.append(state)
        errors+=why
        candidates=[]
        for positions,check in attempts:
            candidate=evaluate(dict(plan,positions=positions,check=check),snapshot,actor,rerun=False)
            if candidate["estimate"]["equipment_budget"]=="over" or candidate["estimate"]["budget"]=="over":
                errors.append("金額が揃った予算枠を超過する候補を除外しました。機器または条件を確認してください。")
                continue
            if any(p["status"]=="shortfall" for p in candidate["production"]["stages"]):
                errors.append("既知の仕様では必要な製造時間に収まらない候補を除外しました。機器台数・稼働時間・製品構成を確認してください。")
                continue
            candidates.append(candidate)
        candidates.sort(key=lambda result:result["check"]["walking"]["distance_m"] or float("inf"))
        for candidate in candidates:
            uniq=digest([[m["variant_id"],p["angle"],round(p["x"]/500),round(p["y"]/500)]
                         for m,p in zip(candidate["equipment"],candidate["positions"],strict=True)])
            old=[l for l in published if [m["variant_id"] for m in l["equipment"]]==[m["variant_id"] for m in candidate["equipment"]]]
            distance=candidate["check"]["walking"]["distance_m"]
            distinct=all(distance is not None and l["check"]["walking"]["distance_m"] is not None
                         and abs(distance-l["check"]["walking"]["distance_m"])>=2 for l in old)
            if uniq not in keys and distinct:
                keys.add(uniq)
                published.append(candidate)
                break
    state=("concept" if s is None else "feasible") if published else (
        "time_limit" if "time_limit" in states else ("cancelled" if cancelled() else "no_verified_solution"))
    return {"plans":published,"run":{"input_hash":digest(snapshot),"engine":ENGINE,"seed":0,"time_limit_s":budget_seconds,
             "seconds":round(time.monotonic()-start,3),"state":state,"passes":states,"search_details":passes,"beam_width":20,"gap":None,
             "grid_mm":None if not s else max(175,math.ceil(max(s["width"],s["depth"])/36)),
             "reasons":list(dict.fromkeys(errors))[:14]}}
