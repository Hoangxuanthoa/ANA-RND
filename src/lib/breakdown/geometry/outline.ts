// Generic helpers for bodies whose plan view ("mặt cắt nhìn từ trên") is any
// closed outline, used by the D shape (dShape.ts) and meant for the shapes that
// follow it (polygon, flower, star, heart). Outlines are polylines in the XY
// plane, counter-clockwise, centred on their bounding box.
import * as THREE from "three";

export type Vec2 = [number, number];

export function polylineLength(pts: Vec2[]): number {
  let len = 0;
  for (let i = 0; i < pts.length - 1; i++) len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]);
  return len;
}

// Point at fraction t∈[0,1] of a polyline's arc length.
export function pointAlong(pts: Vec2[], t: number): Vec2 {
  let remaining = Math.max(0, Math.min(1, t)) * polylineLength(pts);
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[i + 1];
    const seg = Math.hypot(bx - ax, by - ay);
    if (remaining <= seg && seg > 0) return [ax + ((bx - ax) * remaining) / seg, ay + ((by - ay) * remaining) / seg];
    remaining -= seg;
  }
  return pts[pts.length - 1];
}

// Drops repeated neighbours (and a last point equal to the first) — for tubes,
// caps and area maths, which don't want zero-length edges.
export function dedupeClosed(pts: Vec2[], eps = 0.01): Vec2[] {
  const out: Vec2[] = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > eps) out.push(p);
  }
  if (out.length > 1 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= eps) out.pop();
  return out;
}

export function polygonPerimeter(pts: Vec2[]): number {
  return polylineLength([...pts, pts[0]]);
}

export function polygonArea(pts: Vec2[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [ax, ay] = pts[i];
    const [bx, by] = pts[(i + 1) % pts.length];
    sum += ax * by - bx * ay;
  }
  return Math.abs(sum) / 2;
}

/**
 * `count` straight ribs clipped to the outline, evenly spaced across its
 * bounding box. "length" ribs run along X (stacked in Y), "width" ribs run
 * along Y (stacked in X). A concave outline yields several pieces per line.
 */
export function parallelFill(polygon: Vec2[], direction: "length" | "width", count: number): [Vec2, Vec2][] {
  const n = Math.max(0, Math.min(Math.round(count) || 0, 96));
  const cross = direction === "length" ? 1 : 0; // axis the ribs are stacked along
  const along = 1 - cross;
  const values = polygon.map((p) => p[cross]);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const lines: [Vec2, Vec2][] = [];
  for (let i = 0; i < n; i++) {
    const c = min + ((max - min) * (i + 1)) / (n + 1);
    const hits: number[] = [];
    for (let k = 0; k < polygon.length; k++) {
      const a = polygon[k];
      const b = polygon[(k + 1) % polygon.length];
      if ((a[cross] <= c && b[cross] > c) || (b[cross] <= c && a[cross] > c)) {
        hits.push(a[along] + ((b[along] - a[along]) * (c - a[cross])) / (b[cross] - a[cross]));
      }
    }
    hits.sort((x, y) => x - y);
    for (let h = 0; h + 1 < hits.length; h += 2) {
      const at = (v: number): Vec2 => (direction === "length" ? [v, c] : [c, v]);
      lines.push([at(hits[h]), at(hits[h + 1])]);
    }
  }
  return lines;
}

// `count` ribs from the centre out to the outline, evenly spaced by arc length.
export function radialFill(polygon: Vec2[], count: number, startAt = 0): [Vec2, Vec2][] {
  const n = Math.max(0, Math.min(Math.round(count) || 0, 96));
  const loop = [...polygon, polygon[0]];
  return Array.from({ length: n }, (_, i): [Vec2, Vec2] => [[0, 0], pointAlong(loop, (startAt + i / n) % 1)]);
}

// Flat face at height z — triangulated, so concave outlines work too.
export function outlineCapGeometry(pts: Vec2[], z: number): THREE.BufferGeometry {
  const clean = dedupeClosed(pts);
  const triangles = THREE.ShapeUtils.triangulateShape(
    clean.map(([x, y]) => new THREE.Vector2(x, y)),
    [],
  );
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(clean.flatMap(([x, y]) => [x, y, z]), 3));
  geometry.setIndex(triangles.flat());
  geometry.computeVertexNormals();
  return geometry;
}
