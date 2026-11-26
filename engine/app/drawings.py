import csv
import hashlib
import io
import math
import re
import shutil
import struct
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections import Counter
from pathlib import Path

from .reading import line_runs, recognized, room_hypothesis

MAX_BYTES=50*1024*1024
PNG=b"\x89PNG\r\n\x1a\n"


def command(args,timeout=25):
    try:
        p=subprocess.run(args,capture_output=True,timeout=timeout,check=False)
    except FileNotFoundError as e:
        raise ValueError(f"{args[0]} が見つかりません。環境のセットアップを確認してください。") from e
    except subprocess.TimeoutExpired as e:
        raise ValueError(f"{args[0]} の読取りが時間内に終わりませんでした。") from e
    if p.returncode:
        raise ValueError(f"図面を読み取れませんでした（{args[0]}）。破損、暗号化、形式を確認してください。")
    return p.stdout


def parse_input(source:Path):
    with source.open("rb") as f:
        head=f.read(32)
    if head.startswith(b"%PDF-"):
        report=command(["pdfinfo",str(source)]).decode("utf-8","replace")
        if re.search(r"^Encrypted:\s+yes",report,re.M):
            raise ValueError("パスワードまたは暗号化付き PDF は取り込めません。")
        count=re.search(r"^Pages:\s+(\d+)",report,re.M)
        if not count or not 1<=int(count[1])<=10:
            raise ValueError("PDF は1〜10ページに分けてください。")
        return "pdf",int(count[1])
    if head.startswith(b"\xff\xd8\xff"):
        return "jpg",1
    if head.startswith(PNG):
        return "png",1
    raise ValueError("PDF、JPEG、PNG のファイルを指定してください。")


def px_size(path):
    head=path.read_bytes()[:24]
    if head[:8]!=PNG or len(head)!=24:
        raise ValueError("プレビュー画像を作成できません。")
    return struct.unpack(">II",head[16:24])


def validate_raster(source):
    raw=command(["ffprobe","-v","error","-select_streams","v:0","-show_entries","stream=width,height","-of","csv=p=0:s=x",str(source)])
    try:
        w,h=map(int,raw.strip().split(b"x"))
    except ValueError as e:
        raise ValueError("画像のサイズを確認できませんでした。") from e
    if min(w,h)<150:
        raise ValueError("画像が小さすぎます。150 px 以上の図面を用意してください。")
    if max(w,h)>16000 or w*h>45_000_000:
        raise ValueError("画像の画素数が上限を超えています。")


def native_words(source,page,width,height):
    raw=command(["pdftotext","-f",str(page),"-l",str(page),"-bbox-layout",str(source),"-"])
    if not raw:
        return []
    root=ET.fromstring(raw)
    sheet=next((e for e in root.iter() if e.tag.rsplit("}",1)[-1]=="page"),None)
    if sheet is None:
        return []
    sx=width/float(sheet.get("width"))
    sy=height/float(sheet.get("height"))
    return [{"text":e.text,"box":[round(float(e.get(k))*scale,2) for k,scale in
             (("xMin",sx),("yMin",sy),("xMax",sx),("yMax",sy))],"method":"pdf_text","confidence":None}
            for e in sheet.iter() if e.tag.rsplit("}",1)[-1]=="word" and e.text][:3000]


def raster_words(path):
    if not shutil.which("tesseract"):
        return [],"Tesseract が見つからないため OCR は未実行です。"
    available=command(["tesseract","--list-langs"]).decode("utf-8","replace").splitlines()
    language="jpn+eng" if "jpn" in available and "eng" in available else ("jpn" if "jpn" in available else "eng")
    data=command(["tesseract",str(path),"stdout","-l",language,"--psm","11","tsv"],timeout=34)
    words=[]
    for r in csv.DictReader(io.StringIO(data.decode("utf-8","replace")),delimiter="\t"):
        if r.get("level")!="5" or not (r.get("text") or "").strip() or r.get("conf") is None:
            continue
        x,y,w,h=(int(r[k]) for k in ("left","top","width","height"))
        words.append({"text":r["text"],"box":[x,y,x+w,y+h],"method":"ocr","confidence":round(float(r["conf"]))})
    note=None if "jpn" in language else "日本語OCRの辞書が未導入です。数字・英字を抽出しました。"
    return words[:3000],note


def vector_lines(source,page,folder,w,h):
    path=folder/"vector.svg"
    command(["pdftocairo","-f",str(page),"-l",str(page),"-svg",str(source),str(path)])
    if not path.exists() or path.stat().st_size>10*1024*1024:
        return []
    root=ET.parse(path).getroot()
    view=[float(x) for x in root.get("viewBox","0 0 0 0").replace(","," ").split()]
    if len(view)!=4 or not view[2] or not view[3]:
        return []
    out=[]
    for elem in root.iter():
        if not elem.tag.endswith("}path") or "stroke:none" in elem.get("style",""):
            continue
        data=elem.get("d","")
        if len(data)>80000:
            continue
        nc=r"[-+]?(?:\d+(?:\.\d*)?|\.\d+)"
        op=list(re.finditer(r"([ML])\s*("+nc+r")\s+("+nc+r")|([ZzCcQqSsAaHhVv])",data))
        matrix=elem.get("transform","")
        if matrix and not re.fullmatch(r"matrix\([^)]*\)",matrix):
            continue
        factors=[float(x) for x in re.findall(nc,matrix)] if matrix else [1,0,0,1,0,0]
        if len(factors)!=6:
            continue
        a,b,c,d,tx,ty=factors
        current=begin=None
        for item in op:
            if item[1] in ("M","L"):
                x,y=float(item[2]),float(item[3])
                nxt=((a*x+c*y+tx-view[0])*w/view[2],(b*x+d*y+ty-view[1])*h/view[3])
            elif item[4] in ("Z","z"):
                nxt=begin
            else:
                current=None
                continue
            if item[1]=="M":
                begin=nxt
            elif current and nxt and math.dist(current,nxt)>min(w,h)*.045 and (
                    abs(current[0]-nxt[0])<3 or abs(current[1]-nxt[1])<3):
                out.append({"line":[round(v,2) for v in (*current,*nxt)],"method":"pdf_vector",
                            "span":round(math.dist(current,nxt),2)})
            current=nxt
    return sorted(out,key=lambda x:-x["span"])[:100]


def extract(source,kind,page,preview):
    with tempfile.TemporaryDirectory(dir=preview.parent,prefix="extract-") as directory:
        folder=Path(directory)
        image=folder/"view.png"
        pgm=folder/"view.pgm"
        warnings=[]
        if kind=="pdf":
            prefix=["pdftoppm","-f",str(page),"-l",str(page),"-singlefile","-scale-to","1500"]
            command(prefix+["-png",str(source),str(folder/"view")])
            command(prefix+["-gray",str(source),str(folder/"view")])
        else:
            validate_raster(source)
            args=["ffmpeg","-nostdin","-v","error","-i",str(source),"-frames:v","1","-vf",
                  "scale=1500:1500:force_original_aspect_ratio=decrease"]
            command(args+[str(image)])
            command(args+["-pix_fmt","gray",str(pgm)])
        w,h=px_size(image)
        if min(w,h)<150:
            raise ValueError("読み取りに必要な解像度がありません。")
        raster,ink=line_runs(pgm)
        try:
            vector=vector_lines(source,page,folder,w,h) if kind=="pdf" else []
            native=native_words(source,page,w,h) if kind=="pdf" else []
        except (ET.ParseError,ValueError,OverflowError):
            vector,native=[],[]
            warnings.append("PDF の線・文字データを抽出できませんでした。")
        try:
            ocr,note=raster_words(image)
            if note:
                warnings.append(note)
        except ValueError:
            ocr=[]
            warnings.append("画像OCRが完了しませんでした。原図から手動確認してください。")
        primary=vector or raster
        room=room_hypothesis(primary,w,h)
        if not room:
            warnings.append("閉じた厨房境界を特定できませんでした。内法を原図上で指定してください。")
        if not native and not ocr or ink is not None and ink<.001:
            warnings.append("注記が少ないか不鮮明です。元図の画質と傾きを確認してください。")
        warnings.append("回転・遠近・記号と寸法線の対応は原図で確認してください。")
        image.replace(preview)
    return {"width":w,"height":h,"page":page,"lines":primary[:80],"evidence":recognized(native+ocr),
            "boundary":room,"warnings":warnings,"ports":dict(Counter(x["method"] for x in native+ocr)),
            "engine":"Poppler + Tesseract / v1","preview_sha256":hashlib.sha256(preview.read_bytes()).hexdigest()}
