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
import type { Bilingual } from "@/lib/draw3d/shortcuts";
import { describeBinding, type ActionId, type ShortcutMap } from "@/lib/draw3d/shortcuts";
import type { ToolVisibility } from "@/lib/draw3d/toolVisibility";
import type { Lang } from "@/lib/draw3d/i18n";

type Group = "pick" | "draw" | "modify" | "measure";

const GROUP_COLOR: Record<Group, string> = {
  pick: "",
  draw: "text-blue-600",
  modify: "text-red-600",
  measure: "",
};

export const TOOL_ITEMS: { key: Tool; label: Bilingual; action: ActionId; hint: Bilingual; Icon: typeof Circle; group: Group }[] = [
  { key: "select", label: { vi: "Chọn", en: "Select" }, action: "tool:select", hint: { vi: "Chọn một hoặc nhiều khối để xem/sửa.", en: "Select one or more blocks to view/edit." }, Icon: MousePointer2, group: "pick" },
  {
    key: "eraser",
    label: { vi: "Tẩy", en: "Eraser" },
    action: "tool:eraser",
    hint: { vi: "Bấm vào một khối để xoá ngay, không cần chọn trước.", en: "Click a block to erase it right away, no need to select first." },
    Icon: Eraser,
    group: "pick",
  },
  {
    key: "rect",
    label: { vi: "Chữ nhật", en: "Rectangle" },
    action: "tool:rect",
    hint: { vi: "Vẽ hình chữ nhật/vuông trên sàn hoặc trên một mặt.", en: "Draw a rectangle/square on the ground or on a face." },
    Icon: RectangleHorizontal,
    group: "draw",
  },
  {
    key: "circle",
    label: { vi: "Tròn", en: "Circle" },
    action: "tool:circle",
    hint: { vi: "Vẽ hình tròn — bấm tâm, gõ bán kính.", en: "Draw a circle — click the centre, type the radius." },
    Icon: CircleDot,
    group: "draw",
  },
  {
    key: "polygon",
    label: { vi: "Đa giác", en: "Polygon" },
    action: "tool:polygon",
    hint: { vi: "Vẽ đa giác đều — gõ “số cạnh,bán kính”.", en: "Draw a regular polygon — type “sides,radius”." },
    Icon: Hexagon,
    group: "draw",
  },
  {
    key: "star",
    label: { vi: "Ngôi sao", en: "Star" },
    action: "tool:star",
    hint: { vi: "Vẽ ngôi sao — gõ “số cánh,bán kính”.", en: "Draw a star — type “points,radius”." },
    Icon: Star,
    group: "draw",
  },
  {
    key: "line",
    label: { vi: "Đường viền", en: "Line" },
    action: "tool:line",
    hint: { vi: "Vẽ đường viền nhiều điểm (các đoạn thẳng) rồi khép lại.", en: "Draw a multi-point outline (straight segments), then close it." },
    Icon: Pencil,
    group: "draw",
  },
  {
    key: "arc",
    label: { vi: "Cung tròn", en: "Arc" },
    action: "tool:arc",
    hint: {
      vi: "Vẽ đường viền bằng các đoạn cung (bấm điểm cuối, rồi bấm điểm cong qua) rồi khép lại.",
      en: "Draw an outline with arc segments (click the end point, then click the bulge point), then close it.",
    },
    Icon: Spline,
    group: "draw",
  },
  {
    key: "push",
    label: { vi: "Đẩy / kéo", en: "Push/Pull" },
    action: "tool:push",
    hint: { vi: "Bấm vào một mặt rồi kéo thành khối, hoặc đẩy/kéo lại.", en: "Click a face then drag to extrude it into a block, or push/pull it again." },
    Icon: Box,
    group: "draw",
  },
  {
    key: "move",
    label: { vi: "Di chuyển", en: "Move" },
    action: "tool:move",
    hint: { vi: "Di chuyển (giữ Ctrl để sao chép).", en: "Move (hold Ctrl to copy)." },
    Icon: Move,
    group: "modify",
  },
  {
    key: "rotate",
    label: { vi: "Xoay (tự do)", en: "Rotate (free)" },
    action: "tool:rotate",
    hint: { vi: "Bấm tâm xoay, kéo để chỉnh góc, hoặc gõ số độ.", en: "Click the rotation centre, drag to adjust the angle, or type the degrees." },
    Icon: RotateCw,
    group: "modify",
  },
  {
    key: "scale",
    label: { vi: "Phóng to / thu nhỏ", en: "Scale" },
    action: "tool:scale",
    hint: { vi: "Bấm vào khối rồi kéo ra/vào quanh tâm của nó, hoặc gõ hệ số.", en: "Click a block then drag out/in around its centre, or type a factor." },
    Icon: Maximize2,
    group: "modify",
  },
  {
    key: "offset",
    label: { vi: "Offset", en: "Offset" },
    action: "tool:offset",
    hint: { vi: "Tạo một biên cách đều outline hiện có (âm = thu vào trong).", en: "Create a border at an equal distance from the current outline (negative = shrink inward)." },
    Icon: Copy,
    group: "modify",
  },
  {
    key: "followme",
    label: { vi: "Follow Me", en: "Follow Me" },
    action: "tool:followme",
    hint: {
      vi: "Chọn đường dẫn (1 hình phẳng khép kín) bằng Chọn trước, rồi bấm công cụ này và bấm vào biên dạng cần quét.",
      en: "First select a path (1 closed flat shape) with Select, then click this tool and click the profile to sweep.",
    },
    Icon: Waypoints,
    group: "modify",
  },
  {
    key: "tape",
    label: { vi: "Thước đo", en: "Tape Measure" },
    action: "tool:tape",
    hint: { vi: "Đo khoảng cách giữa 2 điểm.", en: "Measure the distance between 2 points." },
    Icon: RulerDimensionLine,
    group: "measure",
  },
];

function RailButton({
  item,
  lang,
  active,
  shortcut,
  onClick,
}: {
  item: (typeof TOOL_ITEMS)[number];
  lang: Lang;
  active: boolean;
  shortcut: string;
  onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  const Icon = item.Icon;
  const label = item.label[lang];
  return (
    <div className="relative" onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}>
      <button
        type="button"
        title={label}
        aria-label={label}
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
            {label} <span className="font-medium text-text-faint">{shortcut}</span>
          </p>
          <p className="mt-0.5 leading-5 text-text-muted">{item.hint[lang]}</p>
        </div>
      )}
    </div>
  );
}

export function ToolRail({
  tool,
  shortcuts,
  visibility,
  lang,
  onSelect,
}: {
  tool: Tool;
  shortcuts: ShortcutMap;
  visibility: ToolVisibility;
  lang: Lang;
  onSelect: (tool: Tool) => void;
}) {
  const items = TOOL_ITEMS.filter((item) => visibility[item.key]);
  return (
    <div className="flex w-[52px] flex-shrink-0 flex-col items-center gap-1 border-r border-line bg-surface py-2">
      {items.map((item, i) => (
        <div key={item.key} className="flex flex-col items-center gap-1">
          {i > 0 && items[i - 1].group !== item.group && <span className="my-0.5 h-px w-7 bg-line" />}
          <RailButton item={item} lang={lang} active={tool === item.key} shortcut={describeBinding(shortcuts[item.action], lang)} onClick={() => onSelect(item.key)} />
        </div>
      ))}
    </div>
  );
}
