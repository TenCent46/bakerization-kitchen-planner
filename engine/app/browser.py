"""Adapter for the browser worker. Uploaded files stay in the browser."""
import json
from pathlib import Path

from . import geometry, planning, reading, solver


def process(action, payload, progress=lambda *_: None):
    if action == "read":
        width, height = payload["width"], payload["height"]
        raster, _ink = reading.line_runs(Path("/tmp/planner.pgm"))
        return {
            "lines": raster[:80],
            "evidence": reading.recognized(payload["words"]),
            "boundary": reading.room_hypothesis(raster, width, height),
        }
    if action == "geometry":
        return geometry.clean(payload["geometry"], payload["width"], payload["height"])
    if action == "inputs":
        return planning.clean_inputs(payload)
    if action == "generate":
        inputs = planning.clean_inputs(payload["inputs"])
        if not inputs.get("target_date"):
            inputs["target_date"] = payload["today"]
        snapshot = {
            "inputs": inputs,
            "geometry": payload["geometry"],
            "drawing": payload["drawing"],
            "catalog": planning.select_catalog(),
            "rules": [],
        }
        if geometry.scene(snapshot["geometry"]) is None:
            raise ValueError("保存した基準寸法と内法を確認してください。")
        return solver.generate(snapshot, "browser", progress=progress, budget_seconds=36)
    raise ValueError("この処理は実行できません。")


def call(action, text, progress):
    try:
        result = process(action, json.loads(text), progress)
        return json.dumps({"result": result}, ensure_ascii=False, allow_nan=False)
    except (ValueError, KeyError, TypeError) as error:
        message = str(error) if isinstance(error, ValueError) else "入力データの形式を確認してください。"
        return json.dumps({"error": message}, ensure_ascii=False)
