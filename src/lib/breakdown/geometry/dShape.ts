// "Chữ D / Bán nguyệt": a flat back face and a curved front. The curve is an
// optional straight run on each side ("đoạn thẳng hông") followed by a half
// ellipse; side = 0 and depth = width/2 is a true half-moon. Like Rectangle,
// each wall runs straight from the mouth to the base ("đứng" or "vát") and a
// "vòng ngang" only marks a height for a ring.
import * as THREE from "three";
import { clamp, num } from "./math";
import { buildRectBodyGeometry, RECT_LID_DEFAULT_OVERHANG_MM } from "./rectProfileEngine";
import type { LidGeometry, SolidLike } from "./profileEngine";
import type { BomPart, FrameTube, SteelFrameResult } from "./frameEngine";
import { buildTubeGeometry } from "./tubeSweep";
import { ringLabel, type ShapeDrawingInput, type ShapeDrawingRow } from "./drawingEngine";
import { dedupeClosed, outlineCapGeometry, parallelFill, pointAlong, polygonArea, polygonPerimeter, radialFill, type Vec2 } from "./outline";
import { buildOutlineAreaBom, type BomAreaRow } from "./bomEngine";
import { DEFAULT_HANDLE, type DCorner, type DFrameInput, type DProfileInput, type FrameInput, type LidInput, type MaterialInput, type OutlineFill } from "./types";

const ARC_SEGMENTS = 48;

const COLOR_HEX: Record<string, string> = {
  beige: "#e3d0b0",
  black: "#2b2b2b",
  white: "#f0f0f0",
};

export interface DSize {
  width: number; // mm, the flat face
  depth: number; // mm, flat face → front of the curve
  side: number; // mm, straight run on each side before the curve starts
}

// The outline's two paths, joined end to start: the flat back face (left →
// right) and the curved part (right corner → front → left corner). Both always
// have the same number of points, so outlines of different sizes loft together.
export function dPaths({ width, depth, side }: DSize): { flat: Vec2[]; curve: Vec2[] } {
  const a = Math.max(width, 1) / 2;
  const d = Math.max(depth, 1);
  const s = clamp(side, 0, d - 1);
  const back = -d / 2;
  const curve: Vec2[] = [[a, back]];
  for (let i = 0; i <= ARC_SEGMENTS; i++) {
    const angle = (Math.PI * i) / ARC_SEGMENTS;
    curve.push([a * Math.cos(angle), back + s + (d - s) * Math.sin(angle)]);
  }
  curve.push([-a, back]);
  return { flat: [[-a, back], [a, back]], curve };
}

// Whole outline for the body mesh — corner points repeat on purpose, which
// keeps the two back corners sharp when the normals are computed.
function loftPoints(size: DSize): Vec2[] {
  const { flat, curve } = dPaths(size);
  return [...flat, ...curve];
}

export function dOutline(size: DSize): Vec2[] {
  return dedupeClosed(loftPoints(size));
}

export function dSizeAtZ(mouth: DCorner, base: DCorner, z: number): DSize {
  const span = mouth.z - base.z;
  const t = clamp(Math.abs(span) < 0.001 ? 0 : (mouth.z - z) / span, 0, 1);
  return {
    width: mouth.width + (base.width - mouth.width) * t,
    depth: mouth.depth + (base.depth - mouth.depth) * t,
    side: mouth.side + (base.side - mouth.side) * t,
  };
}

function assertValid({ mouth, base }: DProfileInput) {
  if (Math.abs(mouth.z - base.z) < 0.001) throw new Error("Miệng và Đáy không được trùng cao độ.");
  if (![mouth, base].every((c) => c.width > 0 && c.depth > 0)) throw new Error("Chiều rộng và chiều sâu phải lớn hơn 0.");
}

// Lid sizes left empty follow the mouth ("Nắp trùm" gets the same overhang as
// Rectangle's). The side run grows with the depth so the curve keeps its shape.
export function dLidSizes(mouth: DCorner, lid: LidInput): { top: DSize; bottom: DSize; height: number } {
  const extra = lid.mode === "cover" ? RECT_LID_DEFAULT_OVERHANG_MM : 0;
  const size = (width: number | undefined, depth: number | undefined): DSize => {
    const w = Math.max(num(width, mouth.width + extra), 1);
    const d = Math.max(num(depth, mouth.depth + extra), 1);
    return { width: w, depth: d, side: Math.max(mouth.side + (d - mouth.depth) / 2, 0) };
  };
  const top = size(lid.length, lid.width);
  return { top, bottom: lid.mode === "cover" ? size(lid.bottomLength, lid.bottomWidth) : top, height: Math.max(num(lid.height, 60), 0) };
}

function buildLidGeometry(mouth: DCorner, lid: LidInput): LidGeometry {
  const mode = lid.mode || "none";
  if (mode === "none") return {};
  const { top, bottom, height } = dLidSizes(mouth, lid);
  const cap = outlineCapGeometry(dOutline(top), mouth.z + height);
  if (mode === "flat") return { top: cap };
  return { skirt: buildRectBodyGeometry(loftPoints(bottom), mouth.z, loftPoints(top), mouth.z + height), top: cap };
}

export function buildDSolid(profile: DProfileInput, lid: LidInput = {}): SolidLike {
  assertValid(profile);
  const { mouth, base } = profile;
  return {
    body: buildRectBodyGeometry(loftPoints(mouth), mouth.z, loftPoints(base), base.z),
    bottomCap: base.cap ? outlineCapGeometry(dOutline(base), base.z) : undefined,
    lid: buildLidGeometry(mouth, lid),
  };
}

// Rib positions: the 2 back corners always, then evenly spaced along the flat
// face and, separately, along the curve.
function ribPositions(frame: DFrameInput): Array<(size: DSize) => Vec2> {
  const flatCount = Math.max(Math.round(frame.flatRibCount) || 0, 0);
  const arcCount = Math.max(Math.round(frame.arcRibCount) || 0, 0);
  return [
    (size: DSize) => dPaths(size).flat[0],
    (size: DSize) => dPaths(size).flat[1],
    ...Array.from({ length: flatCount }, (_, i) => (size: DSize) => pointAlong(dPaths(size).flat, (i + 1) / (flatCount + 1))),
    ...Array.from({ length: arcCount }, (_, i) => (size: DSize) => pointAlong(dPaths(size).curve, (i + 1) / (arcCount + 1))),
  ];
}

function dia(frame: FrameInput, field: number | undefined): number {
  if (frame.diameterMode !== "custom") return Math.max(num(frame.sameDiameter, 4), 0.5);
  return Math.max(num(field, frame.sameDiameter), 0.5);
}

function pushTube(tubes: FrameTube[], pts: THREE.Vector3[], diameter: number, part: BomPart, closed = false) {
  const geometry = buildTubeGeometry(pts, diameter, { closed });
  if (geometry) tubes.push({ geometry, points: pts, closed, diameterMm: diameter, part });
}

// Starts mid-way along the flat face so a ring's seam never lands on a corner.
function ringPoints(size: DSize, z: number): THREE.Vector3[] {
  const { flat, curve } = dPaths(size);
  return dedupeClosed([pointAlong(flat, 0.5), ...curve, flat[0]]).map(([x, y]) => new THREE.Vector3(x, y, z));
}

// A parallel offset: every face moves out by `by` (the curve's centre stays).
function offsetSize(size: DSize, by: number): DSize {
  return { width: size.width + 2 * by, depth: size.depth + 2 * by, side: Math.max(size.side + by, 0) };
}

function fillLines(size: DSize, pattern: OutlineFill, count: number): [Vec2, Vec2][] {
  if (pattern === "none") return [];
  const outline = dOutline(size);
  // The first radial rib points at the front of the curve, so the spread stays
  // mirrored left/right.
  if (pattern === "radial") return radialFill(outline, count, 0.5 + size.width / (2 * polygonPerimeter(outline)));
  return parallelFill(outline, pattern, count);
}

function pushFill(tubes: FrameTube[], size: DSize, pattern: OutlineFill, count: number, z: number, diameter: number, part: BomPart) {
  for (const [a, b] of fillLines(size, pattern, count)) {
    pushTube(tubes, [new THREE.Vector3(a[0], a[1], z), new THREE.Vector3(b[0], b[1], z)], diameter, part);
  }
}

function pushWallRibs(tubes: FrameTube[], frame: DFrameInput, top: DSize, topZ: number, bottom: DSize, bottomZ: number, diameter: number, part: BomPart) {
  for (const at of ribPositions(frame)) {
    const [tx, ty] = at(top);
    const [bx, by] = at(bottom);
    pushTube(tubes, [new THREE.Vector3(tx, ty, topZ), new THREE.Vector3(bx, by, bottomZ)], diameter, part);
  }
}

export function buildDSteelFrame(profile: DProfileInput, lid: LidInput, frame: FrameInput, dFrame: DFrameInput): SteelFrameResult {
  assertValid(profile);
  const { mouth, base, horizontalRings } = profile;
  const tubes: FrameTube[] = [];

  pushWallRibs(tubes, dFrame, mouth, mouth.z, base, base.z, dia(frame, frame.verticalDiameter), { group: "Thân", label: "Nan dọc" });

  const ringOffset = ((frame.ringPlacement === "outside" ? 1 : -1) * (dia(frame, frame.verticalDiameter) + dia(frame, frame.bodyDiameter))) / 2;
  pushTube(tubes, ringPoints(mouth, mouth.z), dia(frame, frame.topDiameter), { group: "Thân", label: "Đường miệng" }, true);
  horizontalRings.forEach((ring, i) => {
    const size = offsetSize(dSizeAtZ(mouth, base, ring.z), ringOffset);
    pushTube(tubes, ringPoints(size, ring.z), dia(frame, frame.bodyDiameter), { group: "Thân", label: `Đường ngang ${i + 1}` }, true);
  });
  pushTube(tubes, ringPoints(base, base.z), dia(frame, frame.bottomRimDiameter), { group: "Thân", label: "Đường đáy" }, true);

  pushFill(tubes, base, dFrame.bottomPattern, dFrame.bottomCount, base.z, dia(frame, frame.bottomParallelDiameter), { group: "Đáy", label: "Nan đáy" });

  const mode = lid.mode ?? "none";
  if (mode !== "none") {
    const { top, bottom, height } = dLidSizes(mouth, lid);
    const zTop = mouth.z + height;
    pushFill(tubes, top, dFrame.lidPattern, dFrame.lidCount, zTop, dia(frame, frame.lidParallelDiameter), {
      group: "Nắp",
      label: mode === "flat" ? "Nan nắp" : "Nan nắp - mặt trên",
    });
    if (mode === "flat") {
      pushTube(tubes, ringPoints(top, zTop), dia(frame, frame.lidTopDiameter), { group: "Nắp", label: "Viền nắp" }, true);
    } else {
      pushTube(tubes, ringPoints(bottom, mouth.z), dia(frame, frame.lidBottomDiameter), { group: "Nắp", label: "Đường miệng" }, true);
      pushTube(tubes, ringPoints(top, zTop), dia(frame, frame.lidTopDiameter), { group: "Nắp", label: "Đường đáy" }, true);
      pushWallRibs(tubes, dFrame, top, zTop, bottom, mouth.z, dia(frame, frame.lidWallDiameter), { group: "Nắp", label: "Nan nắp" });
    }
  }

  const colorHex = frame.colorPreset === "custom" ? frame.customColor || "#e3d0b0" : (COLOR_HEX[frame.colorPreset] ?? "#e3d0b0");
  return { tubes, colorHex };
}

export function buildDAreaBom({ mouth, base }: DProfileInput, material: MaterialInput, lid: LidInput): BomAreaRow[] {
  const outline = (width: number, depth: number, side?: number) => dOutline({ width, depth, side: side ?? 0 });
  // The D has no handle yet, so none is subtracted from the woven area.
  const sizes = lid.mode === "flat" || lid.mode === "cover" ? dLidSizes(mouth, lid) : null;
  return buildOutlineAreaBom(
    mouth.z,
    base.z,
    !!base.cap,
    material,
    { ...DEFAULT_HANDLE, type: "none" },
    sizes ? { mode: lid.mode, height: sizes.height, length: sizes.top.width, width: sizes.top.depth, bottomLength: sizes.bottom.width, bottomWidth: sizes.bottom.depth } : { mode: "none" },
    (z) => {
      const size = dSizeAtZ(mouth, base, z);
      return { length: size.width, width: size.depth, extra: size.side };
    },
    (width, depth, side) => polygonPerimeter(outline(width, depth, side)),
    (width, depth, side) => polygonArea(outline(width, depth, side)),
  );
}

// For "Xuất bản vẽ". The drawing model's "length" is the flat face's width and
// its "width" is the depth; the side run travels in the corner-radius slot.
export function buildDDrawing({ mouth, base, horizontalRings }: DProfileInput): ShapeDrawingInput {
  const middle = horizontalRings.map((r) => ({ z: r.z, ...dSizeAtZ(mouth, base, r.z) })).sort((a, b) => b.z - a.z);
  const points = [mouth, ...middle, base];
  const rows: ShapeDrawingRow[] = points.map((p) => ({ zMm: p.z, halfLengthMm: p.width / 2, halfWidthMm: p.depth / 2, cornerRMm: p.side }));
  return {
    rows,
    rings: points.map((p, i) => ({ zMm: p.z, label: ringLabel(i, points.length), lengthMm: p.width, widthMm: p.depth })),
    outline2D: (width: number, depth: number, side: number) => dOutline({ width, depth, side }),
    isRound: false,
  };
}
