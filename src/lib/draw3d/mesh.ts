// Lát cắt 5: a shared vertex/edge/face mesh DERIVED from the existing
// `Solid[]` — for "pick a vertex/edge/face, whichever is nearest the
// cursor" the way SketchUp actually represents geometry (entities sharing
// corners), instead of each Solid being its own rigid block. Does NOT
// replace `Solid[]` as the stored model — see the "Xem lưới (thử nghiệm)"
// toggle in engine.ts. Bước 1 was view-only (pickMeshEntity + highlight);
// Bước 3 (`applyMeshMove`) makes it real — a solid whose vertex/edge/face
// gets moved this way "graduates" to `Solid.freeform` (see its own comment
// in model.ts), losing the outline+height parameterization for just that
// one solid, same one-way "detach" `detachFromFormula` already does for a
// hand-edited circle/regular shape.
import { add, detachFromFormula, mul, rotateAroundAxis, sub, type FaceId, type Solid, type Vec3, vertex } from "./model";

export interface MeshFace {
  verts: number[]; // CCW loop of vertex indices, already in world space
  solidId: string;
  face: FaceId;
}

// Which solid(s) a merged mesh vertex came from, and at which index into
// THAT solid's own `freeform.vertices` (or where it WOULD land there, via
// seedFreeform, if it isn't freeform yet) — exactly what applyMeshMove
// needs to write an edit back into the right solid(s).
export interface MeshVertexSource {
  solidId: string;
  freeformIndex: number;
}

export interface MeshDoc {
  vertices: Vec3[];
  vertexSources: MeshVertexSource[][]; // parallel to `vertices`
  edges: [number, number][];
  faces: MeshFace[];
}

const EPS = 1e-3;

// The one true layout of a solid's own vertices/faces, in world space —
// used both to seed `Solid.freeform` the first time one of its entities is
// mesh-moved, and (for a solid that ISN'T freeform yet) by buildMeshDoc to
// know "this merged vertex is this solid's point i" — the two must always
// agree on indices, so they go through this single function.
export function seedFreeform(s: Solid): NonNullable<Solid["freeform"]> {
  const n = s.pts.length;
  const vertices: Vec3[] = [];
  const faces: { verts: number[]; id: FaceId }[] = [];
  const top = s.pts.map((_, i) => vertices.push(vertex(s, i, s.height)) - 1);
  const bottom = s.height > 0 ? s.pts.map((_, i) => vertices.push(vertex(s, i, 0)) - 1) : top;

  faces.push({ verts: [...top], id: "top" });
  if (s.height > 0) {
    faces.push({ verts: [...bottom].reverse(), id: "bottom" });
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push({ verts: [bottom[i], bottom[j], top[j], top[i]], id: i });
    }
  }
  return { vertices, faces };
}

export function buildMeshDoc(solids: Solid[]): MeshDoc {
  const vertices: Vec3[] = [];
  const vertexSources: MeshVertexSource[][] = [];
  const edgeKeys = new Map<string, [number, number]>();
  const faces: MeshFace[] = [];

  // Shares an index between corners that land on (almost) the same point —
  // the whole reason this is a "mesh" instead of separate per-solid
  // triangles: an edge/face here can be the shared boundary of two things.
  const addVertex = (p: Vec3): number => {
    for (let i = 0; i < vertices.length; i++) {
      const v = vertices[i];
      if (Math.abs(v[0] - p[0]) < EPS && Math.abs(v[1] - p[1]) < EPS && Math.abs(v[2] - p[2]) < EPS) return i;
    }
    vertices.push(p);
    vertexSources.push([]);
    return vertices.length - 1;
  };
  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (!edgeKeys.has(key)) edgeKeys.set(key, a < b ? [a, b] : [b, a]);
  };

  // Scoped out: sweeps (Follow Me) and open paths have no closed outline to
  // build side walls/caps from the same way, and a hidden solid shouldn't be
  // pickable at all — same exclusions the preview tool would hit anyway via
  // findSnap/pickFace.
  for (const s of solids) {
    if (s.hidden || s.sweepMesh || s.open) continue;
    if (s.pts.length < 3) continue;
    const local = s.freeform ?? seedFreeform(s);
    const localToGlobal = local.vertices.map((p) => addVertex(p));
    local.vertices.forEach((_, i) => vertexSources[localToGlobal[i]].push({ solidId: s.id, freeformIndex: i }));
    for (const f of local.faces) {
      const globalVerts = f.verts.map((i) => localToGlobal[i]);
      faces.push({ verts: globalVerts, solidId: s.id, face: f.id });
      for (let k = 0; k < globalVerts.length; k++) addEdge(globalVerts[k], globalVerts[(k + 1) % globalVerts.length]);
    }
  }
  return { vertices, vertexSources, edges: [...edgeKeys.values()], faces };
}

// Which of a solid's own seedFreeform-layout vertices a normal Select-tool
// entity pick (face/edge, same shape as engine.ts's EntityPick) stands for
// — lets picking a face/edge the usual way (no need to turn on "Xem >
// Lưới") drive a real, free 3D move/rotate/scale through applyMeshMove/
// applyMeshRotate/applyMeshScale. Move/Rotate/Scale used to have their own
// plane-locked path here (model.ts's old moveEntityPoints/rotateEntityPoints/
// scaleEntityPoints, all removed — entityFreeformIndices replaces their
// entityPointIndices too).
export function entityFreeformIndices(
  s: Solid,
  target: { kind: "face"; face: FaceId } | { kind: "edge"; a: Vec3; b: Vec3; curve?: Vec3[] },
): number[] | null {
  if (s.sweepMesh || s.open) return null;
  const n = s.pts.length;
  const hasBottom = s.height > 0;
  const topRing = Array.from({ length: n }, (_, i) => i);
  const bottomRing = hasBottom ? Array.from({ length: n }, (_, i) => n + i) : topRing;

  if (target.kind === "face") {
    if (target.face === "top") return topRing;
    if (target.face === "bottom") return hasBottom ? bottomRing : null;
    if (typeof target.face !== "number") return null;
    const i = target.face;
    const j = (i + 1) % n;
    return hasBottom ? [i, j, n + i, n + j] : [i, j];
  }

  // A circle's rim (top or bottom ring as ONE loop, see EntityPick's
  // `curve`) — tell which ring by distance to each cap's own plane.
  if (target.curve) {
    const p = target.curve[0];
    const top = vertex(s, 0, s.height);
    const dTop = Math.hypot(p[0] - top[0], p[1] - top[1], p[2] - top[2]);
    if (!hasBottom) return topRing;
    const bottom = vertex(s, 0, 0);
    const dBottom = Math.hypot(p[0] - bottom[0], p[1] - bottom[1], p[2] - bottom[2]);
    return dTop <= dBottom ? topRing : bottomRing;
  }

  const close = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 0.5;
  const sameSeg = (a1: Vec3, b1: Vec3) => (close(a1, target.a) && close(b1, target.b)) || (close(a1, target.b) && close(b1, target.a));
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    if (sameSeg(vertex(s, i, s.height), vertex(s, j, s.height))) return [i, j]; // top-ring loop edge
    if (hasBottom && sameSeg(vertex(s, i, 0), vertex(s, j, 0))) return [n + i, n + j]; // bottom-ring loop edge
  }
  if (hasBottom) {
    for (let i = 0; i < n; i++) {
      if (sameSeg(vertex(s, i, 0), vertex(s, i, s.height))) return [i, n + i]; // post edge
    }
  }
  return null;
}

// The global MeshDoc vertex indices standing for a solid's own local
// (seedFreeform-layout) indices — the bridge entityFreeformIndices needs so
// a normal Select-tool pick can drive the same meshMove/applyMeshMove path
// "Xem > Lưới" hover-picking already uses.
export function globalMeshIndices(doc: MeshDoc, solidId: string, localIndices: number[]): number[] {
  const wanted = new Set(localIndices);
  const result: number[] = [];
  doc.vertexSources.forEach((sources, gi) => {
    if (sources.some((src) => src.solidId === solidId && wanted.has(src.freeformIndex))) result.push(gi);
  });
  return result;
}

// Shared by applyMeshMove/applyMeshRotate/applyMeshScale below: groups the
// picked merged vertices by which solid(s) they came from, seeds `freeform`
// for any that aren't yet (detaching any circle/regular formula, same as a
// manual outline edit already does), then applies `transform` to just the
// affected vertex/vertices of each. Solids with none of the picked vertices
// come back unchanged.
function applyMeshEdit(doc: MeshDoc, vertexIndices: number[], solids: Solid[], transform: (p: Vec3) => Vec3): Solid[] {
  const bySolid = new Map<string, Set<number>>();
  for (const vi of vertexIndices) {
    for (const src of doc.vertexSources[vi] ?? []) {
      if (!bySolid.has(src.solidId)) bySolid.set(src.solidId, new Set());
      bySolid.get(src.solidId)!.add(src.freeformIndex);
    }
  }
  if (!bySolid.size) return solids;
  return solids.map((s) => {
    const indices = bySolid.get(s.id);
    if (!indices) return s;
    const freeform = s.freeform ?? seedFreeform(s);
    const vertices = freeform.vertices.map((p, i) => (indices.has(i) ? transform(p) : p));
    return detachFromFormula({ ...s, freeform: { vertices, faces: freeform.faces } });
  });
}

// Lát cắt 5, Bước 3: moves every merged vertex in `vertexIndices` by
// `delta` (world space).
export function applyMeshMove(doc: MeshDoc, vertexIndices: number[], delta: Vec3, solids: Solid[]): Solid[] {
  return applyMeshEdit(doc, vertexIndices, solids, (p) => add(p, delta));
}

// Rotates every merged vertex in `vertexIndices` by `angleDeg` around the
// line through `centre` with direction `axis` (world space) — the free,
// any-axis analogue of the old footprint-plane-only rotateEntityPoints.
export function applyMeshRotate(doc: MeshDoc, vertexIndices: number[], centre: Vec3, axis: Vec3, angleDeg: number, solids: Solid[]): Solid[] {
  return applyMeshEdit(doc, vertexIndices, solids, (p) => rotateAroundAxis(p, centre, axis, angleDeg));
}

// Scales every merged vertex in `vertexIndices` by `factor` around `centre`
// (world space) — the free analogue of the old scaleEntityPoints.
export function applyMeshScale(doc: MeshDoc, vertexIndices: number[], centre: Vec3, factor: number, solids: Solid[]): Solid[] {
  return applyMeshEdit(doc, vertexIndices, solids, (p) => add(centre, mul(sub(p, centre), factor)));
}
