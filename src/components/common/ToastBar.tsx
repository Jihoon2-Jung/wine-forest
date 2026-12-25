import { RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { useWineStore } from '@/store/useWineStore';

export function ToastBar({ hasSidebar = false }: { hasSidebar?: boolean }) {
  const toast = useWineStore((s) => s.toast);
  const clearToast = useWineStore((s) => s.clearToast);
  const [actionBusy, setActionBusy] = useState(false);

  if (!toast) return null;

  const toneStyle = {
    info: 'border-subtle bg-surface text-primary',
    success: 'border-status-ok/40 bg-surface text-primary',
    warning: 'border-status-warn/40 bg-surface text-primary',
    error: 'border-status-danger/40 bg-surface text-primary',
  }[toast.tone];

  const dotColor = {
    info: 'bg-forest',
    success: 'bg-status-ok',
    warning: 'bg-status-warn',
    error: 'bg-status-danger',
  }[toast.tone];

  const handleActionClick = async () => {
    if (!toast.action || actionBusy) return;
    setActionBusy(true);
    try {
      await toast.action.onClick();
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div
      className={`pointer-events-none fixed inset-x-0 bottom-[calc(5.25rem+env(safe-area-inset-bottom,0px))] z-50 flex justify-center px-4 lg:bottom-6 ${
        hasSidebar ? 'lg:left-60' : ''
      }`}
    >
      <div
        className={`pointer-events-auto flex max-w-md items-center gap-2.5 rounded-2xl border px-4 py-3 text-sm font-medium shadow-card-hover ${toneStyle}`}
        role="status"
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
        <span className="leading-snug">{toast.text}</span>
        {toast.action && (
          <button
            type="button"
            disabled={actionBusy}
            onClick={() => void handleActionClick()}
            className="ml-1 inline-flex shrink-0 items-center gap-1 rounded-lg border border-forest/35 bg-forest/10 px-2.5 py-1 text-xs font-bold text-forest transition-colors hover:bg-forest hover:text-white disabled:opacity-50"
          >
            <RotateCcw className="h-3 w-3" />
            <span>{toast.action.label}</span>
          </button>
        )}
        <button
          type="button"
          onClick={clearToast}
          className="ml-1 shrink-0 rounded-full p-1 text-secondary hover:bg-elevated"
          aria-label="알림 닫기"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
