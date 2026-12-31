"use client";

import { dLidSizes } from "@/lib/breakdown/geometry/dShape";
import type { DCorner, DProfileInput, LidInput } from "@/lib/breakdown/geometry/types";
import { Field, inputClass, selectClass } from "./field";
import type { BaseLink } from "./RectProfileForm";

const cardClass = "rounded-lg border border-line bg-surface p-3.5 shadow-sm";
const titleClass = "mb-2 block text-[11px] font-bold tracking-wide text-text-muted uppercase";

function NumberField({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <Field label={label}>
      <input type="number" min={0} value={value} onChange={(e) => onChange(Number(e.target.value))} className={inputClass} />
    </Field>
  );
}

function CornerFields({ corner, onChange }: { corner: DCorner; onChange: (patch: Partial<DCorner>) => void }) {
  return (
    <div className="grid grid-cols-4 gap-2.5">
      <NumberField label="Chiều cao (mm)" value={corner.z} onChange={(z) => onChange({ z })} />
      <NumberField label="Rộng mặt phẳng (mm)" value={corner.width} onChange={(width) => onChange({ width })} />
      <NumberField label="Chiều sâu (mm)" value={corner.depth} onChange={(depth) => onChange({ depth })} />
      <NumberField label="Đoạn thẳng hông (mm)" value={corner.side} onChange={(side) => onChange({ side })} />
    </div>
  );
}

export function DProfileForm({
  profile,
  lid,
  baseLink,
  onChange,
  onChangeLid,
}: {
  profile: DProfileInput;
  lid: LidInput;
  baseLink: BaseLink;
  onChange: (profile: DProfileInput) => void;
  onChangeLid: (lid: LidInput) => void;
}) {
  const { mouth, base, horizontalRings } = profile;
  const sizes = dLidSizes(mouth, lid);

  // Picking a count spreads that many rings evenly over the height; each one
  // stays editable afterwards.
  function setRingCount(count: number) {
    const n = Math.max(0, Math.round(count));
    const span = mouth.z - base.z;
    onChange({ ...profile, horizontalRings: Array.from({ length: n }, (_, i) => ({ z: Math.round(mouth.z - (span * (i + 1)) / (n + 1)) })) });
  }

  function lidNumber(label: string, key: "length" | "width" | "bottomLength" | "bottomWidth", shown: number) {
    return (
      <Field label={label}>
        <input
          type="number"
          value={shown}
          onChange={(e) => onChangeLid({ ...lid, [key]: e.target.value === "" ? undefined : Number(e.target.value) })}
          className={inputClass}
        />
      </Field>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div className={cardClass}>
        <span className={titleClass}>Miệng</span>
        <CornerFields corner={mouth} onChange={(patch) => onChange({ ...profile, mouth: { ...mouth, ...patch } })} />
        <span className="mt-2 block text-[11px] text-text-faint">Đoạn thẳng hông = 0 là cung liền. Bán nguyệt: đoạn thẳng 0, chiều sâu bằng nửa chiều rộng.</span>
      </div>

      <div className={cardClass}>
        <span className={titleClass}>Vòng ngang</span>
        <NumberField label="Số vòng ngang" value={horizontalRings.length} onChange={setRingCount} />
        {horizontalRings.length > 0 && (
          <div className="mt-2.5 grid grid-cols-2 gap-2.5">
            {horizontalRings.map((ring, i) => (
              <NumberField
                key={i}
                label={`Vòng ${i + 1} (mm)`}
                value={ring.z}
                onChange={(z) => onChange({ ...profile, horizontalRings: horizontalRings.map((r, k) => (k === i ? { z } : r)) })}
              />
            ))}
          </div>
        )}
      </div>

      <div className={cardClass}>
        <span className={titleClass}>Đáy</span>
        <CornerFields corner={base} onChange={(patch) => onChange({ ...profile, base: { ...base, ...patch } })} />
        {baseLink.follow && baseLink.manual.length === 0 ? (
          <span className="mt-2 block text-[10.5px] font-semibold text-accent">Đáy theo miệng — sửa tay nếu đáy khác miệng (thân vát)</span>
        ) : (
          <button type="button" onClick={baseLink.onRelink} className="mt-2 block text-[10.5px] font-semibold text-amber-700 hover:underline">
            Đáy: thủ công · ⟲ theo miệng
          </button>
        )}
        <label className="mt-2.5 flex items-center gap-2 text-[12.5px] font-semibold text-text">
          <input
            type="checkbox"
            checked={!!base.cap}
            onChange={(e) => onChange({ ...profile, base: { ...base, cap: e.target.checked } })}
            className="h-4 w-4 accent-[var(--accent)]"
          />
          Đáy kín (cap)
        </label>
      </div>

      <div className={cardClass}>
        <div className="grid grid-cols-2 gap-2.5">
          <Field label="Kiểu nắp">
            <select value={lid.mode || "none"} onChange={(e) => onChangeLid({ ...lid, mode: e.target.value as LidInput["mode"] })} className={selectClass}>
              <option value="none">Không có</option>
              <option value="flat">Nắp bằng</option>
              <option value="cover">Nắp trùm</option>
            </select>
          </Field>
        </div>
        {(lid.mode === "flat" || lid.mode === "cover") && (
          <div className="mt-2.5 grid grid-cols-3 gap-2.5 border-t border-line pt-2.5">
            {lidNumber(lid.mode === "cover" ? "Rộng miệng nắp (mm)" : "Rộng nắp (mm)", "length", sizes.top.width)}
            {lidNumber(lid.mode === "cover" ? "Sâu miệng nắp (mm)" : "Sâu nắp (mm)", "width", sizes.top.depth)}
            <NumberField label={lid.mode === "cover" ? "Chiều cao nắp (mm)" : "Cách miệng (mm)"} value={sizes.height} onChange={(height) => onChangeLid({ ...lid, height })} />
            {lid.mode === "cover" && (
              <>
                {lidNumber("Rộng đáy nắp (mm)", "bottomLength", sizes.bottom.width)}
                {lidNumber("Sâu đáy nắp (mm)", "bottomWidth", sizes.bottom.depth)}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
