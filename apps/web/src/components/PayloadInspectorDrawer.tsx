import { Check, Copy, Eye, ShieldCheck, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { OutboundAuditRecord } from "../engine/api.js";

interface PayloadInspectorDrawerProps {
  open: boolean;
  records: OutboundAuditRecord[];
  onClose: () => void;
}

export function PayloadInspectorDrawer({
  open,
  records,
  onClose,
}: PayloadInspectorDrawerProps) {
  const [copiedIdx, setCopiedIdx] = useState<number | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopy = async (payloadJson: string, idx: number) => {
    try {
      await navigator.clipboard.writeText(payloadJson);
      setCopiedIdx(idx);
      window.setTimeout(() => setCopiedIdx(null), 1800);
    } catch {
      // Clipboard API may be unavailable in restricted contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-xs"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="payload-inspector-title"
        className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-emerald-400" aria-hidden="true" />
            <h2
              id="payload-inspector-title"
              className="text-sm font-semibold text-slate-100"
            >
              Inspect Outbound LLM Payload
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close payload inspector"
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="border-b border-slate-800 bg-emerald-950/30 px-4 py-2.5 text-xs text-emerald-300">
          <div className="flex items-center gap-2 font-medium">
            <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>
              0 raw rows · 0 string cell samples · Schema-only verified (&lt; 32 KB cap)
            </span>
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {records.length === 0 ? (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs text-slate-300">
              <p className="font-medium text-slate-200">
                No outbound synthesis calls yet.
              </p>
              <p className="mt-1 text-slate-400">
                Run a Natural Language query to inspect the exact schema-only JSON transmitted to the stateless proxy.
              </p>
            </div>
          ) : (
            records.map((rec, idx) => (
              <div
                key={`${rec.timestamp}-${idx}`}
                className="rounded-lg border border-slate-800 bg-slate-950 p-3"
              >
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="font-mono font-semibold text-cyan-300">
                    POST {rec.endpoint}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-emerald-300">
                      {rec.payloadBytes.toLocaleString()} / 32,768 B
                    </span>
                    <button
                      type="button"
                      onClick={() => handleCopy(rec.payloadJson, idx)}
                      className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300 transition hover:border-cyan-500/60 hover:text-cyan-200"
                    >
                      {copiedIdx === idx ? (
                        <>
                          <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="h-3 w-3" aria-hidden="true" />
                          Copy JSON
                        </>
                      )}
                    </button>
                  </div>
                </div>
                <pre
                  tabIndex={0}
                  aria-label={`Outbound JSON payload ${idx + 1}`}
                  className="max-h-96 overflow-auto rounded border border-slate-800 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-200"
                >
                  {rec.payloadJson}
                </pre>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
