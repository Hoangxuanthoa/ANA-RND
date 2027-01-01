"use client";

// Remap-shortcuts panel for "Vẽ 3D" — SketchUp calls this Window → Preferences
// → Shortcuts. Every change is applied (and persisted) immediately via
// onApply, so there's no separate "unsaved" state to manage here.
import { useEffect, useState } from "react";
import {
  ACTION_GROUPS,
  ACTION_LABELS,
  DEFAULT_SHORTCUTS,
  describeBinding,
  keyBindingFromEvent,
  setBinding,
  type ActionId,
  type ShortcutMap,
} from "@/lib/draw3d/shortcuts";

export function ShortcutSettings({
  shortcuts,
  onApply,
  onClose,
}: {
  shortcuts: ShortcutMap;
  onApply: (map: ShortcutMap) => void;
  onClose: () => void;
}) {
  const [listening, setListening] = useState<ActionId | null>(null);
  const [note, setNote] = useState("");

  useEffect(() => {
    if (!listening) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      if (e.key === "Escape") {
        setListening(null);
        return;
      }
      const binding = keyBindingFromEvent(e);
      if (!binding) return; // a bare modifier key — keep listening
      const { next, displaced } = setBinding(shortcuts, listening, binding);
      setNote(displaced ? `Đã gỡ phím khỏi “${ACTION_LABELS[displaced]}” (trùng phím).` : "");
      onApply(next);
      setListening(null);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listening]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div
        className="flex max-h-[80vh] w-[420px] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="text-[14px] font-bold text-text">Phím tắt</span>
          <button type="button" onClick={onClose} className="text-[13px] font-semibold text-text-muted hover:text-text">
            Đóng
          </button>
        </div>
        {note && <p className="border-b border-line bg-accent-soft px-4 py-2 text-[12px] font-semibold text-accent-soft-text">{note}</p>}
        <div className="flex-1 overflow-y-auto px-4 py-3">
          {ACTION_GROUPS.map((group) => (
            <div key={group.title} className="mb-4">
              <p className="mb-1.5 text-[11px] font-bold tracking-wide text-text-muted uppercase">{group.title}</p>
              <div className="flex flex-col gap-1">
                {group.actions.map((id) => (
                  <div key={id} className="flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 hover:bg-bg">
                    <span className="text-[12.5px] text-text">{ACTION_LABELS[id]}</span>
                    <button
                      type="button"
                      onClick={() => setListening(id)}
                      className={`h-7 min-w-[92px] rounded-md border px-2 text-[12px] font-semibold ${
                        listening === id ? "border-accent bg-accent-soft text-accent-soft-text" : "border-line bg-bg text-text"
                      }`}
                    >
                      {listening === id ? "Bấm phím…" : describeBinding(shortcuts[id])}
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="border-t border-line px-4 py-3">
          <button
            type="button"
            onClick={() => {
              onApply({ ...DEFAULT_SHORTCUTS });
              setNote("");
            }}
            className="h-8 rounded-lg border border-line bg-bg px-3 text-[12.5px] font-semibold text-text hover:bg-surface"
          >
            Đặt lại mặc định
          </button>
        </div>
      </div>
    </div>
  );
}
