"use client";

// "Vẽ 3D" — trial version of free drawing (draw a flat shape, pull it into a
// block). The drawing lives in this browser only; nothing goes to the server.
import { useEffect, useRef, useState } from "react";
import { TopNav } from "@/components/TopNav";
import { useRole } from "@/components/RoleProvider";
import { DrawEngine, type EngineState } from "@/lib/draw3d/engine";
import { boundsOf, outlineSize, type Solid, type Vec3 } from "@/lib/draw3d/model";
import { describeBinding } from "@/lib/draw3d/shortcuts";
import { tr, type Lang } from "@/lib/draw3d/i18n";
import { ShortcutSettings } from "@/components/draw3d/ShortcutSettings";
import { ToolRail } from "@/components/draw3d/ToolRail";
import { ToolVisibilitySettings } from "@/components/draw3d/ToolVisibilitySettings";
import { loadToolVisibility, saveToolVisibility, type ToolVisibility } from "@/lib/draw3d/toolVisibility";

const buttonClass = "h-9 rounded-lg border px-3 text-[12.5px] font-semibold whitespace-nowrap disabled:opacity-40";
const idleClass = "border-line bg-surface text-text hover:bg-bg";
const activeClass = "border-accent bg-accent-soft text-accent-soft-text";

// Keeps keyboard focus on the drawing, so shortcuts work right after a click.
const keepFocus = (e: React.MouseEvent) => e.preventDefault();

function ToolButton({ onClick, active, disabled, title, children }: { onClick: () => void; active?: boolean; disabled?: boolean; title?: string; children: React.ReactNode }) {
  return (
    <button type="button" title={title} disabled={disabled} onMouseDown={keepFocus} onClick={onClick} className={`${buttonClass} ${active ? activeClass : idleClass}`}>
      {children}
    </button>
  );
}

// Applies on Enter or when leaving the box.
function NumberBox({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  const shown = Math.round(value * 10) / 10;
  return (
    <label className="flex items-center justify-between gap-2 text-[12.5px] font-semibold text-text">
      {label}
      <input
        key={shown}
        type="number"
        step="any"
        defaultValue={shown}
        onBlur={(e) => {
          const next = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(next) && next !== shown) onCommit(next);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-8 w-28 rounded-lg border border-line px-2 text-right text-[13px] focus:border-accent focus:outline-none"
      />
    </label>
  );
}

const AXES = ["X", "Y", "Z"];
const worldAxis = (dir: Vec3) => dir.findIndex((x) => Math.abs(x) > 0.999);

// Sizes shown along the world axes when the block sits square to them.
function SizeFields({ solid, engine, lang }: { solid: Solid; engine: DrawEngine; lang: Lang }) {
  const [width, depth] = outlineSize(solid);
  const set = (w: number, d: number, h: number) => engine.setSize(solid.id, w, d, h);

  if (solid.kind === "sweep") {
    return (
      <p className="text-[12.5px] text-text-muted">
        {tr(
          lang,
          "Khối quét theo đường dẫn (Follow Me) — dùng Di chuyển / Xoay / Xoá, không chỉnh kích thước trực tiếp ở đây.",
          "A block swept along a path (Follow Me) — use Move / Rotate / Delete, its size isn't edited directly here.",
        )}
      </p>
    );
  }
  if (solid.open) {
    return (
      <p className="text-[12.5px] text-text-muted">
        {tr(
          lang,
          "Đường viền hở (line/cung chưa khép kín) — không có mặt để đẩy/kéo hay offset, chỉ dùng Di chuyển / Xoay / Xoá.",
          "An open outline (an unclosed line/arc) — no face to push/pull or offset, only Move / Rotate / Delete apply.",
        )}
      </p>
    );
  }
  if (solid.freeform) {
    return (
      <p className="text-[12.5px] text-text-muted">
        {tr(
          lang,
          "Đã sửa riêng từng đỉnh qua Lưới — dùng Di chuyển / Xoay / Phóng to / Xoá cho cả khối, không có kích thước đơn để chỉnh ở đây nữa.",
          "Individually edited via the mesh — use Move / Rotate / Scale / Delete for the whole block, there's no single size to edit here anymore.",
        )}
      </p>
    );
  }
  if (solid.circle) {
    return (
      <>
        <NumberBox label={tr(lang, "Đường kính", "Diameter")} value={solid.circle.r * 2} onCommit={(v) => set(v, v, solid.height)} />
        <NumberBox label={tr(lang, "Cao / dày", "Height / thickness")} value={solid.height} onCommit={(v) => set(width, depth, v)} />
        <NumberBox label={tr(lang, "Số đoạn", "Segments")} value={solid.circle.segments ?? 64} onCommit={(v) => engine.setSolidSides(solid.id, v)} />
      </>
    );
  }
  if (solid.regular) {
    return (
      <>
        <NumberBox label={tr(lang, "Đường kính", "Diameter")} value={solid.regular.r * 2} onCommit={(v) => set(v, v, solid.height)} />
        <NumberBox label={tr(lang, "Cao / dày", "Height / thickness")} value={solid.height} onCommit={(v) => set(width, depth, v)} />
        <NumberBox
          label={solid.regular.star ? tr(lang, "Số cánh", "Points") : tr(lang, "Số cạnh", "Sides")}
          value={solid.regular.sides}
          onCommit={(v) => engine.setSolidSides(solid.id, v)}
        />
      </>
    );
  }
  const axes = [worldAxis(solid.u), worldAxis(solid.v), worldAxis(solid.n)];
  const fields = [
    { axis: axes[0], value: width, apply: (v: number) => set(v, depth, solid.height) },
    { axis: axes[1], value: depth, apply: (v: number) => set(width, v, solid.height) },
    { axis: axes[2], value: solid.height, apply: (v: number) => set(width, depth, v) },
  ];
  const aligned = axes.every((a) => a >= 0);
  const ordered = aligned ? [...fields].sort((a, b) => a.axis - b.axis) : fields;
  const sideLabels = lang === "en" ? ["Side 1", "Side 2", "Thickness"] : ["Cạnh 1", "Cạnh 2", "Dày"];
  return (
    <>
      {ordered.map((f, i) => (
        <NumberBox key={i} label={aligned ? `${tr(lang, "Theo trục", "Along axis")} ${AXES[f.axis]}` : sideLabels[i]} value={f.value} onCommit={f.apply} />
      ))}
    </>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-2 border-b border-line p-3.5">
      <span className="text-[11px] font-bold tracking-wide text-text-muted uppercase">{title}</span>
      {children}
    </div>
  );
}

// Flip (reflects in place) or Mirror (reflects a copy) the current
// selection across a plane through its own centre, perpendicular to a
// world axis.
function MirrorSection({ engine, lang }: { engine: DrawEngine; lang: Lang }) {
  const [mode, setMode] = useState<"flip" | "mirror">("flip");
  const [axis, setAxis] = useState<0 | 1 | 2>(0);

  return (
    <Section title={tr(lang, "Lật / Đối xứng", "Flip / Mirror")}>
      <div className="grid grid-cols-2 gap-1.5">
        <ToolButton active={mode === "flip"} onClick={() => setMode("flip")}>
          {tr(lang, "Lật (tại chỗ)", "Flip (in place)")}
        </ToolButton>
        <ToolButton active={mode === "mirror"} onClick={() => setMode("mirror")}>
          {tr(lang, "Đối xứng (tạo bản sao)", "Mirror (makes a copy)")}
        </ToolButton>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map((name, i) => (
          <ToolButton key={name} active={axis === i} onClick={() => setAxis(i as 0 | 1 | 2)}>
            {tr(lang, "Trục", "Axis")} {name}
          </ToolButton>
        ))}
      </div>
      <ToolButton onClick={() => (mode === "flip" ? engine.flipSelected(axis) : engine.mirrorSelected(axis))}>
        {mode === "flip" ? tr(lang, "Lật", "Flip") : tr(lang, "Tạo bản đối xứng", "Create mirrored copy")}
      </ToolButton>
    </Section>
  );
}

// Linear or radial array of the current selection — a small local form, not
// engine state, since nothing is applied until "Tạo mảng" is pressed.
function ArraySection({ engine, lang }: { engine: DrawEngine; lang: Lang }) {
  const [mode, setMode] = useState<"linear" | "radial">("linear");
  const [axis, setAxis] = useState<0 | 1 | 2>(0);
  const [spacing, setSpacing] = useState(100);
  const [angle, setAngle] = useState(360);
  const [count, setCount] = useState(6);

  return (
    <Section title={tr(lang, "Sao chép mảng (Array)", "Array copy")}>
      <div className="grid grid-cols-2 gap-1.5">
        <ToolButton active={mode === "linear"} onClick={() => setMode("linear")}>
          {tr(lang, "Thẳng hàng", "Linear")}
        </ToolButton>
        <ToolButton active={mode === "radial"} onClick={() => setMode("radial")}>
          {tr(lang, "Vòng tròn", "Radial")}
        </ToolButton>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map((name, i) => (
          <ToolButton key={name} active={axis === i} onClick={() => setAxis(i as 0 | 1 | 2)}>
            {tr(lang, "Trục", "Axis")} {name}
          </ToolButton>
        ))}
      </div>
      {mode === "linear" ? (
        <NumberBox label={tr(lang, "Khoảng cách (mm)", "Spacing (mm)")} value={spacing} onCommit={setSpacing} />
      ) : (
        <NumberBox label={tr(lang, "Tổng góc (độ)", "Total angle (°)")} value={angle} onCommit={setAngle} />
      )}
      <NumberBox label={tr(lang, "Số lượng", "Count")} value={count} onCommit={(v) => setCount(Math.max(2, Math.round(v)))} />
      <ToolButton onClick={() => (mode === "linear" ? engine.arrayLinear(axis, spacing, count) : engine.arrayRadial(axis, angle, count))}>
        {tr(lang, "Tạo mảng", "Create array")}
      </ToolButton>
    </Section>
  );
}

// Shown whenever a Group/Component is open for editing in place (double-
// click on it, or "Sửa nhóm/Component" in the right-click menu) — persists
// across the panel's other sections/state, since it's independent of
// whatever is selected INSIDE the group right now.
function ActiveGroupBanner({ state, engine, lang }: { state: EngineState; engine: DrawEngine; lang: Lang }) {
  if (!state.activeGroupName) return null;
  return (
    <div className="flex items-center justify-between gap-2 border-b border-line bg-accent-soft px-3.5 py-2">
      <span className="text-[12.5px] font-semibold text-accent-soft-text">
        {tr(lang, "Đang sửa", "Editing")}: {state.activeGroupKind === "component" ? "Component" : tr(lang, "Nhóm", "Group")} “{state.activeGroupName}”
      </span>
      <button
        type="button"
        onClick={() => engine.exitActiveGroup()}
        className="h-7 flex-shrink-0 rounded-md border border-line bg-surface px-2.5 text-[12px] font-semibold text-text hover:bg-bg"
      >
        {tr(lang, "Thoát", "Exit")}
      </button>
    </div>
  );
}

function SidePanel({ state, engine, lang }: { state: EngineState; engine: DrawEngine; lang: Lang }) {
  const chosen = state.solids.filter((s) => state.selection.includes(s.id));
  const box = boundsOf(chosen);
  const single = chosen.length === 1 ? chosen[0] : null;

  if (!box) {
    return (
      <>
        <ActiveGroupBanner state={state} engine={engine} lang={lang} />
        <Section title={tr(lang, "Bản vẽ", "Drawing")}>
          <p className="text-[12.5px] text-text-muted">
            {tr(lang, `${state.solids.length} khối. Bấm vào một khối để xem và sửa kích thước.`, `${state.solids.length} blocks. Click a block to view and edit its size.`)}
          </p>
        </Section>
        <Section title={tr(lang, "Cách vẽ", "How to draw")}>
          <ol className="list-decimal pl-4 text-[12.5px] leading-6 text-text-muted">
            <li>{tr(lang, "Vẽ hình phẳng: chữ nhật, tròn hoặc đường viền.", "Draw a flat shape: rectangle, circle, or outline.")}</li>
            <li>{tr(lang, "Bấm “Đẩy / kéo” vào mặt để kéo thành khối.", "Click “Push/Pull” on a face to extrude it into a block.")}</li>
            <li>{tr(lang, "Gõ số rồi Enter để ra đúng kích thước.", "Type a number then Enter for an exact size.")}</li>
          </ol>
        </Section>
        <Section title={tr(lang, "Phím và chuột", "Keys and mouse")}>
          <ul className="text-[12px] leading-6 text-text-muted">
            <li>{tr(lang, "Chuột phải (hoặc giữa): xoay hình", "Right (or middle) mouse: orbit")}</li>
            <li>{tr(lang, "Shift + chuột phải: kéo trượt", "Shift + right mouse: pan")}</li>
            <li>{tr(lang, "Lăn chuột: phóng to / thu nhỏ", "Mouse wheel: zoom in / out")}</li>
            <li>{tr(lang, "Ctrl+Z / Ctrl+Y: hoàn tác / làm lại", "Ctrl+Z / Ctrl+Y: undo / redo")}</li>
            <li>{tr(lang, "Delete: xoá · Q: xoay 90°", "Delete: erase · Q: rotate 90°")}</li>
            <li>{tr(lang, "Shift+Z: nhìn lại toàn bộ", "Shift+Z: zoom to fit everything")}</li>
          </ul>
        </Section>
      </>
    );
  }

  const [x, y, z] = box.min;
  const groupLabel = state.groupName ? `${state.groupKind === "component" ? "Component" : tr(lang, "Nhóm", "Group")}: ${state.groupName}` : null;
  return (
    <>
      <ActiveGroupBanner state={state} engine={engine} lang={lang} />
      <Section title={groupLabel ?? (single ? tr(lang, "Đang chọn", "Selected") : tr(lang, `Đang chọn ${chosen.length} khối`, `${chosen.length} blocks selected`))}>
        {single && (
          <>
            <input
              key={`${single.id}:${single.name}`}
              defaultValue={single.name}
              onBlur={(e) => e.target.value.trim() && e.target.value !== single.name && engine.rename(single.id, e.target.value.trim())}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="h-9 rounded-lg border border-line px-3 text-[13px] font-semibold focus:border-accent focus:outline-none"
            />
            <SizeFields solid={single} engine={engine} lang={lang} />
          </>
        )}
        {!single && (
          <p className="text-[12.5px] text-text-muted">
            {state.groupName ? tr(lang, `${chosen.length} khối — `, `${chosen.length} blocks — `) : tr(lang, "Cả cụm: ", "Whole group: ")}
            {box.max.map((v, i) => Math.round((v - box.min[i]) * 10) / 10).join(" × ")} mm (X × Y × Z)
          </p>
        )}
      </Section>
      <Section title={tr(lang, "Vị trí (mm)", "Position (mm)")}>
        <NumberBox label="X" value={x} onCommit={(v) => engine.setPosition([v, y, z])} />
        <NumberBox label="Y" value={y} onCommit={(v) => engine.setPosition([x, v, z])} />
        <NumberBox label={tr(lang, "Z (cách sàn)", "Z (above ground)")} value={z} onCommit={(v) => engine.setPosition([x, y, v])} />
      </Section>
      <Section title={tr(lang, "Thao tác", "Actions")}>
        <div className="grid grid-cols-3 gap-1.5">
          <ToolButton title={tr(lang, "Xoay 90° quanh trục đứng (Q)", "Rotate 90° around the vertical axis (Q)")} onClick={() => engine.rotateSelected(2)}>
            {tr(lang, "Xoay Z", "Rotate Z")}
          </ToolButton>
          <ToolButton title={tr(lang, "Lật 90° quanh trục X", "Rotate 90° around the X axis")} onClick={() => engine.rotateSelected(0)}>
            {tr(lang, "Xoay X", "Rotate X")}
          </ToolButton>
          <ToolButton title={tr(lang, "Lật 90° quanh trục Y", "Rotate 90° around the Y axis")} onClick={() => engine.rotateSelected(1)}>
            {tr(lang, "Xoay Y", "Rotate Y")}
          </ToolButton>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <ToolButton onClick={() => engine.duplicateSelected()}>{tr(lang, "Nhân bản", "Duplicate")}</ToolButton>
          <ToolButton onClick={() => engine.removeSelected()}>{tr(lang, "Xoá", "Delete")}</ToolButton>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <ToolButton
            title={tr(
              lang,
              "Gộp phần đang chọn thành 1 Nhóm — sao chép thì bản sao độc lập, sửa bản này không ảnh hưởng bản kia",
              "Bundle the selection into a Group — copying it makes an independent copy, editing one doesn't affect the other",
            )}
            disabled={!state.canGroup}
            onClick={() => engine.groupSelected()}
          >
            {tr(lang, "Tạo nhóm", "Create group")}
          </ToolButton>
          <ToolButton
            title={tr(
              lang,
              "Gộp phần đang chọn thành 1 Component — sao chép thì các bản vẫn dùng chung hình dạng, sửa bên trong 1 bản thì mọi bản cùng đổi theo",
              "Bundle the selection into a Component — copies still share the same shape, editing inside one changes every copy",
            )}
            disabled={!state.canGroup}
            onClick={() => engine.makeComponentSelected()}
          >
            {tr(lang, "Tạo Component", "Create Component")}
          </ToolButton>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <ToolButton
            title={tr(lang, "Vào bên trong để sửa từng mặt/khối — bấm ra ngoài hoặc Esc để thoát", "Enter to edit individual faces/blocks inside — click outside or Esc to exit")}
            disabled={!state.groupName}
            onClick={() => engine.enterActiveGroupSelected()}
          >
            {tr(lang, "Sửa bên trong", "Edit inside")}
          </ToolButton>
          <ToolButton
            title={tr(lang, "Tách nhóm — các khối trở lại chọn theo mặt/cạnh như trước", "Explode the group — its blocks go back to face/edge picking like before")}
            disabled={!state.canUngroup}
            onClick={() => engine.ungroupSelected()}
          >
            {tr(lang, "Tách nhóm", "Explode")}
          </ToolButton>
        </div>
        {state.groupKind === "component" && (
          <ToolButton
            title={tr(
              lang,
              "Tách Component này khỏi các bản dùng chung hình dạng — từ giờ sửa bản này không ảnh hưởng các bản khác nữa",
              "Detach this Component from the copies sharing its shape — from now on editing it won't affect the others",
            )}
            onClick={() => engine.makeUniqueSelected()}
          >
            {tr(lang, "Làm duy nhất (Make Unique)", "Make Unique")}
          </ToolButton>
        )}
        <ToolButton
          title={tr(
            lang,
            "Ẩn khối/nhóm đang chọn — dùng “Hiện tất cả” (menu Sửa, hoặc chuột phải vào chỗ trống) để xem lại",
            "Hide the selected block/group — use “Unhide All” (Edit menu, or right-click empty space) to see it again",
          )}
          onClick={() => engine.hideSelected()}
        >
          {tr(lang, "Ẩn", "Hide")}
        </ToolButton>
      </Section>
      <MirrorSection engine={engine} lang={lang} />
      <ArraySection engine={engine} lang={lang} />
    </>
  );
}

// The horizontal command bar under the global nav — "các phần chức năng
// chính" (Undo/Redo, view presets, new drawing, settings), SketchUp-style.
// Text buttons, not icons: these are commands/menus, not drawing tools —
// only the left rail (actual drawing tools) is icon-only per anh Henry's
// request.
// One top-level entry in the menu bar (e.g. "Sửa") — the dropdown under it
// opens on click, and (while ANY menu is open) switches on hover over
// another entry, same as SketchUp/most desktop apps' menu bars.
function MenuEntry({
  label,
  open,
  onOpen,
  onHoverSwitch,
  children,
}: {
  label: string;
  open: boolean;
  onOpen: () => void;
  onHoverSwitch: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="relative" onMouseEnter={onHoverSwitch}>
      <button
        type="button"
        onClick={onOpen}
        className={`h-7 rounded-md px-2.5 text-[13px] font-semibold ${open ? "bg-accent-soft text-accent-soft-text" : "text-text hover:bg-bg"}`}
      >
        {label}
      </button>
      {open && <div className="absolute left-0 top-full z-30 mt-1 min-w-[210px] rounded-lg border border-line bg-surface py-1 shadow-lg">{children}</div>}
    </div>
  );
}

function MenuItem({
  onClick,
  disabled,
  shortcut,
  checked,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  shortcut?: string;
  checked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex w-full items-center justify-between gap-6 px-3 py-1.5 text-left text-[13px] text-text hover:bg-bg disabled:opacity-40 disabled:hover:bg-transparent"
    >
      <span className="flex items-center gap-2">
        {checked !== undefined && <span className="w-3 text-accent">{checked ? "✓" : ""}</span>}
        {children}
      </span>
      {shortcut && <span className="text-[11px] font-medium text-text-faint">{shortcut}</span>}
    </button>
  );
}

// Small "VI / EN" switcher on the menu bar — see i18n.ts. A personal,
// per-browser preference (loadLang/saveLang), not shared/synced data.
function LangSwitch({ lang, onChange }: { lang: Lang; onChange: (lang: Lang) => void }) {
  return (
    <div className="ml-auto flex items-center gap-0.5 rounded-md border border-line p-0.5">
      {(["vi", "en"] as const).map((l) => (
        <button
          key={l}
          type="button"
          onClick={() => onChange(l)}
          className={`h-6 rounded px-2 text-[11.5px] font-bold uppercase ${lang === l ? "bg-accent-soft text-accent-soft-text" : "text-text-muted hover:bg-bg"}`}
        >
          {l}
        </button>
      ))}
    </div>
  );
}

// The SketchUp-style menu bar under the global nav: "các phần chức năng
// chính" as a proper dropdown menu bar (Tệp/Sửa/Camera/Cửa sổ), not a row
// of loose command buttons.
function MenuBar({
  state,
  engine,
  showPanel,
  onTogglePanel,
  onOpenShortcuts,
  onOpenToolVisibility,
}: {
  state: EngineState | null;
  engine: DrawEngine | null;
  showPanel: boolean;
  onTogglePanel: () => void;
  onOpenShortcuts: () => void;
  onOpenToolVisibility: () => void;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const lang: Lang = state?.lang ?? "vi";

  useEffect(() => {
    if (!open) return;
    const onDocDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) setOpen(null);
    };
    window.addEventListener("mousedown", onDocDown);
    return () => window.removeEventListener("mousedown", onDocDown);
  }, [open]);

  const run = (fn: () => void) => {
    fn();
    setOpen(null);
  };

  return (
    <div ref={barRef} className="flex items-center gap-0.5 border-b border-line bg-surface px-2 py-1">
      <MenuEntry label={tr(lang, "Tệp", "File")} open={open === "file"} onOpen={() => setOpen(open === "file" ? null : "file")} onHoverSwitch={() => open && setOpen("file")}>
        <MenuItem onClick={() => run(() => engine?.clearAll())} disabled={!state?.solids.length}>
          {tr(lang, "Bản vẽ mới", "New drawing")}
        </MenuItem>
      </MenuEntry>
      <MenuEntry label={tr(lang, "Sửa", "Edit")} open={open === "edit"} onOpen={() => setOpen(open === "edit" ? null : "edit")} onHoverSwitch={() => open && setOpen("edit")}>
        <MenuItem onClick={() => run(() => engine?.undo())} disabled={!state?.canUndo} shortcut={describeBinding(state?.shortcuts.undo ?? null, lang)}>
          {tr(lang, "Hoàn tác", "Undo")}
        </MenuItem>
        <MenuItem onClick={() => run(() => engine?.redo())} disabled={!state?.canRedo} shortcut={describeBinding(state?.shortcuts.redo ?? null, lang)}>
          {tr(lang, "Làm lại", "Redo")}
        </MenuItem>
        <MenuItem onClick={() => run(() => engine?.selectAll())} shortcut={describeBinding(state?.shortcuts.selectAll ?? null, lang)}>
          {tr(lang, "Chọn tất cả", "Select All")}
        </MenuItem>
        <MenuItem onClick={() => run(() => engine?.selectNone())} disabled={!state?.selection.length}>
          {tr(lang, "Bỏ chọn", "Select None")}
        </MenuItem>
        <MenuItem onClick={() => run(() => engine?.invertSelection())}>{tr(lang, "Đảo chọn", "Invert Selection")}</MenuItem>
        <MenuItem onClick={() => run(() => engine?.unhideAll())} disabled={!state?.hasHidden}>
          {tr(lang, "Hiện tất cả", "Unhide All")}
        </MenuItem>
      </MenuEntry>
      <MenuEntry label="Camera" open={open === "camera"} onOpen={() => setOpen(open === "camera" ? null : "camera")} onHoverSwitch={() => open && setOpen("camera")}>
        <MenuItem onClick={() => run(() => engine?.setView("iso"))} shortcut={describeBinding(state?.shortcuts.viewIso ?? null, lang)}>
          Iso
        </MenuItem>
        <MenuItem onClick={() => run(() => engine?.setView("top"))}>{tr(lang, "Trên", "Top")}</MenuItem>
        <MenuItem onClick={() => run(() => engine?.setView("front"))}>{tr(lang, "Trước", "Front")}</MenuItem>
        <MenuItem onClick={() => run(() => engine?.setView("right"))}>{tr(lang, "Phải", "Right")}</MenuItem>
        <MenuItem onClick={() => run(() => engine?.zoomExtents())}>{tr(lang, "Xem hết bản vẽ (Zoom Extents)", "Zoom Extents")}</MenuItem>
      </MenuEntry>
      <MenuEntry label={tr(lang, "Xem", "View")} open={open === "view"} onOpen={() => setOpen(open === "view" ? null : "view")} onHoverSwitch={() => open && setOpen("view")}>
        <MenuItem checked={!!state?.showHiddenGeometry} onClick={() => run(() => engine?.toggleHiddenGeometry())}>
          {tr(lang, "Hình học đã ẩn (Hidden Geometry)", "Hidden Geometry")}
        </MenuItem>
        <MenuItem checked={!!state?.showMeshPreview} onClick={() => run(() => engine?.toggleMeshPreview())}>
          {tr(lang, "Lưới (thử nghiệm) — chỉ xem", "Mesh (experimental) — view only")}
        </MenuItem>
      </MenuEntry>
      <MenuEntry label={tr(lang, "Cửa sổ", "Window")} open={open === "window"} onOpen={() => setOpen(open === "window" ? null : "window")} onHoverSwitch={() => open && setOpen("window")}>
        <MenuItem onClick={() => run(onTogglePanel)}>{showPanel ? tr(lang, "Ẩn khay bên phải", "Hide right panel") : tr(lang, "Hiện khay bên phải", "Show right panel")}</MenuItem>
        <MenuItem onClick={() => run(onOpenToolVisibility)}>{tr(lang, "Hiện / ẩn công cụ…", "Show / hide tools…")}</MenuItem>
        <MenuItem onClick={() => run(onOpenShortcuts)}>{tr(lang, "Cài đặt phím tắt…", "Shortcut settings…")}</MenuItem>
      </MenuEntry>
      <LangSwitch lang={lang} onChange={(l) => engine?.setLang(l)} />
    </div>
  );
}


// SketchUp-style right-click menu — which commands show depends on what's
// currently picked (engine.contextMenu.target, set in handleContextMenu):
// a bare face/edge pick only offers view commands (our model can't
// edit/hide just one face/edge yet), a whole solid or group offers the
// usual Erase/Hide/Group commands, and empty space offers the drawing-wide
// ones (Select All, Unhide All, Zoom Extents).
function ContextMenu({ state, engine }: { state: EngineState; engine: DrawEngine }) {
  const menu = state.contextMenu;
  const ref = useRef<HTMLDivElement>(null);
  const lang = state.lang;

  useEffect(() => {
    if (!menu) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) engine.closeContextMenu();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [menu, engine]);

  if (!menu) return null;
  const run = (fn: () => void) => {
    fn();
    engine.closeContextMenu();
  };

  return (
    <div
      ref={ref}
      style={{ left: menu.x, top: menu.y }}
      onContextMenu={(e) => e.preventDefault()}
      className="absolute z-40 min-w-[200px] rounded-lg border border-line bg-surface py-1 shadow-lg"
    >
      {menu.target === "entity" && (
        <>
          <MenuItem onClick={() => run(() => engine.promoteEntityToWhole())}>{tr(lang, "Chọn cả khối", "Select whole block")}</MenuItem>
          {state.entityPick?.kind === "face" && <MenuItem onClick={() => run(() => engine.hideEntityFace())}>{tr(lang, "Ẩn mặt này", "Hide this face")}</MenuItem>}
          {state.entityPick?.kind === "edge" && (
            <MenuItem onClick={() => run(() => engine.hideEntityEdge())}>
              {state.entityPick.curve ? tr(lang, "Ẩn đường tròn này", "Hide this circle") : tr(lang, "Ẩn cạnh này", "Hide this edge")}
            </MenuItem>
          )}
          <MenuItem onClick={() => run(() => engine.zoomToSelection())}>{tr(lang, "Thu phóng đến vùng chọn", "Zoom to selection")}</MenuItem>
        </>
      )}
      {(menu.target === "whole" || menu.target === "group") && (
        <>
          <MenuItem onClick={() => run(() => engine.removeSelected())}>{tr(lang, "Xoá", "Delete")}</MenuItem>
          <MenuItem onClick={() => run(() => engine.hideSelected())}>{tr(lang, "Ẩn", "Hide")}</MenuItem>
          {menu.target === "whole" && <MenuItem onClick={() => run(() => engine.duplicateSelected())}>{tr(lang, "Nhân bản", "Duplicate")}</MenuItem>}
          {menu.target === "whole" && <MenuItem onClick={() => run(() => engine.groupSelected())}>{tr(lang, "Tạo nhóm", "Create group")}</MenuItem>}
          {menu.target === "whole" && <MenuItem onClick={() => run(() => engine.makeComponentSelected())}>{tr(lang, "Tạo Component", "Create Component")}</MenuItem>}
          {menu.target === "group" && (
            <MenuItem onClick={() => run(() => engine.enterActiveGroupSelected())}>
              {tr(lang, `Sửa ${menu.groupKind === "component" ? "Component" : "nhóm"}`, `Edit ${menu.groupKind === "component" ? "Component" : "group"}`)}
            </MenuItem>
          )}
          {menu.target === "group" && menu.groupKind === "component" && (
            <MenuItem onClick={() => run(() => engine.makeUniqueSelected())}>{tr(lang, "Làm duy nhất (Make Unique)", "Make Unique")}</MenuItem>
          )}
          {menu.target === "group" && <MenuItem onClick={() => run(() => engine.ungroupSelected())}>{tr(lang, "Tách nhóm (Explode)", "Explode")}</MenuItem>}
          <MenuItem onClick={() => run(() => engine.zoomToSelection())}>{tr(lang, "Thu phóng đến vùng chọn", "Zoom to selection")}</MenuItem>
        </>
      )}
      {menu.target === "empty" && (
        <>
          <MenuItem onClick={() => run(() => engine.selectAll())}>{tr(lang, "Chọn tất cả", "Select All")}</MenuItem>
          {menu.hasHidden && <MenuItem onClick={() => run(() => engine.unhideAll())}>{tr(lang, "Hiện tất cả", "Unhide All")}</MenuItem>}
          <MenuItem onClick={() => run(() => engine.zoomExtents())}>{tr(lang, "Xem hết bản vẽ", "Zoom Extents")}</MenuItem>
        </>
      )}
    </div>
  );
}

export default function DrawPage() {
  const { role } = useRole();
  const host = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<DrawEngine | null>(null);
  const [state, setState] = useState<EngineState | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showToolVisibility, setShowToolVisibility] = useState(false);
  const [showPanel, setShowPanel] = useState(true);
  const [toolVisibility, setToolVisibility] = useState<ToolVisibility>(loadToolVisibility);
  const allowed = role === "ADMIN" || role === "RND";
  const lang: Lang = state?.lang ?? "vi";

  useEffect(() => {
    if (!allowed || !host.current) return;
    const created = new DrawEngine(host.current, setState);
    setEngine(created);
    return () => created.dispose();
  }, [allowed]);

  const applyToolVisibility = (map: ToolVisibility) => {
    setToolVisibility(map);
    saveToolVisibility(map);
  };

  if (!allowed) {
    return (
      <div className="flex min-h-screen flex-col bg-bg">
        <TopNav />
        <p className="p-20 text-center text-sm text-text-muted">
          {tr(lang, "Trang “Vẽ 3D” đang chạy thử, chỉ dành cho Admin và R&D.", "The “Vẽ 3D” page is a trial, for Admin and R&D only.")}
        </p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-bg">
      <TopNav />
      <MenuBar
        state={state}
        engine={engine}
        showPanel={showPanel}
        onTogglePanel={() => setShowPanel((v) => !v)}
        onOpenShortcuts={() => setShowShortcuts(true)}
        onOpenToolVisibility={() => setShowToolVisibility(true)}
      />
      {showShortcuts && state && engine && (
        <ShortcutSettings shortcuts={state.shortcuts} lang={lang} onApply={(map) => engine.setShortcuts(map)} onClose={() => setShowShortcuts(false)} />
      )}
      {showToolVisibility && (
        <ToolVisibilitySettings visibility={toolVisibility} lang={lang} onApply={applyToolVisibility} onClose={() => setShowToolVisibility(false)} />
      )}

      <div className="flex min-h-0 flex-1">
        {state && <ToolRail tool={state.tool} shortcuts={state.shortcuts} visibility={toolVisibility} lang={lang} onSelect={(t) => engine?.setTool(t)} />}
        <div ref={host} className="relative min-w-0 flex-1 cursor-crosshair overflow-hidden">
          {state && engine && <ContextMenu state={state} engine={engine} />}
        </div>
        {showPanel && (
          <aside className="w-[270px] flex-shrink-0 overflow-y-auto border-l border-line bg-surface">
            {state && engine && <SidePanel state={state} engine={engine} lang={lang} />}
          </aside>
        )}
      </div>

      <div className="flex items-center justify-between gap-3 border-t border-line bg-surface px-3 py-1.5">
        <span className="text-[12.5px] text-text-muted">{state?.hint}</span>
        <span className="flex flex-shrink-0 items-center gap-2 text-[12px] font-semibold text-text-muted">
          {state?.measureLabel}
          <span className="h-7 min-w-40 rounded-md border border-line bg-bg px-2 text-right text-[13px] leading-7 text-text">{state?.typed || state?.measure}</span>
        </span>
      </div>
    </div>
  );
}
