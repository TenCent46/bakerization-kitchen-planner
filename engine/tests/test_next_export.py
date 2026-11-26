import base64
import hashlib
import json
import tempfile
import time
import unittest
from pathlib import Path

from app.exports import sample_pdf
from app.next_export import NextExport
from app.sample import create_sample
from tests.harness import Endpoints


class WebWorkflowTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.api = Endpoints(self.root / "db", seed=True)
        self.addCleanup(self.api.close)

    def request(self, method, path, expected=200, payload=None, cookie="", headers=None):
        body = payload if isinstance(payload, bytes) else json.dumps(payload).encode() if payload is not None else b""
        status, response_headers, result = self.api.call(method, path, cookie=cookie, body=body, headers=headers)
        self.assertEqual(status, expected, result[:300])
        return response_headers, result

    def wait_job(self, job_id, cookie):
        limit = time.monotonic() + 25
        while time.monotonic() < limit:
            _, raw = self.request("GET", "/api/jobs/" + job_id, cookie=cookie)
            job = json.loads(raw)
            if job["status"] not in ("queued", "running"):
                return job
            time.sleep(.12)
        self.fail("Job did not finish")

    def sign_in(self, headers=None):
        response, _ = self.request("POST", "/api/session", payload={
            "name": "owner", "password": "local-testing-password",
        }, headers=headers)
        return response["Set-Cookie"].split(";", 1)[0], response

    def test_next_export_preserves_the_api_origin_and_restricts_assets(self):
        root = self.root / "web"
        js = root / "_next" / "static" / "chunks" / "page.js"
        js.parent.mkdir(parents=True)
        js.write_text("console.log(2)")
        (root / "secret.txt").write_text("not an exported route")
        script = b"self.__next_f.push([1,'test']);"
        (root / "live.html").write_bytes(b"<main>Live</main><script>" + script + b"</script>")
        self.api.server.web_export = NextExport(root)
        headers, out = self.request("GET", "/live")
        digest = base64.b64encode(hashlib.sha256(script).digest()).decode()
        self.assertIn(f"'sha256-{digest}'", headers["Content-Security-Policy"])
        self.assertNotIn("script-src 'self' 'unsafe-inline'", headers["Content-Security-Policy"])
        self.assertIn(b"<main>Live</main>", out)
        self.request("GET", "/_next/static/chunks/page.js")
        self.request("GET", "/")
        self.request("GET", "/secret.txt", 404)
        self.request("GET", "/_next/static/chunks/../../../secret.txt", 404)

    def test_forwarded_https_origin_is_explicit_and_does_not_accept_other_origins(self):
        self.api.server.public_origin = "https://planner-8765.app.github.dev"
        origin = {"Host": "127.0.0.1:8765", "Origin": self.api.server.public_origin, "Sec-Fetch-Site": "same-origin"}
        _, headers = self.sign_in(origin)
        self.assertIn("; Secure", headers["Set-Cookie"])
        self.request("POST", "/api/session", 403, payload={"name": "owner"}, headers={
            **origin, "Origin": "https://elsewhere.example",
        })
        self.request("POST", "/api/session", 403, payload={"name": "owner"}, headers={
            **origin, "Sec-Fetch-Site": "cross-site",
        })

    def test_uploaded_pdf_produces_a_real_dimension_plan_in_a_standard_project(self):
        self.request("POST", "/api/projects", 401, payload={"name": "Access check"})
        cookie, _ = self.sign_in()
        _, response = self.request("POST", "/api/projects", payload={"name": "Uploaded drawing workflow"}, cookie=cookie)
        path = "/api/projects/" + json.loads(response)["id"]

        _, uploaded = self.request("POST", path + "/drawings?name=uploaded.pdf&version=1",
                                   payload=sample_pdf(), cookie=cookie)
        extraction = self.wait_job(json.loads(uploaded)["job"]["id"], cookie)
        self.assertEqual(extraction["status"], "needs_input", extraction)
        _, current = self.request("GET", path, cookie=cookie)
        project = json.loads(current)
        self.assertFalse(project["project"]["sample"])
        reading = project["state"]["reading"]
        self.assertTrue(any(note["mm"] == 9600 for note in reading["evidence"]))
        self.request("GET", path + "/preview", 401)
        headers, image = self.request("GET", path + "/preview", cookie=cookie)
        self.assertEqual(headers["Content-Type"], "image/png")
        self.assertTrue(image.startswith(b"\x89PNG"))

        _, geometry, _ = create_sample(self.root / "fixture.pdf", self.root / "fixture.png")
        # Do not assume electrical infrastructure or a walk width in a test project.
        geometry["elements"] = [item for item in geometry["elements"] if item["kind"] == "column"]
        _, saved = self.request("PATCH", path + "/geometry", cookie=cookie, payload={
            "version": project["project"]["version"], "geometry": geometry,
        })
        _, generated = self.request("POST", path + "/generate", cookie=cookie,
                                    payload={"version": json.loads(saved)["version"]})
        planning = self.wait_job(json.loads(generated)["job"]["id"], cookie)
        self.assertEqual(planning["status"], "succeeded", planning)
        _, final = self.request("GET", path, cookie=cookie)
        choices = json.loads(final)["layouts"]
        self.assertTrue(choices)
        placement = choices[0]["plan"]
        self.assertEqual(placement["scene"]["width"], 9600)
        self.assertEqual(placement["stage"], "reference")
        self.assertTrue(placement["positions"])
        self.assertFalse(placement["check"]["violations"])
        self.assertTrue(placement["estimate"]["unknown"])
