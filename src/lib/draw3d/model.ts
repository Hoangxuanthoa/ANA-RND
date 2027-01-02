// Data model of the "Vẽ 3D" prototype: every object is a flat outline drawn on
// some plane, pulled out along that plane's normal. Units are mm, Z is up.
// Pure functions only — no three.js scene, no DOM.

export type Vec2 = [number, number];
export type Vec3 = [number, number, number];

export type SolidKind = "rect" | "circle" | "poly" | "sweep";

// A Group or Component: a named bundle of solid ids that always selects,
// moves, rotates, etc. together with one click, instead of each solid
// needing its own selection. Double-clicking one opens it for editing
// in place (see DrawEngine.activeGroup) — inside, its own members behave
// like ordinary ungrouped solids again.
//
// Group vs Component, same as SketchUp: copying a Group makes an
// independent copy (edit one, the other is untouched — already true of any
// copy, nothing extra needed). Copying a Component makes another INSTANCE
// of the same shared definition (`componentDefId` matches across all of
// them) — editing one instance's shape (Push/Pull or a size change on one
// of its member solids, while editing that instance in place) replays the
// same change onto every sibling instance, same index, same member solid.
// This covers the two operations that matter for "edit one, they all
// change" without a full separate-definition data model: a push/resize is
// already expressed in the solid's OWN local frame, so the identical call
// applies correctly regardless of how each instance itself is placed/
// rotated/scaled. Whole-instance moves/rotates/deletes are NOT synced
// (exactly like SketchUp — moving one instance never moves the others).
export interface SolidGroup {
  id: string;
  name: string;
  memberIds: string[];
  kind: "group" | "component";
  componentDefId?: string; // present only when kind === "component"
}

// A Follow-Me result: a PROFILE (arbitrary 2D outline) swept around a
// CLOSED PATH (another solid's own outline, read as a closed loop of world
// points) — a torus-like tube, not expressible as a single outline+height
// extrusion, so it's baked once at creation into its own vertex/face list
// instead of going through the normal pts/height rendering. See
// buildSweepMesh below for how it's built.
export interface SweepMesh {
  vertices: Vec3[]; // world-space, pathCount × profileCount, ring-major order
  faces: [number, number, number][]; // triangles, indices into `vertices`
  pathCount: number;
  profileCount: number;
}

export interface Solid {
  id: string;
  name: string;
  kind: SolidKind;
  origin: Vec3; // a point of the drawing plane
  u: Vec3; // plane axes; n = u × v is the pull direction
  v: Vec3;
  n: Vec3;
  pts: Vec2[]; // closed outline in (u, v), counter-clockwise
  soft: number[]; // outline vertices that are inside a curve (no edge, no snap)
  circle?: { c: Vec2; r: number; segments?: number }; // segments: undefined = the default 64
  // Present for a Polygon/Star-tool outline (kind stays "poly") so a later
  // resize, or a later change to `sides`, regenerates a clean regular shape
  // instead of just bbox-scaling the stored points. `r` is the circumradius
  // (kept exact — a polygon's bbox isn't reliably 2×r for every side count).
  // `star` absent = regular polygon; present = star.
  regular?: { c: Vec2; r: number; sides: number; star?: { innerRatio: number } };
  height: number; // >= 0; 0 = a flat face not pulled yet
  // Present only for kind "sweep" — see SweepMesh above. When set, this is
  // what actually gets rendered/selected/moved; origin/u/v/n/pts/height are
  // just unused placeholders kept so the type doesn't need a union split.
  sweepMesh?: SweepMesh;
  // Hidden (SketchUp's "Hide"): kept in the drawing and in its group, but
  // skipped by rendering, picking, and snapping — "Hiện tất cả" (Unhide All)
  // is the only way back, there's no per-solid "Unhide" affordance yet since
  // a hidden solid can't be clicked.
  hidden?: boolean;
  // Individual faces hidden (SketchUp's "Hide" applied to one face instead
  // of the whole solid) — skipped by rendering only; the solid as a whole
  // stays pickable/snappable normally. "Hiện tất cả" clears these too. For a
  // circle, hiding any one numeric (side-wall) face hides the whole round
  // wall, same convention as push/stipple already treating them as one face.
  hiddenFaces?: FaceId[];
  // Individual edges hidden — same idea as hiddenFaces, keyed by EdgeRef.key
  // since an edge has no simpler stable id. "Hiện tất cả" clears these too.
  hiddenEdgeKeys?: string[];
  // An OPEN polyline (or single arc) — SketchUp commits a 2-point line, or a
  // lone arc, as a real edge even though it doesn't enclose a face; our
  // model otherwise always requires a closed outline to exist at all, so
  // this is the one exception: `pts` here is NOT closed (no implicit last→
  // first segment), `height` is always 0, and there's no face to push/
  // stipple/offset — just the edges themselves. See finishLine() in engine.ts.
  open?: boolean;
  // Lát cắt 5, Bước 3: once a vertex/edge/face of this solid has been moved
  // individually through the mesh ("Xem > Lưới"), it "graduates" from the
  // outline+height parameterization to raw world-space vertices — same idea
  // as `sweepMesh` above (pts/height/origin/u/v/n become unused placeholders
  // once this is set), and the same one-way "detach" `circle`/`regular`
  // formulas already go through once hand-edited (see detachFromFormula).
  // `faces[].id` is this solid's own FaceId for that face (top/bottom/side
  // index), kept for picking/hiding continuity even though the solid is no
  // longer outline-shaped.
  freeform?: { vertices: Vec3[]; faces: { verts: number[]; id: FaceId }[] };
}

// "top"/"bottom" = the two caps; a number = the side along outline edge i.
export type FaceId = "top" | "bottom" | number;

export const add = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Vec3) => Math.hypot(a[0], a[1], a[2]);
export const unit = (a: Vec3): Vec3 => {
  const l = length(a);
  return l > 1e-9 ? mul(a, 1 / l) : [0, 0, 0];
};
// Trims floating point noise so repeated moves/rotations stay on whole numbers.
export const clean = (x: number) => Math.round(x * 1000) / 1000;
export const cleanVec = (a: Vec3): Vec3 => [clean(a[0]), clean(a[1]), clean(a[2])];

export interface Plane {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
}

// Axes of a drawing plane with normal n: horizontal faces keep u = X; upright
// faces keep u horizontal so "rộng × cao" reads naturally.
export function planeFrom(origin: Vec3, normal: Vec3): Plane {
  const n = unit(normal);
  const u: Vec3 = Math.abs(n[2]) > 0.999 ? [1, 0, 0] : unit(cross([0, 0, 1], n));
  return { origin, u, v: cross(n, u), n };
}

export const toPlane = (plane: Plane, p: Vec3): Vec2 => [dot(sub(p, plane.origin), plane.u), dot(sub(p, plane.origin), plane.v)];
export const fromPlane = (plane: Plane, p: Vec2, h = 0): Vec3 => add(add(add(plane.origin, mul(plane.u, p[0])), mul(plane.v, p[1])), mul(plane.n, h));

export function signedArea(pts: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a[0] * b[1] - b[0] * a[1];
  }
  return sum / 2;
}

// Ray-casting point-in-polygon test, local (u,v) coordinates — used to keep
// only the sample points that land inside a face's own outline when drawing
// the "selected face" dot-stipple pattern (see Engine.stippleFace).
export function pointInPolygon(p: Vec2, poly: Vec2[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

export function selfIntersects(pts: Vec2[]): boolean {
  const side = (a: Vec2, b: Vec2, c: Vec2) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const [a, b, c, d] = [pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n]];
      if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return true;
    }
  }
  return false;
}

export function circlePoints(c: Vec2, r: number, segments = 64): Vec2[] {
  return Array.from({ length: segments }, (_, i): Vec2 => {
    const a = (2 * Math.PI * i) / segments;
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
  });
}

// Regular polygon, `sides` >= 3, first vertex on the +u axis (angle 0) —
// same convention as circlePoints.
export function polygonPoints(c: Vec2, r: number, sides: number): Vec2[] {
  return circlePoints(c, r, Math.max(3, Math.round(sides)));
}

// Star with `points` spikes, alternating an outer and inner radius — 2×
// `points` vertices total, first (outer) vertex on the +u axis.
export function starPoints(c: Vec2, outerR: number, innerR: number, points: number): Vec2[] {
  const n = Math.max(3, Math.round(points));
  return Array.from({ length: n * 2 }, (_, i): Vec2 => {
    const a = (Math.PI * i) / n;
    const r = i % 2 === 0 ? outerR : innerR;
    return [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
  });
}

// Points of the arc a → b passing through `via` (a excluded, b included).
export function arcPoints(a: Vec2, b: Vec2, via: Vec2, segments = 24): Vec2[] {
  const d = 2 * (a[0] * (b[1] - via[1]) + b[0] * (via[1] - a[1]) + via[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-6) return [b];
  const sq = (p: Vec2) => p[0] * p[0] + p[1] * p[1];
  const cx = (sq(a) * (b[1] - via[1]) + sq(b) * (via[1] - a[1]) + sq(via) * (a[1] - b[1])) / d;
  const cy = (sq(a) * (via[0] - b[0]) + sq(b) * (a[0] - via[0]) + sq(via) * (b[0] - a[0])) / d;
  const r = Math.hypot(a[0] - cx, a[1] - cy);
  const angle = (p: Vec2) => Math.atan2(p[1] - cy, p[0] - cx);
  const turn = (from: number, to: number) => (((to - from) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const a0 = angle(a);
  const ccw = turn(a0, angle(b));
  // Go counter-clockwise if that way passes `via`, else clockwise.
  const sweep = turn(a0, angle(via)) <= ccw ? ccw : ccw - 2 * Math.PI;
  return Array.from({ length: segments }, (_, i): Vec2 => {
    if (i === segments - 1) return b;
    const t = a0 + (sweep * (i + 1)) / segments;
    return [cx + r * Math.cos(t), cy + r * Math.sin(t)];
  });
}

export const vertex = (s: Solid, i: number, h: number): Vec3 => fromPlane(s, s.pts[i], h);

export function solidVertices(s: Solid): Vec3[] {
  if (s.freeform) return s.freeform.vertices;
  if (s.sweepMesh) return s.sweepMesh.vertices;
  const levels = s.height > 0 ? [0, s.height] : [0];
  return levels.flatMap((h) => s.pts.map((_, i) => vertex(s, i, h)));
}

export interface Box {
  min: Vec3;
  max: Vec3;
}

export function boundsOf(solids: Solid[]): Box | null {
  const points = solids.flatMap(solidVertices);
  if (!points.length) return null;
  const min: Vec3 = [...points[0]];
  const max: Vec3 = [...points[0]];
  for (const p of points) {
    for (let k = 0; k < 3; k++) {
      min[k] = Math.min(min[k], p[k]);
      max[k] = Math.max(max[k], p[k]);
    }
  }
  return { min: cleanVec(min), max: cleanVec(max) };
}

// Size of the outline along its own u and v axes.
export function outlineSize(s: Solid): Vec2 {
  const xs = s.pts.map((p) => p[0]);
  const ys = s.pts.map((p) => p[1]);
  return [clean(Math.max(...xs) - Math.min(...xs)), clean(Math.max(...ys) - Math.min(...ys))];
}

export const translate = (s: Solid, by: Vec3): Solid => ({
  ...s,
  origin: cleanVec(add(s.origin, by)),
  sweepMesh: s.sweepMesh ? { ...s.sweepMesh, vertices: s.sweepMesh.vertices.map((p) => add(p, by)) } : undefined,
  freeform: s.freeform ? { ...s.freeform, vertices: s.freeform.vertices.map((p) => add(p, by)) } : undefined,
});

// Keeps height >= 0 when a cap was pushed past the other one.
function normalize(s: Solid): Solid {
  if (s.height >= 0) return { ...s, height: clean(s.height) };
  return { ...s, origin: cleanVec(add(s.origin, mul(s.n, s.height))), height: clean(-s.height) };
}

export function faceNormal(s: Solid, face: FaceId): Vec3 {
  if (face === "top") return s.n;
  if (face === "bottom") return mul(s.n, -1);
  const a = s.pts[face];
  const b = s.pts[(face + 1) % s.pts.length];
  const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const [x, y] = [(b[1] - a[1]) / len, -(b[0] - a[0]) / len];
  return unit(add(mul(s.u, x), mul(s.v, y)));
}

// Faces of a curve can't be pushed one facet at a time (except a whole circle).
export function canPush(s: Solid, face: FaceId): boolean {
  if (s.kind === "sweep" || s.open || s.freeform) return false; // no face to push: a sweep, an open path, or a freeform-edited solid
  if (typeof face !== "number" || s.kind === "circle") return true;
  return !s.soft.includes(face) && !s.soft.includes((face + 1) % s.pts.length);
}

// Moves one face outwards by d (negative = inwards). Returns the same object
// when the move would turn the outline inside out.
export function pushFace(s: Solid, face: FaceId, d: number): Solid {
  if (face === "top") return normalize({ ...s, height: s.height + d });
  if (face === "bottom") return normalize({ ...s, origin: cleanVec(add(s.origin, mul(s.n, -d))), height: s.height + d });
  if (s.kind === "circle" && s.circle) {
    const r = clean(s.circle.r + d);
    return r > 0.5 ? { ...s, circle: { c: s.circle.c, r }, pts: circlePoints(s.circle.c, r) } : s;
  }
  const i = face;
  const j = (face + 1) % s.pts.length;
  const [ax, ay] = s.pts[i];
  const [bx, by] = s.pts[j];
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const [mx, my] = [((by - ay) / len) * d, (-(bx - ax) / len) * d];
  const pts = s.pts.map((p, k): Vec2 => (k === i || k === j ? [clean(p[0] + mx), clean(p[1] + my)] : p));
  return signedArea(pts) > 1 && !selfIntersects(pts) ? { ...s, pts } : s;
}

// Ctrl+Push/Pull: instead of resizing the original, carves out the newly
// pushed slab as its own separate solid, leaving the original exactly as it
// was — top/bottom cap pushes only (the usual "add a slab on top/below
// without touching the base" case). A side-face push reshapes the
// footprint itself, with no separate "slab" volume to cut out, so it's left
// to the normal (merge-into-original) behaviour. Pushing inward (d <= 0)
// has nothing to carve out either, same reason.
export function pushSlab(s: Solid, face: FaceId, d: number): Solid | null {
  if ((face !== "top" && face !== "bottom") || d <= 0) return null;
  const origin = face === "top" ? cleanVec(add(s.origin, mul(s.n, s.height))) : cleanVec(add(s.origin, mul(s.n, -d)));
  return normalize({ ...s, origin, height: d });
}

// Sets the outline's size along u and v, keeping its lower-left corner.
export function resizeOutline(s: Solid, width: number, depth: number): Solid {
  if (!(width > 0) || !(depth > 0)) return s;
  if (s.kind === "circle" && s.circle) {
    return { ...s, circle: { ...s.circle, r: width / 2 }, pts: circlePoints(s.circle.c, width / 2, s.circle.segments) };
  }
  if (s.regular) {
    const r = width / 2;
    const pts = s.regular.star ? starPoints(s.regular.c, r, r * s.regular.star.innerRatio, s.regular.sides) : polygonPoints(s.regular.c, r, s.regular.sides);
    return { ...s, regular: { ...s.regular, r }, pts };
  }
  const [w, d] = outlineSize(s);
  const x0 = Math.min(...s.pts.map((p) => p[0]));
  const y0 = Math.min(...s.pts.map((p) => p[1]));
  return { ...s, pts: s.pts.map((p): Vec2 => [clean(x0 + ((p[0] - x0) * width) / w), clean(y0 + ((p[1] - y0) * depth) / d)]) };
}

// Turns solids 90° around a world axis through the centre of their shared box,
// then puts them back on the level they stood on.
export function rotate90(solids: Solid[], axis: 0 | 1 | 2): Solid[] {
  const box = boundsOf(solids);
  if (!box) return solids;
  const centre: Vec3 = mul(add(box.min, box.max), 0.5);
  const turn = (a: Vec3): Vec3 => {
    if (axis === 0) return [a[0], -a[2], a[1]];
    if (axis === 1) return [a[2], a[1], -a[0]];
    return [-a[1], a[0], a[2]];
  };
  const turned = solids.map((s) => ({
    ...s,
    origin: cleanVec(add(centre, turn(sub(s.origin, centre)))),
    u: turn(s.u),
    v: turn(s.v),
    n: turn(s.n),
    sweepMesh: s.sweepMesh ? { ...s.sweepMesh, vertices: s.sweepMesh.vertices.map((p) => add(centre, turn(sub(p, centre)))) } : undefined,
    freeform: s.freeform ? { ...s.freeform, vertices: s.freeform.vertices.map((p) => add(centre, turn(sub(p, centre)))) } : undefined,
  }));
  const after = boundsOf(turned)!;
  return turned.map((s) => translate(s, [0, 0, box.min[2] - after.min[2]]));
}

// Rodrigues' rotation formula: rotates point `p` by `angleDeg` around the
// line through `centre` with direction `axis`. Used by the radial Array (any
// angle, any centre) — `rotate90` above only covers 90° turns around a world
// axis through the group's own centre, which Array can't assume.
export function rotateAroundAxis(p: Vec3, centre: Vec3, axis: Vec3, angleDeg: number): Vec3 {
  const a = unit(axis);
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const v = sub(p, centre);
  const rotated = add(add(mul(v, cos), mul(cross(a, v), sin)), mul(a, dot(a, v) * (1 - cos)));
  return add(centre, rotated);
}

export function rotateSolidsByAngle(solids: Solid[], centre: Vec3, axis: Vec3, angleDeg: number): Solid[] {
  const zero: Vec3 = [0, 0, 0];
  return solids.map((s) => ({
    ...s,
    origin: cleanVec(rotateAroundAxis(s.origin, centre, axis, angleDeg)),
    u: unit(rotateAroundAxis(s.u, zero, axis, angleDeg)),
    v: unit(rotateAroundAxis(s.v, zero, axis, angleDeg)),
    n: unit(rotateAroundAxis(s.n, zero, axis, angleDeg)),
    sweepMesh: s.sweepMesh
      ? { ...s.sweepMesh, vertices: s.sweepMesh.vertices.map((p) => rotateAroundAxis(p, centre, axis, angleDeg)) }
      : undefined,
    freeform: s.freeform
      ? { ...s.freeform, vertices: s.freeform.vertices.map((p) => rotateAroundAxis(p, centre, axis, angleDeg)) }
      : undefined,
  }));
}

// Reflects solids across the plane through `centre` perpendicular to a world
// axis — used for both Flip (in place) and Mirror (on a duplicate first).
// Rendering uses DoubleSide materials and recomputes normals fresh from the
// (now-mirrored) triangle positions, so a mirrored shape doesn't need any
// special winding fix-up — it just shades correctly as a true reflection.
export function mirrorAcrossAxis(solids: Solid[], centre: Vec3, axis: 0 | 1 | 2): Solid[] {
  const reflectPoint = (p: Vec3): Vec3 => {
    const q: Vec3 = [...p];
    q[axis] = 2 * centre[axis] - q[axis];
    return cleanVec(q);
  };
  const reflectDir = (d: Vec3): Vec3 => {
    const q: Vec3 = [...d];
    q[axis] = -q[axis];
    return q;
  };
  return solids.map((s) => ({
    ...s,
    origin: reflectPoint(s.origin),
    u: reflectDir(s.u),
    v: reflectDir(s.v),
    n: reflectDir(s.n),
    sweepMesh: s.sweepMesh ? { ...s.sweepMesh, vertices: s.sweepMesh.vertices.map(reflectPoint) } : undefined,
    freeform: s.freeform ? { ...s.freeform, vertices: s.freeform.vertices.map(reflectPoint) } : undefined,
  }));
}

// Uniform scale around `centre` — grows/shrinks the outline's own stored
// points (not just a bbox-scale), plus height and any circle/regular radius,
// so Circle/Polygon/Star stay exact shapes, not just a stretched silhouette.
export function scaleSolids(solids: Solid[], centre: Vec3, factor: number): Solid[] {
  return solids.map((s) => ({
    ...s,
    origin: cleanVec(add(centre, mul(sub(s.origin, centre), factor))),
    pts: s.pts.map((p): Vec2 => [clean(p[0] * factor), clean(p[1] * factor)]),
    height: clean(s.height * factor),
    circle: s.circle ? { ...s.circle, r: clean(s.circle.r * factor), c: [clean(s.circle.c[0] * factor), clean(s.circle.c[1] * factor)] } : undefined,
    regular: s.regular
      ? { ...s.regular, r: clean(s.regular.r * factor), c: [clean(s.regular.c[0] * factor), clean(s.regular.c[1] * factor)] }
      : undefined,
    freeform: s.freeform ? { ...s.freeform, vertices: s.freeform.vertices.map((p) => cleanVec(add(centre, mul(sub(p, centre), factor)))) } : undefined,
  }));
}

// Offsets a solid's own outline by `distance` (positive = grow outward,
// negative = shrink inward), returned in the SAME local (u,v) coordinates as
// `s.pts`. Circle/regular-polygon shapes use their exact formula (stays a
// true circle/regular polygon); anything else uses a per-vertex miter
// offset, which can look slightly off on very sharp concave corners. Returns
// null if the result collapses or self-intersects.
export function offsetOutline(s: Solid, distance: number): Vec2[] | null {
  if (s.circle) {
    const r = s.circle.r + distance;
    return r > 0.5 ? circlePoints(s.circle.c, r, s.circle.segments) : null;
  }
  if (s.regular && !s.regular.star) {
    const half = Math.PI / s.regular.sides;
    const apothem = s.regular.r * Math.cos(half) + distance;
    const r = apothem / Math.cos(half);
    return r > 0.5 ? polygonPoints(s.regular.c, r, s.regular.sides) : null;
  }
  const pts = s.pts;
  const n = pts.length;
  if (n < 3) return null;
  const sub2 = (a: Vec2, b: Vec2): Vec2 => [a[0] - b[0], a[1] - b[1]];
  const len2 = (a: Vec2) => Math.hypot(a[0], a[1]);
  const unit2 = (a: Vec2): Vec2 => {
    const l = len2(a);
    return l > 1e-9 ? [a[0] / l, a[1] / l] : [0, 0];
  };
  const out = pts.map((p, i): Vec2 => {
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    const e1 = unit2(sub2(p, prev));
    const e2 = unit2(sub2(next, p));
    const n1: Vec2 = [e1[1], -e1[0]];
    const n2: Vec2 = [e2[1], -e2[0]];
    const bis = unit2([n1[0] + n2[0], n1[1] + n2[1]]);
    const cosHalf = bis[0] * n1[0] + bis[1] * n1[1];
    const scale = cosHalf > 0.2 ? distance / cosHalf : distance;
    return [clean(p[0] + bis[0] * scale), clean(p[1] + bis[1] * scale)];
  });
  return Math.abs(signedArea(out)) > 1 && !selfIntersects(out) ? out : null;
}

// Follow Me: sweeps `profile` (an arbitrary 2D outline, in ITS OWN local
// coords) around a CLOSED path of world points, keeping `pathNormal` as a
// constant "up" at every step — this only works cleanly because the path is
// itself a flat outline (drawn on one plane), so there's no ambiguity about
// how the profile should be oriented as the path turns (no general parallel-
// transport frame needed, unlike an arbitrary 3D curve).
export function buildSweepMesh(pathWorld: Vec3[], pathNormal: Vec3, profile: Vec2[]): SweepMesh {
  const n = pathWorld.length;
  const m = profile.length;
  const up = unit(pathNormal);
  const vertices: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pathWorld[(i - 1 + n) % n];
    const next = pathWorld[(i + 1) % n];
    const tangent = unit(sub(next, prev));
    const right = unit(cross(tangent, up));
    for (const [px, py] of profile) {
      vertices.push(add(pathWorld[i], add(mul(right, px), mul(up, py))));
    }
  }
  const faces: [number, number, number][] = [];
  for (let i = 0; i < n; i++) {
    const i2 = (i + 1) % n;
    for (let k = 0; k < m; k++) {
      const k2 = (k + 1) % m;
      const a = i * m + k;
      const b = i * m + k2;
      const c = i2 * m + k2;
      const d = i2 * m + k;
      faces.push([a, b, c], [a, c, d]);
    }
  }
  return { vertices, faces, pathCount: n, profileCount: m };
}

export interface SnapPoint {
  p: Vec3;
  label: string;
  rank: number; // lower wins when several are under the cursor
}

export function snapPoints(solids: Solid[]): SnapPoint[] {
  const out: SnapPoint[] = [{ p: [0, 0, 0], label: "Gốc", rank: 0 }];
  for (const s of solids) {
    if (s.sweepMesh || s.freeform) continue; // a Follow Me tube or a freeform-edited solid has no flat-outline snap points
    if (s.open) {
      // No wraparound last→first pair, and no "Giữa mặt" — there's no face.
      const n = s.pts.length;
      for (let i = 0; i < n; i++) {
        if (!s.soft.includes(i)) out.push({ p: vertex(s, i, 0), label: "Đỉnh", rank: 0 });
      }
      for (let i = 0; i < n - 1; i++) {
        if (s.soft.includes(i) || s.soft.includes(i + 1)) continue;
        out.push({ p: fromPlane(s, [(s.pts[i][0] + s.pts[i + 1][0]) / 2, (s.pts[i][1] + s.pts[i + 1][1]) / 2], 0), label: "Trung điểm", rank: 1 });
      }
      continue;
    }
    const levels = s.height > 0 ? [0, s.height] : [0];
    for (const h of levels) {
      s.pts.forEach((pt, i) => {
        if (s.soft.includes(i)) return;
        const next = (i + 1) % s.pts.length;
        out.push({ p: vertex(s, i, h), label: "Đỉnh", rank: 0 });
        if (!s.soft.includes(next)) out.push({ p: fromPlane(s, [(pt[0] + s.pts[next][0]) / 2, (pt[1] + s.pts[next][1]) / 2], h), label: "Trung điểm", rank: 1 });
      });
      if (s.circle) {
        const { c, r } = s.circle;
        out.push({ p: fromPlane(s, c, h), label: "Tâm", rank: 0 });
        for (const q of circlePoints(c, r, 4)) out.push({ p: fromPlane(s, q, h), label: "Trên đường tròn", rank: 1 });
      } else {
        const xs = s.pts.map((p) => p[0]);
        const ys = s.pts.map((p) => p[1]);
        out.push({ p: fromPlane(s, [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2], h), label: "Giữa mặt", rank: 2 });
      }
    }
    if (s.height > 0) {
      s.pts.forEach((_, i) => {
        if (!s.soft.includes(i)) out.push({ p: vertex(s, i, s.height / 2), label: "Trung điểm", rank: 1 });
      });
    }
  }
  return out;
}

// An edge, tagged with the solid it belongs to and the face(s) it borders —
// the untagged [Vec3, Vec3] pairs `snapSegments` returns are enough for
// snapping, but picking a single edge as its own entity (the Select tool),
// or expanding a face pick to "face + its border", needs to know whose edge
// it is and which face(s) touch it.
export interface EdgeRef {
  solidId: string;
  a: Vec3;
  b: Vec3;
  faces: FaceId[];
  // Stable identity for THIS edge within its solid — the only way to record
  // "this one edge is hidden" (Solid.hiddenEdgeKeys), since an edge has no
  // simpler id of its own.
  key: string;
  // Present only for a true circle's rim: the WHOLE closed loop of points
  // (a/b above are just its first two, kept so plain [a,b] consumers still
  // get something reasonable). A circle's border is one continuous curve in
  // SketchUp, not N separate straight facets — picking/highlighting it
  // should act on the whole loop at once, not whichever tiny segment the
  // cursor happens to be nearest to.
  curve?: Vec3[];
}

export function edgeRefs(solids: Solid[]): EdgeRef[] {
  return solids.flatMap((s): EdgeRef[] => {
    if (s.sweepMesh || s.freeform) return [];
    const n = s.pts.length;
    if (s.open) {
      // An open polyline (2-point line, or a lone arc) — N-1 segments, no
      // wraparound last→first edge, and no face at all to tag.
      return Array.from({ length: Math.max(n - 1, 0) }, (_, i): EdgeRef => ({
        solidId: s.id,
        a: vertex(s, i, 0),
        b: vertex(s, i + 1, 0),
        faces: [],
        key: `path:${i}`,
      }));
    }
    if (s.circle) {
      const ring = (h: number, face: FaceId): EdgeRef => {
        const curve = s.pts.map((_, i) => vertex(s, i, h));
        const faces: FaceId[] = s.height > 0 ? [face, ...Array.from({ length: n }, (_, i) => i)] : [face];
        return { solidId: s.id, a: curve[0], b: curve[1] ?? curve[0], faces, curve, key: `ring:${face}` };
      };
      return s.height > 0 ? [ring(0, "bottom"), ring(s.height, "top")] : [ring(0, "top")];
    }
    if (s.height <= 0) {
      // A flat, un-pulled outline has just the one "top" face, bordered by
      // its own outline edges.
      return s.pts.map((_, i): EdgeRef => ({ solidId: s.id, a: vertex(s, i, 0), b: vertex(s, (i + 1) % n, 0), faces: ["top"], key: `top:${i}` }));
    }
    const loops = s.pts.flatMap((_, i): EdgeRef[] => [
      { solidId: s.id, a: vertex(s, i, 0), b: vertex(s, (i + 1) % n, 0), faces: ["bottom", i] as FaceId[], key: `bottom:${i}` },
      { solidId: s.id, a: vertex(s, i, s.height), b: vertex(s, (i + 1) % n, s.height), faces: ["top", i] as FaceId[], key: `top:${i}` },
    ]);
    const posts = s.pts.flatMap((_, i): EdgeRef[] =>
      s.soft.includes(i) ? [] : [{ solidId: s.id, a: vertex(s, i, 0), b: vertex(s, i, s.height), faces: [(i - 1 + n) % n, i], key: `post:${i}` }],
    );
    return [...loops, ...posts];
  });
}

export function snapSegments(solids: Solid[]): [Vec3, Vec3][] {
  return edgeRefs(solids).flatMap((e): [Vec3, Vec3][] => {
    if (!e.curve) return [[e.a, e.b]];
    const curve = e.curve;
    return curve.map((p, i): [Vec3, Vec3] => [p, curve[(i + 1) % curve.length]]);
  });
}

// The edges bordering one face — "face + its outer edges" for a double-
// click pick, reusing the same face tags edgeRefs already computes instead
// of re-deriving the outline/post-edge topology a second time.
export function edgesOfFace(s: Solid, face: FaceId): EdgeRef[] {
  return edgeRefs([s]).filter((e) => e.faces.includes(face));
}

// The outline point indices that make up a face or edge ENTITY — moving/
// rotating/scaling just those points is the closest our rigid outline+
// height model can come to "edit just this one face/edge": both levels
// (bottom and top) always move together, since a post is always vertical
// and the two rings always share the same (u,v) outline here — there's no
// per-level detail to deform a prism into a non-prism shape without a real
// mesh rewrite. Returns null when there's nothing meaningful to move:
// - a "top"/"bottom" cap IS the whole outline — moving it sideways would
//   shear the prism, which isn't representable; only Push/Pull (already a
//   separate tool) makes sense for it.
// - a circle's face/rim is defined by its `circle` formula, not free
//   points, and a Follow Me/open-path solid has no comparable entity here.
export function entityPointIndices(
  s: Solid,
  target: { kind: "face"; face: FaceId } | { kind: "edge"; a: Vec3; b: Vec3 },
): number[] | null {
  if (s.circle || s.sweepMesh || s.open || s.freeform) return null;
  const n = s.pts.length;
  if (target.kind === "face") {
    if (typeof target.face !== "number") return null;
    return [target.face, (target.face + 1) % n];
  }
  const close = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.5;
  const sameSeg = (a1: Vec3, b1: Vec3) => (close(a1, target.a) && close(b1, target.b)) || (close(a1, target.b) && close(b1, target.a));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (sameSeg(vertex(s, i, 0), vertex(s, j, 0)) || (s.height > 0 && sameSeg(vertex(s, i, s.height), vertex(s, j, s.height)))) return [i, j];
  }
  if (s.height > 0) {
    for (let i = 0; i < n; i++) {
      if (sameSeg(vertex(s, i, 0), vertex(s, i, s.height))) return [i];
    }
  }
  return null;
}

// True once a solid stops being an exact circle/polygon/star after a
// manual per-point edit — keeping the old `circle`/`regular` tag around
// would make a later resize/side-count change silently regenerate the
// shape from that formula and throw the manual edit away.
export function detachFromFormula(s: Solid): Solid {
  return s.circle || s.regular ? { ...s, kind: "poly", circle: undefined, regular: undefined } : s;
}

// Applies `transform` to just the outline points in `indices`, rejecting
// the result (returning `s` unchanged) if it would self-intersect or
// collapse — same safety net pushFace/offsetOutline already use.
function withEntityPoints(s: Solid, indices: number[], transform: (p: Vec2) => Vec2): Solid {
  const pts = s.pts.map((p, i) => (indices.includes(i) ? transform(p) : p));
  if (pts.length >= 3 && (Math.abs(signedArea(pts)) < 1 || selfIntersects(pts))) return s;
  return detachFromFormula({ ...s, pts });
}

export function moveEntityPoints(s: Solid, indices: number[], delta: Vec2): Solid {
  return withEntityPoints(s, indices, (p) => [clean(p[0] + delta[0]), clean(p[1] + delta[1])]);
}

export function scaleEntityPoints(s: Solid, indices: number[], centre: Vec2, factor: number): Solid {
  return withEntityPoints(s, indices, (p) => [clean(centre[0] + (p[0] - centre[0]) * factor), clean(centre[1] + (p[1] - centre[1]) * factor)]);
}

export function rotateEntityPoints(s: Solid, indices: number[], centre: Vec2, angleDeg: number): Solid {
  const rad = (angleDeg * Math.PI) / 180;
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
  return withEntityPoints(s, indices, (p) => {
    const [dx, dy] = [p[0] - centre[0], p[1] - centre[1]];
    return [clean(centre[0] + dx * cos - dy * sin), clean(centre[1] + dx * sin + dy * cos)];
  });
}

// The world-space centroid of an entity's points — the default pivot for
// rotating/scaling it.
export function entityCentre(s: Solid, indices: number[]): Vec3 {
  const pts = indices.map((i) => s.pts[i]);
  const cx = pts.reduce((sum, p) => sum + p[0], 0) / pts.length;
  const cy = pts.reduce((sum, p) => sum + p[1], 0) / pts.length;
  return fromPlane(s, [cx, cy], 0);
}
