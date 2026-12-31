"use client";

import type { DFrameInput, FrameInput, LidInput, OutlineFill } from "@/lib/breakdown/geometry/types";
import { Field, inputClass, selectClass } from "./field";

const COLOR_PRESETS = [
  { key: "beige", label: "Be", hex: "#e3d0b0" },
  { key: "black", label: "Đen", hex: "#2b2b2b" },
  { key: "white", label: "Trắng", hex: "#f0f0f0" },
  { key: "custom", label: "Tùy chỉnh (RGB)", hex: "" },
];

const CUSTOM_FI: { key: keyof FrameInput; label: string; lid?: boolean }[] = [
  { key: "topDiameter", label: "Miệng" },
  { key: "bodyDiameter", label: "Vòng ngang thân" },
  { key: "bottomRimDiameter", label: "Đáy (viền)" },
  { key: "verticalDiameter", label: "Nan dọc" },
  { key: "bottomParallelDiameter", label: "Nan đáy" },
  { key: "lidTopDiameter", label: "Viền nắp", lid: true },
  { key: "lidWallDiameter", label: "Nan thân nắp", lid: true },
  { key: "lidBottomDiameter", label: "Đường miệng nắp", lid: true },
  { key: "lidParallelDiameter", label: "Nan mặt nắp", lid: true },
];

function Column({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-w-[160px] flex-1 flex-col gap-2.5 border-r border-line pr-4 last:border-r-0 last:pr-0">
      <span className="text-[11px] font-bold tracking-wide text-text-muted uppercase">{title}</span>
      {children}
    </div>
  );
}

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <Field label={label}>
      <input type="number" min={0} value={value} onChange={(e) => onChange(Number(e.target.value))} className={inputClass} />
    </Field>
  );
}

function FillFields({ pattern, count, onPattern, onCount }: { pattern: OutlineFill; count: number; onPattern: (p: OutlineFill) => void; onCount: (n: number) => void }) {
  return (
    <>
      <Field label="Kiểu nan">
        <select value={pattern} onChange={(e) => onPattern(e.target.value as OutlineFill)} className={selectClass}>
          <option value="width">Song song — theo chiều sâu</option>
          <option value="length">Song song — theo mặt phẳng</option>
          <option value="radial">Toả từ tâm</option>
          <option value="none">Không có nan</option>
        </select>
      </Field>
      {pattern !== "none" && <NumberField label="Số nan" value={count} onChange={onCount} />}
    </>
  );
}

export function DFrameForm({
  dFrame,
  frame,
  lid,
  hasHorizontalRings,
  onChangeDFrame,
  onChangeFrame,
}: {
  dFrame: DFrameInput;
  frame: FrameInput;
  lid: LidInput;
  hasHorizontalRings: boolean;
  onChangeDFrame: (dFrame: DFrameInput) => void;
  onChangeFrame: (frame: FrameInput) => void;
}) {
  const hasLid = lid.mode === "flat" || lid.mode === "cover";
  const setD = (patch: Partial<DFrameInput>) => onChangeDFrame({ ...dFrame, ...patch });
  const setFrame = (patch: Partial<FrameInput>) => onChangeFrame({ ...frame, ...patch });

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-wrap gap-4">
        <Column title="Nan dọc thân">
          <NumberField label="Số nan mặt phẳng" value={dFrame.flatRibCount} onChange={(flatRibCount) => setD({ flatRibCount })} />
          <NumberField label="Số nan phần cung" value={dFrame.arcRibCount} onChange={(arcRibCount) => setD({ arcRibCount })} />
          <p className="text-[11px] text-text-faint">Mỗi phần chia đều. 2 nan ở 2 góc luôn có, không tính vào đây.</p>
        </Column>

        {hasHorizontalRings && (
          <Column title="Vòng ngang">
            <Field label="Vị trí vòng">
              <select value={frame.ringPlacement} onChange={(e) => setFrame({ ringPlacement: e.target.value as FrameInput["ringPlacement"] })} className={selectClass}>
                <option value="outside">Nằm ngoài nan dọc</option>
                <option value="inside">Nằm trong nan dọc</option>
              </select>
            </Field>
          </Column>
        )}

        <Column title="Đáy">
          <FillFields pattern={dFrame.bottomPattern} count={dFrame.bottomCount} onPattern={(bottomPattern) => setD({ bottomPattern })} onCount={(bottomCount) => setD({ bottomCount })} />
        </Column>

        {hasLid && (
          <Column title="Nắp">
            <FillFields pattern={dFrame.lidPattern} count={dFrame.lidCount} onPattern={(lidPattern) => setD({ lidPattern })} onCount={(lidCount) => setD({ lidCount })} />
          </Column>
        )}

        <Column title="FI sắt">
          <Field label="Chế độ FI">
            <select value={frame.diameterMode} onChange={(e) => setFrame({ diameterMode: e.target.value as FrameInput["diameterMode"] })} className={selectClass}>
              <option value="same">Một FI cho tất cả</option>
              <option value="custom">Tùy chỉnh theo bộ phận</option>
            </select>
          </Field>
          {frame.diameterMode === "same" && <NumberField label="FI tất cả (mm)" value={frame.sameDiameter} onChange={(sameDiameter) => setFrame({ sameDiameter })} />}
        </Column>

        <Column title="Màu khung">
          <Field label="Màu sẵn">
            <select value={frame.colorPreset} onChange={(e) => setFrame({ colorPreset: e.target.value })} className={selectClass}>
              {COLOR_PRESETS.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          {frame.colorPreset === "custom" ? (
            <input type="color" value={frame.customColor} onChange={(e) => setFrame({ customColor: e.target.value })} className="h-8 w-10 cursor-pointer rounded-md border border-line bg-transparent p-0.5" />
          ) : (
            <div className="h-6 w-full rounded-md border border-line" style={{ background: COLOR_PRESETS.find((c) => c.key === frame.colorPreset)?.hex ?? "#fff" }} />
          )}
        </Column>
      </div>

      {frame.diameterMode === "custom" && (
        <div className="border-t border-line pt-3.5">
          <span className="mb-2.5 block text-[11px] font-bold tracking-wide text-text-muted uppercase">FI tùy chỉnh theo bộ phận (mm)</span>
          <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 sm:grid-cols-3 lg:grid-cols-4">
            {CUSTOM_FI.filter((f) => (hasLid || !f.lid) && (hasHorizontalRings || f.key !== "bodyDiameter")).map((f) => (
              <Field key={f.key} label={f.label}>
                <input type="number" value={frame[f.key] as number} onChange={(e) => setFrame({ [f.key]: Number(e.target.value) })} className={inputClass} />
              </Field>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
