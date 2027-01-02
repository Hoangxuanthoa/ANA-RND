// Language switcher for the "Vẽ 3D" page — Tiếng Việt / English. Vietnamese
// is still the single source of truth for every string (written inline at
// each call site); `tr` just picks which of the two to show. Persisted the
// same way as the rest of this feature's per-machine settings (see
// shortcuts.ts's loadShortcuts/saveShortcuts) — a personal preference on
// this browser, not something that needs to sync anywhere.
export type Lang = "vi" | "en";

const KEY = "ve3d-lang";

export function loadLang(): Lang {
  if (typeof window === "undefined") return "vi";
  return window.localStorage.getItem(KEY) === "en" ? "en" : "vi";
}

export function saveLang(lang: Lang) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(KEY, lang);
}

export function tr(lang: Lang, vi: string, en: string): string {
  return lang === "en" ? en : vi;
}
