"use client";

// "Vẽ 3D" — trial version of free drawing (draw a flat shape, pull it into a
// block). The drawing lives in this browser only; nothing goes to the server.
import { useEffect, useRef, useState } from "react";
import { TopNav } from "@/components/TopNav";
import { useRole } from "@/components/RoleProvider";
import { DrawEngine, type EngineState, type Tool } from "@/lib/draw3d/engine";
import { boundsOf, outlineSize, type Solid, type Vec3 } from "@/lib/draw3d/model";
import { describeBinding, type ActionId } from "@/lib/draw3d/shortcuts";
import { ShortcutSettings } from "@/components/draw3d/ShortcutSettings";

const TOOLS: { key: Tool; label: string; action: ActionId }[] = [
  { key: "select", label: "Chọn", action: "tool:select" },
  { key: "rect", label: "Chữ nhật", action: "tool:rect" },
  { key: "circle", label: "Tròn", action: "tool:circle" },
  { key: "polygon", label: "Đa giác", action: "tool:polygon" },
  { key: "star", label: "Ngôi sao", action: "tool:star" },
  { key: "line", label: "Đường viền", action: "tool:line" },
  { key: "push", label: "Đẩy / kéo", action: "tool:push" },
  { key: "move", label: "Di chuyển", action: "tool:move" },
];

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

// Compact inline stepper for the toolbar (segments/sides/points) — commits
// on blur or Enter, like NumberBox, but laid out for a single toolbar row.
function InlineCount({ label, value, onCommit }: { label: string; value: number; onCommit: (v: number) => void }) {
  return (
    <label className="flex items-center gap-1.5 text-[12px] font-semibold text-text-muted">
      {label}
      <input
        key={value}
        type="number"
        step={1}
        defaultValue={value}
        onBlur={(e) => {
          const next = Number(e.target.value);
          if (e.target.value !== "" && Number.isFinite(next) && next !== value) onCommit(next);
        }}
        onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
        className="h-8 w-14 rounded-lg border border-line px-2 text-right text-[13px] text-text focus:border-accent focus:outline-none"
      />
    </label>
  );
}

const AXES = ["X", "Y", "Z"];
const worldAxis = (dir: Vec3) => dir.findIndex((x) => Math.abs(x) > 0.999);

// Sizes shown along the world axes when the block sits square to them.
function SizeFields({ solid, engine }: { solid: Solid; engine: DrawEngine }) {
  const [width, depth] = outlineSize(solid);
  const set = (w: number, d: number, h: number) => engine.setSize(solid.id, w, d, h);

  if (solid.circle) {
    return (
      <>
        <NumberBox label="Đường kính" value={solid.circle.r * 2} onCommit={(v) => set(v, v, solid.height)} />
        <NumberBox label="Cao / dày" value={solid.height} onCommit={(v) => set(width, depth, v)} />
        <NumberBox label="Số đoạn" value={solid.circle.segments ?? 64} onCommit={(v) => engine.setSolidSides(solid.id, v)} />
      </>
    );
  }
  if (solid.regular) {
    return (
      <>
        <NumberBox label="Đường kính" value={solid.regular.r * 2} onCommit={(v) => set(v, v, solid.height)} />
        <NumberBox label="Cao / dày" value={solid.height} onCommit={(v) => set(width, depth, v)} />
        <NumberBox label={solid.regular.star ? "Số cánh" : "Số cạnh"} value={solid.regular.sides} onCommit={(v) => engine.setSolidSides(solid.id, v)} />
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
  return (
    <>
      {ordered.map((f, i) => (
        <NumberBox key={i} label={aligned ? `Theo trục ${AXES[f.axis]}` : ["Cạnh 1", "Cạnh 2", "Dày"][i]} value={f.value} onCommit={f.apply} />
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

// Linear or radial array of the current selection — a small local form, not
// engine state, since nothing is applied until "Tạo mảng" is pressed.
function ArraySection({ engine }: { engine: DrawEngine }) {
  const [mode, setMode] = useState<"linear" | "radial">("linear");
  const [axis, setAxis] = useState<0 | 1 | 2>(0);
  const [spacing, setSpacing] = useState(100);
  const [angle, setAngle] = useState(360);
  const [count, setCount] = useState(6);

  return (
    <Section title="Sao chép mảng (Array)">
      <div className="grid grid-cols-2 gap-1.5">
        <ToolButton active={mode === "linear"} onClick={() => setMode("linear")}>Thẳng hàng</ToolButton>
        <ToolButton active={mode === "radial"} onClick={() => setMode("radial")}>Vòng tròn</ToolButton>
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {AXES.map((name, i) => (
          <ToolButton key={name} active={axis === i} onClick={() => setAxis(i as 0 | 1 | 2)}>
            Trục {name}
          </ToolButton>
        ))}
      </div>
      {mode === "linear" ? (
        <NumberBox label="Khoảng cách (mm)" value={spacing} onCommit={setSpacing} />
      ) : (
        <NumberBox label="Tổng góc (độ)" value={angle} onCommit={setAngle} />
      )}
      <NumberBox label="Số lượng" value={count} onCommit={(v) => setCount(Math.max(2, Math.round(v)))} />
      <ToolButton onClick={() => (mode === "linear" ? engine.arrayLinear(axis, spacing, count) : engine.arrayRadial(axis, angle, count))}>
        Tạo mảng
      </ToolButton>
    </Section>
  );
}

function SidePanel({ state, engine }: { state: EngineState; engine: DrawEngine }) {
  const chosen = state.solids.filter((s) => state.selection.includes(s.id));
  const box = boundsOf(chosen);
  const single = chosen.length === 1 ? chosen[0] : null;

  if (!box) {
    return (
      <>
        <Section title="Bản vẽ">
          <p className="text-[12.5px] text-text-muted">{state.solids.length} khối. Bấm vào một khối để xem và sửa kích thước.</p>
        </Section>
        <Section title="Cách vẽ">
          <ol className="list-decimal pl-4 text-[12.5px] leading-6 text-text-muted">
            <li>Vẽ hình phẳng: chữ nhật, tròn hoặc đường viền.</li>
            <li>Bấm “Đẩy / kéo” vào mặt để kéo thành khối.</li>
            <li>Gõ số rồi Enter để ra đúng kích thước.</li>
          </ol>
        </Section>
        <Section title="Phím và chuột">
          <ul className="text-[12px] leading-6 text-text-muted">
            <li>Chuột phải (hoặc giữa): xoay hình</li>
            <li>Shift + chuột phải: kéo trượt</li>
            <li>Lăn chuột: phóng to / thu nhỏ</li>
            <li>Ctrl+Z / Ctrl+Y: hoàn tác / làm lại</li>
            <li>Delete: xoá · Q: xoay 90°</li>
            <li>Shift+Z: nhìn lại toàn bộ</li>
          </ul>
        </Section>
      </>
    );
  }

  const [x, y, z] = box.min;
  return (
    <>
      <Section title={single ? "Đang chọn" : `Đang chọn ${chosen.length} khối`}>
        {single && (
          <>
            <input
              key={`${single.id}:${single.name}`}
              defaultValue={single.name}
              onBlur={(e) => e.target.value.trim() && e.target.value !== single.name && engine.rename(single.id, e.target.value.trim())}
              onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              className="h-9 rounded-lg border border-line px-3 text-[13px] font-semibold focus:border-accent focus:outline-none"
            />
            <SizeFields solid={single} engine={engine} />
          </>
        )}
        {!single && (
          <p className="text-[12.5px] text-text-muted">
            Cả cụm: {box.max.map((v, i) => Math.round((v - box.min[i]) * 10) / 10).join(" × ")} mm (X × Y × Z)
          </p>
        )}
      </Section>
      <Section title="Vị trí (mm)">
        <NumberBox label="X" value={x} onCommit={(v) => engine.setPosition([v, y, z])} />
        <NumberBox label="Y" value={y} onCommit={(v) => engine.setPosition([x, v, z])} />
        <NumberBox label="Z (cách sàn)" value={z} onCommit={(v) => engine.setPosition([x, y, v])} />
      </Section>
      <Section title="Thao tác">
        <div className="grid grid-cols-3 gap-1.5">
          <ToolButton title="Xoay 90° quanh trục đứng (Q)" onClick={() => engine.rotateSelected(2)}>Xoay Z</ToolButton>
          <ToolButton title="Lật 90° quanh trục X" onClick={() => engine.rotateSelected(0)}>Xoay X</ToolButton>
          <ToolButton title="Lật 90° quanh trục Y" onClick={() => engine.rotateSelected(1)}>Xoay Y</ToolButton>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <ToolButton onClick={() => engine.duplicateSelected()}>Nhân bản</ToolButton>
          <ToolButton onClick={() => engine.removeSelected()}>Xoá</ToolButton>
        </div>
      </Section>
      <ArraySection engine={engine} />
    </>
  );
}

export default function DrawPage() {
  const { role } = useRole();
  const host = useRef<HTMLDivElement>(null);
  const [engine, setEngine] = useState<DrawEngine | null>(null);
  const [state, setState] = useState<EngineState | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const allowed = role === "ADMIN" || role === "RND";

  useEffect(() => {
    if (!allowed || !host.current) return;
    const created = new DrawEngine(host.current, setState);
    setEngine(created);
    return () => created.dispose();
  }, [allowed]);

  if (!allowed) {
    return (
      <div className="flex min-h-screen flex-col bg-bg">
        <TopNav />
        <p className="p-20 text-center text-sm text-text-muted">Trang “Vẽ 3D” đang chạy thử, chỉ dành cho Admin và R&D.</p>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-bg">
      <TopNav />
      <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-surface px-3 py-2">
        {TOOLS.map((t) => (
          <ToolButton key={t.key} title={`Phím ${describeBinding(state?.shortcuts[t.action] ?? null)}`} active={state?.tool === t.key} onClick={() => engine?.setTool(t.key)}>
            {t.label} <span className="text-[10.5px] font-medium text-text-faint">{describeBinding(state?.shortcuts[t.action] ?? null)}</span>
          </ToolButton>
        ))}
        {state?.tool === "circle" && (
          <InlineCount label="Số đoạn" value={state.circleSegments} onCommit={(v) => engine?.setCircleSegments(v)} />
        )}
        {state?.tool === "polygon" && (
          <InlineCount label="Số cạnh" value={state.polygonSides} onCommit={(v) => engine?.setPolygonSides(v)} />
        )}
        {state?.tool === "star" && (
          <InlineCount label="Số cánh" value={state.starPoints} onCommit={(v) => engine?.setStarPoints(v)} />
        )}
        {state?.tool === "line" && (
          <ToolButton active={state.arc} onClick={() => engine?.toggleArc()}>
            Vẽ cung <span className="text-[10.5px] font-medium text-text-faint">{describeBinding(state?.shortcuts.toggleArc ?? null)}</span>
          </ToolButton>
        )}
        {state?.tool === "move" && (
          <ToolButton active={state.copy} onClick={() => engine?.toggleCopy()}>
            Sao chép <span className="text-[10.5px] font-medium text-text-faint">Ctrl</span>
          </ToolButton>
        )}
        <span className="mx-1 h-6 w-px bg-line" />
        <ToolButton title={describeBinding(state?.shortcuts.undo ?? null)} disabled={!state?.canUndo} onClick={() => engine?.undo()}>↶ Hoàn tác</ToolButton>
        <ToolButton title={describeBinding(state?.shortcuts.redo ?? null)} disabled={!state?.canRedo} onClick={() => engine?.redo()}>↷ Làm lại</ToolButton>
        <span className="mx-1 h-6 w-px bg-line" />
        <ToolButton title={describeBinding(state?.shortcuts.viewIso ?? null)} onClick={() => engine?.setView("iso")}>Iso</ToolButton>
        <ToolButton onClick={() => engine?.setView("top")}>Trên</ToolButton>
        <ToolButton onClick={() => engine?.setView("front")}>Trước</ToolButton>
        <ToolButton onClick={() => engine?.setView("right")}>Phải</ToolButton>
        <ToolButton title="Bật / tắt ô lưới" active={state?.gridVisible} onClick={() => engine?.toggleGrid()}>Lưới</ToolButton>
        <span className="ml-auto" />
        <ToolButton title="Xoá hết (Ctrl+Z để lấy lại)" disabled={!state?.solids.length} onClick={() => engine?.clearAll()}>Bản vẽ mới</ToolButton>
        <ToolButton title="Cài đặt phím tắt" onClick={() => setShowShortcuts(true)}>⚙ Phím tắt</ToolButton>
      </div>
      {showShortcuts && state && engine && (
        <ShortcutSettings shortcuts={state.shortcuts} onApply={(map) => engine.setShortcuts(map)} onClose={() => setShowShortcuts(false)} />
      )}

      <div className="flex min-h-0 flex-1">
        <div ref={host} className="relative min-w-0 flex-1 cursor-crosshair overflow-hidden" />
        <aside className="w-[270px] flex-shrink-0 overflow-y-auto border-l border-line bg-surface">
          {state && engine && <SidePanel state={state} engine={engine} />}
        </aside>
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
