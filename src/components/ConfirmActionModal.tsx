import { AlertTriangle, CheckCircle2, X } from 'lucide-react';

export interface ConfirmationRequest {
  title: string;
  description: string;
  details?: Array<{ label: string; value: string }>;
  confirmLabel: string;
  destructive?: boolean;
  onConfirm: () => Promise<void> | void;
}

interface ConfirmActionModalProps {
  request: ConfirmationRequest | null;
  busy?: boolean;
  onCancel: () => void;
}

export function ConfirmActionModal({
  request,
  busy = false,
  onCancel,
}: ConfirmActionModalProps) {
  if (!request) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-modal-title"
    >
      <div className="w-full max-w-md rounded-xl border border-slate-700 bg-[#111a24] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                request.destructive
                  ? 'border-red-500/40 bg-red-500/10 text-red-400'
                  : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
              }`}
            >
              {request.destructive ? (
                <AlertTriangle className="h-4 w-4" />
              ) : (
                <CheckCircle2 className="h-4 w-4" />
              )}
            </div>
            <h3 id="confirm-modal-title" className="text-base font-semibold text-slate-100">
              {request.title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            aria-label="Close confirmation dialog"
            className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="mt-4 text-sm leading-relaxed text-slate-300">{request.description}</p>

        {request.details && request.details.length > 0 && (
          <div className="mt-4 divide-y divide-slate-800 rounded-lg border border-slate-800 bg-[#0b1118] px-3 py-1">
            {request.details.map((item) => (
              <div key={item.label} className="flex items-center justify-between gap-3 py-2 text-xs">
                <span className="text-slate-400">{item.label}</span>
                <span className="truncate font-mono text-slate-200">{item.value}</span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-6 flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className="rounded-lg border border-slate-700 bg-transparent px-4 py-2 text-sm font-medium text-slate-300 transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => request.onConfirm()}
            disabled={busy}
            className={`rounded-lg px-4 py-2 text-sm font-medium text-white transition-colors whitespace-nowrap shrink-0 ${
              request.destructive
                ? 'bg-red-600 hover:bg-red-500 disabled:bg-red-800'
                : 'bg-emerald-600 hover:bg-emerald-500 disabled:bg-emerald-800'
            }`}
          >
            {busy ? 'Applying...' : request.confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
