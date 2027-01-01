// Show/hide per tool in the left tool rail — a personal preference kept in
// localStorage, same pattern as shortcuts.ts.
import type { Tool } from "./engine";

export type ToolVisibility = Record<Tool, boolean>;

export const DEFAULT_TOOL_VISIBILITY: ToolVisibility = {
  select: true,
  eraser: true,
  rect: true,
  circle: true,
  polygon: true,
  star: true,
  line: true,
  push: true,
  move: true,
  rotate: true,
  scale: true,
  offset: true,
  tape: true,
  followme: false, // not implemented yet — hidden until it actually does something
};

const STORAGE_KEY = "ana-ve3d-tool-visibility-v1";

// Merges with defaults so a tool added later (new Lát cắt) always shows up
// for people with an older saved map, instead of silently staying hidden.
export function loadToolVisibility(): ToolVisibility {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as Partial<ToolVisibility>;
    return { ...DEFAULT_TOOL_VISIBILITY, ...saved };
  } catch {
    return { ...DEFAULT_TOOL_VISIBILITY };
  }
}

export function saveToolVisibility(map: ToolVisibility) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Storage full or blocked: the custom visibility just won't survive reload.
  }
}
