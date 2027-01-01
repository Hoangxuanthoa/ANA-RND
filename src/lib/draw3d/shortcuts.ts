// Configurable keyboard shortcuts for "Vẽ 3D" (ve-3d), SketchUp style: every
// tool/command below is a remappable action, edited from a settings panel
// and kept in localStorage per machine/browser (a personal preference, not
// shared data — same reasoning as drawingTemplate.ts's local-only active
// template id).
//
// A few gestures stay OUT of this registry on purpose, hardcoded in
// engine.ts, because they aren't simple "press this combo" shortcuts:
//   - typing digits to set an exact size, Enter to confirm, Backspace to
//     edit what's typed or to undo the line tool's last point
//   - Escape (always cancel/deselect)
//   - Arrow keys to lock the Move tool to an axis
//   - tap-Control-alone during Move to toggle copy mode
//   - Backspace / "e" as fixed legacy aliases for Delete (some Mac keyboards'
//     Delete key sends Backspace; kept so those defaults never regress)
//   - Ctrl+Shift+Z as a fixed bonus alias for Redo, alongside the
//     configurable Redo binding (both are common conventions)

export type ActionId =
  | "tool:select"
  | "tool:eraser"
  | "tool:rect"
  | "tool:circle"
  | "tool:polygon"
  | "tool:star"
  | "tool:line"
  | "tool:push"
  | "tool:move"
  | "tool:rotate"
  | "tool:scale"
  | "tool:offset"
  | "tool:tape"
  | "tool:followme"
  | "undo"
  | "redo"
  | "selectAll"
  | "delete"
  | "rotateZ90"
  | "viewIso"
  | "toggleArc";

export interface KeyBinding {
  key: string; // e.KeyboardEvent.key, lower-cased (except " " for Space)
  ctrl?: boolean;
  shift?: boolean;
  alt?: boolean;
}

export type ShortcutMap = Record<ActionId, KeyBinding | null>;

export const ACTION_LABELS: Record<ActionId, string> = {
  "tool:select": "Công cụ: Chọn",
  "tool:eraser": "Công cụ: Tẩy (xoá nhanh)",
  "tool:rect": "Công cụ: Chữ nhật",
  "tool:circle": "Công cụ: Tròn",
  "tool:polygon": "Công cụ: Đa giác",
  "tool:star": "Công cụ: Ngôi sao",
  "tool:line": "Công cụ: Đường viền",
  "tool:push": "Công cụ: Đẩy / kéo",
  "tool:move": "Công cụ: Di chuyển",
  "tool:rotate": "Công cụ: Xoay (tự do)",
  "tool:scale": "Công cụ: Phóng to / thu nhỏ",
  "tool:offset": "Công cụ: Offset (tạo biên cách đều)",
  "tool:tape": "Công cụ: Thước đo",
  "tool:followme": "Công cụ: Follow Me",
  undo: "Hoàn tác",
  redo: "Làm lại",
  selectAll: "Chọn tất cả",
  delete: "Xoá",
  rotateZ90: "Xoay 90° quanh trục đứng",
  viewIso: "Góc nhìn Iso",
  toggleArc: "Đổi thẳng / cung (khi vẽ Đường viền)",
};

// Order shown in the settings panel.
export const ACTION_GROUPS: { title: string; actions: ActionId[] }[] = [
  {
    title: "Công cụ",
    actions: [
      "tool:select",
      "tool:eraser",
      "tool:rect",
      "tool:circle",
      "tool:polygon",
      "tool:star",
      "tool:line",
      "tool:push",
      "tool:move",
      "tool:rotate",
      "tool:scale",
      "tool:offset",
      "tool:tape",
      "tool:followme",
    ],
  },
  { title: "Thao tác", actions: ["undo", "redo", "selectAll", "delete", "rotateZ90", "viewIso", "toggleArc"] },
];

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  "tool:select": { key: " " },
  "tool:eraser": { key: "e" },
  "tool:rect": { key: "r" },
  "tool:circle": { key: "c" },
  "tool:polygon": { key: "g" },
  "tool:star": { key: "s" },
  "tool:line": { key: "l" },
  "tool:push": { key: "p" },
  "tool:move": { key: "m" },
  "tool:rotate": { key: "o" },
  "tool:scale": { key: "k" },
  "tool:offset": { key: "f" },
  "tool:tape": { key: "t" },
  "tool:followme": { key: "w" },
  undo: { key: "z", ctrl: true },
  redo: { key: "y", ctrl: true },
  selectAll: { key: "a", ctrl: true },
  delete: { key: "delete" },
  rotateZ90: { key: "q" },
  viewIso: { key: "z", shift: true },
  toggleArc: { key: "a" },
};

const STORAGE_KEY = "ana-ve3d-shortcuts-v1";

function sameBinding(a: KeyBinding | null, b: KeyBinding | null): boolean {
  if (!a || !b) return a === b;
  return a.key === b.key && !a.ctrl === !b.ctrl && !a.shift === !b.shift && !a.alt === !b.alt;
}

// Merges with DEFAULT_SHORTCUTS so an action added later (new tool) always
// has a binding for users with an older saved map, instead of silently
// doing nothing until they visit the settings panel.
export function loadShortcuts(): ShortcutMap {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<ShortcutMap>;
    return { ...DEFAULT_SHORTCUTS, ...saved };
  } catch {
    return { ...DEFAULT_SHORTCUTS };
  }
}

export function saveShortcuts(map: ShortcutMap) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage full or blocked: the custom bindings just won't survive reload.
  }
}

export function resetShortcuts(): ShortcutMap {
  saveShortcuts(DEFAULT_SHORTCUTS);
  return { ...DEFAULT_SHORTCUTS };
}

// Sets `id`'s binding to `binding`, clearing it from any other action that
// had the exact same combo (a keybind can only do one thing at a time) — the
// caller gets back which action (if any) was displaced, to tell the user.
export function setBinding(map: ShortcutMap, id: ActionId, binding: KeyBinding | null): { next: ShortcutMap; displaced: ActionId | null } {
  let displaced: ActionId | null = null;
  const next = { ...map };
  if (binding) {
    for (const key of Object.keys(next) as ActionId[]) {
      if (key !== id && sameBinding(next[key], binding)) {
        next[key] = null;
        displaced = key;
      }
    }
  }
  next[id] = binding;
  return { next, displaced };
}

export function keyBindingFromEvent(e: KeyboardEvent): KeyBinding | null {
  // Modifier keys pressed alone aren't a usable binding on their own.
  if (["Control", "Shift", "Alt", "Meta"].includes(e.key)) return null;
  return { key: e.key === " " ? " " : e.key.toLowerCase(), ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey, alt: e.altKey };
}

export function matches(e: KeyboardEvent, binding: KeyBinding | null): boolean {
  if (!binding) return false;
  const key = e.key === " " ? " " : e.key.toLowerCase();
  return key === binding.key && (e.ctrlKey || e.metaKey) === !!binding.ctrl && e.shiftKey === !!binding.shift && e.altKey === !!binding.alt;
}

// First action in the map whose binding matches the event, or null.
export function findAction(e: KeyboardEvent, map: ShortcutMap): ActionId | null {
  for (const id of Object.keys(map) as ActionId[]) {
    if (matches(e, map[id])) return id;
  }
  return null;
}

const KEY_LABELS: Record<string, string> = { " ": "Space", delete: "Delete", backspace: "Backspace", escape: "Esc", enter: "Enter" };

export function describeBinding(binding: KeyBinding | null): string {
  if (!binding) return "— chưa gán —";
  const parts: string[] = [];
  if (binding.ctrl) parts.push("Ctrl");
  if (binding.shift) parts.push("Shift");
  if (binding.alt) parts.push("Alt");
  const keyLabel = KEY_LABELS[binding.key] ?? (binding.key.length === 1 ? binding.key.toUpperCase() : binding.key);
  parts.push(keyLabel);
  return parts.join("+");
}
