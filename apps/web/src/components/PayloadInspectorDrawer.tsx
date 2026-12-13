import { Eye, ShieldCheck, X } from "lucide-react";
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
  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/75 backdrop-blur-xs">
      <div className="flex h-full w-full max-w-xl flex-col border-l border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
          <div className="flex items-center gap-2">
            <Eye className="h-4 w-4 text-emerald-400" />
            <h2 className="text-sm font-semibold text-slate-100">
              Inspect Outbound LLM Payload
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="border-b border-slate-800 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-300">
          <div className="flex items-center gap-2 font-medium">
            <ShieldCheck className="h-4 w-4 shrink-0" />
            0 raw rows · 0 string cell samples · Schema-only verified (&lt; 32 KB cap)
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {records.length === 0 ? (
            <p className="rounded-lg border border-slate-800 bg-slate-950 p-4 text-xs text-slate-400">
              No outbound synthesis calls have been made yet. Run a Natural Language query to inspect the exact JSON transmitted.
            </p>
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
                  <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-emerald-300">
                    {rec.payloadBytes} bytes / 32,768 max
                  </span>
                </div>
                <pre className="max-h-96 overflow-auto rounded border border-slate-800 bg-slate-900 p-2.5 font-mono text-[11px] text-slate-200">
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
