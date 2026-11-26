"""Geometry is millimetres after explicit two-axis calibration."""
import math
from collections import deque

EPS = 1e-5
KINDS = {"wall", "column", "door", "window", "stairs", "fixed", "water", "drain", "power", "gas", "exhaust"}
POINTS = {"water", "drain", "power", "gas", "exhaust", "window"}


def number(value, low=0, high=100000):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ValueError("数値を入力してください。")
    if not low <= value <= high:
        raise ValueError(f"数値は {low}～{high} の範囲で入力してください。")
    return value


def area(poly):
    return abs(sum(x1*y2-y1*x2 for (x1,y1),(x2,y2) in zip(poly, poly[1:]+poly[:1]))) / 2


def clip(poly, axis, limit, side):
    result = []
    for a, b in zip(poly[-1:] + poly[:-1], poly):
        ina, inb = (a[axis]-limit)*side >= -EPS, (b[axis]-limit)*side >= -EPS
        if ina != inb and abs(b[axis]-a[axis]) > EPS:
            t = (limit-a[axis])/(b[axis]-a[axis])
            result.append(tuple(a[i] + t*(b[i]-a[i]) for i in (0,1)))
        if inb:
            result.append(b)
    return result


def contained(rect, poly):
    x,y,w,d = rect
    if not poly or x < min(p[0] for p in poly)-EPS or y < min(p[1] for p in poly)-EPS:
        return False
    if x+w > max(p[0] for p in poly)+EPS or y+d > max(p[1] for p in poly)+EPS:
        return False
    if len(poly) == 4 and len({p[0] for p in poly}) == len({p[1] for p in poly}) == 2:
        return True
    for axis, limit, side in [(0,x,1),(0,x+w,-1),(1,y,1),(1,y+d,-1)]:
        poly = clip(poly, axis, limit, side)
    return area(poly) >= w*d-EPS


def overlap(a,b):
    x,y,w,d=a
    u,v,h,k=b
    return min(x+w,u+h)-max(x,u)>EPS and min(y+d,v+k)-max(y,v)>EPS


def grow(rect, margin):
    x,y,w,d=rect
    return x-margin,y-margin,w+2*margin,d+2*margin


def valid_polygon(poly):
    if len(poly) < 3 or len(set(map(tuple,poly))) != len(poly) or area(poly) < 1:
        return False

    def cross(a,b,c):
        return (b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])

    def on(a,b,c):
        return abs(cross(a,b,c)) < EPS and all(min(a[k],b[k])-EPS <= c[k] <= max(a[k],b[k])+EPS for k in (0,1))

    edges=list(zip(poly,poly[1:]+poly[:1]))
    for i,(a,b) in enumerate(edges):
        for j in range(i+2,len(edges)):
            if i == 0 and j == len(edges)-1:
                continue
            c,d=edges[j]
            if ((cross(a,b,c)*cross(a,b,d)<-EPS and cross(c,d,a)*cross(c,d,b)<-EPS)
                    or on(a,b,c) or on(a,b,d) or on(c,d,a) or on(c,d,b)):
                return False
    return True


def clean(raw, width, height):
    def pt(p):
        if not isinstance(p,list) or len(p)!=2:
            raise ValueError("座標には横と縦の2値が必要です。")
        return [number(p[0],0,width),number(p[1],0,height)]

    points=[pt(p) for p in raw.get("boundary",[])]
    if len(points)>48 or (points and not valid_polygon(points)):
        raise ValueError("厨房の内法を交差のない閉じた輪郭で囲ってください。")
    axes={}
    actors=[]
    for axis,i in [("x",0),("y",1)]:
        v=raw.get("axes",{}).get(axis)
        if not v:
            continue
        a,b=pt(v["a"]),pt(v["b"])
        span=abs(a[i]-b[i])
        if span<10 or abs(a[1-i]-b[1-i])>max(3,span*.035):
            raise ValueError("水平と垂直を別々に、10 px 以上の線分で校正してください。")
        mm=number(v["mm"],100,50000)
        axes[axis]={"a":a,"b":b,"mm":mm,"method":str(v.get("method","原図寸法"))[:60]}
        actors.append(mm/span)
    conflict=len(actors)==2 and max(actors)/min(actors)>1.035
    if len(raw.get("elements",[]))>100:
        raise ValueError("要素は100個までです。")
    elements=[]
    seen=set()
    for e in raw.get("elements",[]):
        if e["kind"] not in KINDS or not e.get("id") or e["id"] in seen:
            raise ValueError("図形の種類またはIDが無効です。")
        seen.add(e["id"])
        x,y=pt([e["x"],e["y"]])
        w=number(e["w"],0 if e["kind"] in POINTS else 1,width-x+EPS)
        d=number(e["d"],0 if e["kind"] in POINTS else 1,height-y+EPS)
        elements.append({"id":str(e["id"])[:50],"kind":e["kind"],"label":str(e.get("label",""))[:100],
                         "x":x,"y":y,"w":w,"d":d,"locked":e.get("locked") is True,
                         "confirmed":e.get("confirmed") is True,"entrance":e.get("entrance") is True,
                         "swing":str(e.get("swing",""))[:50],
                         "voltage":None if e.get("voltage") is None else number(e["voltage"],50,480),
                         "phase":e.get("phase") if e.get("phase") in {"single","three"} else None,
                         "amps":None if e.get("amps") is None else number(e["amps"],1,300)})
    error=raw.get("error_mm")
    return {"boundary":points,"axes":axes,"scale_conflict":conflict,"elements":elements,
            "confirmed": raw.get("confirmed") is True,"dimension_confirmed":raw.get("dimension_confirmed") is True,
            "notes":str(raw.get("notes",""))[:1000],"error_mm": None if error is None else number(error,0,1000)}


def scene(g):
    axes=g.get("axes",{})
    if set(axes)!={"x","y"} or not g.get("boundary") or g.get("scale_conflict") or not g.get("dimension_confirmed"):
        return None
    v=axes["x"]
    sx=v["mm"]/abs(v["a"][0]-v["b"][0])
    v=axes["y"]
    sy=v["mm"]/abs(v["a"][1]-v["b"][1])
    boundary=[(x*sx,y*sy) for x,y in g["boundary"]]
    ox,oy=min(p[0] for p in boundary),min(p[1] for p in boundary)
    elements=[dict(e,x=e["x"]*sx-ox,y=e["y"]*sy-oy,w=e["w"]*sx,d=e["d"]*sy) for e in g["elements"]]
    normalized=[(round(x-ox,5),round(y-oy,5)) for x,y in boundary]
    return {"poly":normalized,"elements":elements,"transform":[sx,sy,ox,oy],
            "error_mm":g["error_mm"],"confirmed":g["confirmed"] and all(e["confirmed"] for e in elements),
            "width":math.ceil(max(x for x,_ in normalized)),"depth":math.ceil(max(y for _,y in normalized))}


def rect(e):
    return tuple(e[k] for k in ("x","y","w","d"))


def footprints(p, e):
    # Clearances are left, front, right, back in the unrotated orientation (front = +y).
    x,y,angle=p["x"],p["y"],p["angle"]
    w,d=e["w"],e["d"]
    left,front,right,back=e["clearance"] or [100,650,100,100]
    if angle==90:
        w,d=d,w
        left,front,right,back=front,right,back,left
    elif angle==180:
        left,front,right,back=right,back,left,front
    elif angle==270:
        w,d=d,w
        left,front,right,back=back,left,front,right
    body=(x,y,w,d)
    reserve=(x-left,y-back,w+left+right,d+front+back)
    access={0:(x+w/2,y+d,0,1),90:(x,y+d/2,-1,0),
            180:(x+w/2,y,0,-1),270:(x+w,y+d/2,1,0)}[angle]
    return body,reserve,access


def utility_match(e, point):
    if not point.get("confirmed"):
        return None
    if point["kind"] != "power":
        return True
    power=e.get("power")
    if not power or not all(point.get(k) for k in ("voltage","phase","amps")):
        return None
    return (point["voltage"]==power["voltage"] and point["phase"]==power["phase"]
            and point["amps"]>=power["amps"])


def routes(scene, equipment, positions, aisle, error):
    """Conservative square swept envelope for orthogonal transport and turns."""
    limit=aisle/2+error
    step=max(125,math.ceil(max(scene["width"],scene["depth"])/90))
    obs=[grow(rect(e),error) for e in scene["elements"] if e["kind"] not in POINTS | {"door"}]
    obs += [grow(footprints(p,e)[0],error) for p,e in zip(positions,equipment,strict=True)]
    doors=[e for e in scene["elements"] if e["kind"]=="door" and e["entrance"] and e["confirmed"]]
    if not doors:
        return {"unknown":["搬入口の有効幅・開閉域を確認"],"violations":[],"segments":[],"distance_m":None}
    if any(min(e["w"],e["d"]) < 1 for e in doors):
        return {"unknown":["搬入口の開閉域を確認"],"violations":[],"segments":[],"distance_m":None}
    if max(max(e["w"],e["d"]) for e in doors) < aisle+2*error-EPS:
        return {"unknown":[],"violations":["指定した運搬幅に対して搬入口の有効幅が不足"],"segments":[],"distance_m":None}

    def clear(a,b):
        region=(min(a[0],b[0])-limit,min(a[1],b[1])-limit,abs(a[0]-b[0])+2*limit,abs(a[1]-b[1])+2*limit)
        return contained(region,scene["poly"]) and not any(overlap(region,o) for o in obs)

    def nearest(index, target):
        base=tuple(round(v/step) for v in target)
        offsets=range(-2,3)
        choices=[(base[0]+dx,base[1]+dy) for dx in offsets for dy in offsets if (base[0]+dx,base[1]+dy) in index]
        for cell in sorted(choices,key=lambda c: math.dist(target,(c[0]*step,c[1]*step))):
            end=cell[0]*step,cell[1]*step
            for corner in ((target[0],end[1]),(end[0],target[1])):
                if clear(target,corner) and clear(corner,end):
                    return cell,[target,corner,end]
        return None,[]

    nodes={(x,y) for x in range(1,math.ceil(scene["width"]/step)) for y in range(1,math.ceil(scene["depth"]/step))
           if clear((x*step,y*step),(x*step,y*step))}
    starts=[]
    for door in doors:
        for j in (0.25,0.5,0.75):
            candidate=(door["x"]+door["w"]*j,door["y"]+door["d"]*j)
            cell,tail=nearest(nodes,candidate)
            if cell is not None:
                starts.append((cell,tail))
    if not starts:
        return {"unknown":[],"violations":["選択された搬入口から通れる経路を確認できません"],"segments":[],"distance_m":None}

    edges={}
    def neighbors(a):
        if a not in edges:
            x,y=a
            edges[a]=[b for b in ((x+1,y),(x-1,y),(x,y+1),(x,y-1))
                      if b in nodes and clear((x*step,y*step),(b[0]*step,b[1]*step))]
        return edges[a]

    def tree(root):
        paths={root:None}
        queue=deque([root])
        while queue:
            a=queue.popleft()
            for b in neighbors(a):
                if b not in paths:
                    paths[b]=a
                    queue.append(b)
        return paths

    root,tail=starts[0]
    paths=tree(root)
    violations,segments=[],[]
    targets=[]
    for p,e in zip(positions,equipment,strict=True):
        _,_,(x,y,dx,dy)=footprints(p,e)
        choices=[nearest(nodes,(x+dx*(limit+error+extra),y+dy*(limit+error+extra))) for extra in (2,150,300)]
        match=next(((c,t) for c,t in choices if c in paths),None)
        if match:
            targets.append((e,match[0],match[1]))
        else:
            violations.append(f'{e["model"]} の作業面まで指定幅の経路が見つかりません')
    if violations:
        return {"unknown":[],"violations":violations,"segments":[],"distance_m":None}

    def link(source_cell,source_tail,target_cell,target_tail):
        parents=paths if source_cell==root else tree(source_cell)
        walk=[target_cell]
        while parents[walk[-1]] is not None:
            walk.append(parents[walk[-1]])
        return source_tail+[(a*step,b*step) for a,b in reversed(walk)]+list(reversed(target_tail))

    order={"storage":0,"cold":1,"mixer":2,"bench":3,"proof":4,"oven":5,"rack":6,"pack":7}
    process=sorted((v for v in targets if v[0]["kind"] in order),key=lambda v:order[v[0]["kind"]])
    source_cell,source_tail=root,tail
    distance=0
    for _,cell,target_tail in process:
        line=link(source_cell,source_tail,cell,target_tail)
        distance+=sum(math.dist(a,b) for a,b in zip(line,line[1:]))
        segments.append(line)
        source_cell,source_tail=cell,target_tail
    return {"unknown":[],"violations":[],"segments":segments,"distance_m":round(distance/1000,1)}


def inspect(scene, equipment, positions, inputs, *, walking=True):
    """Use original polygons and directional clearance even for rounded solver proposals."""
    if {p["id"] for p in positions} != {e["id"] for e in equipment} or len(positions)!=len(equipment):
        raise ValueError("機器一覧と配置の対応が一致しません。")
    positions={p["id"]:p for p in positions}
    ordered=[positions[e["id"]] for e in equipment]
    blockers=[e for e in scene["elements"] if e["kind"] not in POINTS]
    error=scene["error_mm"] or 0
    boxes=[]
    issues=[]
    unknown=[]
    if not scene["confirmed"]:
        unknown.append("内法・固定物・開口を確認")
    if scene["error_mm"] is None:
        unknown.append("寸法誤差の上限を確認")
    if not inputs.get("aisle"):
        unknown.append("運搬物と作業者に必要な通路幅を確認")
    if any(e["kind"]=="door" and not e["swing"] for e in blockers):
        unknown.append("扉の開閉方向と有効開口を確認")
    circuits=set()
    for p,e in zip(ordered,equipment,strict=True):
        body,reserve,_=footprints(p,e)
        safe=grow(reserve,error)
        model=e["model"]
        if p.get("locked_position") or e.get("fixed_position"):
            original=e.get("fixed_position")
            if original and any(abs(p[k]-original[k])>EPS for k in ("x","y","angle")):
                issues.append(f"{model} が固定位置から移動しています")
        if not contained(safe,scene["poly"]):
            issues.append(f"{model} の本体・離隔が厨房境界を越えます")
        for o in blockers:
            if overlap(safe,grow(rect(o),error)):
                issues.append(f'{model} の操作・保守域と {o.get("label") or o["kind"]} が干渉します')
        for ob,os,n in boxes:
            if overlap(grow(body,error),os) or overlap(ob,safe):
                issues.append(f"{model} と {n} の本体・操作域が干渉します")
        boxes.append((grow(body,error),safe,model))
        if e["clearance"] is None or not e.get("clearance_source"):
            unknown.append(f"{model} の設置離隔・扉の開閉域")
        height=inputs.get("ceiling")
        if height is not None and e.get("h") is not None and e["h"]+error>height:
            issues.append(f"{model} の設置高が有効天井高を超えます")
        for kind in e.get("needs",[]):
            points=[v for v in scene["elements"] if v["kind"]==kind]
            reach=e.get("utility_reach",{}).get(kind)
            if reach is None or not points:
                unknown.append(f"{model} の {kind} 接続位置・条件")
                continue
            nearby=[v for v in points if math.dist((body[0]+body[2]/2,body[1]+body[3]/2),(v["x"],v["y"]))+2*error <= reach]
            matched=sorted((v for v in nearby if utility_match(e,v) is True),key=lambda v:v["id"])
            if kind=="power":
                matched=[v for v in matched if v["id"] not in circuits]
            if matched and kind=="power":
                circuits.add(matched[0]["id"])
            if not matched:
                if not inputs.get("utilities_complete") or any(utility_match(e,v) is None for v in nearby):
                    unknown.append(f"{model} の {kind} 接続を確認")
                else:
                    issues.append(f"{model} の {kind} 接続条件を満たす未使用の接続先がありません")
    walking_result={"unknown":[],"violations":[],"segments":[],"distance_m":None}
    if walking and not issues:
        if inputs.get("aisle"):
            walking_result=routes(scene,equipment,ordered,inputs["aisle"],error)
        else:
            walking_result["unknown"].append("作業・搬入経路の必要幅が未登録")
    return {"violations":list(dict.fromkeys(issues+walking_result["violations"])),
            "unknown":list(dict.fromkeys(unknown+walking_result["unknown"])),
            "walking":walking_result,
            "installation_unknown":[label for value,label in [
                (inputs.get("ceiling"),"天井高と梁"),(inputs.get("loading"),"搬入梱包寸法・段差・階段"),
                (inputs.get("floor_load"),"床荷重と設置時重量")] if not value]}
