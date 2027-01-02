"use client";

// Show/hide per tool in the left rail. "Chọn" can't be hidden — with no way
// to select anything, the rest of the app (side panel, Array, Move...)
// would have no way to pick a target.
import { TOOL_ITEMS } from "./ToolRail";
import type { ToolVisibility } from "@/lib/draw3d/toolVisibility";
import { tr, type Lang } from "@/lib/draw3d/i18n";

export function ToolVisibilitySettings({
  visibility,
  lang,
  onApply,
  onClose,
}: {
  visibility: ToolVisibility;
  lang: Lang;
  onApply: (map: ToolVisibility) => void;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" onClick={onClose}>
      <div className="flex max-h-[80vh] w-[360px] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <span className="text-[14px] font-bold text-text">{tr(lang, "Hiện / ẩn công cụ", "Show / hide tools")}</span>
          <button type="button" onClick={onClose} className="text-[13px] font-semibold text-text-muted hover:text-text">
            {tr(lang, "Đóng", "Close")}
          </button>
        </div>
        <div className="flex-1 overflow-y-auto px-4 py-3">
          <div className="flex flex-col gap-1">
            {TOOL_ITEMS.map((item) => {
              const locked = item.key === "select";
              return (
                <label key={item.key} className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 ${locked ? "opacity-50" : "hover:bg-bg"}`}>
                  <span className="text-[12.5px] text-text">{item.label[lang]}</span>
                  <input
                    type="checkbox"
                    checked={locked ? true : visibility[item.key]}
                    disabled={locked}
                    onChange={(e) => onApply({ ...visibility, [item.key]: e.target.checked })}
                    className="h-4 w-4 accent-accent"
                  />
                </label>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
