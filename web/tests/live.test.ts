import assert from "node:assert/strict";
import { test } from "node:test";
import { EMPTY_GEOMETRY, pixelBox, scaleProblem } from "../lib/live.ts";
import type { Geometry } from "../lib/live.ts";

test("two independently confirmed axes are needed before submitting a real-size design", () => {
  assert.match(scaleProblem(EMPTY_GEOMETRY)!, /横方向と縦方向/);
  const draft: Geometry = {
    ...EMPTY_GEOMETRY,
    boundary: [
      [0, 0],
      [960, 0],
      [960, 600],
      [0, 600],
    ],
    axes: {
      x: { a: [0, 0], b: [960, 0], mm: 9600, method: "source" },
      y: { a: [0, 0], b: [0, 600], mm: 6000, method: "source" },
    },
  };
  assert.equal(scaleProblem(draft), null);
  assert.match(
    scaleProblem({
      ...draft,
      axes: { ...draft.axes, y: { ...draft.axes.y!, mm: 7500 } },
    })!,
    /縮尺が一致しません/,
  );
});

test("a blocker can be traced in either corner order", () => {
  assert.deepEqual(pixelBox([410, 308], [190, 220]), {
    x: 190,
    y: 220,
    w: 220,
    d: 88,
  });
  assert.deepEqual(pixelBox([190, 220], [410, 308]), {
    x: 190,
    y: 220,
    w: 220,
    d: 88,
  });
});
