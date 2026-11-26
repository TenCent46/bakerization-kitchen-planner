import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  footprint,
  hasMoved,
  inspectEdit,
  productionUse,
} from "../lib/demo.ts";
import type { DemoData } from "../lib/demo.ts";

const data = JSON.parse(
  readFileSync(new URL("../lib/demo-data.json", import.meta.url), "utf8"),
) as DemoData;
const plan = data.plans.find((p) => p.mode === "flow")!;

test("the generated fixture has three independently verified layouts", () => {
  assert.equal(new Set(data.plans.map((p) => p.mode)).size, 3);
  for (const p of data.plans) {
    assert.equal(p.positions.length, 9);
    assert.deepEqual(inspectEdit(p, p.positions), []);
    assert.ok(p.check.walking.distance_m && p.check.walking.distance_m > 0);
    assert.ok(p.estimate.unknown.length > 0);
    assert.equal(
      readFileSync(
        new URL("../public/demo/" + p.mode + ".pdf", import.meta.url),
      )
        .subarray(0, 5)
        .toString(),
      "%PDF-",
    );
  }
});

test("moving equipment outside the room and on top of another is reflected in validation", () => {
  const relocated = structuredClone(plan.positions);
  relocated[0].x = -400;
  assert.ok(hasMoved(plan.positions, relocated));
  assert.ok(
    inspectEdit(plan, relocated).some((i) => i.ids.includes(relocated[0].id)),
  );
  relocated[0].x = relocated[1].x;
  relocated[0].y = relocated[1].y;
  assert.ok(inspectEdit(plan, relocated).some((i) => i.ids.length > 1));
});

test("90 degree rotation changes machine width and reserve orientation", () => {
  const m = { ...plan.equipment[0], w: 610, d: 820 };
  const p = { ...plan.positions[0], angle: 90 };
  assert.deepEqual(footprint(p, m).body.slice(2), [820, 610]);
  assert.equal(
    hasMoved([p], [{ ...p, locked_position: !p.locked_position }]),
    false,
  );
});

test("higher volume raises the shared oven's load and exceeds its available time", () => {
  const oven = (products: DemoData["profile"]["products"]) =>
    productionUse(plan, products, data.profile.hours).find(
      (s) => s.kind === "oven",
    )!;
  const initial = oven(data.profile.products);
  const high = oven(
    data.profile.products.map((p) => ({ ...p, qty: p.qty * 15 })),
  );
  assert.ok(high.minutes > initial.minutes);
  assert.equal(high.short, true);
});
