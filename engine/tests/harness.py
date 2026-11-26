"""HTTP handler test transport without a listening TCP port."""
import base64
import io
import json
import sys
import threading
from pathlib import Path

from app.server import Handler, Worker
from app.store import Database

class Endpoints:
    def __init__(self,root,seed=False):
        self.db=Database(root)
        self.server=type("TestServer",(),{})()
        self.server.db=self.db
        self.server.login_lock=threading.Lock()
        self.server.login_attempts={}
        self.server.worker=Worker(self.db)
        if seed:
            self.db.add_user("owner","local-testing-password","admin")
            self.db.add_user("observer","second-testing-password","reviewer")
        self.server.worker.start()

    def call(self,method,target,*,cookie="",body=b"",headers=None):
        class Endpoint(Handler):
            def log_message(self,*_):
                pass
        handler=Endpoint.__new__(Endpoint)
        handler.server=self.server
        handler.client_address=("127.0.0.1",0)
        handler.rfile=io.BytesIO()
        handler.wfile=io.BytesIO()
        handler.path=target
        handler.command=method
        handler.request_version="HTTP/1.1"
        handler.requestline=f"{method} {target} HTTP/1.1"
        handler.close_connection=True
        handler.headers={"Content-Length":str(len(body)),"Cookie":cookie,"Host":"kitchen.test"} | (headers or {})
        handler.rfile.write(body); handler.rfile.seek(0)
        handler.handle_api(method)
        h,_,out=handler.wfile.getvalue().partition(b"\r\n\r\n")
        values=h.decode().split("\r\n")
        code=int(values[0].split()[1])
        result_headers=dict(v.split(": ",1) for v in values[1:] if ": " in v)
        return code,result_headers,out

    def close(self):
        self.server.worker.stop.set()
        self.server.worker.wake.set()
        self.server.worker.thread.join(timeout=10)


def main():
    root=Path(sys.argv[1])
    app=Endpoints(root,seed=True)
    try:
        for text in sys.stdin:
            r=json.loads(text)
            code,headers,body=app.call(r["method"],r["path"],cookie=r.get("cookie",""),
                                       body=base64.b64decode(r.get("body","")),headers=r.get("headers"))
            print(json.dumps([code,headers,base64.b64encode(body).decode()]),flush=True)
    finally:
        app.close()


if __name__=="__main__":
    main()
