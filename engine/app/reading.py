"""Spatial and text evidence shared by desktop and browser reading."""
import re


def line_runs(pgm):
    raw=pgm.read_bytes()
    m=re.match(rb"P5\s+(\d+)\s+(\d+)\s+255\s",raw)
    if not m:
        return [],None
    w,h=map(int,m.groups())
    pixels=raw[m.end():]
    if len(pixels)!=w*h:
        return [],None
    dark=re.compile(rb"[\x00-\x90]{20,}")
    proposals=[]
    for transpose,side,step in ((False,h,w),(True,w,h)):
        spans={}
        for i in range(side):
            line=pixels[i::w] if transpose else pixels[i*w:(i+1)*w]
            for m in dark.finditer(line):
                if m.end()-m.start()<max(25,step*.04):
                    continue
                key=(round(m.start()/5),round(m.end()/5))
                bucket=spans.setdefault(key,[])
                bucket.append((i,m.start(),m.end()))
        for coords in spans.values():
            if len(coords)<2:
                continue
            groups=[[]]
            for item in coords:
                if groups[-1] and item[0]>groups[-1][-1][0]+2:
                    groups.append([])
                groups[-1].append(item)
            for group in groups:
                l,r=min(t[1] for t in group),max(t[2] for t in group)
                t=round(sum(t[0] for t in group)/len(group),1)
                line=[t,l,t,r] if transpose else [l,t,r,t]
                proposals.append({"line":line,"method":"raster_line","span":r-l})
    return sorted(proposals,key=lambda x:-x["span"])[:100],round(sum(v<145 for v in pixels)/len(pixels),4)


def room_hypothesis(lines,w,h):
    horiz=[]
    vert=[]
    for row in lines[:90]:
        x,y,u,v=row["line"]
        if abs(y-v)<4 and abs(u-x)>w*.18:
            horiz.append((min(x,u),max(x,u),(v+y)/2))
        if abs(x-u)<4 and abs(v-y)>h*.18:
            vert.append((min(y,v),max(y,v),(x+u)/2))
    best=None
    for a in horiz[:30]:
        for b in horiz[:30]:
            if b[2]-a[2]<h*.2:
                continue
            for c in vert[:30]:
                if max(abs(a[0]-c[2]),abs(b[0]-c[2]),abs(c[0]-a[2]),abs(c[1]-b[2]))>18:
                    continue
                for d in vert[:30]:
                    if max(abs(a[1]-d[2]),abs(b[1]-d[2]),abs(d[0]-a[2]),abs(d[1]-b[2]))>18 or d[2]-c[2]<w*.2:
                        continue
                    score=(b[2]-a[2])*(d[2]-c[2])
                    if best is None or score>best[0]:
                        best=(score,[[c[2],a[2]],[d[2],a[2]],[d[2],b[2]],[c[2],b[2]]])
    return best[1] if best else []


def recognized(words):
    findings=[]
    patterns={"door":r"扉|ドア|DOOR|入口","window":r"窓|WINDOW","stairs":r"階段|STAIR",
              "wall":r"壁|WALL","column":r"柱|COLUMN","water":r"給水|WATER","drain":r"排水|DRAIN",
              "power":r"電源|POWER|単相|三相","fixed":r"シンク|オーブン|OVEN|SINK|冷蔵|手洗"}
    for f in words:
        clean=f["text"].replace(",","").replace("，","").strip()
        dim=re.fullmatch(r"(\d{3,5})(?:\s*[mｍ]{2})?",clean,re.I)
        kind=next((k for k,p in patterns.items() if re.search(p,clean,re.I)),None)
        if not dim and not kind:
            continue
        findings.append(dict(f,kind="dimension" if dim else kind,mm=int(dim[1]) if dim else None,confirmed=False))
    for f in findings:
        x,y,u,v=f["box"]
        for other in findings:
            if f["kind"]!="dimension" or other["kind"]!="dimension" or f["method"]==other["method"]:
                continue
            a,b,c,d=other["box"]
            if min(u,c)>max(x,a) and min(v,d)>max(y,b) and f["mm"]!=other["mm"]:
                f["disagreement"]=True
    return findings[:180]
