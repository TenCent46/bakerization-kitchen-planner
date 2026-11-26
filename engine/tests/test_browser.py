import json
import unittest

from app.browser import call, process


class BrowserEngineTests(unittest.TestCase):
    def test_browser_plan_uses_confirmed_dimensions_and_public_catalog(self):
        shape = {
            "boundary": [[55, 126], [535, 126], [535, 426], [55, 426]],
            "axes": {
                "x": {"a": [55, 126], "b": [535, 126], "mm": 9600},
                "y": {"a": [55, 126], "b": [55, 426], "mm": 6000},
            },
            "confirmed": True,
            "dimension_confirmed": True,
            "error_mm": 8,
            "elements": [{
                "id": "column", "kind": "column", "x": 289, "y": 144,
                "w": 20, "d": 20, "confirmed": True,
            }],
        }
        geometry = process("geometry", {"width": 596, "height": 842, "geometry": shape})
        inputs = {"address": "", "district": "", "operation": "scratch", "products": [{
            "name": "テスト用ロール", "qty": 40, "grams": 60,
            "per_tray": 8, "bake": 16,
        }]}
        progress = []
        raw = call("generate", json.dumps({
            "today": "2026-11-26", "inputs": inputs, "geometry": geometry,
            "drawing": {"page": 1},
        }), lambda percent, message: progress.append((percent, message)))
        response = json.loads(raw)
        self.assertIn("result", response, response)
        plans = response["result"]["plans"]
        self.assertTrue(plans, response["result"]["run"])
        plan = plans[0]
        self.assertEqual(plan["scene"]["width"], 9600)
        self.assertEqual(plan["scene"]["depth"], 6000)
        self.assertEqual(plan["production"]["pieces"], 40)
        self.assertFalse(plan["check"]["violations"])
        self.assertTrue(plan["estimate"]["unknown"])
        self.assertTrue(progress)

    def test_browser_rejects_missing_confirmed_dimensions(self):
        payload = {"today": "2026-11-26", "inputs": {}, "geometry": {}, "drawing": None}
        self.assertIn("基準寸法", json.loads(call("generate", json.dumps(payload), None))["error"])
