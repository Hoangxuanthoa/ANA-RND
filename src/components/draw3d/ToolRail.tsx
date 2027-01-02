"use client";

// Left icon rail for "Vẽ 3D" — SketchUp style: icons only (hover shows a
// tooltip with name + shortcut + a short description), grouped and colour-
// coded the way SketchUp's own toolbar is (anh Henry's reference screenshot):
// picking tools plain, draw tools blue, modify/transform tools red, a
// divider between groups. Which tools show is user-configurable (see
// ToolVisibilitySettings.tsx).
import { useState } from "react";
import {
  Box,
  Circle,
  CircleDot,
  Copy,
  Eraser,
  Hexagon,
  Maximize2,
  Move,
  MousePointer2,
  Pencil,
  RectangleHorizontal,
  RotateCw,
  RulerDimensionLine,
  Spline,
  Star,
  Waypoints,
} from "lucide-react";
import type { Tool } from "@/lib/draw3d/engine";
import { describeBinding, type ActionId, type ShortcutMap } from "@/lib/draw3d/shortcuts";
import type { ToolVisibility } from "@/lib/draw3d/toolVisibility";

type Group = "pick" | "draw" | "modify" | "measure";

const GROUP_COLOR: Record<Group, string> = {
  pick: "",
  draw: "text-blue-600",
  modify: "text-red-600",
  measure: "",
};

export const TOOL_ITEMS: { key: Tool; label: string; action: ActionId; hint: string; Icon: typeof Circle; group: Group }[] = [
  { key: "select", label: "Chọn", action: "tool:select", hint: "Chọn một hoặc nhiều khối để xem/sửa.", Icon: MousePointer2, group: "pick" },
  { key: "eraser", label: "Tẩy", action: "tool:eraser", hint: "Bấm vào một khối để xoá ngay, không cần chọn trước.", Icon: Eraser, group: "pick" },
  { key: "rect", label: "Chữ nhật", action: "tool:rect", hint: "Vẽ hình chữ nhật/vuông trên sàn hoặc trên một mặt.", Icon: RectangleHorizontal, group: "draw" },
  { key: "circle", label: "Tròn", action: "tool:circle", hint: "Vẽ hình tròn — bấm tâm, gõ bán kính.", Icon: CircleDot, group: "draw" },
  { key: "polygon", label: "Đa giác", action: "tool:polygon", hint: "Vẽ đa giác đều — gõ “số cạnh,bán kính”.", Icon: Hexagon, group: "draw" },
  { key: "star", label: "Ngôi sao", action: "tool:star", hint: "Vẽ ngôi sao — gõ “số cánh,bán kính”.", Icon: Star, group: "draw" },
  { key: "line", label: "Đường viền", action: "tool:line", hint: "Vẽ đường viền nhiều điểm (các đoạn thẳng) rồi khép lại.", Icon: Pencil, group: "draw" },
  { key: "arc", label: "Cung tròn", action: "tool:arc", hint: "Vẽ đường viền bằng các đoạn cung (bấm điểm cuối, rồi bấm điểm cong qua) rồi khép lại.", Icon: Spline, group: "draw" },
  { key: "push", label: "Đẩy / kéo", action: "tool:push", hint: "Bấm vào một mặt rồi kéo thành khối, hoặc đẩy/kéo lại.", Icon: Box, group: "draw" },
  { key: "move", label: "Di chuyển", action: "tool:move", hint: "Di chuyển (giữ Ctrl để sao chép).", Icon: Move, group: "modify" },
  { key: "rotate", label: "Xoay (tự do)", action: "tool:rotate", hint: "Bấm tâm xoay, kéo để chỉnh góc, hoặc gõ số độ.", Icon: RotateCw, group: "modify" },
  {
    key: "scale",
    label: "Phóng to / thu nhỏ",
    action: "tool:scale",
    hint: "Bấm vào khối rồi kéo ra/vào quanh tâm của nó, hoặc gõ hệ số.",
    Icon: Maximize2,
    group: "modify",
  },
  {
    key: "offset",
    label: "Offset",
    action: "tool:offset",
    hint: "Tạo một biên cách đều outline hiện có (âm = thu vào trong).",
    Icon: Copy,
    group: "modify",
  },
  {
    key: "followme",
    label: "Follow Me",
    action: "tool:followme",
    hint: "Chọn đường dẫn (1 hình phẳng khép kín) bằng Chọn trước, rồi bấm công cụ này và bấm vào biên dạng cần quét.",
    Icon: Waypoints,
    group: "modify",
  },
  { key: "tape", label: "Thước đo", action: "tool:tape", hint: "Đo khoảng cách giữa 2 điểm.", Icon: RulerDimensionLine, group: "measure" },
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
        title={item.label}
        aria-label={item.label}
        onMouseDown={(e) => e.preventDefault()}
        onClick={onClick}
        className={`flex h-10 w-10 items-center justify-center rounded-lg border ${
          active ? "border-accent bg-accent-soft text-accent-soft-text" : `border-transparent hover:bg-bg ${GROUP_COLOR[item.group] || "text-text"}`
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
  const items = TOOL_ITEMS.filter((item) => visibility[item.key]);
  return (
    <div className="flex w-[52px] flex-shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-2">
      {items.map((item, i) => (
        <div key={item.key} className="flex flex-col items-center gap-1">
          {i > 0 && items[i - 1].group !== item.group && <span className="my-0.5 h-px w-7 bg-line" />}
          <RailButton item={item} active={tool === item.key} shortcut={describeBinding(shortcuts[item.action])} onClick={() => onSelect(item.key)} />
        </div>
      ))}
    </div>
  );
}
