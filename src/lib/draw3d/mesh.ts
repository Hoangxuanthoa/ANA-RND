// Lát cắt 5, Bước 1: a shared vertex/edge/face mesh DERIVED from the existing
// `Solid[]` — read-only, for trying out "pick a vertex/edge/face, whichever
// is nearest the cursor" the way SketchUp actually represents geometry
// (entities sharing corners), instead of each Solid being its own rigid
// block. Does NOT replace `Solid[]` as the stored model yet — see the
// "Xem lưới (thử nghiệm)" toggle in engine.ts, which only highlights what
// pickMeshEntity finds, never edits anything. The real per-vertex editing
// (Bước 3+) is separate future work, once this step is confirmed correct.
import { type FaceId, type Solid, type Vec3, vertex } from "./model";

export interface MeshFace {
  verts: number[]; // CCW loop of vertex indices, already in world space
  solidId: string;
  face: FaceId;
}

export interface MeshDoc {
  vertices: Vec3[];
  edges: [number, number][];
  faces: MeshFace[];
}

const EPS = 1e-3;

export function buildMeshDoc(solids: Solid[]): MeshDoc {
  const vertices: Vec3[] = [];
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
    return vertices.length - 1;
  };
  const addEdge = (a: number, b: number) => {
    if (a === b) return;
    const key = a < b ? `${a}:${b}` : `${b}:${a}`;
    if (!edgeKeys.has(key)) edgeKeys.set(key, a < b ? [a, b] : [b, a]);
  };

  // Scoped out for Bước 1 (view-only demo): sweeps (Follow Me) and open
  // paths have no closed outline to build side walls/caps from the same
  // way, and a hidden solid shouldn't be pickable at all — same exclusions
  // `buildMeshDoc`'s caller (the preview tool) would hit anyway via
  // findSnap/pickFace. Revisit if the real Bước 3+ rewrite needs them too.
  for (const s of solids) {
    if (s.hidden || s.sweepMesh || s.open) continue;
    const n = s.pts.length;
    if (n < 3) continue;
    // Matches solidObjects()'s own cap convention exactly: "top" (at
    // z = s.height) always exists, even for a flat (height 0) solid — it's
    // the ONLY cap then, since "bottom" is only created once there's a
    // height to separate it from "top" (see the `tri("bottom", ...)` call
    // there, gated the same way).
    const top = s.pts.map((_, i) => addVertex(vertex(s, i, s.height)));
    const bottom = s.height > 0 ? s.pts.map((_, i) => addVertex(vertex(s, i, 0))) : top;

    faces.push({ verts: [...top], solidId: s.id, face: "top" });
    if (s.height > 0) faces.push({ verts: [...bottom].reverse(), solidId: s.id, face: "bottom" });

    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      addEdge(bottom[i], bottom[j]);
      if (s.height > 0) {
        addEdge(top[i], top[j]);
        addEdge(bottom[i], top[i]);
        faces.push({ verts: [bottom[i], bottom[j], top[j], top[i]], solidId: s.id, face: i });
      }
    }
  }
  return { vertices, edges: [...edgeKeys.values()], faces };
}
