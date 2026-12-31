"use client";

import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import type { ProductState } from "@/lib/breakdown/geometry/types";

export type SaveStatus = "idle" | "saving" | "saved" | "error" | "expired";

const DEBOUNCE_MS = 400;
const RETRY_MS = 8000;

const snapshot = (p: ProductState) => JSON.stringify({ name: p.name, data: p });

/**
 * Autosave for the breakdown studio. Only the products that differ from what the
 * server last accepted are sent (so an old tab can't overwrite products someone
 * else edited), one request at a time (an older save can never land after a
 * newer one), and a failure is surfaced and retried instead of being dropped.
 */
export function useProductAutosave({
  breakdownId,
  products,
  activeId,
  enabled,
  dbIdByCodeRef,
}: {
  breakdownId: string;
  products: ProductState[];
  activeId: string;
  enabled: boolean;
  dbIdByCodeRef: RefObject<Record<string, string>>;
}) {
  const [status, setStatus] = useState<SaveStatus>("idle");
  const savedRef = useRef<Record<string, string>>({});
  const savedActiveRef = useRef<string | null>(null);
  // Products whose create-POST is still in flight: don't create them twice.
  const creatingRef = useRef(new Set<string>());
  const latestRef = useRef({ products, activeId, enabled });
  const chainRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    latestRef.current = { products, activeId, enabled };
  }, [products, activeId, enabled]);

  const hasUnsaved = useCallback(
    () => latestRef.current.enabled && latestRef.current.products.some((p) => savedRef.current[p.id] !== snapshot(p)),
    [],
  );

  const flush = useCallback(() => {
    chainRef.current = chainRef.current.then(async () => {
      const { products: list, activeId: current, enabled: on } = latestRef.current;
      if (!on) return;
      const dirty = list.filter((p) => savedRef.current[p.id] !== snapshot(p) && !creatingRef.current.has(p.id));
      let failed: SaveStatus | null = null;

      if (dirty.length > 0) setStatus("saving");
      for (const p of dirty) {
        const body = snapshot(p);
        const dbId = dbIdByCodeRef.current[p.id];
        try {
          // No row yet = its create request failed earlier: create it now.
          const res = await fetch(`/api/breakdowns/${breakdownId}/products${dbId ? `/${dbId}` : ""}`, {
            method: dbId ? "PATCH" : "POST",
            headers: { "Content-Type": "application/json" },
            body: dbId ? body : JSON.stringify({ code: p.id, name: p.name, data: p }),
          });
          if (!res.ok || res.redirected) {
            failed = res.status === 401 || res.redirected ? "expired" : "error";
            continue;
          }
          if (!dbId) dbIdByCodeRef.current[p.id] = (await res.json()).id;
          savedRef.current[p.id] = body;
        } catch {
          failed = "error";
        }
      }

      const activeDbId = dbIdByCodeRef.current[current] ?? null;
      if (activeDbId && activeDbId !== savedActiveRef.current) {
        try {
          const res = await fetch(`/api/breakdowns/${breakdownId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ activeProductId: activeDbId }),
          });
          if (res.ok) savedActiveRef.current = activeDbId;
        } catch {
          // Only remembers which product was open — not worth an alarm.
        }
      }

      if (failed) setStatus(failed);
      else if (dirty.length > 0) setStatus("saved");
    });
  }, [breakdownId, dbIdByCodeRef]);

  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(flush, DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [products, activeId, enabled, flush]);

  useEffect(() => {
    if (status !== "error" && status !== "expired") return;
    const timer = setInterval(flush, RETRY_MS);
    return () => clearInterval(timer);
  }, [status, flush]);

  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      if (hasUnsaved()) e.preventDefault();
    }
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      // Leaving the page inside the app within the debounce window.
      flush();
    };
  }, [hasUnsaved, flush]);

  // What the server already holds (after loading, or after a create request).
  const markSaved = useCallback((list: ProductState[]) => {
    for (const p of list) savedRef.current[p.id] = snapshot(p);
  }, []);

  return { status, retry: flush, markSaved, creatingRef };
}
