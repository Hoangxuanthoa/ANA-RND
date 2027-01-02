// The interactive part of the "Vẽ 3D" prototype: a three.js view plus the
// drawing tools, SketchUp style (click, move, click — or type the size + Enter).
// React only renders the toolbar and panels around it and reads `EngineState`.
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import {
  add,
  arcPoints,
  boundsOf,
  buildSweepMesh,
  canPush,
  circlePoints,
  clean,
  dot,
  edgeRefs,
  edgesOfFace,
  entityCentre,
  entityPointIndices,
  faceNormal,
  fromPlane,
  length,
  moveEntityPoints,
  mul,
  planeFrom,
  pointInPolygon,
  polygonPoints,
  pushFace,
  pushSlab,
  resizeOutline,
  mirrorAcrossAxis,
  offsetOutline,
  rotate90,
  rotateEntityPoints,
  rotateSolidsByAngle,
  scaleEntityPoints,
  scaleSolids,
  selfIntersects,
  signedArea,
  snapPoints,
  snapSegments,
  solidVertices,
  starPoints,
  sub,
  toPlane,
  translate,
  unit,
  type Box,
  type EdgeRef,
  type FaceId,
  type Plane,
  type Solid,
  type SolidGroup,
  type SweepMesh,
  type Vec2,
  type Vec3,
} from "./model";
import { loadLang, saveLang, type Lang } from "./i18n";
import { applyMeshMove, buildMeshDoc, type MeshDoc } from "./mesh";
import { findAction, loadShortcuts, saveShortcuts, type ActionId, type ShortcutMap } from "./shortcuts";

export type Tool =
  | "select"
  | "eraser"
  | "rect"
  | "circle"
  | "polygon"
  | "star"
  | "line"
  | "arc"
  | "push"
  | "move"
  | "rotate"
  | "scale"
  | "offset"
  | "tape"
  | "followme";
export type ViewName = "iso" | "top" | "front" | "right";
type RegularShape = "circle" | "polygon" | "star";

const TOOL_ACTIONS: Partial<Record<ActionId, Tool>> = {
  "tool:select": "select",
  "tool:eraser": "eraser",
  "tool:rect": "rect",
  "tool:circle": "circle",
  "tool:polygon": "polygon",
  "tool:star": "star",
  "tool:line": "line",
  "tool:arc": "arc",
  "tool:push": "push",
  "tool:move": "move",
  "tool:rotate": "rotate",
  "tool:scale": "scale",
  "tool:offset": "offset",
  "tool:tape": "tape",
  "tool:followme": "followme",
};

export interface EngineState {
  solids: Solid[];
  selection: string[];
  tool: Tool;
  hint: string;
  measureLabel: string;
  measure: string;
  typed: string;
  arc: boolean;
  copy: boolean;
  canUndo: boolean;
  canRedo: boolean;
  shortcuts: ShortcutMap;
  polygonSides: number;
  starPoints: number;
  circleSegments: number;
  groupName: string | null;
  groupKind: "group" | "component" | null;
  canGroup: boolean;
  canUngroup: boolean;
  activeGroupName: string | null;
  activeGroupKind: "group" | "component" | null;
  hasHidden: boolean;
  showHiddenGeometry: boolean;
  showMeshPreview: boolean;
  lang: Lang;
  contextMenu: ContextMenuState | null;
  entityPick: EntityPick | null;
}

// What to show in the right-click menu and where — built once, when the menu
// opens (see handleContextMenu); the menu itself (React, in page.tsx) just
// reads this and calls the matching engine command.
export interface ContextMenuState {
  x: number;
  y: number;
  target: "empty" | "entity" | "whole" | "group";
  groupName: string | null;
  groupKind: "group" | "component" | null;
  hasHidden: boolean;
}

interface Snap {
  p: Vec3;
  label: string;
}

type Action =
  | { kind: "rect"; plane: Plane; start: Vec3; end: Vec2 }
  | { kind: "circle"; plane: Plane; centre: Vec3; r: number; shape: RegularShape; sides: number }
  | { kind: "line"; plane: Plane; pts: Vec2[]; soft: number[]; arcEnd: Vec2 | null }
  | { kind: "push"; id: string; face: FaceId; from: Vec3; normal: Vec3; d: number; downY: number }
  | { kind: "move"; base: Vec3; to: Vec3; ids: string[]; axis: 0 | 1 | 2 | null }
  | { kind: "rotate"; plane: Plane; centre: Vec3; angle: number; ids: string[] }
  | { kind: "scale"; centre: Vec3; d0: number; factor: number; ids: string[] }
  | { kind: "offset"; sourceId: string; plane: Plane; basePts: Vec2[]; distance: number; downY: number }
  | { kind: "tape"; from: Vec3; to: Vec3 }
  // Move/Rotate/Scale applied to just one picked face/edge's own points
  // instead of the whole solid — see entityPointIndices() in model.ts for
  // what that can and can't represent. `plane` is the solid's own (u,v,n)
  // frame, reused so cursor movement projects into the same local 2D space
  // `indices` live in.
  | { kind: "moveEntity"; solidId: string; indices: number[]; plane: Plane; base: Vec2; to: Vec2; axis: 0 | 1 | null }
  | { kind: "rotateEntity"; solidId: string; indices: number[]; plane: Plane; centre: Vec2; angle: number }
  | { kind: "scaleEntity"; solidId: string; indices: number[]; plane: Plane; centre: Vec2; d0: number; factor: number }
  // Lát cắt 5, Bước 3: real, free 3D move of whichever mesh vertex/edge/face
  // is picked while "Xem > Lưới" is on — `vertexIndices` are MeshDoc vertex
  // indices (see meshPickVertexIndices), `solidIds` the solids they came
  // from (precomputed once at begin(), just to know which originals to hide
  // while dragging — see rebuild()). Unlike `moveEntity` above (limited to
  // 1 solid's own footprint plane), this moves freely in world space, same
  // 3-axis arrow-key lock as whole-solid `move`.
  | { kind: "meshMove"; solidIds: string[]; vertexIndices: number[]; base: Vec3; to: Vec3; axis: 0 | 1 | 2 | null };

// A single face or edge picked out on its own — SketchUp's own click scheme
// for ungrouped geometry: 1 click = just that face/edge, 2 clicks = it plus
// its immediate border (a face's surrounding edges, or an edge's touching
// faces), 3 clicks = the whole connected solid (handled separately, via
// `selection`, since that's also what Move/Rotate/Scale/etc. already act
// on). Switching to Move/Rotate/Scale while one is picked edits just that
// face/edge — see entityPointIndices() in model.ts for what that covers.
export type EntityPick =
  | { kind: "face"; solidId: string; face: FaceId; withBorder: boolean }
  | { kind: "edge"; solidId: string; a: Vec3; b: Vec3; faces: FaceId[]; withFaces: boolean; curve?: Vec3[]; key: string };

const STORAGE_KEY = "ana-ve3d-v1";
const GROUPS_KEY = "ana-ve3d-groups-v1";
const SNAP_PX = 11;
const GRID = 5; // free points land on multiples of 5 mm
const COLORS = {
  face: 0xe8d3a9,
  selected: 0xa9d4f5,
  edge: 0x4a4034,
  pick: 0x1d7fd8,
  preview: 0x1d7fd8,
  x: 0xd64545,
  y: 0x2f9e44,
  z: 0x2b6cd4,
  entity: 0x0a5fff, // selected/picked edges — dark blue, matches SketchUp
  stipple: 0x000000, // selected-face dot grid — black, matches SketchUp (not blue)
  ghost: 0x999999, // hidden object/geometry, shown as small dashes when "Hình học đã ẩn" is on
};
const AXIS_NAMES_VI = ["X (đỏ)", "Y (xanh lá)", "Z (xanh dương)"];
const AXIS_NAMES_EN = ["X (red)", "Y (green)", "Z (blue)"];

// SketchUp-style per-tool cursor: a small crosshair (the actual click point,
// at the image's top-left, where the cursor "hotspot" sits) plus a simple
// glyph badge so the pointer itself hints at the active tool, instead of one
// generic crosshair for everything. "select" keeps the plain system arrow.
const CURSOR_CROSS = '<path d="M4 0V8M0 4H8" stroke="#1f2a22" stroke-width="1.4"/>';
const CURSOR_GLYPHS: Record<Tool, string> = {
  select: "",
  eraser: '<rect x="9" y="12" width="12" height="8" transform="rotate(-30 15 16)" fill="none" stroke="#1f2a22" stroke-width="1.6"/>',
  rect: '<rect x="8" y="10" width="13" height="10" fill="none" stroke="#1f2a22" stroke-width="1.6"/>',
  circle: '<circle cx="15" cy="15" r="6.5" fill="none" stroke="#1f2a22" stroke-width="1.6"/>',
  polygon: '<path d="M15 9 20.5 12.2 20.5 18.8 15 22 9.5 18.8 9.5 12.2Z" fill="none" stroke="#1f2a22" stroke-width="1.6"/>',
  star: '<path d="M15 9 16.6 13.2 21 13.2 17.5 15.9 18.8 20.2 15 17.6 11.2 20.2 12.5 15.9 9 13.2 13.4 13.2Z" fill="none" stroke="#1f2a22" stroke-width="1.3"/>',
  line: '<path d="M8 21 21 9" stroke="#1f2a22" stroke-width="1.6"/><circle cx="8" cy="21" r="1.4" fill="#1f2a22"/><circle cx="21" cy="9" r="1.4" fill="#1f2a22"/>',
  arc: '<path d="M8 20 Q15 6 22 20" fill="none" stroke="#1f2a22" stroke-width="1.6"/>',
  push: '<path d="M10 22V13L15 9 20 13V22Z" fill="none" stroke="#1f2a22" stroke-width="1.6"/><path d="M15 3V9M12 6 15 3 18 6" fill="none" stroke="#1f2a22" stroke-width="1.5"/>',
  move:
    '<path d="M15 6V24M6 15H24M15 6 12 9M15 6 18 9M15 24 12 21M15 24 18 21M6 15 9 12M6 15 9 18M24 15 21 12M24 15 21 18" stroke="#1f2a22" stroke-width="1.3" fill="none"/>',
  rotate: '<path d="M9 16A7 7 0 1 1 13 22.4" fill="none" stroke="#1f2a22" stroke-width="1.6"/><path d="M13 22.4 9.5 21.5 11.5 18.3" fill="none" stroke="#1f2a22" stroke-width="1.4"/>',
  scale: '<path d="M9 21 21 9M21 9H15M21 9V15" fill="none" stroke="#1f2a22" stroke-width="1.6"/>',
  offset: '<rect x="8" y="8" width="10" height="10" fill="none" stroke="#1f2a22" stroke-width="1.4"/><rect x="12" y="12" width="10" height="10" fill="none" stroke="#1f2a22" stroke-width="1.4"/>',
  tape: '<path d="M7 20 20 7" stroke="#1f2a22" stroke-width="1.6"/><path d="M10 17 12 19M13 14 15 16M16 11 18 13" stroke="#1f2a22" stroke-width="1.2"/>',
  followme:
    '<path d="M8 20Q8 10 16 10Q22 10 22 15" fill="none" stroke="#1f2a22" stroke-width="1.6"/><path d="M19 12 22 15 19 18" fill="none" stroke="#1f2a22" stroke-width="1.5"/>',
};

function toolCursor(tool: Tool): string {
  if (tool === "select") return "default";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="30" height="30" viewBox="0 0 30 30">${CURSOR_CROSS}${CURSOR_GLYPHS[tool]}</svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 4 4, crosshair`;
}

const fmt = (mm: number) => String(Math.round(mm * 10) / 10);
const vec = (a: Vec3) => new THREE.Vector3(a[0], a[1], a[2]);
const arr = (a: THREE.Vector3): Vec3 => [a.x, a.y, a.z];
const newId = () => Math.random().toString(36).slice(2, 10);
const parseNumbers = (text: string) => text.split(/[x×;, ]+/i).filter(Boolean).map(Number);

// Where, in [0,1], the closest point to (px,py) falls along segment
// (ax,ay)-(bx,by) — screen pixels. Shared by distToSegment (the distance
// itself) and findEdge (which also needs the point to run an occlusion
// check against, not just the distance).
function segmentParam(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  return lenSq > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq)) : 0;
}

// Shortest distance from point (px,py) to segment (ax,ay)-(bx,by), all in
// screen pixels — used to find the edge nearest the cursor for a click
// entity-pick (findSnap()/snapPoints() already cover vertex-level picking).
function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const t = segmentParam(px, py, ax, ay, bx, by);
  return Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay)));
}

function loadSolids(): Solid[] {
  try {
    const data = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

function loadGroups(): SolidGroup[] {
  try {
    const data = JSON.parse(localStorage.getItem(GROUPS_KEY) ?? "[]");
    return Array.isArray(data) ? data : [];
  } catch {
    return [];
  }
}

export class DrawEngine {
  private solids: Solid[] = [];
  private groups: SolidGroup[] = [];
  private groupCounter = 1;
  // The Group/Component currently open for editing in place (double-click,
  // or "Sửa nhóm/component" in the right-click menu) — see enterGroup().
  private activeGroup: SolidGroup | null = null;
  // "Xem > Hình học đã ẩn" — shows every hidden object/face/edge as a small
  // dashed ghost instead of fully invisible, like SketchUp's View menu.
  private showHiddenGeometry = false;
  // "Xem > Lưới (thử nghiệm)" — Lát cắt 5, Bước 1: view-only preview of the
  // shared vertex/edge/face mesh derived from `this.solids` (see mesh.ts).
  // Hover highlights whichever is nearest the cursor (vertex > edge > face);
  // nothing here can be clicked or edited yet — see meshDoc()/pickMeshEntity().
  private showMeshPreview = false;
  private meshDocCache: { solids: Solid[]; doc: MeshDoc } | null = null;
  private meshPick: { kind: "vertex" | "edge" | "face"; index: number } | null = null;
  // Tiếng Việt / English — see i18n.ts. `tr()` below is the only place that
  // reads this; every hint/label string in this file stays written inline
  // as a vi/en pair at its own call site instead of keyed dictionary
  // lookups, so the Vietnamese (the original, still the source of truth)
  // and its translation sit right next to each other.
  private lang: Lang = loadLang();
  private selection = new Set<string>();
  private entityPick: EntityPick | null = null;
  // A bold preview of whatever edge is under the cursor in the Select tool,
  // before any click — see hover()/drawOverlay().
  private hoverEdge: EdgeRef | null = null;
  private lastClickAt = 0;
  private lastClickPos = { x: 0, y: 0 };
  private clickCount = 0;
  private tool: Tool = "select";
  private action: Action | null = null;
  private past: Solid[][] = [];
  private future: Solid[][] = [];
  // Lets a number typed right after an operation correct that operation.
  private redoWith: ((typed: string) => void) | null = null;
  private typed = "";
  private arcMode = false;
  private copyMode = false;
  private ctrlAlone = false;
  private ctrlDown = false;
  // Draw tools only: locks the plane a new shape starts on to a fixed world
  // axis (0=X, 1=Y, 2=Z — same numbering as Move's arrow-key axis lock), so a
  // shape can be started floating in space instead of needing an existing
  // face/ground to click on first. Null = normal behaviour (pick a face, or
  // the ground).
  private lockedPlaneAxis: 0 | 1 | 2 | null = null;
  private contextMenuState: ContextMenuState | null = null;
  private counter = 1;
  private shortcuts: ShortcutMap = loadShortcuts();
  private polygonSideCount = 6;
  private starPointCount = 5;
  private circleSegmentCount = 50;

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(38, 1, 2, 200000);
  private controls: OrbitControls;
  private solidLayer = new THREE.Group();
  private overlay = new THREE.Group();
  private raycaster = new THREE.Raycaster();
  private pointer = { x: 0, y: 0, downX: 0, downY: 0, down: false, inside: false };
  private lastSnap: Snap | null = null;
  private boxEl: HTMLDivElement;
  private tipEl: HTMLDivElement;
  private observer: ResizeObserver;
  private frame = 0;

  constructor(
    private host: HTMLElement,
    private onChange: (state: EngineState) => void,
  ) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    this.renderer.setPixelRatio(window.devicePixelRatio);
    this.renderer.domElement.style.display = "block";
    this.renderer.domElement.style.touchAction = "none";
    host.appendChild(this.renderer.domElement);

    this.boxEl = document.createElement("div");
    this.boxEl.style.cssText = "position:absolute;display:none;border:1px solid #1d7fd8;background:rgba(29,127,216,.12);pointer-events:none";
    this.tipEl = document.createElement("div");
    this.tipEl.style.cssText =
      "position:absolute;display:none;padding:2px 7px;border-radius:5px;background:#1f2a22;color:#fff;font-size:11px;font-weight:600;white-space:nowrap;pointer-events:none";
    host.append(this.boxEl, this.tipEl);

    this.scene.background = new THREE.Color(0xf4f5f2);
    this.camera.up.set(0, 0, 1);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8c8c80, 2.1));
    const sun = new THREE.DirectionalLight(0xffffff, 0.9);
    sun.position.set(600, -900, 1600);
    this.scene.add(sun);

    // "Infinite" axes, SketchUp style: solid on the positive half, dashed on
    // the negative half — AXIS_LEN is just far enough past any sane zoom.
    const AXIS_LEN = 200000;
    ([[COLORS.x, [1, 0, 0]], [COLORS.y, [0, 1, 0]], [COLORS.z, [0, 0, 1]]] as const).forEach(([color, dir]) => {
      const positive = mul(dir as Vec3, AXIS_LEN);
      const negative = mul(dir as Vec3, -AXIS_LEN);
      this.scene.add(this.makeLine([[0, 0, 0], positive], color));
      this.scene.add(this.makeDashedLine([[0, 0, 0], negative], color));
    });
    this.scene.add(this.solidLayer, this.overlay);

    // Added before OrbitControls so our cursor position is current when it
    // handles the same event.
    const el = this.renderer.domElement;
    el.addEventListener("pointerdown", this.handleDown);
    el.addEventListener("pointermove", this.handleMove);
    el.addEventListener("pointerup", this.handleUp);
    el.addEventListener("pointerleave", this.handleLeave);
    el.addEventListener("contextmenu", this.handleContextMenu);
    window.addEventListener("keydown", this.handleKey);
    window.addEventListener("keyup", this.handleKeyUp);

    // Left button draws; middle or right button orbits (Shift = pan).
    this.controls = new OrbitControls(this.camera, el);
    this.controls.mouseButtons = { MIDDLE: THREE.MOUSE.ROTATE, RIGHT: THREE.MOUSE.ROTATE };
    this.controls.zoomToCursor = true;

    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);

    this.solids = loadSolids();
    this.counter = this.solids.length + 1;
    this.groups = loadGroups();
    this.groupCounter = this.groups.length + 1;
    this.resize();
    this.setView("iso");
    this.rebuild();
    this.applyCursor();
    this.emit();
    const loop = () => {
      this.frame = requestAnimationFrame(loop);
      this.controls.update();
      this.renderer.render(this.scene, this.camera);
    };
    loop();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    window.removeEventListener("keydown", this.handleKey);
    window.removeEventListener("keyup", this.handleKeyUp);
    this.controls.dispose();
    this.clearGroup(this.solidLayer);
    this.clearGroup(this.overlay);
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.boxEl.remove();
    this.tipEl.remove();
  }

  // ---------- public commands (toolbar / panels) ----------

  setTool(tool: Tool) {
    this.cancel(true);
    this.tool = tool;
    this.copyMode = false;
    this.arcMode = tool === "arc"; // the "Cung" tool is just "line" with every segment an arc
    this.redoWith = null;
    // Kept ONLY when switching straight to Move/Rotate/Scale — that's how
    // you edit just one face/edge: pick it with Chọn, then switch tool.
    // Any other tool drops it, same as before.
    if (tool !== "move" && tool !== "rotate" && tool !== "scale") this.entityPick = null;
    this.hoverEdge = null;
    this.clickCount = 0;
    this.lockedPlaneAxis = null;
    this.contextMenuState = null;
    this.applyCursor();
    this.drawOverlay();
    this.emit();
  }

  setView(view: ViewName) {
    const box = boundsOf(this.solids.filter((s) => !s.hidden));
    const centre = box ? vec(mul(add(box.min, box.max), 0.5)) : new THREE.Vector3(0, 0, 150);
    const radius = Math.max(box ? length(sub(box.max, box.min)) / 2 : 600, 150);
    const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * Math.max(1, 1 / this.camera.aspect) * 1.1;
    const dir = { iso: [1, -1.25, 0.85], top: [0, -0.0001, 1], front: [0, -1, 0], right: [1, 0, 0] }[view] as Vec3;
    this.controls.target.copy(centre);
    this.camera.position.copy(centre).add(vec(unit(dir)).multiplyScalar(distance));
    this.controls.update();
  }

  // Keeps the CURRENT viewing direction (unlike setView, which also resets
  // orientation to one of the 4 named views) and just refits distance/target
  // to the drawing's bounds — SketchUp's "Zoom Extents".
  zoomExtents() {
    const box = boundsOf(this.solids.filter((s) => !s.hidden));
    const centre = box ? vec(mul(add(box.min, box.max), 0.5)) : new THREE.Vector3(0, 0, 150);
    const radius = Math.max(box ? length(sub(box.max, box.min)) / 2 : 600, 150);
    const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * Math.max(1, 1 / this.camera.aspect) * 1.1;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(centre);
    this.camera.position.copy(centre).add(dir.multiplyScalar(distance));
    this.controls.update();
  }

  undo() {
    const previous = this.past.pop();
    if (!previous) return;
    this.cancel();
    this.redoWith = null;
    this.future.push(this.solids);
    this.replace(previous);
  }

  redo() {
    const next = this.future.pop();
    if (!next) return;
    this.cancel();
    this.past.push(this.solids);
    this.replace(next);
  }

  // Scoped to the active Group/Component's own members while editing one in
  // place, same as real SketchUp (Select All only reaches what's actually
  // editable right now, not the whole dimmed-out document).
  private selectionPool(): Solid[] {
    return this.activeGroup ? this.solids.filter((s) => this.activeGroup!.memberIds.includes(s.id)) : this.solids;
  }

  selectAll() {
    this.selection = new Set(this.selectionPool().map((s) => s.id));
    this.entityPick = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  selectNone() {
    if (!this.selection.size && !this.entityPick) return;
    this.selection = new Set();
    this.entityPick = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  invertSelection() {
    this.selection = new Set(this.selectionPool().filter((s) => !this.selection.has(s.id)).map((s) => s.id));
    this.entityPick = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  removeSelected() {
    if (!this.selection.size) return;
    this.commit(this.solids.filter((s) => !this.selection.has(s.id)));
  }

  clearAll() {
    this.cancel();
    if (this.solids.length) this.commit([]);
  }

  // Copies the selection next to itself and switches to "Di chuyển".
  duplicateSelected() {
    const chosen = this.chosen();
    const box = boundsOf(chosen);
    if (!box) return;
    const copies = this.clone(chosen, [box.max[0] - box.min[0] + 50, 0, 0]);
    this.selection = new Set(copies.map((s) => s.id));
    this.commit([...this.solids, ...copies]);
  }

  rotateSelected(axis: 0 | 1 | 2) {
    const chosen = this.chosen();
    if (!chosen.length) return;
    const turned = new Map(rotate90(chosen, axis).map((s) => [s.id, s]));
    this.commit(this.solids.map((s) => turned.get(s.id) ?? s));
  }

  // Flip: reflects the selection in place, around its own bounding-box centre.
  flipSelected(axis: 0 | 1 | 2) {
    const chosen = this.chosen();
    const box = boundsOf(chosen);
    if (!chosen.length || !box) return;
    const centre = mul(add(box.min, box.max), 0.5);
    const flipped = new Map(mirrorAcrossAxis(chosen, centre, axis).map((s) => [s.id, s]));
    this.commit(this.solids.map((s) => flipped.get(s.id) ?? s));
  }

  // Mirror: a reflected COPY next to the original, around the selection's
  // own centre — the classic "draw half, mirror the rest" workflow.
  mirrorSelected(axis: 0 | 1 | 2) {
    const chosen = this.chosen();
    const box = boundsOf(chosen);
    if (!chosen.length || !box) return;
    const centre = mul(add(box.min, box.max), 0.5);
    const copies = mirrorAcrossAxis(chosen, centre, axis).map((s) => ({ ...s, id: newId(), name: `Khối ${this.counter++}` }));
    this.preserveGroups(chosen, copies);
    this.selection = new Set(copies.map((c) => c.id));
    this.commit([...this.solids, ...copies]);
  }

  // Linear array: `count` objects total (the original plus count-1 copies),
  // `spacing` mm apart along a world axis.
  arrayLinear(axis: 0 | 1 | 2, spacing: number, count: number) {
    const chosen = this.chosen();
    if (!chosen.length || count < 2 || !Number.isFinite(spacing)) return;
    const by: Vec3 = [0, 0, 0];
    by[axis] = spacing;
    const copies = Array.from({ length: count - 1 }, (_, i) => this.clone(chosen, mul(by, i + 1))).flat();
    this.selection = new Set([...chosen.map((s) => s.id), ...copies.map((c) => c.id)]);
    this.commit([...this.solids, ...copies]);
  }

  // Radial array: `count` objects total, spread evenly over `totalAngleDeg`
  // (360 = a full ring) around the selection's own bounding-box centre.
  arrayRadial(axis: 0 | 1 | 2, totalAngleDeg: number, count: number) {
    const chosen = this.chosen();
    const box = boundsOf(chosen);
    if (!chosen.length || !box || count < 2 || !Number.isFinite(totalAngleDeg)) return;
    const centre = mul(add(box.min, box.max), 0.5);
    const dir: Vec3 = [0, 0, 0];
    dir[axis] = 1;
    const step = totalAngleDeg / count;
    const copies: Solid[] = [];
    for (let i = 1; i < count; i++) {
      const batch = rotateSolidsByAngle(chosen, centre, dir, step * i).map((s) => ({ ...s, id: newId() }));
      this.preserveGroups(chosen, batch);
      copies.push(...batch);
    }
    this.selection = new Set([...chosen.map((s) => s.id), ...copies.map((c) => c.id)]);
    this.commit([...this.solids, ...copies]);
  }

  rename(id: string, name: string) {
    this.commit(this.solids.map((s) => (s.id === id ? { ...s, name } : s)));
  }

  // The lower corner stays put so a longer side always grows towards
  // +X/+Y/+Z — EXCEPT a circle/polygon/star, which is centred instead: its
  // own centre (not a corner) is what the person clicked and expects to
  // stay fixed, like SketchUp. resizeOutline already regenerates those
  // around the same local centre, so they just skip the corner re-anchor.
  setSize(id: string, width: number, depth: number, height: number) {
    const apply = (s: Solid): Solid => {
      const resized = { ...resizeOutline(s, width, depth), height: Math.max(clean(height) || 0, 0) };
      if (s.circle || s.regular) return resized;
      return translate(resized, sub(boundsOf([s])!.min, boundsOf([resized])!.min));
    };
    const next = this.solids.map((s) => (s.id === id ? apply(s) : s));
    this.commit(this.syncComponentEdit(id, next, apply));
  }

  toggleCopy() {
    this.copyMode = !this.copyMode;
    if (this.action) this.hover();
    else this.emit();
  }

  // Moves the selection so that its lower corner lands on `min`.
  setPosition(min: Vec3) {
    const box = boundsOf(this.chosen());
    if (!box || min.some((x) => !Number.isFinite(x))) return;
    const by = sub(min, box.min);
    this.commit(this.solids.map((s) => (this.selection.has(s.id) ? translate(s, by) : s)));
  }

  // Lets the settings panel push a freshly-edited map in without recreating
  // the engine (and therefore the whole three.js scene).
  setShortcuts(map: ShortcutMap) {
    this.shortcuts = map;
    saveShortcuts(map);
    this.emit();
  }

  // Sides/points used for the NEXT polygon/star drawn — an already-placed
  // one keeps its own count (stored on the solid's `regular` field).
  setPolygonSides(n: number) {
    this.polygonSideCount = Math.min(Math.max(Math.round(n), 3), 48);
    this.emit();
  }

  setStarPoints(n: number) {
    this.starPointCount = Math.min(Math.max(Math.round(n), 3), 24);
    this.emit();
  }

  setCircleSegments(n: number) {
    this.circleSegmentCount = Math.min(Math.max(Math.round(n), 3), 128);
    this.emit();
  }

  // Regenerates an existing circle/polygon/star solid with a new segment,
  // side, or point count — keeping its centre and radius.
  setSolidSides(id: string, n: number) {
    const apply = (s: Solid): Solid => {
      if (s.circle) {
        const segments = Math.min(Math.max(Math.round(n), 3), 128);
        return { ...s, circle: { ...s.circle, segments }, pts: circlePoints(s.circle.c, s.circle.r, segments) };
      }
      if (s.regular) {
        const sides = Math.min(Math.max(Math.round(n), 3), s.regular.star ? 24 : 48);
        const pts = s.regular.star
          ? starPoints(s.regular.c, s.regular.r, s.regular.r * s.regular.star.innerRatio, sides)
          : polygonPoints(s.regular.c, s.regular.r, sides);
        return { ...s, regular: { ...s.regular, sides }, pts };
      }
      return s;
    };
    const next = this.solids.map((s) => (s.id === id ? apply(s) : s));
    this.commit(this.syncComponentEdit(id, next, apply));
  }

  // ---------- state ----------

  private chosen = () => this.solids.filter((s) => this.selection.has(s.id));

  private groupOf(solidId: string): SolidGroup | undefined {
    return this.groups.find((g) => g.memberIds.includes(solidId));
  }

  // The one group (if any) whose full member set is exactly the current
  // selection — used both to label the side panel ("Nhóm: ...") and to draw
  // the group's own bounding box (see drawOverlay).
  private fullGroupSelected(): SolidGroup | undefined {
    const ids = [...this.selection];
    return this.groups.find((g) => g.memberIds.length === ids.length && g.memberIds.every((id) => this.selection.has(id)));
  }

  private saveGroups() {
    try {
      localStorage.setItem(GROUPS_KEY, JSON.stringify(this.groups));
    } catch {
      // Storage full or blocked: the grouping just isn't kept after reload.
    }
  }

  // Bundles the current selection into one Group — after this, clicking any
  // member (even just once) selects every member together. Copying a Group
  // makes an independent copy (see preserveGroups) — edit one, the other is
  // untouched.
  groupSelected() {
    this.bundleSelected("group");
  }

  // Bundles the current selection into one Component — behaves like a Group
  // for select/move/delete, but copying one (Ctrl+copy, Mirror, Array) makes
  // another INSTANCE of the same shared definition: editing one instance's
  // shape while inside it (Push/Pull, or a size change) replays onto every
  // sibling instance. See the SolidGroup comment in model.ts.
  makeComponentSelected() {
    this.bundleSelected("component");
  }

  private bundleSelected(kind: "group" | "component") {
    const ids = [...this.selection];
    if (!ids.length) return;
    const involved = this.groups.filter((g) => g.memberIds.some((id) => ids.includes(id)));
    const merged = new Set(ids);
    involved.forEach((g) => g.memberIds.forEach((id) => merged.add(id)));
    // Merging into an existing Component keeps sharing its definition;
    // otherwise a Component freshly made here gets its own new definition id.
    const componentDefId = kind === "component" ? (involved.find((g) => g.componentDefId)?.componentDefId ?? newId()) : undefined;
    const group: SolidGroup = { id: newId(), name: `${kind === "component" ? "Component" : "Nhóm"} ${this.groupCounter++}`, memberIds: [...merged], kind, componentDefId };
    this.groups = [...this.groups.filter((g) => !involved.includes(g)), group];
    this.saveGroups();
    this.selection = new Set(merged);
    this.drawOverlay();
    this.emit();
  }

  // Dissolves any group the current selection touches — the solids stay,
  // just ungrouped (back to ordinary 1/2/3-click entity selection). Only
  // dissolves the instance(s) actually selected — sibling instances of the
  // same Component (if any) are untouched, same as SketchUp's Explode.
  ungroupSelected() {
    const ids = [...this.selection];
    const touched = this.groups.filter((g) => g.memberIds.some((id) => ids.includes(id)));
    if (!touched.length) return;
    this.groups = this.groups.filter((g) => !touched.includes(g));
    if (this.activeGroup && touched.some((g) => g.id === this.activeGroup!.id)) this.activeGroup = null;
    this.saveGroups();
    this.drawOverlay();
    this.emit();
  }

  // Opens a Group/Component for editing in place — double-click on it (or
  // "Sửa nhóm/component" in the right-click menu), same as SketchUp. Its own
  // members become individually selectable/editable again (normal 1/2/3-
  // click scheme); everything else dims and can't be picked until you leave
  // (click outside, Escape, or exitActiveGroup()).
  private enterGroup(group: SolidGroup) {
    this.activeGroup = group;
    this.selection = new Set();
    this.entityPick = null;
    this.clickCount = 0;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  enterActiveGroupSelected() {
    const group = this.fullGroupSelected();
    if (group) this.enterGroup(group);
  }

  // "Làm duy nhất" (Make Unique) — detaches the selected Component instance
  // from its shared definition: from now on, editing its shape no longer
  // touches any sibling instance (and vice versa). It stays a Component
  // (kind unchanged) — just its own, no longer shared with anything.
  makeUniqueSelected() {
    const group = this.fullGroupSelected();
    if (!group || group.kind !== "component") return;
    const defId = newId();
    this.groups = this.groups.map((g) => (g.id === group.id ? { ...g, componentDefId: defId } : g));
    this.saveGroups();
    this.emit();
  }

  exitActiveGroup() {
    if (!this.activeGroup) return;
    this.activeGroup = null;
    this.selection = new Set();
    this.entityPick = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  private clone(solids: Solid[], by: Vec3): Solid[] {
    const copies = solids.map((s) => ({ ...translate(s, by), id: newId(), name: s.name }));
    this.preserveGroups(solids, copies);
    return copies;
  }

  // After copying a set of solids (new ids, same order as `originals`),
  // keeps any Group/Component they belonged to — without this, Ctrl+copy /
  // Mirror / Array of a grouped selection "explodes" into loose, ungrouped
  // solids. A Group copy gets its OWN independent new group (edit one,
  // other untouched); a Component copy gets a new group too, but SHARES the
  // original's componentDefId — a new instance of the same definition.
  private preserveGroups(originals: Solid[], copies: Solid[]) {
    const idMap = new Map(originals.map((s, i) => [s.id, copies[i]?.id]));
    const touched = new Map<string, SolidGroup>();
    for (const s of originals) {
      const g = this.groupOf(s.id);
      if (g && !touched.has(g.id)) touched.set(g.id, g);
    }
    if (!touched.size) return;
    const newGroups: SolidGroup[] = [];
    touched.forEach((g) => {
      const memberIds = g.memberIds.map((id) => idMap.get(id)).filter((id): id is string => !!id);
      if (memberIds.length) newGroups.push({ id: newId(), name: g.name, memberIds, kind: g.kind, componentDefId: g.componentDefId });
    });
    if (newGroups.length) {
      this.groups = [...this.groups, ...newGroups];
      this.saveGroups();
    }
  }

  // If `solidId` is a member of the active Component's edit context, applies
  // the SAME local-frame operation to the corresponding member (same index)
  // of every sibling instance sharing the same definition — "edit one, they
  // all change". `solids` is the array already updated for `solidId` itself;
  // this layers the sibling updates on top and returns the result.
  private syncComponentEdit(solidId: string, solids: Solid[], apply: (sibling: Solid) => Solid): Solid[] {
    const group = this.activeGroup;
    if (!group || group.kind !== "component" || !group.componentDefId) return solids;
    const index = group.memberIds.indexOf(solidId);
    if (index < 0) return solids;
    const siblingIds = new Set(
      this.groups
        .filter((g) => g.id !== group.id && g.componentDefId === group.componentDefId)
        .map((g) => g.memberIds[index])
        .filter((id): id is string => !!id),
    );
    if (!siblingIds.size) return solids;
    return solids.map((s) => (siblingIds.has(s.id) ? apply(s) : s));
  }

  private commit(next: Solid[]) {
    this.past.push(this.solids);
    if (this.past.length > 100) this.past.shift();
    this.future = [];
    this.redoWith = null;
    this.replace(next);
  }

  private replace(next: Solid[]) {
    this.solids = next;
    const ids = new Set(next.map((s) => s.id));
    this.selection = new Set([...this.selection].filter((id) => ids.has(id)));
    const groups = this.groups.map((g) => ({ ...g, memberIds: g.memberIds.filter((id) => ids.has(id)) })).filter((g) => g.memberIds.length > 0);
    if (groups.length !== this.groups.length || groups.some((g, i) => g.memberIds.length !== this.groups[i]?.memberIds.length)) {
      this.groups = groups;
      this.saveGroups();
    }
    if (this.activeGroup) this.activeGroup = this.groups.find((g) => g.id === this.activeGroup!.id) ?? null;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Storage full or blocked: the drawing just isn't kept after reload.
    }
    this.rebuild();
    // Drop highlights and snap marks that belonged to the old shapes.
    this.lastSnap = null;
    this.entityPick = null;
    this.tipEl.style.display = "none";
    this.drawOverlay();
    this.emit();
  }

  private emit() {
    const [measureLabel, measure] = this.measureText();
    const ids = [...this.selection];
    const fullGroup = this.fullGroupSelected();
    this.onChange({
      solids: this.solids,
      selection: ids,
      tool: this.tool,
      hint: this.hintText(),
      measureLabel,
      measure,
      typed: this.typed,
      arc: this.arcMode,
      copy: this.copyMode,
      canUndo: this.past.length > 0,
      canRedo: this.future.length > 0,
      shortcuts: this.shortcuts,
      polygonSides: this.polygonSideCount,
      starPoints: this.starPointCount,
      circleSegments: this.circleSegmentCount,
      groupName: fullGroup?.name ?? null,
      groupKind: fullGroup?.kind ?? null,
      canGroup: ids.length > 0,
      canUngroup: this.groups.some((g) => g.memberIds.some((id) => this.selection.has(id))),
      activeGroupName: this.activeGroup?.name ?? null,
      activeGroupKind: this.activeGroup?.kind ?? null,
      hasHidden: this.solids.some((s) => this.isHidden(s)),
      showHiddenGeometry: this.showHiddenGeometry,
      showMeshPreview: this.showMeshPreview,
      lang: this.lang,
      contextMenu: this.contextMenuState,
      entityPick: this.entityPick,
    });
  }

  private hintText(): string {
    const base = this.hintTextBase();
    if (!this.activeGroup) return base;
    const label = this.activeGroup.kind === "component" ? "Component" : "Nhóm";
    return `[Đang sửa bên trong ${label} "${this.activeGroup.name}" — bấm ra ngoài hoặc Esc để thoát] ${base}`;
  }

  private hintTextBase(): string {
    // While mesh preview is on, Move is special — it's the one tool that
    // really edits through it (see meshMove); every other tool keeps the
    // Bước 1 view-only description.
    if (this.showMeshPreview && this.tool !== "move") return this.meshPreviewHint();
    const a = this.action;
    switch (this.tool) {
      case "select":
        if (this.entityPick) {
          const solid = this.solids.find((s) => s.id === this.entityPick!.solidId);
          const what =
            this.entityPick.kind === "edge"
              ? this.tr(this.entityPick.curve ? "cả đường tròn" : "1 cạnh", this.entityPick.curve ? "the whole circle" : "1 edge") +
                (this.entityPick.withFaces ? this.tr(" + mặt liền kề", " + adjacent face") : "")
              : this.tr(
                  this.entityPick.face === "top" ? "mặt trên" : this.entityPick.face === "bottom" ? "mặt đáy" : `mặt bên #${(this.entityPick.face as number) + 1}`,
                  this.entityPick.face === "top" ? "the top face" : this.entityPick.face === "bottom" ? "the bottom face" : `side face #${(this.entityPick.face as number) + 1}`,
                ) + (this.entityPick.withBorder ? this.tr(" + viền ngoài", " + outer border") : "");
          const pick = this.entityPick;
          const limit =
            pick.kind === "face" && (pick.face === "top" || pick.face === "bottom")
              ? this.tr(
                  "Di chuyển sẽ đẩy riêng mặt này theo phương đứng, như Đẩy/kéo; Xoay/Phóng to vẫn áp dụng cho cả khối",
                  "Move will push just this face vertically, like Push/Pull; Rotate/Scale still act on the whole block",
                )
              : pick.kind === "edge" && pick.curve
                ? this.tr("không áp dụng cho đường tròn", "doesn't apply to a circle")
                : this.tr(
                    "Di chuyển/Xoay/Phóng to sẽ sửa riêng nó, chỉ trong mặt phẳng đáy của khối (không kéo theo chiều cao được)",
                    "Move/Rotate/Scale will edit just it, only within the block's own base plane (can't drag along the height)",
                  );
          return this.tr(
            `Đã chọn riêng ${what} của “${solid?.name ?? "?"}”. Chuyển sang Di chuyển/Xoay/Phóng to (${limit}). Bấm 3 lần liên tiếp để chọn cả khối.`,
            `Picked ${what} of “${solid?.name ?? "?"}” on its own. Switch to Move/Rotate/Scale (${limit}). Click 3 times in a row to select the whole block.`,
          );
        }
        return this.tr(
          "1 lần bấm = chọn riêng 1 mặt/cạnh, 2 lần = +viền/mặt liền kề, 3 lần = chọn cả khối (giống SketchUp). Shift = chọn thêm khi bấm 3 lần. Xoay hình: giữ chuột phải.",
          "1 click = pick just 1 face/edge, 2 clicks = +border/adjacent face, 3 clicks = select the whole block (like SketchUp). Shift = add to selection on the 3rd click. Orbit: hold right mouse button.",
        );
      case "eraser":
        return this.tr("Bấm vào một khối để xoá ngay (không cần chọn trước).", "Click a block to erase it right away (no need to select first).");
      case "rect":
        return a
          ? this.tr("Bấm góc đối diện, hoặc gõ “dài,rộng” rồi Enter.", "Click the opposite corner, or type “length,width” then Enter.")
          : this.tr(
              `Bấm góc thứ nhất (trên mặt sàn hoặc trên một mặt của khối). Mũi tên ←/→/↑ khoá mặt phẳng vẽ tự do (đang: ${this.planeLockLabel()}).`,
              `Click the first corner (on the ground or a block's face). Arrow keys ←/→/↑ lock the free drawing plane (now: ${this.planeLockLabel()}).`,
            );
      case "circle":
        return a
          ? this.tr("Bấm để chốt, hoặc gõ bán kính rồi Enter.", "Click to confirm, or type the radius then Enter.")
          : this.tr(
              `Bấm tâm hình tròn. Mũi tên ←/→/↑ khoá mặt phẳng vẽ tự do (đang: ${this.planeLockLabel()}).`,
              `Click the circle's centre. Arrow keys ←/→/↑ lock the free drawing plane (now: ${this.planeLockLabel()}).`,
            );
      case "polygon":
        return a
          ? this.tr(
              `Bấm để chốt, hoặc gõ bán kính rồi Enter (hoặc “số cạnh,bán kính”, vd 8,150).`,
              `Click to confirm, or type the radius then Enter (or “sides,radius”, e.g. 8,150).`,
            )
          : this.tr(
              `Bấm tâm đa giác ${this.polygonSideCount} cạnh (gõ “số cạnh,bán kính” trước khi chốt để đổi, vd 8,150). Mũi tên ←/→/↑ khoá mặt phẳng vẽ tự do (đang: ${this.planeLockLabel()}).`,
              `Click the centre of a ${this.polygonSideCount}-sided polygon (type “sides,radius” before confirming to change it, e.g. 8,150). Arrow keys ←/→/↑ lock the free drawing plane (now: ${this.planeLockLabel()}).`,
            );
      case "star":
        return a
          ? this.tr(
              `Bấm để chốt, hoặc gõ bán kính rồi Enter (hoặc “số cánh,bán kính”, vd 8,150).`,
              `Click to confirm, or type the radius then Enter (or “points,radius”, e.g. 8,150).`,
            )
          : this.tr(
              `Bấm tâm ngôi sao ${this.starPointCount} cánh (gõ “số cánh,bán kính” trước khi chốt để đổi, vd 8,150). Mũi tên ←/→/↑ khoá mặt phẳng vẽ tự do (đang: ${this.planeLockLabel()}).`,
              `Click the centre of a ${this.starPointCount}-point star (type “points,radius” before confirming to change it, e.g. 8,150). Arrow keys ←/→/↑ lock the free drawing plane (now: ${this.planeLockLabel()}).`,
            );
      case "line":
        if (!a)
          return this.tr(
            `Bấm điểm đầu của đường viền. Mũi tên ←/→/↑ khoá mặt phẳng vẽ tự do (đang: ${this.planeLockLabel()}).`,
            `Click the outline's starting point. Arrow keys ←/→/↑ lock the free drawing plane (now: ${this.planeLockLabel()}).`,
          );
        return this.tr(
          "Bấm điểm tiếp theo, hoặc gõ chiều dài + Enter. Bấm lại điểm đầu (hoặc Enter) để khép hình.",
          "Click the next point, or type the length + Enter. Click the start point again (or Enter) to close the shape.",
        );
      case "arc":
        if (!a)
          return this.tr(
            `Bấm điểm đầu của đường cung. Mũi tên ←/→/↑ khoá mặt phẳng vẽ tự do (đang: ${this.planeLockLabel()}).`,
            `Click the arc's starting point. Arrow keys ←/→/↑ lock the free drawing plane (now: ${this.planeLockLabel()}).`,
          );
        if (a.kind === "line" && a.arcEnd) return this.tr("Kéo để chỉnh độ cong rồi bấm.", "Drag to adjust the curve, then click.");
        return this.tr(
          "Bấm điểm cuối của cung tiếp theo, hoặc gõ chiều dài + Enter. Bấm lại điểm đầu (hoặc Enter) để khép hình.",
          "Click the next arc's end point, or type the length + Enter. Click the start point again (or Enter) to close the shape.",
        );
      case "push":
        return a
          ? this.tr(
              `Kéo rồi bấm để chốt, hoặc gõ số mm rồi Enter. Ctrl = ${this.ctrlDown ? "đang TÁCH RIÊNG phần mới (mặt trên/đáy)" : "tách riêng phần mới (mặt trên/đáy)"}.`,
              `Drag then click to confirm, or type a number in mm then Enter. Ctrl = ${this.ctrlDown ? "SPLITTING OFF a new piece (top/bottom face)" : "split off a new piece (top/bottom face)"}.`,
            )
          : this.tr("Bấm vào một mặt để kéo dày / đẩy vào.", "Click a face to pull it out / push it in.");
      case "move":
        if (this.showMeshPreview) {
          if (a?.kind === "meshMove")
            return this.tr(
              `Bấm chỗ đến, hoặc gõ khoảng cách + Enter. Mũi tên → ← ↑ khoá trục.`,
              `Click the destination, or type the distance + Enter. Arrow keys → ← ↑ lock an axis.`,
            );
          return this.meshPick
            ? this.tr(
                "Bấm rồi kéo để di chuyển thật đỉnh/cạnh/mặt này trong không gian 3D (mặt/cạnh liên quan biến dạng theo).",
                "Click then drag to really move this vertex/edge/face in 3D space (neighbouring faces/edges deform with it).",
              )
            : this.tr("Đưa chuột tới gần một đỉnh/cạnh/mặt rồi bấm để di chuyển.", "Move the mouse near a vertex/edge/face, then click to move it.");
        }
        if (a?.kind === "moveEntity")
          return this.tr(
            `Bấm chỗ đến, hoặc gõ khoảng cách + Enter — chỉ mặt/cạnh đã chọn riêng di chuyển, phần còn lại của khối đứng yên. Mũi tên → ↑ khoá theo trục 1 (đỏ) / trục 2 (xanh lá) của mặt phẳng đáy.`,
            `Click the destination, or type the distance + Enter — only the picked face/edge moves, the rest of the block stays put. Arrow keys → ↑ lock to axis 1 (red) / axis 2 (green) of the base plane.`,
          );
        if (a?.kind === "push" && this.entityPick)
          return this.tr(
            `Kéo theo phương đứng rồi bấm để chốt, hoặc gõ số mm rồi Enter — mặt đối diện đứng yên. Ctrl = ${this.ctrlDown ? "đang TÁCH RIÊNG phần mới" : "tách riêng phần mới"}.`,
            `Drag vertically then click to confirm, or type a number in mm then Enter — the opposite face stays put. Ctrl = ${this.ctrlDown ? "SPLITTING OFF a new piece" : "split off a new piece"}.`,
          );
        if (this.entityPick?.kind === "face" && (this.entityPick.face === "top" || this.entityPick.face === "bottom"))
          return this.tr(
            "Bấm rồi kéo theo phương đứng để đẩy riêng mặt này (như Đẩy/kéo, mặt đối diện đứng yên).",
            "Click then drag vertically to push just this face (like Push/Pull, the opposite face stays put).",
          );
        if (this.entityPick)
          return this.tr(
            "Bấm để di chuyển riêng mặt/cạnh đã chọn trong mặt phẳng đáy của khối (không kéo theo chiều cao được, không áp dụng cho đường tròn).",
            "Click to move just the picked face/edge within the block's own base plane (can't drag along the height, doesn't apply to a circle).",
          );
        return a
          ? this.tr(
              `Bấm chỗ đến, hoặc gõ khoảng cách + Enter. Mũi tên → ← ↑ khoá trục. Ctrl = ${this.copyMode ? "đang SAO CHÉP" : "sao chép"}.`,
              `Click the destination, or type the distance + Enter. Arrow keys → ← ↑ lock an axis. Ctrl = ${this.copyMode ? "COPYING" : "copy"}.`,
            )
          : this.tr(
              `Bấm điểm cầm (đỉnh, trung điểm…). Ctrl = ${this.copyMode ? "đang SAO CHÉP" : "sao chép"}. Sau khi chép, gõ x3 + Enter để nhân 3 bản.`,
              `Click a grab point (vertex, midpoint…). Ctrl = ${this.copyMode ? "COPYING" : "copy"}. After copying, type x3 + Enter to make 3 copies.`,
            );
      case "rotate":
        if (a?.kind === "rotateEntity")
          return this.tr(
            "Kéo để chỉnh góc, bấm để chốt, hoặc gõ số độ rồi Enter — chỉ mặt/cạnh đã chọn riêng xoay quanh tâm của nó.",
            "Drag to adjust the angle, click to confirm, or type the degrees then Enter — only the picked face/edge rotates, around its own centre.",
          );
        if (this.entityPick)
          return this.tr(
            "Bấm để xoay riêng mặt/cạnh đã chọn quanh tâm của nó (chỉ áp dụng cho mặt bên hoặc cạnh).",
            "Click to rotate just the picked face/edge around its own centre (only applies to a side face or edge).",
          );
        if (!a) return this.tr("Bấm tâm xoay (trên sàn hoặc trên một mặt).", "Click the rotation centre (on the ground or a face).");
        return this.tr(
          `Kéo để chỉnh góc (thước đo hiện màu theo trục xoay), bấm để chốt, hoặc gõ số độ rồi Enter.`,
          `Drag to adjust the angle (the protractor is tinted by the rotation axis), click to confirm, or type the degrees then Enter.`,
        );
      case "scale":
        if (a?.kind === "scaleEntity")
          return this.tr(
            "Kéo ra/vào để đổi tỉ lệ, bấm để chốt, hoặc gõ hệ số (vd 1.5) rồi Enter — chỉ mặt/cạnh đã chọn riêng đổi cỡ quanh tâm của nó.",
            "Drag out/in to change the scale, click to confirm, or type a factor (e.g. 1.5) then Enter — only the picked face/edge resizes, around its own centre.",
          );
        if (this.entityPick)
          return this.tr(
            "Bấm để phóng to/thu nhỏ riêng mặt/cạnh đã chọn quanh tâm của nó (chỉ áp dụng cho mặt bên hoặc cạnh).",
            "Click to scale just the picked face/edge around its own centre (only applies to a side face or edge).",
          );
        return a
          ? this.tr(
              "Kéo ra/vào để đổi tỉ lệ, bấm để chốt, hoặc gõ hệ số (vd 1.5) rồi Enter.",
              "Drag out/in to change the scale, click to confirm, or type a factor (e.g. 1.5) then Enter.",
            )
          : this.tr("Bấm vào một khối để bắt đầu phóng to/thu nhỏ quanh tâm của nó.", "Click a block to start scaling it around its own centre.");
      case "offset":
        return a
          ? this.tr("Kéo ra/vào rồi bấm để chốt, hoặc gõ số mm rồi Enter.", "Drag out/in then click to confirm, or type a number in mm then Enter.")
          : this.tr("Bấm vào một khối để tạo biên cách đều (âm = thu vào trong).", "Click a block to create an offset border (negative = shrink inward).");
      case "followme":
        return this.selection.size === 1
          ? this.tr(
              "Đã chọn đường dẫn. Bấm vào biên dạng (mặt phẳng khác) để quét dọc theo đường dẫn.",
              "Path selected. Click a profile (another flat shape) to sweep it along the path.",
            )
          : this.tr(
              "Trước tiên: dùng công cụ Chọn để chọn đường dẫn (1 hình phẳng khép kín), rồi quay lại đây.",
              "First: use the Select tool to pick a path (1 closed flat shape), then come back here.",
            );
      default:
        return a
          ? this.tr("Bấm điểm thứ hai để xem khoảng cách.", "Click the second point to see the distance.")
          : this.tr("Bấm điểm thứ nhất.", "Click the first point.");
    }
  }

  // "Xem > Lưới (thử nghiệm)" is on — describes whatever pickMeshEntity()
  // found, instead of the normal per-tool hint (this mode doesn't draw or
  // edit anything, just confirms the mesh is built/picked correctly).
  private meshPreviewHint(): string {
    if (!this.meshPick)
      return this.tr(
        "Xem lưới (thử nghiệm): đưa chuột qua mô hình để xem đỉnh/cạnh/mặt được nhận diện từ lưới dùng chung (đỉnh ưu tiên hơn cạnh, cạnh ưu tiên hơn mặt). Chỉ xem, chưa sửa được.",
        "Mesh preview (experimental): move the mouse over the model to see the vertex/edge/face recognised from the shared mesh (vertex beats edge, edge beats face). View-only, can't edit yet.",
      );
    const doc = this.meshDoc();
    const fmtP = (p: Vec3) => `(${Math.round(p[0])}, ${Math.round(p[1])}, ${Math.round(p[2])})`;
    if (this.meshPick.kind === "vertex") {
      return this.tr(`ĐỈNH #${this.meshPick.index} — toạ độ ${fmtP(doc.vertices[this.meshPick.index])} mm.`, `VERTEX #${this.meshPick.index} — at ${fmtP(doc.vertices[this.meshPick.index])} mm.`);
    }
    if (this.meshPick.kind === "edge") {
      const [ia, ib] = doc.edges[this.meshPick.index];
      return this.tr(
        `CẠNH #${this.meshPick.index} — giữa đỉnh #${ia} ${fmtP(doc.vertices[ia])} và #${ib} ${fmtP(doc.vertices[ib])}.`,
        `EDGE #${this.meshPick.index} — between vertex #${ia} ${fmtP(doc.vertices[ia])} and #${ib} ${fmtP(doc.vertices[ib])}.`,
      );
    }
    const face = doc.faces[this.meshPick.index];
    const solid = this.solids.find((s) => s.id === face.solidId);
    const faceLabel = this.tr(
      face.face === "top" ? "mặt trên" : face.face === "bottom" ? "mặt đáy" : `mặt bên #${(face.face as number) + 1}`,
      face.face === "top" ? "the top face" : face.face === "bottom" ? "the bottom face" : `side face #${(face.face as number) + 1}`,
    );
    return this.tr(
      `MẶT #${this.meshPick.index} — ${face.verts.length} đỉnh, ${faceLabel} của “${solid?.name ?? "?"}”.`,
      `FACE #${this.meshPick.index} — ${face.verts.length} vertices, ${faceLabel} of “${solid?.name ?? "?"}”.`,
    );
  }

  private measureText(): [string, string] {
    const a = this.action;
    if (!a) return [this.tr("Số đo", "Measurement"), ""];
    if (a.kind === "rect") return [this.tr("Dài × rộng (mm)", "Length × width (mm)"), `${fmt(Math.abs(a.end[0]))} × ${fmt(Math.abs(a.end[1]))}`];
    if (a.kind === "circle") return [this.tr("Bán kính (mm)", "Radius (mm)"), fmt(a.r)];
    if (a.kind === "push") return [this.tr("Khoảng kéo (mm)", "Pull distance (mm)"), fmt(a.d)];
    if (a.kind === "move") return [this.tr("Khoảng cách (mm)", "Distance (mm)"), fmt(length(sub(a.to, a.base)))];
    if (a.kind === "rotate") return [this.tr("Góc xoay (độ)", "Rotation angle (°)"), fmt(a.angle)];
    if (a.kind === "scale") return [this.tr("Tỉ lệ", "Scale"), `${Math.round(a.factor * 1000) / 10}%`];
    if (a.kind === "offset") return [this.tr("Khoảng offset (mm)", "Offset distance (mm)"), fmt(a.distance)];
    if (a.kind === "tape") return [this.tr("Khoảng cách (mm)", "Distance (mm)"), fmt(length(sub(a.to, a.from)))];
    if (a.kind === "moveEntity") return [this.tr("Khoảng cách (mm)", "Distance (mm)"), fmt(Math.hypot(a.to[0] - a.base[0], a.to[1] - a.base[1]))];
    if (a.kind === "rotateEntity") return [this.tr("Góc xoay (độ)", "Rotation angle (°)"), fmt(a.angle)];
    if (a.kind === "scaleEntity") return [this.tr("Tỉ lệ", "Scale"), `${Math.round(a.factor * 1000) / 10}%`];
    if (a.kind === "meshMove") return [this.tr("Khoảng cách (mm)", "Distance (mm)"), fmt(length(sub(a.to, a.base)))];
    const [from, to] = [a.pts[a.pts.length - 1], this.cursorOnLine(a)];
    return [this.tr("Chiều dài đoạn (mm)", "Segment length (mm)"), to ? fmt(Math.hypot(to[0] - from[0], to[1] - from[1])) : ""];
  }

  // ---------- picking and snapping ----------

  private screenOf(p: Vec3): { x: number; y: number; behind: boolean } {
    const v = vec(p).project(this.camera);
    return { x: ((v.x + 1) / 2) * this.host.clientWidth, y: ((1 - v.y) / 2) * this.host.clientHeight, behind: v.z > 1 };
  }

  private setRay(x = this.pointer.x, y = this.pointer.y) {
    this.camera.updateMatrixWorld();
    this.raycaster.setFromCamera(new THREE.Vector2((x / this.host.clientWidth) * 2 - 1, 1 - (y / this.host.clientHeight) * 2), this.camera);
  }

  private pickFace(): { solid: Solid; face: FaceId; point: Vec3 } | null {
    this.setRay();
    const meshes = this.solidLayer.children.filter((c): c is THREE.Mesh => (c as THREE.Mesh).isMesh);
    const hits = this.raycaster.intersectObjects(meshes, false);
    const byId = new Map(this.solids.map((s) => [s.id, s]));
    const front = hits.filter((h) => h.distance < hits[0].distance + 0.5);
    const hit = front.findLast((h) => byId.get(h.object.userData.id)?.height === 0) ?? front[0];
    const solid = hit && byId.get(hit.object.userData.id);
    if (!solid || hit.faceIndex == null) return null;
    return { solid, face: (hit.object.userData.faces as FaceId[])[hit.faceIndex], point: arr(hit.point) };
  }

  // The solid + outline-point indices behind the CURRENT entityPick, if
  // there is one and it's something entityPointIndices() can actually
  // represent (not a top/bottom cap, not a circle/sweep/open path — see its
  // own comment in model.ts). Move/Rotate/Scale check this first so picking
  // a face/edge with Chọn, then switching tool, edits just that entity.
  private pickedEntityIndices(): { solid: Solid; indices: number[] } | null {
    if (!this.entityPick) return null;
    const solid = this.solids.find((s) => s.id === this.entityPick!.solidId);
    if (!solid) return null;
    const target =
      this.entityPick.kind === "face" ? { kind: "face" as const, face: this.entityPick.face } : { kind: "edge" as const, a: this.entityPick.a, b: this.entityPick.b };
    const indices = entityPointIndices(solid, target);
    return indices ? { solid, indices } : null;
  }

  private visible(p: Vec3): boolean {
    const dir = vec(p).sub(this.camera.position);
    const distance = dir.length();
    this.raycaster.set(this.camera.position, dir.normalize());
    const hit = this.raycaster.intersectObjects(this.solidLayer.children.filter((c) => (c as THREE.Mesh).isMesh), false)[0];
    return !hit || hit.distance > distance - 2;
  }

  // The corner / midpoint / edge under the cursor, ignoring `skip`ped solids.
  private findSnap(skip?: Set<string>): Snap | null {
    const solids = this.solids.filter((s) => !s.hidden && !skip?.has(s.id));
    const { x, y } = this.pointer;
    const near = snapPoints(solids)
      .map((c) => {
        const s = this.screenOf(c.p);
        return { ...c, d: s.behind ? Infinity : Math.hypot(s.x - x, s.y - y) };
      })
      .filter((c) => c.d <= SNAP_PX)
      .sort((a, b) => a.rank - b.rank || a.d - b.d);
    const point = near.find((c) => this.visible(c.p));
    if (point) return point;

    let best: { p: Vec3; d: number } | null = null;
    this.setRay();
    for (const [a, b] of snapSegments(solids)) {
      const onSegment = new THREE.Vector3();
      this.raycaster.ray.distanceSqToSegment(vec(a), vec(b), undefined, onSegment);
      const s = this.screenOf(arr(onSegment));
      const d = Math.hypot(s.x - x, s.y - y);
      if (!s.behind && d <= SNAP_PX - 3 && (!best || d < best.d)) best = { p: arr(onSegment), d };
    }
    return best && this.visible(best.p) ? { p: best.p, label: "Trên cạnh" } : null;
  }

  private rayOnPlane(origin: Vec3, normal: Vec3): Vec3 | null {
    this.setRay();
    const n = vec(normal);
    if (Math.abs(this.raycaster.ray.direction.dot(n)) < 0.03) return null;
    const hit = this.raycaster.ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, vec(origin)), new THREE.Vector3());
    return hit ? arr(hit) : null;
  }

  // How far along the line (from, dir) the cursor points.
  private rayOnLine(from: Vec3, dir: Vec3): number | null {
    this.setRay();
    const { origin, direction } = this.raycaster.ray;
    const w = arr(vec(from).sub(origin));
    const d = arr(direction);
    const b = dot(dir, d);
    const denom = 1 - b * b;
    if (denom < 0.02) return null;
    return (b * dot(d, w) - dot(dir, w)) / denom;
  }

  // Vietnamese label for the current drawing-plane lock (see lockedPlaneAxis).
  private planeLockLabel(): string {
    if (this.lockedPlaneAxis === null) return this.tr("không khoá", "unlocked");
    return this.tr(
      ["mặt đứng ⟂ trục X (đỏ)", "mặt đứng ⟂ trục Y (xanh lá)", "mặt đất, trục Z (xanh dương)"][this.lockedPlaneAxis],
      ["vertical plane ⟂ X axis (red)", "vertical plane ⟂ Y axis (green)", "the ground, Z axis (blue)"][this.lockedPlaneAxis],
    );
  }

  // Where a new shape starts: a snapped point, a face, or the ground — UNLESS
  // a plane lock is active (arrow keys, see handleKey), in which case a shape
  // can start floating in space on that fixed-orientation plane instead,
  // without needing an existing face to click on.
  private startPoint(): { plane: Plane; point: Vec3 } | null {
    if (this.lockedPlaneAxis !== null) {
      const normal: Vec3 = [0, 0, 0];
      normal[this.lockedPlaneAxis] = 1;
      const snap = this.findSnap();
      const hit = snap?.p ?? this.rayOnPlane([0, 0, 0], normal);
      if (!hit) return null;
      if (snap) return { plane: planeFrom(hit, normal), point: hit };
      const base = planeFrom([0, 0, 0], normal);
      const q = toPlane(base, hit);
      const point = fromPlane(base, [Math.round(q[0] / GRID) * GRID, Math.round(q[1] / GRID) * GRID]);
      return { plane: planeFrom(point, normal), point };
    }
    const snap = this.findSnap();
    const face = this.pickFace();
    if (face) {
      if (!canPush(face.solid, face.face) || (face.solid.circle && typeof face.face === "number")) return null;
      const normal = faceNormal(face.solid, face.face);
      // Keep a snapped corner only if it lies in the face's plane.
      const point = snap && Math.abs(dot(sub(snap.p, face.point), normal)) < 0.5 ? snap.p : face.point;
      const plane = planeFrom(point, normal);
      if (point === face.point) {
        const q = toPlane(planeFrom([0, 0, 0], normal), point);
        const base = planeFrom(mul(normal, dot(point, normal)), normal);
        const rounded = fromPlane(base, [Math.round(q[0] / GRID) * GRID, Math.round(q[1] / GRID) * GRID]);
        return { plane: planeFrom(rounded, normal), point: rounded };
      }
      return { plane, point };
    }
    const ground = snap?.p ?? this.rayOnPlane([0, 0, 0], [0, 0, 1]);
    if (!ground) return null;
    const point: Vec3 = snap ? ground : [Math.round(ground[0] / GRID) * GRID, Math.round(ground[1] / GRID) * GRID, 0];
    return { plane: planeFrom(point, [0, 0, 1]), point };
  }

  // The cursor inside a locked drawing plane, in plane coordinates.
  private pointOnPlane(plane: Plane): { q: Vec2; snap: Snap | null } | null {
    const snap = this.findSnap();
    if (snap) {
      const q = toPlane(plane, snap.p);
      return { q: [clean(q[0]), clean(q[1])], snap };
    }
    const hit = this.rayOnPlane(plane.origin, plane.n);
    if (!hit) return null;
    const q = toPlane(plane, hit);
    return { q: [Math.round(q[0] / GRID) * GRID, Math.round(q[1] / GRID) * GRID], snap: null };
  }

  // Next outline point: snapped, or straightened onto an axis when nearly on it.
  private cursorOnLine(a: Extract<Action, { kind: "line" }>): Vec2 | null {
    const found = this.pointOnPlane(a.plane);
    if (!found) return null;
    const from = a.pts[a.pts.length - 1];
    const [dx, dy] = [found.q[0] - from[0], found.q[1] - from[1]];
    // Axis-snap the NEXT point same as the Line tool — including the Cung
    // tool's end point (this::arcMode is true throughout it). Only skipped
    // once that end point is set and the cursor is instead placing the
    // via/bulge point (a.arcEnd), which must stay free to curve.
    if (!found.snap && !a.arcEnd) {
      if (Math.abs(dy) < Math.abs(dx) * 0.07) return [found.q[0], from[1]];
      if (Math.abs(dx) < Math.abs(dy) * 0.07) return [from[0], found.q[1]];
    }
    return found.q;
  }

  // ---------- pointer ----------

  // SketchUp-style right-click menu: shows commands for whatever is already
  // selected (entity pick, whole solid(s), or a group); if nothing is
  // selected yet, does a quick pick under the cursor first, same as
  // right-clicking an unselected item in SketchUp selects it. Only makes
  // sense in the Select tool, mid-nothing (not while drawing/dragging).
  private handleContextMenu = (e: PointerEvent) => {
    e.preventDefault();
    this.contextMenuState = null;
    if (this.tool !== "select" || this.action) return this.emit();
    this.track(e);
    if (!this.selection.size && !this.entityPick) {
      const underCursor = this.findEdge()?.solidId ?? this.pickFace()?.solid.id ?? null;
      if (this.activeGroup && !(underCursor && this.activeGroup.memberIds.includes(underCursor))) this.activeGroup = null;
      const group = underCursor ? this.groupOf(underCursor) : undefined;
      if (group && group.id !== this.activeGroup?.id) this.selectGroupAt(group, false);
      else if (underCursor) this.selectWholeAt(false);
    }
    const ids = [...this.selection];
    const fullGroup = this.fullGroupSelected();
    const target: ContextMenuState["target"] = this.entityPick ? "entity" : fullGroup ? "group" : ids.length ? "whole" : "empty";
    this.contextMenuState = {
      x: this.pointer.x,
      y: this.pointer.y,
      target,
      groupName: fullGroup?.name ?? null,
      groupKind: fullGroup?.kind ?? null,
      hasHidden: this.solids.some((s) => this.isHidden(s)),
    };
    this.emit();
  };

  closeContextMenu() {
    if (!this.contextMenuState) return;
    this.contextMenuState = null;
    this.emit();
  }

  // Converts the current view-only face/edge pick into a real whole-solid
  // selection — "Chọn cả khối" in the right-click menu, a shortcut for the
  // 3-click equivalent.
  promoteEntityToWhole() {
    if (!this.entityPick) return;
    this.selection = new Set([this.entityPick.solidId]);
    this.entityPick = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  // Keeps the current viewing direction and fits the camera to whatever's
  // currently picked out — the whole selection, or just the one solid an
  // entity pick belongs to. "Thu phóng đến vùng chọn" in the right-click menu.
  zoomToSelection() {
    const targets = this.entityPick ? this.solids.filter((s) => s.id === this.entityPick!.solidId) : this.chosen();
    const box = boundsOf(targets);
    if (!box) return;
    const centre = vec(mul(add(box.min, box.max), 0.5));
    const radius = Math.max(length(sub(box.max, box.min)) / 2, 150);
    const distance = (radius / Math.sin((this.camera.fov * Math.PI) / 360)) * Math.max(1, 1 / this.camera.aspect) * 1.1;
    const dir = this.camera.position.clone().sub(this.controls.target).normalize();
    this.controls.target.copy(centre);
    this.camera.position.copy(centre).add(dir.multiplyScalar(distance));
    this.controls.update();
  }

  // Hide (SketchUp's "Hide"): the selection stays in the drawing, just
  // skipped by rendering/picking/snapping — see the `hidden` field on Solid.
  // There's no per-solid Unhide (a hidden solid can't be clicked), only
  // "Hiện tất cả" below.
  hideSelected() {
    if (!this.selection.size) return;
    const ids = new Set(this.selection);
    this.selection = new Set();
    this.entityPick = null;
    this.commit(this.solids.map((s) => (ids.has(s.id) ? { ...s, hidden: true } : s)));
  }

  unhideAll() {
    if (!this.solids.some((s) => this.isHidden(s))) return;
    this.commit(this.solids.map((s) => (this.isHidden(s) ? { ...s, hidden: false, hiddenFaces: undefined, hiddenEdgeKeys: undefined } : s)));
  }

  toggleHiddenGeometry() {
    this.showHiddenGeometry = !this.showHiddenGeometry;
    this.drawOverlay();
    this.emit();
  }

  setLang(lang: Lang) {
    this.lang = lang;
    saveLang(lang);
    this.emit();
  }

  // Shorthand for every hint/label string in this file: picks the Vietnamese
  // or English version depending on the current `lang`. See i18n.ts.
  private tr(vi: string, en: string): string {
    return this.lang === "en" ? en : vi;
  }

  // "Xem > Lưới (thử nghiệm)" — Lát cắt 5, Bước 1 (xem trước khi sửa).
  toggleMeshPreview() {
    this.showMeshPreview = !this.showMeshPreview;
    if (!this.showMeshPreview) this.meshPick = null;
    this.hover();
    // hover()'s "select" tool branch only emits when the mesh preview is ON
    // (see its own comment) — toggling OFF still needs this, both for the
    // menu's own checkmark and to drop the now-stale hint text immediately.
    this.emit();
  }

  // Builds once per distinct `this.solids` reference (only changes on
  // commit/undo/redo, never on a bare mouse move) instead of every hover().
  private meshDoc(): MeshDoc {
    if (this.meshDocCache?.solids !== this.solids) this.meshDocCache = { solids: this.solids, doc: buildMeshDoc(this.solids) };
    return this.meshDocCache.doc;
  }

  // Vertex > edge > face, by on-screen distance to the cursor — same
  // priority convention findSnap() already uses for points vs edges, just
  // over the derived mesh instead of per-solid snap candidates. Faces are
  // found by reusing the existing 3D raycast in pickFace() (it already does
  // the real triangle intersection against what's actually rendered) and
  // mapping the (solid, face) result back to this MeshDoc's face index.
  private pickMeshEntity(): { kind: "vertex" | "edge" | "face"; index: number } | null {
    const doc = this.meshDoc();
    const { x, y } = this.pointer;
    let bestVertex: { index: number; d: number } | null = null;
    for (let i = 0; i < doc.vertices.length; i++) {
      const s = this.screenOf(doc.vertices[i]);
      if (s.behind) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= SNAP_PX && (!bestVertex || d < bestVertex.d) && this.visible(doc.vertices[i])) bestVertex = { index: i, d };
    }
    if (bestVertex) return { kind: "vertex", index: bestVertex.index };

    this.setRay();
    let bestEdge: { index: number; d: number } | null = null;
    for (let i = 0; i < doc.edges.length; i++) {
      const [a, b] = doc.edges[i];
      const onSegment = new THREE.Vector3();
      this.raycaster.ray.distanceSqToSegment(vec(doc.vertices[a]), vec(doc.vertices[b]), undefined, onSegment);
      const s = this.screenOf(arr(onSegment));
      if (s.behind) continue;
      const d = Math.hypot(s.x - x, s.y - y);
      if (d <= SNAP_PX - 3 && (!bestEdge || d < bestEdge.d) && this.visible(arr(onSegment))) bestEdge = { index: i, d };
    }
    if (bestEdge) return { kind: "edge", index: bestEdge.index };

    const hit = this.pickFace();
    if (!hit) return null;
    const index = doc.faces.findIndex((f) => f.solidId === hit.solid.id && f.face === hit.face);
    return index >= 0 ? { kind: "face", index } : null;
  }

  // The MeshDoc vertex indices a mesh pick (vertex/edge/face) stands for —
  // 1 for a vertex, 2 for an edge, N for a face's own loop.
  private meshPickVertexIndices(pick: { kind: "vertex" | "edge" | "face"; index: number }, doc: MeshDoc): number[] {
    if (pick.kind === "vertex") return [pick.index];
    if (pick.kind === "edge") return [...doc.edges[pick.index]];
    return doc.faces[pick.index].verts;
  }

  private isHidden(s: Solid): boolean {
    return !!(s.hidden || s.hiddenFaces?.length || s.hiddenEdgeKeys?.length);
  }

  // Hides just the picked face ("Ẩn mặt này" — the entity-pick's narrower
  // sibling of hideSelected) — the solid itself stays, fully pickable; only
  // that one face stops rendering. "Hiện tất cả" is the only way back.
  hideEntityFace() {
    if (this.entityPick?.kind !== "face") return;
    const { solidId, face } = this.entityPick;
    this.entityPick = null;
    this.commit(this.solids.map((s) => (s.id === solidId ? { ...s, hiddenFaces: [...(s.hiddenFaces ?? []), face] } : s)));
  }

  // Hides just the picked edge ("Ẩn cạnh này") — for a circle's rim
  // (entityPick.curve set) this hides the WHOLE curve, since it's one
  // logical edge, same as everywhere else that treats it as such.
  hideEntityEdge() {
    if (this.entityPick?.kind !== "edge") return;
    const { solidId, key } = this.entityPick;
    this.entityPick = null;
    this.commit(this.solids.map((s) => (s.id === solidId ? { ...s, hiddenEdgeKeys: [...(s.hiddenEdgeKeys ?? []), key] } : s)));
  }

  private track(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.pointer.x = e.clientX - rect.left;
    this.pointer.y = e.clientY - rect.top;
    this.pointer.inside = true;
  }

  private handleLeave = () => {
    this.pointer.inside = false;
    this.tipEl.style.display = "none";
    if (!this.action) {
      this.lastSnap = null;
      this.hoverEdge = null;
      this.drawOverlay();
    }
  };

  private handleDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    this.contextMenuState = null;
    this.ctrlDown = e.ctrlKey || e.metaKey;
    this.track(e);
    (document.activeElement as HTMLElement | null)?.blur();
    this.pointer.down = true;
    this.pointer.downX = this.pointer.x;
    this.pointer.downY = this.pointer.y;
    if (this.tool !== "select") this.click();
  };

  private handleMove = (e: PointerEvent) => {
    this.track(e);
    if (this.tool === "select" && this.pointer.down) {
      this.showBox();
      return;
    }
    // Don't recompute snaps while the view is being turned.
    if (e.buttons & 6) return;
    this.hover();
  };

  private handleUp = (e: PointerEvent) => {
    if (e.button !== 0 || !this.pointer.down) return;
    this.ctrlDown = e.ctrlKey || e.metaKey;
    this.track(e);
    this.pointer.down = false;
    const dragged = Math.hypot(this.pointer.x - this.pointer.downX, this.pointer.y - this.pointer.downY) > 6;
    if (this.tool === "select") {
      this.boxEl.style.display = "none";
      if (dragged) {
        this.clickCount = 0;
        this.selectInBox(e.shiftKey);
        return;
      }
      const underCursor = this.findEdge()?.solidId ?? this.pickFace()?.solid.id ?? null;
      // Editing a group/component in place and clicked OUTSIDE its members
      // (empty space, a different solid, a different group entirely): leave
      // edit mode first and stop there — SketchUp closes the group the same
      // way; the click doesn't also select whatever's now visible outside.
      if (this.activeGroup && !(underCursor && this.activeGroup.memberIds.includes(underCursor))) {
        this.clickCount = 0;
        this.exitActiveGroup();
        return;
      }
      const group = underCursor ? this.groupOf(underCursor) : undefined;
      // A grouped/componentized solid, clicked from OUTSIDE it, is opaque —
      // 1 click selects the whole group, a quick 2nd click (double-click)
      // opens it for editing in place, same as real SketchUp. Its OWN
      // members (group === this.activeGroup, already handled above) fall
      // through to the normal per-entity scheme below instead, exactly like
      // ungrouped geometry.
      if (group && group.id !== this.activeGroup?.id) {
        const now = performance.now();
        const closeEnough = Math.hypot(this.pointer.x - this.lastClickPos.x, this.pointer.y - this.lastClickPos.y) < 6;
        this.clickCount = now - this.lastClickAt < 400 && closeEnough ? this.clickCount + 1 : 1;
        this.lastClickAt = now;
        this.lastClickPos = { x: this.pointer.x, y: this.pointer.y };
        if (this.clickCount >= 2) {
          this.clickCount = 0;
          this.enterGroup(group);
        } else {
          this.selectGroupAt(group, e.shiftKey);
        }
        return;
      }
      // SketchUp's own scheme for ungrouped geometry (also used for a
      // grouped solid's OWN members while editing it in place): 1 click = just the
      // face/edge under the cursor, 2 = that plus its immediate border, 3 =
      // the whole connected solid (selectWholeAt, same as Move/Rotate/etc.
      // have always used).
      const now = performance.now();
      const closeEnough = Math.hypot(this.pointer.x - this.lastClickPos.x, this.pointer.y - this.lastClickPos.y) < 6;
      this.clickCount = now - this.lastClickAt < 400 && closeEnough ? this.clickCount + 1 : 1;
      this.lastClickAt = now;
      this.lastClickPos = { x: this.pointer.x, y: this.pointer.y };
      if (this.clickCount >= 3) {
        this.selectWholeAt(e.shiftKey);
        this.clickCount = 0; // a 4th rapid click starts over, not a 4th "level"
      } else {
        this.selectEntityAt(this.clickCount === 2);
      }
      return;
    }
    // Press–drag–release works too for two-point operations.
    if (dragged && this.action && this.action.kind !== "line") this.click();
  };

  private showBox() {
    const { x, y, downX, downY } = this.pointer;
    Object.assign(this.boxEl.style, {
      display: "block",
      left: `${Math.min(x, downX)}px`,
      top: `${Math.min(y, downY)}px`,
      width: `${Math.abs(x - downX)}px`,
      height: `${Math.abs(y - downY)}px`,
    });
  }

  // 3 clicks in the Select tool: picks the whole connected solid — same
  // thing Move/Rotate/Scale/Mirror/Array/Xoá have always acted on via
  // `selection`, just now reached a different way (1/2 clicks pick a single
  // entity instead, see selectEntityAt).
  private selectWholeAt(extend: boolean) {
    // An open path (bare line/arc) has no face to raycast against — findEdge
    // still works, since it picks by screen-space proximity to the segments
    // themselves, not a mesh.
    const solidId = this.pickFace()?.solid.id ?? this.findEdge()?.solidId;
    this.entityPick = null;
    if (!extend) this.selection.clear();
    if (solidId) {
      if (extend && this.selection.has(solidId)) this.selection.delete(solidId);
      else this.selection.add(solidId);
    }
    this.redoWith = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  // Any click on a grouped solid: the whole group, together, regardless of
  // click count (see the comment at the call site in handleUp).
  private selectGroupAt(group: SolidGroup, extend: boolean) {
    this.entityPick = null;
    if (!extend) this.selection.clear();
    const allIn = group.memberIds.every((id) => this.selection.has(id));
    for (const id of group.memberIds) {
      if (extend && allIn) this.selection.delete(id);
      else this.selection.add(id);
    }
    this.redoWith = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  // 1 or 2 clicks in the Select tool: picks out ONE face or ONE edge (the
  // nearer of the two under the cursor) as its own entity — highlighted, and
  // switching to Move/Rotate/Scale then acts on just it (see pickedEntityIndices
  // / the EntityPick comment above). `withNeighbors` (2 clicks) also pulls in
  // the face's border edges, or the edge's touching face(s) — display only,
  // Move/Rotate/Scale still only ever act on the single picked face/edge.
  private selectEntityAt(withNeighbors: boolean) {
    const edge = this.findEdge();
    const hit = edge ? null : this.pickFace();
    if (!edge && !hit) {
      this.selection.clear();
      this.entityPick = null;
    } else {
      const solidId = edge ? edge.solidId : hit!.solid.id;
      this.selection = new Set();
      this.entityPick = edge
        ? { kind: "edge", solidId, a: edge.a, b: edge.b, faces: edge.faces, withFaces: withNeighbors, curve: edge.curve, key: edge.key }
        : { kind: "face", solidId, face: hit!.face, withBorder: withNeighbors };
    }
    this.redoWith = null;
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  // Nearest edge to the cursor, across all solids, within SNAP_PX — used
  // only by selectEntityAt (findSnap()/snapPoints() already do the
  // equivalent job for vertices, for the drawing/move tools). Not in x-ray
  // mode: an edge on the far side of the model, hidden behind a face, is
  // screen-near the cursor just as often as a real one — `visible()` (a
  // camera-to-point raycast) rejects those so a click on a visible face
  // can't "see through" it to a back edge.
  private findEdge(): EdgeRef | null {
    const { x, y } = this.pointer;
    const byId = new Map(this.solids.map((s) => [s.id, s]));
    let best: { e: EdgeRef; d: number } | null = null;
    for (const e of edgeRefs(this.solids.filter((s) => !s.hidden))) {
      if (byId.get(e.solidId)?.hiddenEdgeKeys?.includes(e.key)) continue;
      // A circle's rim (e.curve) is one logical edge made of many straight
      // sub-segments — check the cursor against all of them, but the match
      // is still the WHOLE EdgeRef, so the nearest point anywhere on the rim
      // picks out the whole circle, not one tiny facet of it.
      const segments: [Vec3, Vec3][] = e.curve ? e.curve.map((p, i): [Vec3, Vec3] => [p, e.curve![(i + 1) % e.curve!.length]]) : [[e.a, e.b]];
      for (const [pa3, pb3] of segments) {
        const pa = this.screenOf(pa3);
        const pb = this.screenOf(pb3);
        if (pa.behind || pb.behind) continue;
        const d = distToSegment(x, y, pa.x, pa.y, pb.x, pb.y);
        if (d > SNAP_PX || (best && d >= best.d)) continue;
        const t = segmentParam(x, y, pa.x, pa.y, pb.x, pb.y);
        const point: Vec3 = [pa3[0] + (pb3[0] - pa3[0]) * t, pa3[1] + (pb3[1] - pa3[1]) * t, pa3[2] + (pb3[2] - pa3[2]) * t];
        if (this.visible(point)) best = { e, d };
      }
    }
    return best?.e ?? null;
  }

  private selectInBox(extend: boolean) {
    const { x, y, downX, downY } = this.pointer;
    const [left, right, top, bottom] = [Math.min(x, downX), Math.max(x, downX), Math.min(y, downY), Math.max(y, downY)];
    this.entityPick = null;
    if (!extend) this.selection.clear();
    for (const s of this.solids) {
      if (s.hidden) continue;
      const inside = solidVertices(s).every((p) => {
        const q = this.screenOf(p);
        return !q.behind && q.x >= left && q.x <= right && q.y >= top && q.y <= bottom;
      });
      if (inside) this.selection.add(s.id);
    }
    this.rebuild();
    this.drawOverlay();
    this.emit();
  }

  private click() {
    const a = this.action;
    if (!a) return this.begin();
    if (a.kind === "line") return this.clickLine(a);
    this.hover();
    this.finish();
  }

  private begin() {
    this.typed = "";
    this.redoWith = null;
    if (this.tool === "eraser") {
      // One click, one delete — no dragging action to track, like SketchUp's
      // Eraser (click each entity to remove it). findEdge() is the fallback
      // for an open path (a bare line/arc), which has no face to raycast.
      const id = this.pickFace()?.solid.id ?? this.findEdge()?.solidId;
      if (id) this.commit(this.solids.filter((s) => s.id !== id));
      return;
    }
    if (this.tool === "rect" || this.tool === "circle" || this.tool === "polygon" || this.tool === "star" || this.tool === "line" || this.tool === "arc") {
      const start = this.startPoint();
      if (!start) return;
      const { plane, point } = start;
      if (this.tool === "rect") this.action = { kind: "rect", plane, start: point, end: [0, 0] };
      else if (this.tool === "circle") this.action = { kind: "circle", plane, centre: point, r: 0, shape: "circle", sides: 0 };
      else if (this.tool === "polygon") this.action = { kind: "circle", plane, centre: point, r: 0, shape: "polygon", sides: this.polygonSideCount };
      else if (this.tool === "star") this.action = { kind: "circle", plane, centre: point, r: 0, shape: "star", sides: this.starPointCount };
      else this.action = { kind: "line", plane, pts: [[0, 0]], soft: [], arcEnd: null };
    } else if (this.tool === "push") {
      const hit = this.pickFace();
      if (!hit || !canPush(hit.solid, hit.face)) return;
      let normal = faceNormal(hit.solid, hit.face);
      // A round wall is pushed radially, from the point that was clicked.
      if (hit.solid.circle && typeof hit.face === "number") {
        const centre = fromPlane(hit.solid, hit.solid.circle.c);
        const radial = sub(hit.point, centre);
        normal = unit(sub(radial, mul(hit.solid.n, dot(radial, hit.solid.n))));
      }
      this.action = { kind: "push", id: hit.solid.id, face: hit.face, from: hit.point, normal, d: 0, downY: this.pointer.y };
    } else if (this.tool === "move") {
      // "Xem > Lưới" is on: Move now edits whatever vertex/edge/face is
      // currently under the cursor, for real — see applyMeshMove. Takes
      // priority over the older per-entity flow below, which isn't tied to
      // this at all (it only reacts to an `entityPick` made via Chọn).
      if (this.showMeshPreview) {
        if (!this.meshPick) return;
        const doc = this.meshDoc();
        const vertexIndices = this.meshPickVertexIndices(this.meshPick, doc);
        const solidIds = [...new Set(vertexIndices.flatMap((vi) => doc.vertexSources[vi]?.map((src) => src.solidId) ?? []))];
        const base = doc.vertices[vertexIndices[0]];
        if (!solidIds.length || !base) return;
        this.action = { kind: "meshMove", solidIds, vertexIndices, base, to: base, axis: null };
        this.rebuild();
        this.hover();
        this.emit();
        return;
      }
      // Picked the top/bottom cap: there's no independent per-vertex height
      // in this model (both rings share one flat `pts`+`height`), so the
      // only thing "moving" that face can mean is pushing it along its own
      // normal with the opposite face staying put — exactly Push/Pull, just
      // reached from the Move tool too, like SketchUp lets you do.
      if (this.entityPick?.kind === "face" && (this.entityPick.face === "top" || this.entityPick.face === "bottom")) {
        const hit = this.pickFace();
        if (hit && hit.solid.id === this.entityPick.solidId && hit.face === this.entityPick.face) {
          const normal = faceNormal(hit.solid, hit.face);
          this.action = { kind: "push", id: hit.solid.id, face: hit.face, from: hit.point, normal, d: 0, downY: this.pointer.y };
          this.rebuild();
          this.hover();
          this.emit();
          return;
        }
      }
      const picked = this.pickedEntityIndices();
      if (picked) {
        const plane: Plane = { origin: picked.solid.origin, u: picked.solid.u, v: picked.solid.v, n: picked.solid.n };
        const found = this.pointOnPlane(plane);
        if (found) this.action = { kind: "moveEntity", solidId: picked.solid.id, indices: picked.indices, plane, base: found.q, to: found.q, axis: null };
        this.rebuild();
        this.hover();
        this.emit();
        return;
      }
      const snap = this.findSnap();
      const hit = this.pickFace();
      const under = hit?.solid.id ?? this.findEdge()?.solidId ?? null;
      if (under && !this.selection.has(under)) this.selection = new Set([under]);
      if (!this.selection.size) return;
      const base = snap?.p ?? hit?.point;
      if (!base) return;
      this.action = { kind: "move", base, to: base, ids: [...this.selection], axis: null };
      this.rebuild();
    } else if (this.tool === "rotate") {
      // A single point (a post edge) has no span to rotate around its own
      // centroid — that's just itself, so it would be a silent no-op. Falls
      // back to the whole-solid rotate below instead, same as top/bottom.
      const picked = this.pickedEntityIndices();
      if (picked && picked.indices.length >= 2) {
        const plane: Plane = { origin: picked.solid.origin, u: picked.solid.u, v: picked.solid.v, n: picked.solid.n };
        const centreWorld = entityCentre(picked.solid, picked.indices);
        const centre = toPlane(plane, centreWorld);
        this.action = { kind: "rotateEntity", solidId: picked.solid.id, indices: picked.indices, plane, centre, angle: 0 };
        this.rebuild();
        this.hover();
        this.emit();
        return;
      }
      const snap = this.findSnap();
      const hit = this.pickFace();
      const under = hit?.solid.id ?? this.findEdge()?.solidId ?? null;
      if (under && !this.selection.has(under)) this.selection = new Set([under]);
      if (!this.selection.size) return;
      const centre = snap?.p ?? hit?.point;
      if (!centre) return;
      // Rotation axis: the clicked face's normal (clicking a side wall
      // rotates "standing up"); open ground/no face hit = vertical, like
      // SketchUp's default on-the-ground rotate.
      const axis = hit ? faceNormal(hit.solid, hit.face) : ([0, 0, 1] as Vec3);
      this.action = { kind: "rotate", plane: planeFrom(centre, axis), centre, angle: 0, ids: [...this.selection] };
      this.rebuild();
    } else if (this.tool === "scale") {
      // Same reasoning as Rotate above: scaling a single point around itself
      // is a no-op, so a post edge falls back to the whole-solid scale.
      const picked = this.pickedEntityIndices();
      if (picked && picked.indices.length >= 2) {
        const plane: Plane = { origin: picked.solid.origin, u: picked.solid.u, v: picked.solid.v, n: picked.solid.n };
        const centreWorld = entityCentre(picked.solid, picked.indices);
        const centre = toPlane(plane, centreWorld);
        const from = this.findSnap()?.p ?? this.pickFace()?.point;
        const fromLocal = from && toPlane(plane, from);
        const d0 = fromLocal ? Math.hypot(fromLocal[0] - centre[0], fromLocal[1] - centre[1]) : 0;
        if (d0 < 0.5) return;
        this.action = { kind: "scaleEntity", solidId: picked.solid.id, indices: picked.indices, plane, centre, d0, factor: 1 };
        this.rebuild();
        this.hover();
        this.emit();
        return;
      }
      const hit = this.pickFace();
      const under = hit?.solid.id ?? this.findEdge()?.solidId ?? null;
      if (under && !this.selection.has(under)) this.selection = new Set([under]);
      if (!this.selection.size) return;
      const from = this.findSnap()?.p ?? hit?.point;
      const box = boundsOf(this.chosen());
      if (!from || !box) return;
      const centre = mul(add(box.min, box.max), 0.5);
      const d0 = length(sub(from, centre));
      if (d0 < 0.5) return;
      this.action = { kind: "scale", centre, d0, factor: 1, ids: [...this.selection] };
      this.rebuild();
    } else if (this.tool === "offset") {
      const hit = this.pickFace();
      // A freeform-edited solid's pts/u/v/n are stale placeholders (see
      // Solid.freeform) — no real outline left to offset.
      if (!hit || hit.solid.freeform) return;
      // Always offsets the solid's OWN outline (its base plane), regardless
      // of which face/height was clicked — Offset is about the footprint.
      const plane: Plane = { origin: hit.solid.origin, u: hit.solid.u, v: hit.solid.v, n: hit.solid.n };
      this.action = { kind: "offset", sourceId: hit.solid.id, plane, basePts: hit.solid.pts, distance: 0, downY: this.pointer.y };
    } else if (this.tool === "tape") {
      const snap = this.findSnap();
      const hit = this.pickFace();
      const from = snap?.p ?? hit?.point;
      if (!from) return;
      this.action = { kind: "tape", from, to: from };
    } else if (this.tool === "followme") {
      // One click, one sweep — no drag to track (like Eraser above). The
      // PATH must already be selected (via Select, before switching tools);
      // this click picks the PROFILE to sweep around it.
      if (this.selection.size !== 1) return;
      const path = this.chosen()[0];
      const hit = this.pickFace();
      if (!hit || hit.solid.id === path.id) return;
      const profile = hit.solid;
      if (path.pts.length < 3 || profile.pts.length < 3) return;
      const pathWorld = path.pts.map((p) => fromPlane(path, p, 0));
      const sweepMesh = buildSweepMesh(pathWorld, path.n, profile.pts);
      const solid: Solid = {
        id: newId(),
        name: `Khối ${this.counter++}`,
        kind: "sweep",
        origin: pathWorld[0],
        u: path.u,
        v: path.v,
        n: path.n,
        pts: [[0, 0]],
        soft: [],
        height: 0,
        sweepMesh,
      };
      this.selection = new Set([solid.id]);
      this.commit([...this.solids, solid]);
      return;
    }
    this.hover();
    this.emit();
  }

  private clickLine(a: Extract<Action, { kind: "line" }>) {
    const q = this.cursorOnLine(a);
    if (!q) return;
    const last = a.pts[a.pts.length - 1];
    const closes = (p: Vec2) => a.pts.length > 2 && Math.hypot(p[0], p[1]) < 0.5;
    if (a.arcEnd) {
      const arc = arcPoints(last, a.arcEnd, q);
      const first = a.pts.length;
      // The points between the arc's ends belong to the curve.
      a.soft.push(...arc.slice(0, -1).map((_, i) => first + i));
      a.pts.push(...arc);
      a.arcEnd = null;
      if (Math.hypot(a.pts[a.pts.length - 1][0], a.pts[a.pts.length - 1][1]) < 0.5) {
        a.pts.pop();
        return this.finishLine(a, true);
      }
    } else {
      if (Math.hypot(q[0] - last[0], q[1] - last[1]) < 0.5) return;
      if (this.arcMode) a.arcEnd = q;
      else if (closes(q)) return this.finishLine(a, true);
      else a.pts.push(q);
    }
    this.typed = "";
    this.hover();
    this.emit();
  }

  // Finishes the in-progress line/arc as well as it can: a closed shape (3+
  // points enclosing some area, not self-intersecting) becomes a normal
  // filled Solid; anything else with 2+ points becomes an OPEN path (just
  // the edges, no face) — SketchUp itself commits even a bare 2-point line,
  // or a lone arc, as a real edge, so losing that to an accidental Escape/
  // Space/Enter would be a real regression, not just an inconvenience.
  // `attemptClose`: true only when the user actually asked to close the
  // shape (clicked back near the start point, or pressed Enter with no
  // typed text — both long-standing "close it" gestures) — NOT true for
  // switching tools/Escape mid-draw. This matters because signedArea() on
  // an open run of points (e.g. a single arc from A to B) is never really
  // zero — the implicit straight chord from the last point back to the
  // first always encloses SOME area — so without this flag, finishing a
  // bare arc via Space/tool-switch would wrongly read as "a closed shape"
  // and turn into a filled surface instead of staying just a curve.
  private finishLine(a: Extract<Action, { kind: "line" }>, attemptClose: boolean): void {
    let pts = a.pts;
    let soft = a.soft;
    const closed = attemptClose && pts.length >= 3 && Math.abs(signedArea(pts)) >= 1 && !selfIntersects(pts);
    this.action = null;
    this.typed = "";
    if (closed) {
      if (signedArea(pts) < 0) {
        pts = [...pts].reverse();
        soft = soft.map((i) => pts.length - 1 - i);
      }
      this.addSolid("poly", a.plane, pts, soft);
    } else if (pts.length >= 2) {
      this.addSolid("poly", a.plane, pts, soft, undefined, undefined, true);
    }
    this.drawOverlay();
  }

  // ---------- preview and commit ----------

  private hover() {
    this.lastSnap = null;
    this.meshPick = this.showMeshPreview ? this.pickMeshEntity() : null;
    const a = this.action;
    if (this.tool === "select") {
      // A bold preview of the edge under the cursor, BEFORE any click — "chỉ
      // vào" should already show what a click would pick, like SketchUp.
      this.hoverEdge = this.findEdge();
      this.drawOverlay();
      // Normally nothing here needs a React re-render on a bare hover (no
      // click yet) — but the mesh-preview hint text (what vertex/edge/face
      // is under the cursor right now) does need to live-update with it.
      if (this.showMeshPreview) this.emit();
      return;
    }
    if (!a) {
      this.lastSnap = this.findSnap();
    } else if (a.kind === "rect") {
      const found = this.pointOnPlane(a.plane);
      if (found) a.end = found.q;
      this.lastSnap = found?.snap ?? null;
    } else if (a.kind === "circle") {
      const found = this.pointOnPlane(a.plane);
      if (found) a.r = clean(Math.hypot(found.q[0], found.q[1]));
      this.lastSnap = found?.snap ?? null;
    } else if (a.kind === "line") {
      this.lastSnap = this.findSnap();
    } else if (a.kind === "push") {
      const snap = this.findSnap(new Set([a.id]));
      if (snap) a.d = clean(dot(sub(snap.p, a.from), a.normal));
      else {
        const t = this.rayOnLine(a.from, a.normal);
        // Looking straight down the pull direction: use vertical mouse travel.
        const perPixel = vec(a.from).distanceTo(this.camera.position) / this.host.clientHeight / 1.4;
        a.d = Math.round(t ?? (a.downY - this.pointer.y) * perPixel);
      }
      this.lastSnap = snap;
    } else if (a.kind === "move") {
      const snap = this.findSnap(this.copyMode ? undefined : new Set(a.ids));
      if (a.axis !== null) {
        const dir: Vec3 = [0, 0, 0];
        dir[a.axis] = 1;
        const t = snap ? dot(sub(snap.p, a.base), dir) : this.rayOnLine(a.base, dir);
        if (t !== null) a.to = add(a.base, mul(dir, snap ? clean(t) : Math.round(t)));
      } else {
        const free = snap?.p ?? this.rayOnPlane(a.base, [0, 0, 1]) ?? this.rayOnPlane(a.base, arr(this.camera.getWorldDirection(new THREE.Vector3())));
        if (free) a.to = snap ? free : add(a.base, sub(free, a.base).map((x) => Math.round(x / GRID) * GRID) as Vec3);
      }
      this.lastSnap = snap;
    } else if (a.kind === "rotate") {
      const found = this.pointOnPlane(a.plane);
      if (found) a.angle = clean((Math.atan2(found.q[1], found.q[0]) * 180) / Math.PI);
      this.lastSnap = found?.snap ?? null;
    } else if (a.kind === "scale") {
      const snap = this.findSnap(new Set(a.ids));
      const free = snap?.p ?? this.rayOnPlane(a.centre, [0, 0, 1]) ?? this.rayOnPlane(a.centre, arr(this.camera.getWorldDirection(new THREE.Vector3())));
      if (free) a.factor = clean(Math.max(length(sub(free, a.centre)) / a.d0, 0.02));
      this.lastSnap = snap;
    } else if (a.kind === "offset") {
      const from = fromPlane(a.plane, [0, 0]);
      const perPixel = vec(from).distanceTo(this.camera.position) / this.host.clientHeight / 1.4;
      a.distance = Math.round((a.downY - this.pointer.y) * perPixel);
    } else if (a.kind === "moveEntity") {
      const found = this.pointOnPlane(a.plane);
      if (found) a.to = a.axis === null ? found.q : a.axis === 0 ? [found.q[0], a.base[1]] : [a.base[0], found.q[1]];
      this.lastSnap = found?.snap ?? null;
    } else if (a.kind === "rotateEntity") {
      const found = this.pointOnPlane(a.plane);
      if (found) a.angle = clean((Math.atan2(found.q[1] - a.centre[1], found.q[0] - a.centre[0]) * 180) / Math.PI);
      this.lastSnap = found?.snap ?? null;
    } else if (a.kind === "scaleEntity") {
      const found = this.pointOnPlane(a.plane);
      if (found) a.factor = clean(Math.max(Math.hypot(found.q[0] - a.centre[0], found.q[1] - a.centre[1]) / a.d0, 0.02));
      this.lastSnap = found?.snap ?? null;
    } else if (a.kind === "meshMove") {
      // Same free-3D-move logic as whole-solid `move` above, just skipping
      // the solids being edited (instead of whole-solid ids) when snapping.
      const snap = this.findSnap(new Set(a.solidIds));
      if (a.axis !== null) {
        const dir: Vec3 = [0, 0, 0];
        dir[a.axis] = 1;
        const t = snap ? dot(sub(snap.p, a.base), dir) : this.rayOnLine(a.base, dir);
        if (t !== null) a.to = add(a.base, mul(dir, snap ? clean(t) : Math.round(t)));
      } else {
        const free = snap?.p ?? this.rayOnPlane(a.base, [0, 0, 1]) ?? this.rayOnPlane(a.base, arr(this.camera.getWorldDirection(new THREE.Vector3())));
        if (free) a.to = snap ? free : add(a.base, sub(free, a.base).map((x) => Math.round(x / GRID) * GRID) as Vec3);
      }
      this.lastSnap = snap;
    } else {
      const snap = this.findSnap();
      const free = snap?.p ?? this.rayOnPlane(a.from, [0, 0, 1]) ?? this.rayOnPlane(a.from, arr(this.camera.getWorldDirection(new THREE.Vector3())));
      if (free) a.to = free;
      this.lastSnap = snap;
    }
    this.drawOverlay();
    this.showTip();
    this.emit();
  }

  private showTip() {
    if (!this.lastSnap || !this.pointer.inside) {
      this.tipEl.style.display = "none";
      return;
    }
    this.tipEl.textContent = this.lastSnap.label;
    this.tipEl.style.display = "block";
    this.tipEl.style.left = `${this.pointer.x + 14}px`;
    this.tipEl.style.top = `${this.pointer.y + 14}px`;
  }

  // Applies the running operation, using the typed value when there is one.
  private finish(text = "") {
    const a = this.action;
    if (!a || a.kind === "line") return;
    const numbers = text ? parseNumbers(text) : [];
    if (numbers.some((x) => !Number.isFinite(x))) return;
    this.action = null;
    this.typed = "";

    if (a.kind === "rect") {
      const sign = (x: number) => (x < 0 ? -1 : 1);
      const w = numbers.length ? numbers[0] * sign(a.end[0]) : a.end[0];
      const d = numbers.length ? (numbers[1] ?? numbers[0]) * sign(a.end[1]) : a.end[1];
      if (Math.abs(w) > 0.5 && Math.abs(d) > 0.5) {
        const [x0, x1] = [Math.min(0, w), Math.max(0, w)];
        const [y0, y1] = [Math.min(0, d), Math.max(0, d)];
        this.addSolid("rect", a.plane, [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]);
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      }
    } else if (a.kind === "circle") {
      // Typed numbers are a RADIUS (not diameter) — for Polygon/Star, typing
      // TWO numbers is "số cạnh,bán kính" (sides first, radius second); one
      // number alone is just the radius, keeping whatever side/point count
      // is already set (toolbar default, or a previous retype).
      const typedR = a.shape === "circle" ? numbers[0] : numbers.length >= 2 ? numbers[1] : numbers[0];
      const r = Math.abs(typedR ?? a.r);
      const sides = a.shape === "circle" ? 0 : Math.round(numbers.length >= 2 ? numbers[0] : a.sides);
      if (r > 0.5) {
        if (a.shape === "circle") {
          const n = this.circleSegmentCount;
          this.addSolid("circle", a.plane, circlePoints([0, 0], r, n), Array.from({ length: n }, (_, i) => i), { c: [0, 0], r, segments: n });
        } else if (a.shape === "polygon") {
          this.addSolid("poly", a.plane, polygonPoints([0, 0], r, sides), [], undefined, { c: [0, 0], r, sides });
        } else {
          this.addSolid("poly", a.plane, starPoints([0, 0], r, r * 0.5, sides), [], undefined, { c: [0, 0], r, sides, star: { innerRatio: 0.5 } });
        }
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      }
    } else if (a.kind === "push") {
      const d = numbers.length ? numbers[0] * (a.d < 0 ? -1 : 1) : a.d;
      if (Math.abs(d) > 0.05) {
        // Ctrl held: don't resize the original — carve the pushed slab out
        // as its own new solid instead (pushSlab only applies to top/bottom
        // cap pushes; anything else falls back to the usual merge).
        const original = this.solids.find((s) => s.id === a.id);
        const slab = this.ctrlDown && original ? pushSlab(original, a.face, d) : null;
        if (slab) {
          const newSolid: Solid = { ...slab, id: newId(), name: `Khối ${this.counter++}` };
          this.selection = new Set([newSolid.id]);
          this.commit([...this.solids, newSolid]);
        } else {
          const pushed = this.solids.map((s) => (s.id === a.id ? pushFace(s, a.face, d) : s));
          this.commit(this.syncComponentEdit(a.id, pushed, (sib) => pushFace(sib, a.face, d)));
        }
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      }
    } else if (a.kind === "move") {
      let by = sub(a.to, a.base);
      if (numbers.length) {
        let dir = unit(by);
        if (a.axis !== null && length(by) < 0.5) {
          dir = [0, 0, 0];
          dir[a.axis] = 1;
        }
        by = mul(dir, numbers[0]);
      }
      if (length(by) > 0.05) this.applyMove(a, by, this.copyMode, 1);
      else this.rebuild();
    } else if (a.kind === "rotate") {
      const angle = numbers.length ? numbers[0] : a.angle;
      if (Math.abs(angle) > 0.05) {
        const chosen = this.solids.filter((s) => a.ids.includes(s.id));
        const turned = new Map(rotateSolidsByAngle(chosen, a.centre, a.plane.n, angle).map((s) => [s.id, s]));
        this.commit(this.solids.map((s) => turned.get(s.id) ?? s));
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      } else this.rebuild();
    } else if (a.kind === "scale") {
      const factor = numbers.length ? numbers[0] : a.factor;
      if (Math.abs(factor - 1) > 0.01 && factor > 0.02) {
        const chosen = this.solids.filter((s) => a.ids.includes(s.id));
        const scaled = new Map(scaleSolids(chosen, a.centre, factor).map((s) => [s.id, s]));
        this.commit(this.solids.map((s) => scaled.get(s.id) ?? s));
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      } else this.rebuild();
    } else if (a.kind === "offset") {
      const distance = numbers.length ? numbers[0] * (a.distance < 0 ? -1 : 1) : a.distance;
      if (Math.abs(distance) > 0.5) {
        const source = this.solids.find((s) => s.id === a.sourceId);
        if (source) {
          const pts = offsetOutline(source, distance);
          if (pts) {
            this.addSolid("poly", a.plane, pts);
            this.allowRetype((t) => {
              this.action = a;
              this.finish(t);
            });
          }
        }
      } else this.rebuild();
    } else if (a.kind === "moveEntity") {
      const [dx, dy] = [a.to[0] - a.base[0], a.to[1] - a.base[1]];
      const dist = Math.hypot(dx, dy);
      // A typed number right after picking (before moving the mouse) has no
      // direction of its own yet — fall back to the locked axis, same as
      // whole-solid Move does.
      const dir: Vec2 = dist > 0.5 ? [dx / dist, dy / dist] : a.axis === 0 ? [1, 0] : a.axis === 1 ? [0, 1] : [0, 0];
      const delta: Vec2 = numbers.length ? [dir[0] * numbers[0], dir[1] * numbers[0]] : [dx, dy];
      if (Math.hypot(delta[0], delta[1]) > 0.05) {
        const moved = this.solids.map((s) => (s.id === a.solidId ? moveEntityPoints(s, a.indices, delta) : s));
        this.commit(this.syncComponentEdit(a.solidId, moved, (sib) => moveEntityPoints(sib, a.indices, delta)));
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      } else this.rebuild();
    } else if (a.kind === "rotateEntity") {
      const angle = numbers.length ? numbers[0] : a.angle;
      if (Math.abs(angle) > 0.05) {
        const rotated = this.solids.map((s) => (s.id === a.solidId ? rotateEntityPoints(s, a.indices, a.centre, angle) : s));
        this.commit(this.syncComponentEdit(a.solidId, rotated, (sib) => rotateEntityPoints(sib, a.indices, a.centre, angle)));
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      } else this.rebuild();
    } else if (a.kind === "scaleEntity") {
      const factor = numbers.length ? numbers[0] : a.factor;
      if (Math.abs(factor - 1) > 0.01 && factor > 0.02) {
        const scaled = this.solids.map((s) => (s.id === a.solidId ? scaleEntityPoints(s, a.indices, a.centre, factor) : s));
        this.commit(this.syncComponentEdit(a.solidId, scaled, (sib) => scaleEntityPoints(sib, a.indices, a.centre, factor)));
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      } else this.rebuild();
    } else if (a.kind === "meshMove") {
      let by = sub(a.to, a.base);
      if (numbers.length) {
        let dir = unit(by);
        if (a.axis !== null && length(by) < 0.5) {
          dir = [0, 0, 0];
          dir[a.axis] = 1;
        }
        by = mul(dir, numbers[0]);
      }
      if (length(by) > 0.05) {
        // No syncComponentEdit here (see meshMove's own comment) — freeform
        // vertices are absolute world coordinates, with no local (u,v,n)
        // frame left to replay the same edit onto a sibling instance sitting
        // somewhere else/rotated differently.
        this.commit(applyMeshMove(this.meshDoc(), a.vertexIndices, by, this.solids));
        this.allowRetype((t) => {
          this.action = a;
          this.finish(t);
        });
      } else this.rebuild();
    } else {
      // Tape measure: a read-only distance reading, nothing to commit.
      this.rebuild();
    }
    this.drawOverlay();
    this.emit();
  }

  private applyMove(a: Extract<Action, { kind: "move" }>, by: Vec3, copy: boolean, count: number) {
    const ids = new Set(a.ids);
    const originals = this.solids.filter((s) => ids.has(s.id));
    if (copy) {
      const copies = Array.from({ length: count }, (_, i) => this.clone(originals, mul(by, i + 1))).flat();
      this.selection = new Set(copies.map((s) => s.id));
      this.commit([...this.solids, ...copies]);
    } else {
      this.commit(this.solids.map((s) => (ids.has(s.id) ? translate(s, by) : s)));
    }
    this.allowRetype((text) => {
      // "x3" / "3x": three copies at the same spacing.
      const times = /^x?\s*(\d+)\s*x?$/i.exec(text);
      if (copy && /x/i.test(text) && times) this.applyMove(a, by, true, Math.min(Math.max(Number(times[1]), 1), 50));
      else {
        const distance = Number(text);
        if (Number.isFinite(distance)) this.applyMove(a, mul(unit(by), distance), copy, count);
        else this.applyMove(a, by, copy, count);
      }
    });
  }

  private allowRetype(apply: (typed: string) => void) {
    this.redoWith = (text) => {
      this.undo();
      this.future.pop();
      apply(text);
    };
    this.emit();
  }

  private addSolid(
    kind: Solid["kind"],
    plane: Plane,
    pts: Vec2[],
    soft: number[] = [],
    circle?: Solid["circle"],
    regular?: Solid["regular"],
    open?: boolean,
  ) {
    const solid: Solid = {
      id: newId(),
      name: `Khối ${this.counter++}`,
      kind,
      origin: plane.origin,
      u: plane.u,
      v: plane.v,
      n: plane.n,
      pts: pts.map((p): Vec2 => [clean(p[0]), clean(p[1])]),
      soft,
      circle,
      regular,
      height: 0,
      open,
    };
    this.selection = new Set([solid.id]);
    this.commit([...this.solids, solid]);
  }

  // `autoFinish`: used when switching tools (setTool always cancels first) —
  // a line/arc with enough points already drawn for a valid shape gets
  // finished instead of thrown away, since switching tools mid-draw (e.g.
  // Space = Chọn) used to silently destroy real work. Escape (the one true
  // "abandon this shape" gesture, paired with Backspace's point-by-point
  // undo) keeps the old discard-everything behaviour.
  private cancel(autoFinish = false): void {
    const a = this.action;
    if (autoFinish && a?.kind === "line" && a.pts.length >= 2) {
      return this.finishLine(a, false);
    }
    const hidOriginals =
      a?.kind === "move" ||
      a?.kind === "rotate" ||
      a?.kind === "scale" ||
      a?.kind === "moveEntity" ||
      a?.kind === "rotateEntity" ||
      a?.kind === "scaleEntity" ||
      a?.kind === "meshMove";
    this.action = null;
    this.typed = "";
    if (hidOriginals) this.rebuild();
    this.drawOverlay();
  }

  // ---------- keyboard ----------

  private handleKey = (e: KeyboardEvent) => {
    const target = e.target as HTMLElement;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) return;
    const key = e.key.toLowerCase();
    const mod = e.ctrlKey || e.metaKey;
    this.ctrlDown = mod;
    if (e.key !== "Control") this.ctrlAlone = false;

    // Fixed (not remappable): Ctrl+Shift+Z is a bonus alias for Redo,
    // alongside whatever key "redo" is bound to below.
    if (mod && key === "z" && e.shiftKey) {
      e.preventDefault();
      return this.redo();
    }
    this.ctrlAlone = e.key === "Control";

    if (e.key === "Escape") {
      if (this.contextMenuState) this.contextMenuState = null;
      else if (this.action) this.cancel();
      else if (this.activeGroup) this.activeGroup = null;
      else if (this.tool !== "select") this.tool = "select";
      else this.selection.clear();
      this.redoWith = null;
      this.rebuild();
      return this.emit();
    }

    // Typing a size: while drawing, or right after it.
    const typing = this.action || this.redoWith;
    if (!mod && typing && (/^[0-9.,;\-]$/.test(e.key) || (key === "x" && (this.typed || this.redoWith)))) {
      e.preventDefault();
      this.typed += e.key;
      return this.emit();
    }
    if (!mod && e.key === "Backspace" && this.typed) {
      this.typed = this.typed.slice(0, -1);
      return this.emit();
    }
    // (Ctrl+Enter is allowed through here too — Ctrl+Push/Pull needs Enter
    // to still confirm a typed height while Ctrl is held, for the
    // new-separate-piece mode.)
    if (e.key === "Enter") {
      e.preventDefault();
      return this.enter();
    }
    if (!mod && this.action?.kind === "move" && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const axis = ({ ArrowRight: 0, ArrowLeft: 1, ArrowUp: 2 } as const)[e.key as "ArrowRight"];
      this.action.axis = axis === undefined || this.action.axis === axis ? null : axis;
      return this.hover();
    }
    // Same idea for an entity move (one picked face/edge), but there are only
    // 2 local axes to lock to (the solid's own plane has no 3rd, since this
    // kind of edit never leaves that plane) — reusing the Line tool's
    // red/green convention for a plane's 1st/2nd axis (see cursorOnLine).
    if (!mod && this.action?.kind === "moveEntity" && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const axis = ({ ArrowRight: 0, ArrowUp: 1 } as const)[e.key as "ArrowRight"];
      this.action.axis = axis === undefined || this.action.axis === axis ? null : axis;
      return this.hover();
    }
    // A real mesh-vertex move (Lát cắt 5, Bước 3) is free in world space —
    // full 3-axis lock, same scheme as whole-solid `move` above.
    if (!mod && this.action?.kind === "meshMove" && e.key.startsWith("Arrow")) {
      e.preventDefault();
      const axis = ({ ArrowRight: 0, ArrowLeft: 1, ArrowUp: 2 } as const)[e.key as "ArrowRight"];
      this.action.axis = axis === undefined || this.action.axis === axis ? null : axis;
      return this.hover();
    }
    // Same arrow-key scheme, but before a draw tool's first click: locks the
    // plane a new shape starts on to a fixed world axis (see
    // lockedPlaneAxis/startPoint), so you can draw floating in space without
    // an existing face to click on.
    if (
      !mod &&
      !this.action &&
      e.key.startsWith("Arrow") &&
      (this.tool === "rect" || this.tool === "circle" || this.tool === "polygon" || this.tool === "star" || this.tool === "line" || this.tool === "arc")
    ) {
      e.preventDefault();
      const axis = ({ ArrowRight: 0, ArrowLeft: 1, ArrowUp: 2 } as const)[e.key as "ArrowRight"];
      this.lockedPlaneAxis = axis === undefined || this.lockedPlaneAxis === axis ? null : axis;
      this.drawOverlay();
      return this.emit();
    }
    if (!mod && e.key === "Backspace" && this.action?.kind === "line") {
      const a = this.action;
      if (a.arcEnd) a.arcEnd = null;
      else if (a.pts.length > 1) {
        a.pts.pop();
        a.soft = a.soft.filter((i) => i < a.pts.length);
      } else return this.cancel();
      return this.hover();
    }
    // Fixed legacy alias for "delete" (some Mac keyboards' Delete key sends
    // Backspace) — kept alongside whatever key "delete" is bound to. "E" used
    // to also be a delete alias here, but now it's the (remappable) Eraser
    // tool shortcut, matching SketchUp.
    if (!mod && !this.action && (e.key === "Delete" || e.key === "Backspace")) return this.removeSelected();

    const actionId = findAction(e, this.shortcuts);
    if (!actionId) return;
    e.preventDefault();
    const tool = TOOL_ACTIONS[actionId];
    if (tool) return this.setTool(tool);
    switch (actionId) {
      case "undo":
        return this.undo();
      case "redo":
        return this.redo();
      case "selectAll":
        return this.selectAll();
      case "delete":
        if (!this.action) return this.removeSelected();
        return;
      case "rotateZ90":
        return this.rotateSelected(2);
      case "viewIso":
        return this.setView("iso");
    }
  };

  private handleKeyUp = (e: KeyboardEvent) => {
    if (e.key === "Control" || e.key === "Meta") this.ctrlDown = false;
    if (e.key !== "Control" || !this.ctrlAlone || this.tool !== "move") return;
    this.ctrlAlone = false;
    this.toggleCopy();
  };

  private enter() {
    const text = this.typed.trim();
    const a = this.action;
    if (a?.kind === "line") {
      if (!text) return this.finishLine(a, true);
      const to = this.cursorOnLine(a);
      const distance = Number(text.replace(",", "."));
      if (!to || !Number.isFinite(distance)) return;
      const from = a.pts[a.pts.length - 1];
      const len = Math.hypot(to[0] - from[0], to[1] - from[1]) || 1;
      const next: Vec2 = [clean(from[0] + ((to[0] - from[0]) / len) * distance), clean(from[1] + ((to[1] - from[1]) / len) * distance)];
      this.typed = "";
      if (a.pts.length > 2 && Math.hypot(next[0], next[1]) < 0.5) return this.finishLine(a, true);
      a.pts.push(next);
      return this.hover();
    }
    if (a) return this.finish(text);
    if (this.redoWith && text) {
      const retype = this.redoWith;
      this.typed = "";
      retype(text);
    }
  }

  // ---------- drawing the scene ----------

  private clearGroup(group: THREE.Group) {
    group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      (mesh.material as THREE.Material | undefined)?.dispose();
    });
    group.clear();
  }

  private makeLine(points: Vec3[], color: number, onTop = false): THREE.Line {
    const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(points.map(vec)), new THREE.LineBasicMaterial({ color, depthTest: !onTop }));
    if (onTop) line.renderOrder = 10;
    return line;
  }

  // Used for the negative half of each "infinite" axis (SketchUp dashes the
  // negative direction). dashSize/gapSize are in world mm.
  private makeDashedLine(points: Vec3[], color: number, dashSize = 35, gapSize = 25): THREE.Line {
    const line = new THREE.Line(
      new THREE.BufferGeometry().setFromPoints(points.map(vec)),
      new THREE.LineDashedMaterial({ color, dashSize, gapSize }),
    );
    line.computeLineDistances();
    return line;
  }

  private solidObjects(s: Solid, selected: boolean, dim = false): [THREE.Mesh, THREE.LineSegments] {
    if (s.freeform) return this.freeformSolidObjects(s, selected, dim);
    if (s.sweepMesh) return this.sweptSolidObjects(s, s.sweepMesh, selected, dim);
    if (s.open) return this.openPathObjects(s, selected, dim);
    const n = s.pts.length;
    const positions: number[] = [];
    const faces: FaceId[] = [];
    // A circle's side is one round wall, not N facets (see edgeRefs) — so
    // hiding ANY one of its numeric faces hides the whole wall, matching how
    // push/stipple already treat them as interchangeable.
    const hiddenRound = s.circle && s.hiddenFaces?.some((f) => typeof f === "number");
    const isHiddenFace = (face: FaceId) => !!s.hiddenFaces?.includes(face) || (typeof face === "number" && !!hiddenRound);
    const tri = (face: FaceId, ...corners: Vec3[]) => {
      if (isHiddenFace(face)) return;
      positions.push(...corners.flat());
      faces.push(face);
    };
    const caps = THREE.ShapeUtils.triangulateShape(
      s.pts.map(([x, y]) => new THREE.Vector2(x, y)),
      [],
    );
    for (const [i, j, k] of caps) {
      tri("top", ...[i, j, k].map((q) => fromPlane(s, s.pts[q], s.height)));
      if (s.height > 0) tri("bottom", ...[i, k, j].map((q) => fromPlane(s, s.pts[q], 0)));
    }
    if (s.height > 0) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [b0, b1] = [fromPlane(s, s.pts[i], 0), fromPlane(s, s.pts[j], 0)];
        const [t0, t1] = [fromPlane(s, s.pts[i], s.height), fromPlane(s, s.pts[j], s.height)];
        tri(i, b0, b1, t1);
        tri(i, b0, t1, t0);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshLambertMaterial({
        color: selected ? COLORS.selected : COLORS.face,
        side: THREE.DoubleSide,
        transparent: dim,
        opacity: dim ? 0.25 : 1,
        polygonOffset: true,
        polygonOffsetFactor: s.height > 0 ? 1 : -1,
        polygonOffsetUnits: s.height > 0 ? 1 : -4,
      }),
    );
    mesh.userData = { id: s.id, faces };

    const edges: Vec3[] = [];
    for (const e of edgeRefs([s])) {
      if (s.hiddenEdgeKeys?.includes(e.key)) continue;
      if (e.curve) {
        for (let i = 0; i < e.curve.length; i++) edges.push(e.curve[i], e.curve[(i + 1) % e.curve.length]);
      } else {
        edges.push(e.a, e.b);
      }
    }
    const lines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(edges.map(vec)),
      new THREE.LineBasicMaterial({ color: selected ? COLORS.pick : COLORS.edge, transparent: dim, opacity: dim ? 0.25 : 1 }),
    );
    return [mesh, lines];
  }

  // An open path (a bare 2-point line, or a lone arc) — no face at all, just
  // its own edges. The mesh half of the pair is an empty, invisible
  // placeholder so the rest of the code (pickFace, rebuild, etc.) can keep
  // treating every solid as a [Mesh, LineSegments] pair uniformly; an open
  // path just never gets hit by a face raycast, which is correct — see
  // findEdge()/selectWholeAt() for how it's picked instead.
  private openPathObjects(s: Solid, selected: boolean, dim: boolean): [THREE.Mesh, THREE.LineSegments] {
    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ visible: false }));
    mesh.userData = { id: s.id, faces: [] };
    const edges: Vec3[] = [];
    for (let i = 0; i < s.pts.length - 1; i++) {
      if (s.hiddenEdgeKeys?.includes(`path:${i}`)) continue;
      edges.push(fromPlane(s, s.pts[i], 0), fromPlane(s, s.pts[i + 1], 0));
    }
    const lines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(edges.map(vec)),
      new THREE.LineBasicMaterial({ color: selected ? COLORS.pick : COLORS.edge, transparent: dim, opacity: dim ? 0.25 : 1 }),
    );
    return [mesh, lines];
  }

  // A Follow Me result: the mesh was already baked at creation time (see
  // buildSweepMesh), so this just uploads it — no outline/height math here.
  // Edge lines are just the per-path-step profile rings (not the full quad
  // grid), enough to read the tube's shape without drowning it in lines.
  private sweptSolidObjects(s: Solid, sweep: SweepMesh, selected: boolean, dim = false): [THREE.Mesh, THREE.LineSegments] {
    const positions: number[] = [];
    const faces: FaceId[] = sweep.faces.map(() => 0);
    for (const [a, b, c] of sweep.faces) positions.push(...sweep.vertices[a], ...sweep.vertices[b], ...sweep.vertices[c]);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: selected ? COLORS.selected : COLORS.face, side: THREE.DoubleSide, transparent: dim, opacity: dim ? 0.25 : 1 }),
    );
    mesh.userData = { id: s.id, faces };

    const edges: Vec3[] = [];
    const m = sweep.profileCount;
    for (let i = 0; i < sweep.pathCount; i++) {
      for (let k = 0; k < m; k++) {
        edges.push(sweep.vertices[i * m + k], sweep.vertices[i * m + ((k + 1) % m)]);
      }
    }
    const lines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(edges.map(vec)),
      new THREE.LineBasicMaterial({ color: selected ? COLORS.pick : COLORS.edge, transparent: dim, opacity: dim ? 0.25 : 1 }),
    );
    return [mesh, lines];
  }

  // Lát cắt 5, Bước 3: once a solid has `freeform` (a vertex/edge/face of it
  // was moved individually through the mesh — see applyMeshMove), this is
  // what actually renders it — its faces are no longer flat-outline+height,
  // so each face (possibly a non-planar quad, once one of its 4 corners has
  // moved independently) is fan-triangulated, same approach as the mesh-
  // preview face highlight in drawOverlay().
  private freeformSolidObjects(s: Solid, selected: boolean, dim = false): [THREE.Mesh, THREE.LineSegments] {
    const { vertices, faces } = s.freeform!;
    const positions: number[] = [];
    const triFaces: FaceId[] = [];
    for (const f of faces) {
      for (let i = 1; i + 1 < f.verts.length; i++) {
        positions.push(...vertices[f.verts[0]], ...vertices[f.verts[i]], ...vertices[f.verts[i + 1]]);
        triFaces.push(f.id);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    geometry.computeVertexNormals();
    const mesh = new THREE.Mesh(
      geometry,
      new THREE.MeshLambertMaterial({ color: selected ? COLORS.selected : COLORS.face, side: THREE.DoubleSide, transparent: dim, opacity: dim ? 0.25 : 1 }),
    );
    mesh.userData = { id: s.id, faces: triFaces };

    const edges: Vec3[] = [];
    for (const f of faces) {
      for (let i = 0; i < f.verts.length; i++) edges.push(vertices[f.verts[i]], vertices[f.verts[(i + 1) % f.verts.length]]);
    }
    const lines = new THREE.LineSegments(
      new THREE.BufferGeometry().setFromPoints(edges.map(vec)),
      new THREE.LineBasicMaterial({ color: selected ? COLORS.pick : COLORS.edge, transparent: dim, opacity: dim ? 0.25 : 1 }),
    );
    return [mesh, lines];
  }

  private rebuild() {
    this.clearGroup(this.solidLayer);
    // While moving (not copying), rotating, or scaling, the originals are
    // shown by the transformed preview instead.
    const a = this.action;
    const hidden =
      (a?.kind === "move" && !this.copyMode) || a?.kind === "rotate" || a?.kind === "scale"
        ? new Set(a.ids)
        : a?.kind === "moveEntity" || a?.kind === "rotateEntity" || a?.kind === "scaleEntity"
          ? new Set([a.solidId])
          : a?.kind === "meshMove"
            ? new Set(a.solidIds)
            : null;
    for (const s of this.solids) {
      if (s.hidden || hidden?.has(s.id)) continue;
      // Editing a Group/Component in place: everything outside it dims, so
      // its own members stand out as the thing you can actually work on.
      const dim = !!this.activeGroup && !this.activeGroup.memberIds.includes(s.id);
      this.solidLayer.add(...this.solidObjects(s, this.selection.has(s.id), dim));
    }
    this.solidLayer.updateMatrixWorld(true);
  }

  private dotAt(p: Vec3, color: number) {
    const geometry = new THREE.BufferGeometry().setFromPoints([vec(p)]);
    const point = new THREE.Points(geometry, new THREE.PointsMaterial({ color, size: 9 * window.devicePixelRatio, sizeAttenuation: false, depthTest: false }));
    point.renderOrder = 11;
    this.overlay.add(point);
  }

  // A visibly BOLD line between two points — a thin world-space tube, since
  // WebGL's own line width is effectively stuck at 1px on most platforms.
  // Used for the Select tool's hover preview (see drawOverlay).
  private boldEdge(a: Vec3, b: Vec3, color: number) {
    const from = vec(a);
    const to = vec(b);
    const len = from.distanceTo(to);
    if (len < 0.01) return;
    const mesh = new THREE.Mesh(new THREE.CylinderGeometry(1.8, 1.8, len, 8), new THREE.MeshBasicMaterial({ color, depthTest: false }));
    mesh.position.copy(from).lerp(to, 0.5);
    mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), to.clone().sub(from).normalize());
    mesh.renderOrder = 9;
    this.overlay.add(mesh);
  }

  // A world-axis-aligned wireframe box (12 edges) — used for a selected
  // group/component's bounding box.
  private drawBoundingBox(box: Box, color: number) {
    const { min, max } = box;
    const corners: Vec3[] = [
      [min[0], min[1], min[2]],
      [max[0], min[1], min[2]],
      [max[0], max[1], min[2]],
      [min[0], max[1], min[2]],
      [min[0], min[1], max[2]],
      [max[0], min[1], max[2]],
      [max[0], max[1], max[2]],
      [min[0], max[1], max[2]],
    ];
    const edges: [number, number][] = [
      [0, 1], [1, 2], [2, 3], [3, 0],
      [4, 5], [5, 6], [6, 7], [7, 4],
      [0, 4], [1, 5], [2, 6], [3, 7],
    ];
    for (const [a, b] of edges) this.overlay.add(this.makeLine([corners[a], corners[b]], color, true));
  }

  // SketchUp-style rotate "protractor": a ring in the rotation plane, coloured
  // by axis when the plane lines up with a world axis (red/green/blue — same
  // convention as the axis lines), plus a filled pie-slice showing the angle
  // swept so far, so it's clear at a glance which axis a rotate is turning
  // around (or that it's a free-angle rotate on an arbitrary face).
  private drawProtractor(plane: Plane, centre: Vec3, angleDeg: number, chosen: Solid[]) {
    const axisIndex = ([0, 1, 2] as const).find((i) => {
      const d: Vec3 = [0, 0, 0];
      d[i] = 1;
      return Math.abs(dot(plane.n, d)) > 0.999;
    });
    const color = axisIndex !== undefined ? [COLORS.x, COLORS.y, COLORS.z][axisIndex] : COLORS.preview;
    const box = boundsOf(chosen);
    const radius = Math.max(box ? length(sub(box.max, box.min)) / 2 + 30 : 0, 80);
    const ring = circlePoints([0, 0], radius, 72).map((p) => fromPlane(plane, p));
    this.overlay.add(this.makeLine([...ring, ring[0]], color, true));
    // Graduation ticks every 15°, longer ones every 90° — so it reads as an
    // actual protractor/measuring dial, not a plain circle.
    for (let deg = 0; deg < 360; deg += 15) {
      const t = (deg * Math.PI) / 180;
      const long = deg % 90 === 0;
      const inner = radius - (long ? 10 : 5);
      const outer = radius + (long ? 4 : 1);
      this.overlay.add(
        this.makeLine(
          [fromPlane(plane, [inner * Math.cos(t), inner * Math.sin(t)]), fromPlane(plane, [outer * Math.cos(t), outer * Math.sin(t)])],
          color,
          true,
        ),
      );
    }
    this.overlay.add(this.makeLine([centre, fromPlane(plane, [radius, 0])], color, true));
    if (Math.abs(angleDeg) < 0.4) return; // nothing swept yet — ring + 0° mark only
    const rad = (angleDeg * Math.PI) / 180;
    const tip = fromPlane(plane, [radius * Math.cos(rad), radius * Math.sin(rad)]);
    this.overlay.add(this.makeLine([centre, tip], color, true));
    this.dotAt(tip, color);
    const segments = Math.max(4, Math.round(Math.abs(angleDeg) / 6));
    const positions: number[] = [];
    for (let i = 0; i < segments; i++) {
      const t0 = (rad * i) / segments;
      const t1 = (rad * (i + 1)) / segments;
      positions.push(
        ...centre,
        ...fromPlane(plane, [radius * Math.cos(t0), radius * Math.sin(t0)]),
        ...fromPlane(plane, [radius * Math.cos(t1), radius * Math.sin(t1)]),
      );
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    // depthTest: false — the wedge sits exactly on the rotation plane, often
    // coplanar with the very face that was clicked to set it, so normal depth
    // testing would have it lose to that face's opaque triangles.
    const wedge = new THREE.Mesh(
      geometry,
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false, depthTest: false }),
    );
    wedge.renderOrder = 9;
    this.overlay.add(wedge);
  }

  private drawOverlay() {
    this.clearGroup(this.overlay);
    const a = this.action;
    const loop = (plane: Plane, pts: Vec2[], color = COLORS.preview) =>
      this.overlay.add(this.makeLine([...pts, pts[0]].map((p) => fromPlane(plane, p)), color, true));

    // "Xem > Hình học đã ẩn" — every hidden object/face/edge as a small
    // dashed ghost, same idea as SketchUp's View menu. Visual only: a ghost
    // isn't part of solidLayer, so it stays non-interactive (not pickable);
    // "Hiện tất cả" is still the only way to bring something back for now.
    if (this.showHiddenGeometry) {
      const dashed = (e: EdgeRef) => this.overlay.add(this.makeDashedLine(e.curve ? [...e.curve, e.curve[0]] : [e.a, e.b], COLORS.ghost, 8, 6));
      for (const s of this.solids) {
        if (s.hidden) {
          for (const e of edgeRefs([s])) dashed(e);
          continue;
        }
        for (const face of s.hiddenFaces ?? []) {
          for (const e of edgesOfFace(s, face)) {
            if (!s.hiddenEdgeKeys?.includes(e.key)) dashed(e);
          }
        }
        if (s.hiddenEdgeKeys?.length) {
          for (const e of edgeRefs([s])) {
            if (s.hiddenEdgeKeys.includes(e.key)) dashed(e);
          }
        }
      }
    }

    // "Xem > Lưới (thử nghiệm)" — highlights whichever vertex/edge/face
    // pickMeshEntity() found under the cursor; view-only, see toggleMeshPreview().
    if (this.meshPick) {
      const doc = this.meshDoc();
      if (this.meshPick.kind === "vertex") {
        this.dotAt(doc.vertices[this.meshPick.index], COLORS.x);
      } else if (this.meshPick.kind === "edge") {
        const [ia, ib] = doc.edges[this.meshPick.index];
        this.boldEdge(doc.vertices[ia], doc.vertices[ib], COLORS.entity);
      } else {
        const face = doc.faces[this.meshPick.index];
        const positions: number[] = [];
        for (let i = 1; i + 1 < face.verts.length; i++) {
          positions.push(...doc.vertices[face.verts[0]], ...doc.vertices[face.verts[i]], ...doc.vertices[face.verts[i + 1]]);
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        this.overlay.add(
          new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: COLORS.y, side: THREE.DoubleSide, transparent: true, opacity: 0.45, depthTest: false })),
        );
        for (let i = 0; i < face.verts.length; i++) {
          this.boldEdge(doc.vertices[face.verts[i]], doc.vertices[face.verts[(i + 1) % face.verts.length]], COLORS.y);
        }
      }
    }

    if (a?.kind === "rect") loop(a.plane, [[0, 0], [a.end[0], 0], a.end, [0, a.end[1]]]);
    if (a?.kind === "circle" && a.r > 0) {
      const pts =
        a.shape === "circle"
          ? circlePoints([0, 0], a.r, this.circleSegmentCount)
          : a.shape === "polygon"
            ? polygonPoints([0, 0], a.r, a.sides)
            : starPoints([0, 0], a.r, a.r * 0.5, a.sides);
      loop(a.plane, pts);
    }
    if (a?.kind === "line") {
      const to = this.cursorOnLine(a);
      const from = a.pts[a.pts.length - 1];
      if (a.pts.length > 1) this.overlay.add(this.makeLine(a.pts.map((p) => fromPlane(a.plane, p)), COLORS.preview, true));
      if (to) {
        const tail = a.arcEnd ? [from, ...arcPoints(from, a.arcEnd, to)] : [from, to];
        // Red / green = running along the plane's first / second axis.
        const color = a.arcEnd ? COLORS.preview : tail[1][1] === from[1] ? COLORS.x : tail[1][0] === from[0] ? COLORS.y : COLORS.preview;
        this.overlay.add(this.makeLine(tail.map((p) => fromPlane(a.plane, p)), color, true));
      }
      this.dotAt(a.plane.origin, COLORS.preview);
    }
    if (a?.kind === "push") {
      const solid = this.solids.find((s) => s.id === a.id);
      if (solid) {
        const [mesh, lines] = this.solidObjects(pushFace(solid, a.face, a.d), true);
        (mesh.material as THREE.MeshLambertMaterial).transparent = true;
        (mesh.material as THREE.MeshLambertMaterial).opacity = 0.45;
        this.overlay.add(mesh, lines);
      }
    }
    if (a?.kind === "move") {
      this.rebuild();
      const by = sub(a.to, a.base);
      for (const s of this.solids.filter((s) => a.ids.includes(s.id))) this.overlay.add(...this.solidObjects(translate(s, by), true));
      const color = a.axis === null ? COLORS.preview : [COLORS.x, COLORS.y, COLORS.z][a.axis];
      this.overlay.add(this.makeLine([a.base, a.to], color, true));
      if (a.axis !== null) this.tipEl.textContent = this.tr(AXIS_NAMES_VI[a.axis], AXIS_NAMES_EN[a.axis]);
    }
    if (a?.kind === "rotate") {
      this.rebuild();
      const chosen = this.solids.filter((s) => a.ids.includes(s.id));
      for (const s of rotateSolidsByAngle(chosen, a.centre, a.plane.n, a.angle)) this.overlay.add(...this.solidObjects(s, true));
      this.drawProtractor(a.plane, a.centre, a.angle, chosen);
    }
    // Rotate tool, before the centre is even clicked: shows the protractor
    // already following the cursor (over the hovered face's normal, or
    // upright on the ground), so it's clear where/how a rotate would anchor —
    // SketchUp shows this same preview as soon as the tool is picked.
    if (!a && this.tool === "rotate" && this.pointer.inside) {
      const hit = this.pickFace();
      const anchor = this.findSnap()?.p ?? hit?.point ?? this.rayOnPlane([0, 0, 0], [0, 0, 1]);
      if (anchor) {
        const axis = hit ? faceNormal(hit.solid, hit.face) : ([0, 0, 1] as Vec3);
        this.drawProtractor(planeFrom(anchor, axis), anchor, 0, this.chosen());
      }
    }
    if (a?.kind === "scale") {
      this.rebuild();
      const chosen = this.solids.filter((s) => a.ids.includes(s.id));
      for (const s of scaleSolids(chosen, a.centre, a.factor)) this.overlay.add(...this.solidObjects(s, true));
    }
    if (a?.kind === "offset") {
      const source = this.solids.find((s) => s.id === a.sourceId);
      const pts = source && offsetOutline(source, a.distance);
      if (pts) loop(a.plane, pts, COLORS.pick);
    }
    if (a?.kind === "moveEntity") {
      this.rebuild();
      const solid = this.solids.find((s) => s.id === a.solidId);
      if (solid) this.overlay.add(...this.solidObjects(moveEntityPoints(solid, a.indices, [a.to[0] - a.base[0], a.to[1] - a.base[1]]), true));
      // Red / green = locked to the plane's 1st / 2nd axis, same convention
      // as the Line tool (cursorOnLine) and whole-solid Move.
      const color = a.axis === null ? COLORS.preview : [COLORS.x, COLORS.y][a.axis];
      this.overlay.add(this.makeLine([fromPlane(a.plane, a.base), fromPlane(a.plane, a.to)], color, true));
    }
    if (a?.kind === "rotateEntity") {
      this.rebuild();
      const solid = this.solids.find((s) => s.id === a.solidId);
      if (solid) this.overlay.add(...this.solidObjects(rotateEntityPoints(solid, a.indices, a.centre, a.angle), true));
    }
    if (a?.kind === "scaleEntity") {
      this.rebuild();
      const solid = this.solids.find((s) => s.id === a.solidId);
      if (solid) this.overlay.add(...this.solidObjects(scaleEntityPoints(solid, a.indices, a.centre, a.factor), true));
    }
    if (a?.kind === "meshMove") {
      this.rebuild();
      const moved = applyMeshMove(this.meshDoc(), a.vertexIndices, sub(a.to, a.base), this.solids);
      for (const id of a.solidIds) {
        const s = moved.find((m) => m.id === id);
        if (s) this.overlay.add(...this.solidObjects(s, true));
      }
      const color = a.axis === null ? COLORS.preview : [COLORS.x, COLORS.y, COLORS.z][a.axis];
      this.overlay.add(this.makeLine([a.base, a.to], color, true));
      if (a.axis !== null) this.tipEl.textContent = this.tr(AXIS_NAMES_VI[a.axis], AXIS_NAMES_EN[a.axis]);
    }
    if (a?.kind === "tape") {
      this.overlay.add(this.makeLine([a.from, a.to], COLORS.pick, true));
      this.dotAt(a.from, COLORS.pick);
      this.dotAt(a.to, COLORS.pick);
    }
    // Which face "Đẩy/kéo" (or a new shape) would land on — skipped while a
    // drawing-plane lock is active, since that deliberately ignores faces.
    if (
      !a &&
      this.lockedPlaneAxis === null &&
      this.tool !== "select" &&
      this.tool !== "move" &&
      this.tool !== "rotate" &&
      this.tool !== "scale" &&
      this.tool !== "tape" &&
      this.pointer.inside
    ) {
      const hit = this.pickFace();
      if (hit && canPush(hit.solid, hit.face)) this.highlight(hit.solid, hit.face);
    }
    // A locked drawing plane, with nothing clicked yet: shows where a new
    // shape would start (floating in space, no face needed), coloured by axis.
    if (
      !a &&
      this.lockedPlaneAxis !== null &&
      this.pointer.inside &&
      (this.tool === "rect" || this.tool === "circle" || this.tool === "polygon" || this.tool === "star" || this.tool === "line" || this.tool === "arc")
    ) {
      const start = this.startPoint();
      if (start) {
        const color = [COLORS.x, COLORS.y, COLORS.z][this.lockedPlaneAxis];
        const half = 150;
        loop(start.plane, [[-half, -half], [half, -half], [half, half], [-half, half]], color);
        this.dotAt(start.point, color);
      }
    }
    // A bold preview of the edge under the cursor, Select tool, before any
    // click — "chỉ vào cạnh" should already show what a click would pick.
    if (this.hoverEdge && this.tool === "select" && this.pointer.inside) {
      const e = this.hoverEdge;
      if (e.curve) {
        for (let i = 0; i < e.curve.length; i++) this.boldEdge(e.curve[i], e.curve[(i + 1) % e.curve.length], COLORS.entity);
      } else {
        this.boldEdge(e.a, e.b, COLORS.entity);
      }
    }
    // A fully-selected group/component: one blue bounding box around all its
    // members, SketchUp-style — on top of whatever per-solid highlighting
    // rebuild() already applied. Skipped mid-drag (an active move/rotate/
    // scale already shows its own live preview).
    if (!a && this.fullGroupSelected()) {
      const box = boundsOf(this.chosen());
      if (box) this.drawBoundingBox(box, COLORS.entity);
    }
    // Editing a Group/Component in place: a standing boundary around its
    // members (distinct from the selection box above — this one stays up
    // regardless of what's selected INSIDE, as long as the edit context is
    // open), so it's clear what you can still reach before clicking out.
    if (this.activeGroup) {
      const members = this.solids.filter((s) => this.activeGroup!.memberIds.includes(s.id));
      const box = boundsOf(members);
      if (box) this.drawBoundingBox(box, COLORS.preview);
    }
    // A statically-selected whole solid (3-click, or a drag-select) — not
    // the narrower 1/2-click face/edge pick, and not a live drag preview —
    // gets the SAME look as picking one face/edge: stipple every face,
    // every edge dark blue. A Group/Component member skips the stipple
    // (SketchUp never hatches a grouped object's faces, selected or not) —
    // only its edges/outline show, per anh Henry's reference screenshot.
    if (!a && !this.entityPick) {
      for (const s of this.chosen()) this.stippleWholeSolid(s, !this.groupOf(s.id));
    }
    if (this.lastSnap) this.dotAt(this.lastSnap.p, this.lastSnap.label === "Trên cạnh" ? COLORS.x : COLORS.y);
    if (this.entityPick) {
      const solid = this.solids.find((s) => s.id === this.entityPick!.solidId);
      if (!solid) this.entityPick = null;
      else if (this.entityPick.kind === "edge") {
        const curve = this.entityPick.curve;
        this.overlay.add(this.makeLine(curve ? [...curve, curve[0]] : [this.entityPick.a, this.entityPick.b], COLORS.entity, true));
        if (!curve) {
          this.dotAt(this.entityPick.a, COLORS.entity);
          this.dotAt(this.entityPick.b, COLORS.entity);
        }
        if (this.entityPick.withFaces) this.stippleFaces(solid, this.entityPick.faces);
      } else {
        this.stippleFace(solid, this.entityPick.face, COLORS.stipple);
        if (this.entityPick.withBorder) {
          for (const e of edgesOfFace(solid, this.entityPick.face)) {
            if (!solid.hiddenEdgeKeys?.includes(e.key)) this.drawEdgeRef(e, COLORS.entity);
          }
        }
      }
    }
  }

  // SketchUp's own look for a selected face: a sparse grid of BLACK dots
  // across it (a "stipple"), instead of a solid highlight fill — reused for
  // both a direct face pick and an edge pick's "+ mặt liền kề" expansion.
  // A whole selected solid gets the exact same per-face stipple, every edge
  // dark blue — UNLESS it's a member of a Group/Component: SketchUp never
  // stipples a grouped/componentized object's faces when you select it
  // (raw/ungrouped geometry only), just its outline, so `withStipple` is
  // false for those (see the call site in drawOverlay, keyed off groupOf()).
  private stippleWholeSolid(solid: Solid, withStipple: boolean) {
    if (solid.sweepMesh) return; // a Follow Me tube has no per-segment face concept yet
    if (withStipple && !solid.open) {
      const faces: FaceId[] = solid.height > 0 ? ["top", "bottom", ...solid.pts.map((_, i) => i)] : ["top"];
      this.stippleFaces(solid, faces);
    }
    for (const e of edgeRefs([solid])) {
      if (!solid.hiddenEdgeKeys?.includes(e.key)) this.drawEdgeRef(e, COLORS.entity);
    }
  }

  // Draws a plain edge (2 points) or, for a circle's rim, the whole closed
  // curve — used anywhere an EdgeRef needs drawing (border-edge loops).
  private drawEdgeRef(e: EdgeRef, color: number) {
    this.overlay.add(this.makeLine(e.curve ? [...e.curve, e.curve[0]] : [e.a, e.b], color, true));
  }

  // Stipples each DISTINCT face in `faces` once — an edge-pick's adjacent
  // faces can repeat the same logical face many times (a circle's rim lists
  // every one of its side-wall indices, all of which are really "the one
  // round wall"), so naively looping would stipple the same wall over and
  // over.
  private stippleFaces(solid: Solid, faces: FaceId[]) {
    const seen = new Set<string>();
    for (const f of faces) {
      const key = solid.circle && typeof f === "number" ? "side" : String(f);
      if (seen.has(key)) continue;
      seen.add(key);
      this.stippleFace(solid, f, COLORS.stipple);
    }
  }

  private stippleFace(solid: Solid, face: FaceId, color: number) {
    const SPACING = 20; // mm between dots
    const pts: Vec3[] = [];
    if (face === "top" || face === "bottom") {
      const h = face === "top" ? solid.height : 0;
      const xs = solid.pts.map((p) => p[0]);
      const ys = solid.pts.map((p) => p[1]);
      const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
      const [y0, y1] = [Math.min(...ys), Math.max(...ys)];
      for (let x = x0 + SPACING / 2; x < x1; x += SPACING) {
        for (let y = y0 + SPACING / 2; y < y1; y += SPACING) {
          if (pointInPolygon([x, y], solid.pts)) pts.push(fromPlane(solid, [x, y], h));
        }
      }
    } else if (solid.circle) {
      // A circle's side isn't really N separate facets — one click on it
      // (or expanding an edge-pick onto it) stipples the WHOLE round wall.
      const n = solid.pts.length;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [ax, ay] = solid.pts[i];
        const [bx, by] = solid.pts[j];
        const len = Math.hypot(bx - ax, by - ay);
        for (let s = SPACING / 2; s < len; s += SPACING) {
          for (let h = SPACING / 2; h < solid.height; h += SPACING) {
            const t = s / len;
            pts.push(fromPlane(solid, [ax + (bx - ax) * t, ay + (by - ay) * t], h));
          }
        }
      }
    } else {
      const i = face;
      const j = (face + 1) % solid.pts.length;
      const [ax, ay] = solid.pts[i];
      const [bx, by] = solid.pts[j];
      const len = Math.hypot(bx - ax, by - ay);
      for (let s = SPACING / 2; s < len; s += SPACING) {
        for (let h = SPACING / 2; h < solid.height; h += SPACING) {
          const t = s / len;
          pts.push(fromPlane(solid, [ax + (bx - ax) * t, ay + (by - ay) * t], h));
        }
      }
    }
    if (!pts.length) return;
    const points = new THREE.Points(
      new THREE.BufferGeometry().setFromPoints(pts.map(vec)),
      // Small — SketchUp's own selected-face stipple is a light dusting of
      // fine dots, not a heavy/dense fill.
      new THREE.PointsMaterial({ color, size: 1.3 * window.devicePixelRatio, sizeAttenuation: false, depthTest: false }),
    );
    points.renderOrder = 8;
    this.overlay.add(points);
  }

  private highlight(solid: Solid, face: FaceId, color = COLORS.pick, opacity = 0.3) {
    const [mesh, lines] = this.solidObjects(solid, false);
    lines.geometry.dispose();
    (lines.material as THREE.Material).dispose();
    const source = mesh.geometry.getAttribute("position");
    const round = solid.circle && typeof face === "number";
    const picked: number[] = [];
    (mesh.userData.faces as FaceId[]).forEach((f, i) => {
      if (round ? typeof f !== "number" : f !== face) return;
      for (let k = i * 3; k < i * 3 + 3; k++) picked.push(source.getX(k), source.getY(k), source.getZ(k));
    });
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(picked, 3));
    this.overlay.add(
      new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthWrite: false }),
      ),
    );
  }

  private resize() {
    const { clientWidth: w, clientHeight: h } = this.host;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  private applyCursor() {
    this.renderer.domElement.style.cursor = toolCursor(this.tool);
  }
}
