"use client";

// Left icon rail for "Vẽ 3D" — SketchUp/CAD-style: icons only, a tooltip on
// hover gives the name + shortcut + a short description. Which tools show
// here is user-configurable (see ToolVisibilitySettings.tsx).
import { useState } from "react";
import { Box, Circle, Hexagon, Layers, Maximize2, Move, MousePointer2, PenTool, RectangleHorizontal, RotateCw, Ruler, Spline, Star } from "lucide-react";
import type { Tool } from "@/lib/draw3d/engine";
import { describeBinding, type ActionId, type ShortcutMap } from "@/lib/draw3d/shortcuts";
import type { ToolVisibility } from "@/lib/draw3d/toolVisibility";

export const TOOL_ITEMS: { key: Tool; label: string; action: ActionId; hint: string; Icon: typeof Circle }[] = [
  { key: "select", label: "Chọn", action: "tool:select", hint: "Chọn một hoặc nhiều khối để xem/sửa.", Icon: MousePointer2 },
  { key: "rect", label: "Chữ nhật", action: "tool:rect", hint: "Vẽ hình chữ nhật/vuông trên sàn hoặc trên một mặt.", Icon: RectangleHorizontal },
  { key: "circle", label: "Tròn", action: "tool:circle", hint: "Vẽ hình tròn — bấm tâm, gõ bán kính.", Icon: Circle },
  { key: "polygon", label: "Đa giác", action: "tool:polygon", hint: "Vẽ đa giác đều — gõ “số cạnh,bán kính”.", Icon: Hexagon },
  { key: "star", label: "Ngôi sao", action: "tool:star", hint: "Vẽ ngôi sao — gõ “số cánh,bán kính”.", Icon: Star },
  { key: "line", label: "Đường viền", action: "tool:line", hint: "Vẽ đường viền nhiều điểm (thẳng hoặc cung) rồi khép lại.", Icon: PenTool },
  { key: "push", label: "Đẩy / kéo", action: "tool:push", hint: "Bấm vào một mặt rồi kéo thành khối, hoặc đẩy/kéo lại.", Icon: Box },
  { key: "move", label: "Di chuyển", action: "tool:move", hint: "Di chuyển (giữ Ctrl để sao chép).", Icon: Move },
  { key: "rotate", label: "Xoay (tự do)", action: "tool:rotate", hint: "Bấm tâm xoay, kéo để chỉnh góc, hoặc gõ số độ.", Icon: RotateCw },
  { key: "scale", label: "Phóng to / thu nhỏ", action: "tool:scale", hint: "Bấm vào khối rồi kéo ra/vào quanh tâm của nó, hoặc gõ hệ số.", Icon: Maximize2 },
  { key: "offset", label: "Offset", action: "tool:offset", hint: "Tạo một biên cách đều outline hiện có (âm = thu vào trong).", Icon: Layers },
  { key: "tape", label: "Thước đo", action: "tool:tape", hint: "Đo khoảng cách giữa 2 điểm.", Icon: Ruler },
  { key: "followme", label: "Follow Me", action: "tool:followme", hint: "Đang phát triển — chưa dùng được.", Icon: Spline },
];

function RailButton({
  item,
  active,
  shortcut,
  onClick,
}: {
  item: (typeof TOOL_ITEMS)[number];
  active: boolean;
  shortcut: string;
  onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  const Icon = item.Icon;
  return (
    <div className="relative" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        type="button"
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={`flex h-10 w-10 items-center justify-center rounded-lg border ${
          active ? "border-accent bg-accent-soft text-accent-soft-text" : "border-transparent text-text hover:bg-bg"
        }`}
      >
        <Icon size={19} strokeWidth={1.75} />
      </button>
      {hover && (
        <div className="pointer-events-none absolute top-0 left-full z-20 ml-2 w-56 rounded-lg border border-line bg-surface p-2.5 text-[12px] shadow-lg">
          <p className="font-bold text-text">
            {item.label} <span className="font-medium text-text-faint">{shortcut}</span>
          </p>
          <p className="mt-0.5 leading-5 text-text-muted">{item.hint}</p>
        </div>
      )}
    </div>
  );
}

export function ToolRail({
  tool,
  shortcuts,
  visibility,
  onSelect,
}: {
  tool: Tool;
  shortcuts: ShortcutMap;
  visibility: ToolVisibility;
  onSelect: (tool: Tool) => void;
}) {
  return (
    <div className="flex w-[52px] flex-shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-2">
      {TOOL_ITEMS.filter((item) => visibility[item.key]).map((item) => (
        <RailButton
          key={item.key}
          item={item}
          active={tool === item.key}
          shortcut={describeBinding(shortcuts[item.action])}
          onClick={() => onSelect(item.key)}
        />
      ))}
    </div>
  );
}
