import csv
import io
import json
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

from app import drawings, exports, geometry, planning, sample, solver
from tests.harness import Endpoints


class ModelTests(unittest.TestCase):
    def test_a01_missing_or_inconsistent_scale(self):
        axes={"x":{"a":[0,0],"b":[900,0],"mm":9000},"y":{"a":[0,0],"b":[0,600],"mm":5000}}
        raw={"boundary":[[0,0],[900,0],[900,600],[0,600]],"axes":axes,"dimension_confirmed":True}
        g=geometry.clean(raw,1000,700)
        self.assertTrue(g["scale_conflict"])
        result=solver.generate({"inputs":planning.clean_inputs({}),"geometry":g,"catalog":planning.select_catalog(),"rules":[]}, "creator")
        p=result["plans"][0]
        self.assertEqual(p["stage"],"concept")
        self.assertEqual(p["positions"],[])
        self.assertNotIn("1 m",extract_text(exports.make_report("案件",1,"test",p,planning.clean_inputs({}))))
        self.assertIsNone(geometry.scene(geometry.clean({"boundary":raw["boundary"]},1000,700)))

    def test_a02_two_axes_and_a17_coordinate_origins_do_not_change_real_size(self):
        def g(ox,oy,unit):
            bounds=[[ox,oy],[ox+900*unit,oy],[ox+900*unit,oy+600*unit],[ox,oy+600*unit]]
            return geometry.scene(geometry.clean({"boundary":bounds,"dimension_confirmed":True,
                         "axes":{"x":{"a":bounds[0],"b":bounds[1],"mm":9000},
                                 "y":{"a":bounds[0],"b":bounds[3],"mm":6000}}},3000,3000))
        a,b=g(0,0,1),g(330,400,2)
        self.assertEqual(a["poly"],b["poly"])
        self.assertEqual((a["width"],b["depth"]),(9000,6000))

    def test_concave_boundary(self):
        poly=[(0,0),(6000,0),(6000,2000),(4000,2000),(4000,4000),(0,4000)]
        self.assertTrue(geometry.valid_polygon(poly))
        self.assertTrue(geometry.contained((2000,1000,2000,3000),poly))
        self.assertFalse(geometry.contained((2000,1000,3500,2000),poly))
        self.assertFalse(geometry.valid_polygon([(0,0),(3,3),(0,3),(3,0)]))

    def test_a04_a05_a06_a12_no_blanket_claim(self):
        profile=planning.clean_inputs({"district":"三鷹市","address":"東京都三鷹市下連雀1番","target_date":"2027-02-26","eat_in":True})
        catalog=[r for r in planning.select_catalog() if r["id"] in {"bs1-076","bshd-044h"}]
        report=planning.facility(profile,catalog,[],"user",[])
        by_id={v["id"]:v["status"] for v in report["findings"]}
        self.assertEqual(by_id["R01"],"consult")
        self.assertEqual(by_id["R02"],"unknown")
        self.assertEqual(by_id["R03"],"unknown")
        self.assertEqual(by_id["R04"],"unknown")
        self.assertEqual(by_id["R06"],"unknown")
        profile["address"]="神奈川県川崎市"
        self.assertTrue(all(v["status"]=="unsupported" for v in planning.facility(profile,catalog,[],"user",[])["findings"]))
        profile["address"]=""
        self.assertTrue(all(v["status"]=="unknown" for v in planning.facility(profile,catalog,[],"user",[])["findings"]))

    def test_a07_a18_doors_clearance_and_error_disallow_nominal_fit(self):
        e=planning.clean_equipment(dict(id="test",kind="oven",model="Test",w=700,d=600,h=1300,
                                        clearance=[0,700,0,0],clearance_source="fixture"))
        poly=[(0,0),(3000,0),(3000,3000),(0,3000)]
        p=[{"id":"test","x":400,"y":1700,"angle":0}]
        s={"poly":poly,"width":3000,"depth":3000,"elements":[],"error_mm":0,"confirmed":True}
        with_door=dict(s,elements=[{"x":400,"y":2370,"w":1200,"d":600,"kind":"door","swing":"内開き","label":"door"}])
        self.assertIn("door",geometry.inspect(with_door,[e],p,{},walking=False)["violations"][0])
        self.assertFalse(geometry.inspect(s,[e],p,{},walking=False)["violations"])
        self.assertTrue(geometry.inspect(dict(s,error_mm=15),[e],p,{},walking=False)["violations"])

    def test_a08_a09_price_and_required_accessory_are_retained(self):
        x=planning.clean_inputs({"required":["mbco-4me","as25c"],"target_date":"2027-01-01"})
        m=planning.assortment(x,planning.select_catalog())[0]
        e=planning.estimate(m["equipment"],x,m["missing"])
        self.assertGreater(e["known"],734000)
        row=next(r for r in e["lines"] if r.get("variant_id")=="as25c")
        self.assertIsNone(row["min"])
        self.assertTrue(any("softener" in s for s in e["unknown"]))
        self.assertIn(planning.COSTS["ship"],e["unknown"])
        self.assertIsNone(e["total"])
        self.assertEqual(e["budget"],"unknown")

    def test_a15_shared_machine_minutes(self):
        prod={"name":"A","qty":100,"grams":90,"per_tray":5,"bake":45,"handling":5,"warmup":0,"tray":"400×300"}
        eq=[dict(next(v for v in planning.select_catalog() if v["id"]=="mbco-4me"),id="E1")]
        x=planning.clean_inputs({"hours":5,"products":[prod,dict(prod,name="B")]})
        o=next(r for r in planning.batches(x,eq)["stages"] if r["kind"]=="oven")
        self.assertEqual(o["minutes"],500)
        self.assertEqual(o["available"],300)
        self.assertEqual(o["status"],"shortfall")
        x["products"][1]["tray"]="600×400"
        o=next(r for r in planning.batches(x,eq)["stages"] if r["kind"]=="oven")
        self.assertEqual(o["unknown"],["B"])

    def test_a16_disagreements_preserve_both_values(self):
        evidence=drawings.recognized([
            {"text":"6000","box":[0,0,30,10],"method":"ocr"},
            {"text":"6600","box":[0,0,30,10],"method":"pdf_text"}])
        self.assertEqual([e["mm"] for e in evidence],[6000,6600])
        self.assertTrue(all(v.get("disagreement") and not v["confirmed"] for v in evidence))

    def test_a20_effective_dates_and_conflicts(self):
        x=planning.clean_inputs({"district":"三鷹市","address":"三鷹市下連雀","target_date":"2027-01-01",
                                 "facts":{"R02":{"status":"met","evidence":"A-2 仕様書と台数の確認","checks":[0,1,2]}}})
        row={"id":"R02","approved_by":"reviewer","version":"v1","effective_from":"2026-10-01",
             "effective_to":"2027-12-01","predicate":"documented_handwash"}
        other=dict(row,version="v2",effective_from="2028-01-01",effective_to=None)
        eq=[e for e in planning.select_catalog() if e["id"]=="bshd-044h"]
        state=lambda rs:planning.facility(x,eq,rs,"observer",[])["findings"][1]["status"]
        self.assertEqual(state([other]),"unknown")
        self.assertEqual(state([row,other]),"met")
        self.assertEqual(state([row,dict(row,version="overlap")]),"unknown")

    def test_a22_extraction_engine_failure_is_visible(self):
        with tempfile.TemporaryDirectory() as raw:
            p=Path(raw)
            (p/"input").write_bytes(exports.sample_pdf())
            real=drawings.command
            def error(args,*a,**k):
                if args[0]=="tesseract":
                    raise ValueError("test provider unavailable")
                return real(args,*a,**k)
            with patch.object(drawings,"command",error):
                r=drawings.extract(p/"input","pdf",1,p/"output.png")
            self.assertTrue(any("OCRが完了しません" in w for w in r["warnings"]))
            self.assertEqual(r["ports"].get("ocr"),None)
            self.assertTrue(r["ports"].get("pdf_text"))


def extract_text(pdf):
    if not shutil.which("pdftotext"):
        raise unittest.SkipTest("Poppler is required")
    return subprocess.check_output(["pdftotext","-","-"],input=pdf).decode()


class IntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp=tempfile.TemporaryDirectory()
        cls.app=Endpoints(cls.tmp.name,seed=True)
        cls.owner=cls.signin("owner","local-testing-password")
        cls.observer=cls.signin("observer","second-testing-password")

    @classmethod
    def tearDownClass(cls):
        cls.app.close()
        cls.tmp.cleanup()

    @classmethod
    def signin(cls,name,password):
        code,headers,_=cls.app.call("POST","/api/session",body=json.dumps({"name":name,"password":password}).encode())
        if code!=200:
            raise RuntimeError(f"session failed with {code}")
        return headers["Set-Cookie"].split(";")[0]

    def request(self,method,path,data=None,*,cookie=None,code=200,body=None,headers=None):
        b=json.dumps(data).encode() if data is not None else (body if body is not None else b"")
        got,h,result=self.app.call(method,"/api"+path,cookie=self.owner if cookie is None else cookie,body=b,headers=headers)
        self.assertEqual(got,code,result[:1200])
        return json.loads(result) if h["Content-Type"].startswith("application/json") else result

    def wait_job(self,job):
        end=time.monotonic()+18
        while time.monotonic()<end:
            r=self.request("GET","/jobs/"+job)
            if r["status"] not in {"queued","running"}:
                return r
            time.sleep(.11)
        self.fail("job timed out")

    def create(self,demo=False):
        return "/projects/"+self.request("POST","/projects",{"name":"架空店の計画","sample":demo})["id"]

    def test_a03_file_limits_and_pdf_png_jpeg_pipeline(self):
        route=self.create()
        self.request("POST",route+"/drawings?version=1&name=fake.txt",body=b"bad format",code=422)
        self.request("POST",route+"/drawings?version=1&name=oversize.pdf",body=b"",
                     headers={"Content-Length":str(drawings.MAX_BYTES+1)},code=413)
        source=exports.sample_pdf()
        r=self.request("POST",route+"/drawings?version=1&name=sample.pdf",body=source)
        job=self.wait_job(r["job"]["id"])
        self.assertEqual(job["status"],"needs_input")
        s=self.request("GET",route)
        self.assertEqual(s["project"]["version"],3)
        self.assertEqual(s["state"]["geometry"]["dimension_confirmed"],False)
        self.assertTrue(any(e["mm"]==9600 for e in s["state"]["reading"]["evidence"]))
        self.assertEqual(self.request("GET",route+"/original"),source)
        preview=self.request("GET",route+"/preview")
        self.assertTrue(preview.startswith(drawings.PNG))
        convert=subprocess.run(["ffmpeg","-v","error","-i","pipe:0","-vframes","1","-c:v","mjpeg","-f","image2pipe","pipe:1"],
                               input=preview,capture_output=True,check=True)
        for i,(ext,content) in enumerate([("png",preview),("jpg",convert.stdout)]):
            r=self.request("POST",route+f"/drawings?version={3+2*i}&name=sample.{ext}",body=content)
            self.assertEqual(self.wait_job(r["job"]["id"])["status"],"needs_input")
            facts=self.request("GET",route)["state"]["reading"]
            self.assertGreater(facts.get("ports",{}).get("ocr",0),0)

    def test_a13_a14_a19_end_to_end_layout_review_authorization_and_export(self):
        route=self.create(True)
        self.request("GET",route,cookie=self.observer,code=404)
        s=self.request("GET",route)
        job=self.wait_job(s["jobs"][0]["id"])
        self.assertEqual(job["status"],"succeeded")
        results=self.request("GET",route)["layouts"]
        self.assertEqual(len(results),3)
        p=results[0]["plan"]
        self.assertEqual(p["stage"],"consultation")
        self.assertTrue(p["check"]["walking"]["segments"])
        self.assertEqual(len(p["equipment"]),9)
        layout=route+"/layout/"+results[0]["id"]
        review=self.request("POST",route+"/review",{"date":"2027-01-01","authority":"架空の施工者",
                       "note":"試験用回答","conditions":"サンプル仕様のみ","layout":results[0]["id"],"version":1})
        out=self.request("POST",layout+"/export",{})
        pdf_path=route+"/export/"+out["id"]+"/pdf"
        csv_path=route+"/export/"+out["id"]+"/csv"
        self.request("GET",pdf_path,cookie=self.observer,code=404)
        self.request("GET","/jobs/"+job["id"],cookie=self.observer,code=404)
        self.request("POST",route+"/grant",{"name":"observer","permission":"viewer"})
        self.request("PATCH",route+"/inputs",{},cookie=self.observer,code=403)
        sample_pdf=self.request("GET",pdf_path,cookie=self.observer)
        table=list(csv.DictReader(io.StringIO(self.request("GET",csv_path).decode("utf-8-sig"))))
        extracted=extract_text(sample_pdf)
        self.assertIn("事前相談用配置",extracted)
        self.assertIn("試験用回答",extracted)
        self.assertIn("サンプル仕様のみ",extracted)
        self.assertEqual(sum(bool(r["機器ID"]) for r in table),len(p["equipment"]))
        for m in p["equipment"]:
            self.assertIn(m["model"],extracted.replace(" ",""))
        pos=p["positions"]
        pos[0]["x"]=-100
        edited=self.request("PATCH",layout,{"version":1,"positions":pos})
        self.assertEqual(edited["stage"],"editing_invalid")
        self.request("POST",layout+"/export",{},code=409)
        self.request("POST",route+"/layout/"+edited["id"]+"/export",{},code=409)
        self.request("PATCH",route+"/inputs",{"version":1,"inputs":{}},code=409)
        s=self.request("GET",route)
        self.assertEqual(s["exports"][0]["version"],1)
        self.assertEqual(s["reviews"][0]["id"],review["id"])
        self.assertNotEqual(s["reviews"][0]["version"],s["project"]["version"])

    def test_a10_idempotency_and_async_old_results(self):
        route=self.create()
        with self.app.db.transaction() as c:
            c.execute("INSERT INTO jobs VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
                      ("busy",route.rsplit("/",1)[-1],1,"generate","owner",'{}',None,"running",7,"fixture",None,"2026"))
        with patch.object(solver,"generate",side_effect=lambda *args:(time.sleep(.8) or {"plans":[],"run":{"state":"concept"}})):
            req=self.request("POST",route+"/generate",{"version":1},headers={"Idempotency-Key":"same"})
            other=self.request("POST",route+"/generate",{"version":1},headers={"Idempotency-Key":"same"})
            self.assertEqual(req["job"]["id"],other["job"]["id"])
            self.request("PATCH",route+"/inputs",{"version":1,"inputs":{"address":"三鷹市"}})
            result=self.wait_job(req["job"]["id"])
            self.assertEqual(result["status"],"superseded")
        self.assertFalse(self.request("GET",route)["layouts"])

    def test_a11_a19_distinct_failure_states(self):
        with tempfile.TemporaryDirectory() as raw:
            p=Path(raw)
            profile,g,_=sample.create_sample(p/"file",p/"preview.png")
            s={"geometry":g,"inputs":profile,"catalog":planning.select_catalog(True),"rules":[]}
            with patch.object(solver,"inspect",return_value={"violations":["独立検査：干渉"]}):
                result=solver.generate(s,"owner")
            self.assertFalse(result["plans"])
            self.assertIn("独立検査：干渉",result["run"]["reasons"])
            with patch.object(solver,"search",return_value=([],[],"time_limit")):
                result=solver.generate(s,"owner")
            self.assertEqual(result["run"]["state"],"time_limit")

    def test_master_reviewer_roles_and_source_ranges(self):
        draft={"id":"R02","version":"distinct-review","source":planning.LAW,"effective_from":"2028-01-01","predicate":"documented_handwash"}
        d=self.request("POST","/admin/rules",draft)
        approve="/admin/rules/"+d["key"]+"/approve"
        self.request("POST",approve,{},code=403)
        self.request("POST",approve,{},cookie=self.observer)
        self.request("POST",approve,{},cookie=self.observer,code=409)
        e={"id":"st-test","version":"v1","kind":"bench","w":600,"d":600,"model":"Test model","price":12000,
           "maker":"サンプル","source":"https://example.com/equipment"}
        self.request("POST","/admin/equipment/batch",{"entries":[e]})
        self.request("POST","/admin/equipment/st-test@v1/approve",{},cookie=self.observer)
        self.assertTrue(any(q["id"]=="st-test" for q in self.request("GET","/catalog")["catalog"]))


if __name__=="__main__":
    unittest.main()
