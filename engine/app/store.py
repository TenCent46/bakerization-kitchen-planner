import contextlib
import hashlib
import hmac
import json
import secrets
import sqlite3
from datetime import datetime, timezone
from pathlib import Path

def encode(v):
    return json.dumps(v,ensure_ascii=False,separators=(",",":"),allow_nan=False)

def decoded(v):
    return json.loads(v)

def now():
    return datetime.now(timezone.utc).isoformat(timespec="seconds")

def token():
    return secrets.token_hex(16)

def pass_hash(password,salt):
    return hashlib.pbkdf2_hmac("sha256",password.encode(),bytes.fromhex(salt),600_000).hex()


class Problem(Exception):
    def __init__(self,status,code,message):
        self.status=status
        self.code=code
        self.message=message
        super().__init__(message)


class Database:
    def __init__(self,root):
        self.root=Path(root)
        self.root.mkdir(parents=True,exist_ok=True,mode=0o700)
        self.files=self.root/"drawings"
        self.files.mkdir(exist_ok=True,mode=0o700)
        with self.transaction() as c:
            c.executescript("""
              CREATE TABLE IF NOT EXISTS users (name TEXT PRIMARY KEY, salt TEXT NOT NULL, hash TEXT NOT NULL,
                role TEXT NOT NULL CHECK(role IN ('member','admin','reviewer')));
              CREATE TABLE IF NOT EXISTS sessions (digest TEXT PRIMARY KEY, username TEXT NOT NULL REFERENCES users(name) ON DELETE CASCADE,
                expires INTEGER NOT NULL);
              CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(name),
                name TEXT NOT NULL, version INTEGER NOT NULL, sample INTEGER NOT NULL DEFAULT 0, updated TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS grants (project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                name TEXT NOT NULL REFERENCES users(name), permission TEXT NOT NULL, PRIMARY KEY(project,name));
              CREATE TABLE IF NOT EXISTS versions (project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                n INTEGER NOT NULL, data TEXT NOT NULL, actor TEXT NOT NULL, created TEXT NOT NULL,
                PRIMARY KEY(project,n));
              CREATE TABLE IF NOT EXISTS drawings (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                name TEXT NOT NULL, kind TEXT NOT NULL, pages INTEGER NOT NULL, sha TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                version INTEGER NOT NULL, kind TEXT NOT NULL, actor TEXT NOT NULL, payload TEXT NOT NULL,
                key TEXT, status TEXT NOT NULL, progress INTEGER NOT NULL, message TEXT NOT NULL,
                result TEXT, created TEXT NOT NULL, UNIQUE(project,actor,key));
              CREATE TABLE IF NOT EXISTS results (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                version INTEGER NOT NULL, snapshot TEXT NOT NULL, plan TEXT NOT NULL, run TEXT NOT NULL,
                created TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS exports (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                result TEXT NOT NULL REFERENCES results(id) ON DELETE CASCADE, version INTEGER NOT NULL,
                pdf BLOB NOT NULL, csv BLOB NOT NULL, manifest TEXT NOT NULL, created TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS reviews (id TEXT PRIMARY KEY, project TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
                version INTEGER NOT NULL, actor TEXT NOT NULL, data TEXT NOT NULL, attachment BLOB, filename TEXT, created TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS rules (key TEXT PRIMARY KEY, data TEXT NOT NULL,
                author TEXT NOT NULL, approver TEXT, created TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS equipment (key TEXT PRIMARY KEY, data TEXT NOT NULL,
                author TEXT NOT NULL, approver TEXT, created TEXT NOT NULL);
              CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY, project TEXT REFERENCES projects(id) ON DELETE CASCADE,
                actor TEXT NOT NULL, action TEXT NOT NULL, details TEXT NOT NULL, created TEXT NOT NULL);
              CREATE INDEX IF NOT EXISTS ready_jobs ON jobs(status,created);
              CREATE INDEX IF NOT EXISTS result_projects ON results(project,version,created);
            """)

    @contextlib.contextmanager
    def transaction(self,write=True):
        c=sqlite3.connect(self.root/"planner.sqlite3",timeout=15,isolation_level=None)
        c.row_factory=sqlite3.Row
        c.execute("PRAGMA foreign_keys=ON")
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("BEGIN IMMEDIATE" if write else "BEGIN")
        try:
            yield c
            c.commit()
        except BaseException:
            c.rollback()
            raise
        finally:
            c.close()

    def add_user(self,name,password,role):
        if not (name and len(name)<=90 and all(ch.isalnum() or ch in ".@_-+" for ch in name)):
            raise ValueError("アカウント名が無効です。")
        if len(password)<12 or len(password)>180:
            raise ValueError("パスワードは12〜180文字で設定してください。")
        salt=secrets.token_hex(16)
        with self.transaction() as c:
            c.execute("INSERT INTO users VALUES (?,?,?,?)",(name,salt,pass_hash(password,salt),role))

    def authenticate(self,name,password):
        with self.transaction(False) as c:
            user=c.execute("SELECT * FROM users WHERE name=?",(name,)).fetchone()
        actual=pass_hash(password,user["salt"] if user else "00"*16)
        return user and hmac.compare_digest(actual,user["hash"])


def audit(c,project,actor,action,details=None):
    c.execute("INSERT INTO audit(project,actor,action,details,created) VALUES (?,?,?,?,?)",
              (project,actor,action,encode(details or {}),now()))


def access(c,pid,name,write=False,owner=False):
    p=c.execute("""SELECT p.*, CASE WHEN p.owner=? THEN 'owner' ELSE g.permission END AS permission
                    FROM projects p LEFT JOIN grants g ON p.id=g.project AND g.name=? WHERE p.id=?""",
                (name,name,pid)).fetchone()
    if not p or not p["permission"]:
        raise Problem(404,"not_found","案件が見つかりません。")
    if owner and p["permission"]!="owner" or write and p["permission"]=="viewer":
        raise Problem(403,"forbidden","この変更を行う権限がありません。")
    return p


def state(c,p):
    return decoded(c.execute("SELECT data FROM versions WHERE project=? AND n=?",(p["id"],p["version"])).fetchone()["data"])


def expected(p,version):
    if type(version) is not int or p["version"]!=version:
        raise Problem(409,"version_conflict","変更された版があります。再読み込みしてから編集してください。")


def change(c,p,data,actor,action):
    n=p["version"]+1
    c.execute("INSERT INTO versions VALUES (?,?,?,?,?)",(p["id"],n,encode(data),actor,now()))
    c.execute("UPDATE projects SET version=?,updated=? WHERE id=?",(n,now(),p["id"]))
    audit(c,p["id"],actor,action,{"version":n})
    return n
