export type Point = [number, number];
export type Rect = [number, number, number, number];
export type PlanKey = "cost" | "flow" | "capacity";
export type Position = {
  id: string;
  x: number;
  y: number;
  angle: number;
  locked_position: boolean;
};
export type Equipment = {
  id: string;
  variant_id: string;
  kind: string;
  model: string;
  label: string;
  maker: string;
  w: number;
  d: number;
  h: number | null;
  clearance: [number, number, number, number] | null;
  price: number | null;
  power: { voltage: number; phase: string; amps: number } | null;
  needs: string[];
  trays: number | null;
  tray: string;
  utilities_note: string;
  mix_min: number | null;
  mix_max: number | null;
};
export type Element = {
  id: string;
  kind: string;
  label: string;
  x: number;
  y: number;
  w: number;
  d: number;
  confirmed: boolean;
};
export type Product = {
  name: string;
  qty: number;
  grams: number;
  per_tray: number;
  tray: string;
  bake: number;
  proof: number;
  cool: number;
  mix: number;
  pack: number;
  handling: number;
  warmup: number;
  deadline: string | null;
};
export type CostLine = {
  label: string;
  min: number | null;
  max: number | null;
  type: string;
  unknown: string | null;
  basis: string;
  equipment_id?: string;
  variant_id?: string;
  provider?: string;
  source?: string | null;
};
export type Finding = {
  id: string;
  label: string;
  status: string;
  clause: string;
  source: string;
  reason: string;
  version: string | null;
};
export type Plan = {
  mode: PlanKey;
  title: string;
  stage: string;
  room_area: number;
  equipment: Equipment[];
  positions: Position[];
  check: {
    violations: string[];
    unknown: string[];
    installation_unknown: string[];
    walking: { segments: Point[][]; distance_m: number | null };
  };
  scene: {
    poly: Point[];
    width: number;
    depth: number;
    error_mm: number;
    elements: Element[];
    transform: [number, number, number, number];
  };
  estimate: {
    known: number;
    estimate_range: [number, number];
    unknown: string[];
    lines: CostLine[];
    budget: string;
  };
  facility: {
    findings: Finding[];
    office: string;
    office_url: string;
    consult: string[];
  };
  production: {
    pieces: number;
    minutes_per_machine: number;
    stages: {
      kind: string;
      label: string;
      minutes: number;
      available: number;
      status: string;
    }[];
  };
};
export type Reading = {
  width: number;
  height: number;
  page: number;
  evidence: {
    text: string;
    box: Rect;
    method: string;
    kind: string;
    mm: number | null;
    disagreement?: boolean;
  }[];
  lines: { line: Rect; method: string }[];
};
export type DemoData = {
  profile: {
    address: string;
    target_date: string;
    hours: number;
    aisle: number;
    budget: number;
    workers: number;
    products: Product[];
  };
  reading: Reading;
  plans: Plan[];
  run: { engine: string; seconds: number; state: string };
};

export function footprint(position: Position, machine: Equipment) {
  let { w, d } = machine;
  let [left, front, right, back] = machine.clearance ?? [100, 650, 100, 100];
  const { x, y, angle } = position;
  if (angle === 90) {
    [w, d] = [d, w];
    [left, front, right, back] = [front, right, back, left];
  }
  if (angle === 180) {
    [left, front, right, back] = [right, back, left, front];
  }
  if (angle === 270) {
    [w, d] = [d, w];
    [left, front, right, back] = [back, left, front, right];
  }
  const body: Rect = [x, y, w, d];
  const reserve: Rect = [
    x - left,
    y - back,
    w + left + right,
    d + front + back,
  ];
  return { body, reserve };
}

const grow = ([x, y, w, d]: Rect, margin: number): Rect => [
  x - margin,
  y - margin,
  w + margin * 2,
  d + margin * 2,
];

function overlaps([x, y, w, d]: Rect, [u, v, a, b]: Rect) {
  return (
    Math.min(x + w, u + a) > Math.max(x, u) + 1e-5 &&
    Math.min(y + d, v + b) > Math.max(y, v) + 1e-5
  );
}

function insideRoom([x, y, w, d]: Rect, scene: Plan["scene"]) {
  // Published fixture is a rectangular room with origin at its inside corner.
  return x >= 0 && y >= 0 && x + w <= scene.width && y + d <= scene.depth;
}

export function inspectEdit(plan: Plan, positions: Position[]) {
  const margin = plan.scene.error_mm;
  const blockers = plan.scene.elements.filter(
    (e) =>
      !["window", "water", "drain", "power", "exhaust", "gas"].includes(e.kind),
  );
  const lookup = new Map(plan.equipment.map((e) => [e.id, e]));
  const geometry = positions.map((p) => {
    const machine = lookup.get(p.id);
    if (!machine) throw new Error("Missing sample equipment");
    const f = footprint(p, machine);
    return {
      label: machine.label,
      id: p.id,
      body: grow(f.body, margin),
      reserve: grow(f.reserve, margin),
    };
  });
  const issues: { ids: string[]; text: string }[] = [];
  for (const [index, item] of geometry.entries()) {
    if (!insideRoom(item.reserve, plan.scene)) {
      issues.push({
        ids: [item.id],
        text: `${item.id} ${item.label}の操作・保守域が境界を越えています。`,
      });
    }
    for (const fixed of blockers) {
      if (
        overlaps(
          item.reserve,
          grow([fixed.x, fixed.y, fixed.w, fixed.d], margin),
        )
      ) {
        issues.push({
          ids: [item.id],
          text: `${item.id} ${item.label}と${fixed.label}が干渉しています。`,
        });
      }
    }
    for (const prior of geometry.slice(0, index)) {
      if (
        overlaps(item.body, prior.reserve) ||
        overlaps(prior.body, item.reserve)
      ) {
        issues.push({
          ids: [item.id, prior.id],
          text: `${item.id} ${item.label}と${prior.id} ${prior.label}の本体・操作域が干渉しています。`,
        });
      }
    }
  }
  return issues;
}

export function hasMoved(original: Position[], next: Position[]) {
  const prior = new Map(original.map((p) => [p.id, p]));
  return (
    next.some((p) => {
      const q = prior.get(p.id);
      return !q || q.x !== p.x || q.y !== p.y || q.angle !== p.angle;
    }) || original.length !== next.length
  );
}

export function productionUse(
  plan: Plan,
  products: Product[],
  hours: number,
  baseline: Product[] = products,
) {
  return plan.production.stages.map((stage) => {
    const machines = plan.equipment.filter((e) => e.kind === stage.kind);
    const loads = machines.map(() => 0);
    let unknown = machines.length === 0;
    for (const product of products) {
      const trays = Math.ceil(product.qty / product.per_tray);
      const grams = product.qty * product.grams;
      const choices: { i: number; minutes: number }[] = [];
      for (const [i, machine] of machines.entries()) {
        let minutes: number;
        if (stage.kind === "mixer") {
          if (!machine.mix_min || !machine.mix_max) continue;
          const count = Math.ceil(grams / (machine.mix_max * 1000));
          if (grams < count * machine.mix_min * 1000) continue;
          minutes = product.mix * count;
        } else if (stage.kind === "pack") {
          const baselineQty =
            baseline.find((p) => p.name === product.name)?.qty ?? product.qty;
          minutes = Math.ceil(
            (product.pack * product.qty) / Math.max(1, baselineQty),
          );
        } else {
          if (!machine.trays || !machine.tray.split("|").includes(product.tray))
            continue;
          const count = Math.ceil(trays / machine.trays);
          const unit =
            stage.kind === "oven"
              ? product.bake + product.handling
              : stage.kind === "proof"
                ? product.proof
                : product.cool;
          minutes = count * unit + (stage.kind === "oven" ? product.warmup : 0);
        }
        choices.push({ i, minutes });
      }
      const slot = choices.sort(
        (a, b) => loads[a.i] + a.minutes - (loads[b.i] + b.minutes),
      )[0];
      if (slot) loads[slot.i] += slot.minutes;
      else unknown = true;
    }
    return {
      kind: stage.kind,
      label: stage.label,
      minutes: loads.reduce((a, b) => a + b, 0),
      available: hours * 60 * machines.length,
      unknown,
      short: loads.some((n) => n > hours * 60),
    };
  });
}
