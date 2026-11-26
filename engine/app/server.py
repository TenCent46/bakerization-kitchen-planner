from __future__ import annotations
import argparse
import base64
import binascii
import getpass
import hashlib
import http.cookies
import json
import logging
import mimetypes
import re
import shutil
import sqlite3
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, quote, urlsplit

from . import drawings, exports, geometry, planning, sample, solver
from .next_export import DEFAULT_CSP, NextExport
from .store import Database, Problem, access, audit, change, decoded, encode, expected, now, state, token

WEB=Path(__file__).with_name("web")
LOG=logging.getLogger("kitchen")
JSON_LIMIT=8*1024*1024
SESSION_TTL=12*60*60

def initial(demo=False):
    return {"inputs":planning.clean_inputs({},demo),"geometry":{},"drawing":None,
            "reading":None,"confirmed_by":None,"event":"作成"}


def catalog(c,demo=False):
    current={e["id"]:e for e in planning.select_catalog(demo)}
    for row in c.execute("SELECT data FROM equipment WHERE approver IS NOT NULL ORDER BY rowid"):
        e=decoded(row["data"])
        current[e["id"]]=e
    return list(current.values())


def snapshot(c,s,demo):
    return {"inputs":s["inputs"],"geometry":s["geometry"],"drawing":s["drawing"],
            "catalog":catalog(c,demo),"rules":[dict(decoded(r["data"]),approved_by=r["approver"])
                                             for r in c.execute("SELECT * FROM rules WHERE approver IS NOT NULL")]}


def list_job(j):
    return {k:j[k] for k in ("id","version","kind","status","progress","message","created")} | {
        "result":decoded(j["result"]) if j["result"] else None}


def add_job(c,p,actor,kind,payload,key=None):
    if key:
        match=c.execute("SELECT * FROM jobs WHERE project=? AND actor=? AND key=?",(p["id"],actor,key)).fetchone()
        if match:
            if match["kind"]!=kind or match["version"]!=p["version"] or decoded(match["payload"])!=payload:
                raise Problem(409,"idempotency_conflict","再送キーが別の操作・版です。")
            return list_job(match)
    row=(token(),p["id"],p["version"],kind,actor,encode(payload),key,"queued",0,"処理待ち",None,now())
    c.execute("INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",row)
    audit(c,p["id"],actor,"job."+kind,{"version":p["version"],"job":row[0]})
    return list_job(c.execute("SELECT * FROM jobs WHERE id=?",(row[0],)).fetchone())


class Worker:
    def __init__(self,db):
        self.db=db
        self.stop=threading.Event()
        self.wake=threading.Event()

    def start(self):
        with self.db.transaction() as c:
            c.execute("UPDATE jobs SET status='queued',progress=0,message='再開待ち' WHERE status='running'")
        self.thread=threading.Thread(target=self.loop,name="kitchen-worker",daemon=True)
        self.thread.start()

    def loop(self):
        while not self.stop.is_set():
            try:
                with self.db.transaction() as c:
                    row=c.execute("SELECT * FROM jobs WHERE status='queued' ORDER BY rowid LIMIT 1").fetchone()
                    if row:
                        c.execute("UPDATE jobs SET status='running',progress=5,message=? WHERE id=?",("処理を開始",row["id"]))
                if row:
                    self.execute(dict(row))
                    continue
            except Exception:
                LOG.exception("job worker")
            self.wake.wait(.55)
            self.wake.clear()

    def execute(self,j):
        jid,pid,version=j["id"],j["project"],j["version"]
        payload=decoded(j["payload"])
        preview=None
        def cancelled():
            with self.db.transaction(False) as c:
                row=c.execute("SELECT status FROM jobs WHERE id=?",(jid,)).fetchone()
                return not row or row["status"]!="running"
        def progress(pct,msg):
            with self.db.transaction() as c:
                c.execute("UPDATE jobs SET progress=?,message=? WHERE id=? AND status='running'",(pct,msg,jid))
        try:
            if j["kind"]=="extract":
                progress(15,"原図を画像化し、線と文字を照合中")
                drawing=payload["drawing"]
                preview=self.db.files/(jid+".png")
                found=drawings.extract(self.db.files/drawing["id"],drawing["kind"],payload["page"],preview)
                result=None
            else:
                result=solver.generate(payload["snapshot"],j["actor"],cancelled,progress)
            with self.db.transaction() as c:
                job=c.execute("SELECT status FROM jobs WHERE id=?",(jid,)).fetchone()
                if not job or job["status"]!="running":
                    if preview:
                        preview.unlink(missing_ok=True)
                    return
                p=c.execute("SELECT * FROM projects WHERE id=?",(pid,)).fetchone()
                if p["version"]!=version:
                    if preview:
                        preview.unlink(missing_ok=True)
                    c.execute("UPDATE jobs SET status='superseded',progress=100,message=? WHERE id=?",
                              ("計算中に条件が更新されました。現在の版で実行してください。",jid))
                    return
                if j["kind"]=="extract":
                    s=state(c,p)
                    s["geometry"]=geometry.clean({"boundary":found["boundary"]},found["width"],found["height"])
                    s["reading"]=dict(found,preview=jid)
                    s["drawing"]["page"]=payload["page"]
                    s["confirmed_by"]=None
                    s["event"]="図面を抽出"
                    n=change(c,p,s,j["actor"],"drawing.extract")
                    output={"version":n,"drawing_id":drawing["id"],"page":payload["page"]}
                    status="needs_input"
                    msg="抽出完了。基準寸法と厨房範囲を確認してください。"
                else:
                    ids=[]
                    for plan in result["plans"]:
                        rid=token()
                        c.execute("INSERT INTO results VALUES (?,?,?,?,?,?,?)",
                                  (rid,pid,version,encode(payload["snapshot"]),encode(plan),encode(result["run"]),now()))
                        ids.append(rid)
                    output={"plans":ids,"run":result["run"]}
                    status="succeeded" if ids else "needs_input"
                    msg="候補を作成しました。" if ids else "成立案を確認できませんでした。指摘と探索結果を確認してください。"
                c.execute("UPDATE jobs SET status=?,progress=100,message=?,result=? WHERE id=?",
                          (status,msg,encode(output),jid))
        except (ValueError,KeyError,TypeError) as e:
            if preview:
                preview.unlink(missing_ok=True)
            progress(100,str(e) if isinstance(e,ValueError) else "入力データの形式を確認してください。")
            with self.db.transaction() as c:
                c.execute("UPDATE jobs SET status='failed',result=? WHERE id=? AND status='running'",
                          (encode({"code":"drawing_read_failed" if j["kind"]=="extract" else "calculation_failed"}),jid))
        except Exception:
            if preview:
                preview.unlink(missing_ok=True)
            LOG.exception("processing %s",jid)
            with self.db.transaction() as c:
                c.execute("UPDATE jobs SET status='failed',progress=100,message=?,result=? WHERE id=? AND status='running'",
                          ("処理できませんでした。入力とサーバーログを確認してください。",encode({"code":"worker_error"}),jid))


class Server(ThreadingHTTPServer):
    daemon_threads=True
    allow_reuse_address=True
    def __init__(self,address,db,web_export=None,public_origin=None):
        self.db=db
        self.web_export=web_export
        self.public_origin=public_origin
        self.worker=Worker(db)
        self.login_lock=threading.Lock()
        self.login_attempts={}
        super().__init__(address,Handler)


class Handler(BaseHTTPRequestHandler):
    server_version="KitchenPlanner"
    protocol_version="HTTP/1.0"

    @property
    def db(self):
        return self.server.db

    def send(self,status,data,content_type="application/json; charset=utf-8",headers=None,policy=DEFAULT_CSP):
        if isinstance(data,dict) or isinstance(data,list):
            data=encode(data).encode()
        self.send_response(status)
        self.send_header("Content-Type",content_type)
        self.send_header("Content-Length",str(len(data)))
        self.send_header("Cache-Control","no-store")
        self.send_header("X-Content-Type-Options","nosniff")
        self.send_header("X-Frame-Options","DENY")
        self.send_header("Referrer-Policy","no-referrer")
        self.send_header("Content-Security-Policy",policy)
        for key,value in (headers or {}).items():
            self.send_header(key,value)
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError,ConnectionResetError):
            pass

    def binary(self,data,typ,name=None):
        headers={}
        if name:
            headers["Content-Disposition"]="attachment; filename*=UTF-8''"+quote(name,safe="")
        self.send(200,data,typ,headers)

    def body(self,max_size=JSON_LIMIT):
        try:
            length=int(self.headers.get("Content-Length",0))
        except ValueError:
            raise Problem(400,"invalid_length","データサイズが無効です。")
        if length<0 or length>max_size:
            raise Problem(413,"file_too_large","アップロード上限を超えています。")
        payload=self.rfile.read(length)
        if len(payload)!=length:
            raise Problem(400,"truncated_body","アップロードが途中で止まりました。")
        return payload

    def payload(self):
        body=self.body()
        if not body:
            return {}
        raw=json.loads(body,parse_constant=lambda _: (_ for _ in ()).throw(ValueError("数値が無効です。")))
        if not isinstance(raw,dict):
            raise ValueError("入力は JSON オブジェクトで指定してください。")
        return raw

    def cookie(self):
        c=http.cookies.SimpleCookie()
        c.load(self.headers.get("Cookie",""))
        return c["kp_session"].value if "kp_session" in c else ""

    def allow_secure_cookie(self):
        return "; Secure" if getattr(self.server,"public_origin",None) else ""

    def user(self):
        key=hashlib.sha256(self.cookie().encode()).hexdigest()
        with self.db.transaction(False) as c:
            row=c.execute("""SELECT users.name,users.role FROM users
                         JOIN sessions ON users.name=sessions.username WHERE sessions.digest=? AND sessions.expires>?""",
                          (key,int(time.time()))).fetchone()
        if row is None:
            raise Problem(401,"sign_in","ログインしてください。")
        return dict(row)

    def do_GET(self):
        self.handle_api("GET")
    def do_POST(self):
        self.handle_api("POST")
    def do_PATCH(self):
        self.handle_api("PATCH")
    def do_DELETE(self):
        self.handle_api("DELETE")

    def handle_api(self,method):
        u=urlsplit(self.path)
        parts=u.path.strip("/").split("/")
        try:
            if parts[0]!="api":
                if method=="GET":
                    exported=getattr(self.server,"web_export",None)
                    asset=exported.read(u.path) if exported else None
                    if asset:
                        body,mime,policy=asset
                        return self.send(200,body,mime,policy=policy)
                    if u.path in ("/","/app.js","/style.css","/mark.svg"):
                        f=WEB/("index.html" if u.path=="/" else parts[0])
                        return self.binary(f.read_bytes(),mimetypes.guess_type(f)[0] or "application/octet-stream")
                raise Problem(404,"not_found","ページが見つかりません。")
            origin=self.headers.get("Origin")
            trusted=getattr(self.server,"public_origin",None)
            if method!="GET" and (self.headers.get("Sec-Fetch-Site")=="cross-site"
                 or origin and origin!=trusted and urlsplit(origin).netloc!=self.headers.get("Host")):
                raise Problem(403,"origin","この送信元から操作できません。")
            result=self.dispatch(method,parts[1:],parse_qs(u.query))
            if result is not None:
                self.send(200,result)
        except Problem as e:
            self.send(e.status,{"error":e.code,"message":e.message})
        except (ValueError,KeyError,IndexError,TypeError,binascii.Error,OverflowError,AttributeError) as e:
            msg=str(e) if isinstance(e,ValueError) and not isinstance(e,json.JSONDecodeError) else "入力データの形式を確認してください。"
            self.send(422,{"error":"input_invalid","message":msg or "入力を確認してください。"})
        except sqlite3.IntegrityError:
            self.send(409,{"error":"conflict","message":"同じ項目が登録済みか、参照先が見つかりません。"})
        except Exception:
            LOG.exception("request failed")
            self.send(500,{"error":"server_error","message":"処理に失敗しました。再読み込みしてからお試しください。"})

    def dispatch(self,verb,parts,args):
        if parts==["session"] and verb=="POST":
            return self.login()
        user=self.user()
        actor=user["name"]
        if parts==["session"] and verb=="GET":
            return user
        if parts==["session"] and verb=="DELETE":
            with self.db.transaction() as c:
                c.execute("DELETE FROM sessions WHERE digest=?",(hashlib.sha256(self.cookie().encode()).hexdigest(),))
            self.send(200,{"signed_out":True},headers={"Set-Cookie":"kp_session=; Max-Age=0; HttpOnly; SameSite=Strict; Path=/"+self.allow_secure_cookie()})
            return None
        if parts==["projects"]:
            if verb=="GET":
                with self.db.transaction(False) as c:
                    rows=c.execute("""SELECT p.*,CASE WHEN p.owner=? THEN 'owner' ELSE g.permission END permission
                          FROM projects p LEFT JOIN grants g ON g.project=p.id AND g.name=?
                          WHERE p.owner=? OR g.name=? ORDER BY p.updated DESC,p.rowid DESC""",(actor,actor,actor,actor))
                    return [dict(p,district=state(c,p)["inputs"]["district"]) for p in rows]
            if verb=="POST":
                return self.create_project(actor,self.payload())
        if parts==["catalog"] and verb=="GET":
            with self.db.transaction(False) as c:
                return {"categories":planning.CATEGORIES,"costs":planning.COSTS,"catalog":catalog(c),"rules":planning.RULES,"checks":planning.CHECK_ITEMS}
        if parts and parts[0]=="admin" and user["role"] in {"admin","reviewer"}:
            return self.admin(verb,parts[1:],user)
        if len(parts)>=2 and parts[0]=="projects":
            return self.project(verb,parts[1],parts[2:],actor,args)
        if len(parts)>=2 and parts[0]=="jobs":
            return self.job(verb,parts[1],parts[2:],actor)
        raise Problem(404,"not_found","操作が見つかりません。")

    def login(self):
        data=self.payload()
        actor=planning.string(data.get("name"),90)
        password=str(data.get("password",""))[:180]
        addr=self.client_address[0]
        with self.server.login_lock:
            ts=time.monotonic()
            history=[x for x in self.server.login_attempts.get(addr,[]) if x>ts-60]
            if len(history)>=10:
                raise Problem(429,"retry_later","ログイン試行が続きました。1分後に再試行してください。")
            self.server.login_attempts[addr]=history+[ts]
        if not self.db.authenticate(actor,password):
            raise Problem(401,"login_failed","アカウント名かパスワードが違います。")
        with self.server.login_lock:
            self.server.login_attempts.pop(addr,None)
        key=token()+token()
        with self.db.transaction() as c:
            c.execute("DELETE FROM sessions WHERE expires<=?",(int(time.time()),))
            c.execute("INSERT INTO sessions VALUES (?,?,?)",(hashlib.sha256(key.encode()).hexdigest(),actor,int(time.time())+SESSION_TTL))
            audit(c,None,actor,"session.login")
        self.send(200,{"name":actor},headers={"Set-Cookie":f"kp_session={key}; HttpOnly; SameSite=Strict; Path=/; Max-Age={SESSION_TTL}"+self.allow_secure_cookie()})
        return None

    def create_project(self,actor,data):
        name=planning.string(data.get("name"),80)
        demo=data.get("sample") is True
        if not name:
            raise ValueError("案件名を入力してください。")
        pid,did,vid=token(),token(),token()
        s=initial(demo)
        raw=self.db.files/did
        preview=self.db.files/(vid+".png")
        try:
            if demo:
                inputs,g,reading=sample.create_sample(raw,preview)
                s.update(inputs=inputs,geometry=g,reading=dict(reading,preview=vid),
                         drawing={"id":did,"name":"sample-mitaka.pdf","kind":"pdf","pages":1,"page":1,
                                  "sha":hashlib.sha256(raw.read_bytes()).hexdigest()})
            with self.db.transaction() as c:
                c.execute("INSERT INTO projects VALUES (?,?,?,?,?,?)",(pid,actor,name,1,int(demo),now()))
                if demo:
                    d=s["drawing"]
                    c.execute("INSERT INTO drawings VALUES (?,?,?,?,?,?)",(did,pid,d["name"],"pdf",1,d["sha"]))
                c.execute("INSERT INTO versions VALUES (?,?,?,?,?)",(pid,1,encode(s),actor,now()))
                audit(c,pid,actor,"project.create",{"sample":demo})
                if demo:
                    p=access(c,pid,actor)
                    add_job(c,p,actor,"generate",{"snapshot":snapshot(c,s,True)})
                    self.server.worker.wake.set()
        except BaseException:
            raw.unlink(missing_ok=True)
            preview.unlink(missing_ok=True)
            raise
        return {"id":pid}

    def project(self,verb,pid,parts,actor,args):
        if parts==["drawings"] and verb=="POST":
            return self.upload(pid,actor,args)
        if not parts and verb=="DELETE":
            return self.delete_project(pid,actor,self.payload())
        if parts and parts[0]=="layout":
            return self.layout(verb,pid,parts[1:],actor)
        if parts and parts[0]=="export":
            return self.download(verb,pid,parts[1:],actor)
        if parts and parts[0]=="grant" and verb in {"POST","DELETE"}:
            return self.grant(verb,pid,actor,self.payload())
        if parts and parts[0]=="review" and len(parts)==2 and verb=="GET":
            with self.db.transaction() as c:
                access(c,pid,actor)
                r=c.execute("SELECT * FROM reviews WHERE project=? AND id=?",(pid,parts[1])).fetchone()
                if not r or r["attachment"] is None:
                    raise Problem(404,"not_found","添付資料が見つかりません。")
                audit(c,pid,actor,"review.download",{"review":r["id"]})
            return self.binary(r["attachment"],"application/octet-stream",r["filename"])
        if parts in (["preview"],["original"]) and verb=="GET":
            with self.db.transaction() as c:
                p=access(c,pid,actor)
                revision=args.get("revision",[str(p["version"])])[0]
                row=c.execute("SELECT data FROM versions WHERE project=? AND n=?",(pid,int(revision))).fetchone()
                s=decoded(row["data"]) if row else {}
                if not s.get("drawing") or parts==["preview"] and not s.get("reading"):
                    raise Problem(404,"not_found","図面が見つかりません。")
                file=self.db.files/(s["drawing"]["id"] if parts==["original"] else s["reading"]["preview"]+".png")
                if not file.is_file():
                    raise Problem(404,"not_found","図面が見つかりません。")
                content=file.read_bytes()
                audit(c,pid,actor,"drawing."+parts[0],{"version":int(revision)})
            if parts==["original"]:
                return self.binary(content,"application/octet-stream",s["drawing"]["name"])
            return self.binary(content,"image/png")
        if verb=="GET" and not parts:
            with self.db.transaction(False) as c:
                p=access(c,pid,actor)
                views=[dict(row) for row in c.execute("SELECT version,id,created,plan FROM results WHERE project=? ORDER BY rowid DESC LIMIT 45",(pid,))]
                if args.get("results")==["summary"]:
                    views=[{k:v for k,v in r.items() if k!="plan"} | {"title":decoded(r["plan"])["title"]} for r in views]
                else:
                    for v in views:
                        v["plan"]=decoded(v["plan"])
                return {"project":dict(p),"state":state(c,p),"layouts":views,
                        "jobs":[list_job(j) for j in c.execute("SELECT * FROM jobs WHERE project=? ORDER BY rowid DESC LIMIT 12",(pid,))],
                        "members":[dict(r) for r in c.execute("SELECT name,permission FROM grants WHERE project=? ORDER BY name",(pid,))],
                        "versions":[{"version":r["n"],"actor":r["actor"],"created":r["created"],"event":decoded(r["data"]).get("event")}
                                    for r in c.execute("SELECT * FROM versions WHERE project=? ORDER BY n DESC LIMIT 60",(pid,))],
                        "reviews":[dict(decoded(r["data"]),id=r["id"],version=r["version"],created=r["created"],
                                        actor=r["actor"],filename=r["filename"]) for r in c.execute("SELECT * FROM reviews WHERE project=? ORDER BY rowid DESC",(pid,))],
                        "exports":[dict(decoded(r["manifest"]),created=r["created"],id=r["id"],version=r["version"])
                                   for r in c.execute("SELECT id,version,manifest,created FROM exports WHERE project=? ORDER BY rowid DESC",(pid,))]}
        if verb not in {"PATCH","POST"}:
            raise Problem(404,"not_found","操作が見つかりません。")
        data=self.payload()
        if parts==["review"] and verb=="POST":
            return self.review(pid,actor,data)
        with self.db.transaction() as c:
            p=access(c,pid,actor,write=True)
            expected(p,data.get("version"))
            s=state(c,p)
            if parts==["inputs"] and verb=="PATCH":
                s["inputs"]=planning.clean_inputs(data["inputs"],bool(p["sample"]))
                s["confirmed_by"]=None
                s["event"]="営業・製造条件を更新"
            elif parts==["geometry"] and verb=="PATCH":
                if not s.get("reading"):
                    raise Problem(409,"drawing_required","図面を登録し、解析結果を表示してください。")
                g=geometry.clean(data["geometry"],s["reading"]["width"],s["reading"]["height"])
                for old in s["geometry"].get("elements",[]):
                    if old["locked"]:
                        fresh=next((e for e in g["elements"] if e["id"]==old["id"]),None)
                        if fresh is None or any(fresh[k]!=old[k] for k in ("kind","x","y","w","d")):
                            raise Problem(409,"locked_geometry","固定を解除してから形状を変更してください。")
                s["geometry"]=g
                s["confirmed_by"]=None
                s["event"]="図面の形状・校正を更新"
            elif parts==["confirm-inputs"] and verb=="POST":
                s["confirmed_by"]=actor
                s["event"]="入力条件を確認"
            elif parts==["extract"] and verb=="POST":
                d=s.get("drawing")
                if not d:
                    raise Problem(409,"drawing_required","図面を登録してください。")
                page=planning.integer(data["page"],1,d["pages"])
                job=add_job(c,p,actor,"extract",{"drawing":d,"page":page},self.headers.get("Idempotency-Key"))
                self.server.worker.wake.set()
                return {"job":job}
            elif parts==["generate"] and verb=="POST":
                job=add_job(c,p,actor,"generate",{"snapshot":snapshot(c,s,bool(p["sample"]))},self.headers.get("Idempotency-Key"))
                self.server.worker.wake.set()
                return {"job":job}
            else:
                raise Problem(404,"not_found","操作が見つかりません。")
            n=change(c,p,s,actor,parts[0])
            return {"version":n}

    def upload(self,pid,actor,args):
        try:
            version=int(args.get("version",["0"])[0])
        except ValueError:
            raise Problem(409,"version_conflict","版を指定してください。")
        with self.db.transaction(False) as c:
            expected(access(c,pid,actor,write=True),version)
        name=planning.string(args.get("name",[""])[0],150)
        if not name:
            raise ValueError("ファイル名を入力してください。")
        payload=self.body(drawings.MAX_BYTES)
        path=self.db.files/token()
        try:
            path.write_bytes(payload)
            kind,count=drawings.parse_input(path)
            if kind!="pdf":
                drawings.validate_raster(path)
            d={"id":path.name,"name":name,"kind":kind,"pages":count,"page":1,
               "sha":hashlib.sha256(payload).hexdigest()}
            with self.db.transaction() as c:
                p=access(c,pid,actor,write=True)
                expected(p,version)
                s=state(c,p)
                s.update(drawing=d,reading=None,geometry={},confirmed_by=None,event="新しい原図を登録")
                c.execute("INSERT INTO drawings VALUES (?,?,?,?,?,?)",(d["id"],pid,name,kind,count,d["sha"]))
                n=change(c,p,s,actor,"drawing.upload")
                p=access(c,pid,actor,write=True)
                job=add_job(c,p,actor,"extract",{"drawing":d,"page":1})
                self.server.worker.wake.set()
                return {"version":n,"drawing":d,"job":job}
        except BaseException:
            path.unlink(missing_ok=True)
            raise

    def job(self,verb,jid,parts,actor):
        with self.db.transaction(verb!="GET") as c:
            row=c.execute("SELECT * FROM jobs WHERE id=?",(jid,)).fetchone()
            if not row:
                raise Problem(404,"not_found","処理が見つかりません。")
            access(c,row["project"],actor,write=verb!="GET")
            if not parts and verb=="GET":
                return list_job(row)
            if parts==["cancel"] and verb=="POST":
                c.execute("UPDATE jobs SET status='cancelled',message=? WHERE id=? AND status IN ('queued','running')",
                          ("取り消されました。",jid))
                audit(c,row["project"],actor,"job.cancel",{"job":jid})
                return list_job(c.execute("SELECT * FROM jobs WHERE id=?",(jid,)).fetchone())
        raise Problem(404,"not_found","操作が見つかりません。")

    def layout(self,verb,pid,parts,actor):
        if not parts:
            raise Problem(404,"not_found","配置案が見つかりません。")
        rid,*act=parts
        if verb=="GET" and not act:
            with self.db.transaction(False) as c:
                p=access(c,pid,actor)
                r=self.result(c,pid,rid)
                return {"id":rid,"version":r["version"],"stale":p["version"]!=r["version"],
                        "plan":decoded(r["plan"]),"run":decoded(r["run"])}
        data=self.payload()
        with self.db.transaction(False) as c:
            p=access(c,pid,actor,write=verb!="GET")
            r=self.result(c,pid,rid)
            if p["version"]!=r["version"] and verb!="GET":
                raise Problem(409,"stale_result","現在の版に対して配置・評価をやり直してください。")
            r=dict(r)
        snap=decoded(r["snapshot"])
        plan=decoded(r["plan"])
        if verb=="PATCH" and not act:
            proposals=data.get("positions")
            if plan["stage"]=="concept" or data.get("version")!=r["version"]:
                raise Problem(409,"version_conflict","現在の実寸配置の版を指定してください。")
            placed={v["id"]:v for v in plan["positions"]}
            if not isinstance(proposals,list) or len(proposals)!=len(placed):
                raise ValueError("現在の全機器の位置を指定してください。")
            plan["positions"]=[]
            for raw in proposals:
                old=placed[raw["id"]]
                x=geometry.number(raw["x"],-10000,50000)
                y=geometry.number(raw["y"],-10000,50000)
                angle=planning.integer(raw["angle"])
                if angle not in (0,90,180,270):
                    raise ValueError("回転は90度単位で指定してください。")
                if old.get("locked_position") and (x,y,angle)!=(old["x"],old["y"],old["angle"]):
                    raise Problem(409,"locked_equipment","ロックを解除してから機器を動かしてください。")
                plan["positions"].append(dict(id=old["id"],x=x,y=y,angle=angle,locked_position=raw.get("locked_position") is True))
            new=solver.evaluate(plan,snap,actor)
            with self.db.transaction() as c:
                p=access(c,pid,actor,write=True)
                expected(p,r["version"])
                s=state(c,p)
                s["event"]="配置を編集・再評価"
                n=change(c,p,s,actor,"layout.edit")
                new_id=token()
                c.execute("INSERT INTO results VALUES (?,?,?,?,?,?,?)",
                          (new_id,pid,n,r["snapshot"],encode(new),r["run"],now()))
            return {"id":new_id,"version":n,"stage":new["stage"]}
        if verb=="GET" and act==["estimate"]:
            return {"id":rid,"version":r["version"],"estimate":plan["estimate"]}
        if verb=="POST" and act==["export"]:
            fresh=solver.evaluate(plan,snap,actor)
            if fresh["stage"]=="editing_invalid":
                raise Problem(409,"layout_invalid","必須の幾何制約に反する箇所を解消してから出力してください。")
            with self.db.transaction(False) as c:
                reviews=[review for v in c.execute("SELECT data FROM reviews WHERE project=? AND version=?",
                                                    (pid,r["version"])) if (review:=decoded(v["data"])).get("layout") in ("",rid)]
            pdf=exports.make_report(p["name"],r["version"],rid,fresh,snap["inputs"],snap["drawing"],reviews)
            csv=exports.csv_bytes(fresh,r["version"],rid)
            mid=token()
            manifest={"stage":fresh["stage"],"layout":rid,"pdf_sha256":hashlib.sha256(pdf).hexdigest(),
                      "csv_sha256":hashlib.sha256(csv).hexdigest(),"input_sha256":planning.digest(snap)}
            with self.db.transaction() as c:
                p=access(c,pid,actor,write=True)
                expected(p,r["version"])
                c.execute("INSERT INTO exports VALUES (?,?,?,?,?,?,?,?)",
                          (mid,pid,rid,r["version"],pdf,csv,encode(manifest),now()))
                audit(c,pid,actor,"export.create",{"export":mid,"layout":rid,"version":r["version"]})
            return {"id":mid,"manifest":manifest}
        raise Problem(404,"not_found","操作が見つかりません。")

    @staticmethod
    def result(c,pid,rid):
        r=c.execute("SELECT * FROM results WHERE project=? AND id=?",(pid,rid)).fetchone()
        if not r:
            raise Problem(404,"not_found","配置案が見つかりません。")
        return r

    def download(self,verb,pid,parts,actor):
        if verb!="GET" or len(parts)!=2 or parts[1] not in {"pdf","csv"}:
            raise Problem(404,"not_found","出力資料が見つかりません。")
        eid,fmt=parts
        with self.db.transaction() as c:
            access(c,pid,actor)
            r=c.execute("SELECT * FROM exports WHERE project=? AND id=?",(pid,eid)).fetchone()
            if not r:
                raise Problem(404,"not_found","出力資料が見つかりません。")
            audit(c,pid,actor,"export.download",{"export":eid,"format":fmt})
        return self.binary(r[fmt],"application/pdf" if fmt=="pdf" else "text/csv; charset=utf-8",
                           f"kitchen-v{r['version']}-{eid[:8]}.{fmt}")

    def review(self,pid,actor,data):
        record={"date":planning.local_date(data.get("date")),"authority":planning.string(data.get("authority")),
                "note":planning.string(data.get("note"),4800),"conditions":planning.string(data.get("conditions"),2000),
                "layout":planning.string(data.get("layout"),32)}
        if not record["date"] or not record["authority"] or not record["note"]:
            raise ValueError("日付、回答者・組織、回答内容を入力してください。")
        attachment=base64.b64decode(data["attachment"],validate=True) if data.get("attachment") else None
        if attachment is not None and len(attachment)>4*1024*1024:
            raise Problem(413,"too_large","添付資料は4MBまでです。")
        with self.db.transaction() as c:
            p=access(c,pid,actor,write=True)
            expected(p,data.get("version"))
            if record["layout"] and self.result(c,pid,record["layout"])["version"]!=p["version"]:
                raise Problem(409,"stale_result","回答の対象に現在版の配置案を選んでください。")
            rid=token()
            c.execute("INSERT INTO reviews VALUES (?,?,?,?,?,?,?,?)",
                      (rid,pid,p["version"],actor,encode(record),attachment,
                       planning.string(data.get("filename"),120) if attachment is not None else None,now()))
            audit(c,pid,actor,"review.add",{"version":p["version"],"review":rid})
        return {"id":rid}

    def grant(self,verb,pid,actor,data):
        name=planning.string(data.get("name"),90)
        with self.db.transaction() as c:
            p=access(c,pid,actor,owner=True)
            if name==p["owner"]:
                raise ValueError("案件所有者の権限は変更できません。")
            exists=c.execute("SELECT 1 FROM users WHERE name=?",(name,)).fetchone()
            if not exists:
                raise Problem(404,"account_not_found","登録済みのアカウント名を指定してください。")
            if verb=="DELETE":
                c.execute("DELETE FROM grants WHERE project=? AND name=?",(pid,name))
            else:
                permission=data.get("permission")
                if permission not in {"viewer","editor"}:
                    raise ValueError("閲覧または編集権限を選択してください。")
                c.execute("INSERT INTO grants VALUES (?,?,?) ON CONFLICT(project,name) DO UPDATE SET permission=excluded.permission",
                          (pid,name,permission))
            audit(c,pid,actor,"share."+verb.lower(),{"user":name})
        return {"ok":True}

    def delete_project(self,pid,actor,data):
        with self.db.transaction() as c:
            p=access(c,pid,actor,owner=True)
            expected(p,data.get("version"))
            raw=[r["id"] for r in c.execute("SELECT id FROM drawings WHERE project=?",(pid,))]
            previews={d["reading"]["preview"]+".png" for r in c.execute("SELECT data FROM versions WHERE project=?",(pid,))
                      if (d:=decoded(r["data"])).get("reading")}
            c.execute("DELETE FROM projects WHERE id=?",(pid,))
            audit(c,None,actor,"project.delete",{"removed":pid})
        for filename in raw+list(previews):
            (self.db.files/filename).unlink(missing_ok=True)
        return {"ok":True}

    def admin(self,verb,parts,user):
        table=parts[0] if parts else ""
        if table not in {"rules","equipment"}:
            raise Problem(404,"not_found","項目が見つかりません。")
        with self.db.transaction(verb!="GET") as c:
            if verb=="GET" and len(parts)==1:
                return [dict(r,data=decoded(r["data"])) for r in c.execute(f"SELECT * FROM {table} ORDER BY rowid DESC")]
            if verb=="POST" and table=="rules" and parts[1:]==["seed"] and user["role"]=="admin":
                self.payload()
                created=[]
                for rid,label,clause,note in planning.RULES:
                    name=rid+"@tokyo-v0.2"
                    entry={"id":rid,"version":"tokyo-v0.2","source":planning.LAW,"effective_from":"2026-04-01",
                           "effective_to":None,"predicate":"verified_documents","notes":label+"／別表第二 "+clause+"。"+note}
                    n=c.execute("INSERT OR IGNORE INTO rules VALUES (?,?,?,?,?)",(name,encode(entry),user["name"],None,now())).rowcount
                    if n:
                        audit(c,None,user["name"],"master.draft",{"table":table,"key":name})
                        created.append(name)
                return {"records":created}
            if verb=="POST" and table=="equipment" and parts[1:]==["batch"] and user["role"]=="admin":
                entries=self.payload().get("entries")
                if not isinstance(entries,list) or not 1<=len(entries)<=100:
                    raise ValueError("機器CSVは1〜100行に分けてください。")
                result=[]
                for e in entries:
                    val=planning.clean_equipment({k:v for k,v in e.items() if v!=""})
                    if val["id"].startswith(("demo-","local-")) or not val["version"] or not val["source"]:
                        raise ValueError("機器の ID、版または公式資料 URL が無効です。")
                    key=val["id"]+"@"+val["version"]
                    c.execute("INSERT INTO equipment VALUES (?,?,?,?,?)",(key,encode(val),user["name"],None,now()))
                    audit(c,None,user["name"],"master.draft",{"table":"equipment","key":key})
                    result.append(key)
                return {"records":result}
            if verb=="POST" and len(parts)==1 and user["role"]=="admin":
                val=self.payload()
                if table=="equipment":
                    val=planning.clean_equipment(val)
                    if val["id"].startswith(("demo-","local-")):
                        raise ValueError("本番マスターに案件専用・サンプルの機器を登録できません。")
                else:
                    key=val["id"]
                    if key not in {v[0] for v in planning.RULES}:
                        raise ValueError("指定の規則 ID は登録できません。")
                    val={"id":key,"version":planning.string(val["version"],80),
                         "source":planning.safe_url(val["source"]),"effective_from":planning.local_date(val["effective_from"]),
                         "effective_to":planning.local_date(val.get("effective_to")),"predicate":val.get("predicate","manual"),
                         "notes":planning.string(val.get("notes"),2400)}
                    if val["predicate"] not in {"manual","documented_handwash","verified_documents"} or val["predicate"]=="documented_handwash" and key!="R02":
                        raise ValueError("この規則の確認式が無効です。")
                    if not val["effective_from"] or not val["source"] or val.get("effective_to") and val["effective_to"]<val["effective_from"]:
                        raise ValueError("施行日・有効期間と出典を確認してください。")
                if not val["version"]:
                    raise ValueError("仕様の版を指定してください。")
                compound=val["id"]+"@"+val["version"]
                c.execute(f"INSERT INTO {table} VALUES (?,?,?,?,?)",(compound,encode(val),user["name"],None,now()))
                audit(c,None,user["name"],"master.draft",{"table":table,"key":compound})
                return {"key":compound}
            if verb=="POST" and len(parts)==3 and parts[2]=="approve" and user["role"]=="reviewer":
                from urllib.parse import unquote
                key=unquote(parts[1])
                r=c.execute(f"SELECT * FROM {table} WHERE key=?",(key,)).fetchone()
                if not r:
                    raise Problem(404,"not_found","編集案が見つかりません。")
                if r["author"]==user["name"] or r["approver"]:
                    raise Problem(409,"approval_conflict","作成者と別の確認者が承認してください。")
                c.execute(f"UPDATE {table} SET approver=? WHERE key=?",(user["name"],key))
                audit(c,None,user["name"],"master.approve",{"table":table,"key":key})
                return {"approved":True}
        raise Problem(403,"forbidden","この操作を行う権限がありません。")


def main():
    parser=argparse.ArgumentParser(description="Bakerization Kitchen Planner")
    parser.add_argument("--data",default="var/kitchen")
    subs=parser.add_subparsers(dest="action",required=True)
    a=subs.add_parser("user-add")
    a.add_argument("name")
    a.add_argument("--role",choices=["admin","member","reviewer"],default="member")
    b=subs.add_parser("serve")
    b.add_argument("--port",type=int,default=8765)
    b.add_argument("--next-export",type=Path,help="Next.js の out ディレクトリを /live で配信")
    b.add_argument("--public-origin",help="HTTPS 転送先のオリジン。ポートを公開する設定ではありません。")
    args=parser.parse_args()
    import os
    os.umask(0o077)
    db=Database(args.data)
    if args.action=="user-add":
        secret=getpass.getpass("Password (12+ characters): ")
        if getpass.getpass("Repeat password: ")!=secret:
            parser.error("passwords do not match")
        db.add_user(args.name,secret,args.role)
        return
    logging.basicConfig(level=logging.INFO)
    for app in ("pdfinfo","pdftoppm","pdftotext","pdftocairo","ffmpeg","ffprobe","tesseract"):
        if not shutil.which(app):
            LOG.warning("%s is missing",app)
    try:
        web_export=NextExport(args.next_export) if args.next_export else None
        public_origin=args.public_origin or os.environ.get("KITCHEN_PUBLIC_ORIGIN")
        if public_origin:
            origin=urlsplit(public_origin)
            if origin.scheme!="https" or not origin.hostname or origin.username is not None or origin.path not in ("","/") or origin.query or origin.fragment:
                raise ValueError("--public-origin にはパスがない HTTPS オリジンを指定してください。")
            public_origin=f"https://{origin.netloc}"
    except ValueError as exc:
        parser.error(str(exc))
    server=Server(("127.0.0.1",args.port),db,web_export,public_origin)
    server.worker.start()
    print(f"Kitchen Planner — http://127.0.0.1:{args.port}",flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.worker.stop.set()
        server.worker.wake.set()
        server.server_close()

if __name__=="__main__":
    main()
