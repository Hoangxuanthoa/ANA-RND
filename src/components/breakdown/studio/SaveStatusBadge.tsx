import type { SaveStatus } from "./useProductAutosave";

export function SaveStatusBadge({ status, onRetry }: { status: SaveStatus; onRetry: () => void }) {
  if (status === "idle") return null;
  if (status === "saving" || status === "saved") {
    return <span className="text-[12px] font-semibold text-text-faint">{status === "saving" ? "Đang lưu…" : "Đã lưu"}</span>;
  }
  return (
    <span role="alert" className="flex items-center gap-2 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-[12px] font-bold text-red-700">
      {status === "expired" ? (
        <>
          Chưa lưu được — phiên đăng nhập đã hết.
          <a href="/login" target="_blank" rel="noreferrer" className="underline">
            Đăng nhập lại
          </a>
        </>
      ) : (
        "Chưa lưu được — kiểm tra mạng."
      )}
      <button type="button" onClick={onRetry} className="underline">
        Thử lại
      </button>
    </span>
  );
}
