import { AlertTriangle, CloudDownload, Download, KeyRound, UploadCloud } from 'lucide-react';
import { useState } from 'react';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from './BottomSheet';

export function ConflictModal() {
  const conflict = useWineStore((s) => s.conflict);
  const syncStatus = useWineStore((s) => s.syncStatus);
  const resolveConflict = useWineStore((s) => s.resolveConflict);
  const reauthenticateAndSync = useWineStore((s) => s.reauthenticateAndSync);
  const [busy, setBusy] = useState(false);

  if (!conflict) return null;

  const formatTs = (ts: string | null) => {
    if (!ts) return '기록 없음';
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? ts : d.toLocaleString('ko-KR');
  };

  const handleResolve = async (action: 'pull_remote' | 'force_overwrite' | 'download_local') => {
    if (busy) return;
    setBusy(true);
    try {
      await resolveConflict(action);
    } finally {
      setBusy(false);
    }
  };

  const handleReauth = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await reauthenticateAndSync();
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={Boolean(conflict)}
      onClose={() => undefined}
      dismissible={false}
      title="다른 기기에서 먼저 수정된 기록이 있어요"
      subtitle="셀러 기록이 다른 기기에서 먼저 변경되었습니다."
    >
      <div className="space-y-4">
        <div className="rounded-xl border border-status-danger/30 bg-status-danger/10 p-3.5 text-sm text-primary">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-status-danger" />
            <div className="space-y-1 text-xs leading-relaxed">
              <p className="font-semibold">덮어쓰기를 막기 위해 자동 저장을 잠시 멈췄습니다.</p>
              <p className="text-secondary tabular-nums">
                이 기기 기준: <strong className="text-primary">{formatTs(conflict.expectedModifiedTime)}</strong>
              </p>
              <p className="text-secondary tabular-nums">
                Google Drive 최신: <strong className="text-primary">{formatTs(conflict.remoteModifiedTime)}</strong>
              </p>
            </div>
          </div>
        </div>

        {syncStatus === 'auth_required' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/40 bg-status-warn/[0.12] px-3.5 py-2.5 text-xs">
            <span className="font-semibold text-primary">
              로그인이 만료되었습니다. 다시 로그인한 뒤 선택해 주세요.
            </span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleReauth()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover disabled:opacity-50"
            >
              <KeyRound className="h-3.5 w-3.5" />
              <span>다시 로그인</span>
            </button>
          </div>
        )}

        <div className="space-y-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResolve('pull_remote')}
            className="flex w-full items-center gap-3 rounded-xl bg-forest px-4 py-3 text-left text-white transition-colors hover:bg-forest-hover disabled:opacity-50"
          >
            <CloudDownload className="h-5 w-5 shrink-0" />
            <div>
              <div className="text-sm font-bold">최신 기록 불러오기 (권장)</div>
              <div className="text-xs opacity-90">방금 변경한 내용을 취소하고 Google Drive 최신 기록으로 맞춥니다.</div>
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResolve('force_overwrite')}
            className="flex w-full items-center gap-3 rounded-xl border border-burgundy/40 bg-burgundy/10 px-4 py-3 text-left text-primary transition-colors hover:bg-burgundy/15 disabled:opacity-50"
          >
            <UploadCloud className="h-5 w-5 shrink-0 text-burgundy" />
            <div>
              <div className="text-sm font-bold text-burgundy">이 기기 기록으로 덮어쓰기</div>
              <div className="text-xs text-secondary">
                기존 Google Drive 기록은 백업으로 보관한 뒤 현재 기록으로 저장합니다.
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleResolve('download_local')}
            className="flex w-full items-center gap-3 rounded-xl border border-subtle bg-elevated px-4 py-3 text-left text-primary transition-colors hover:bg-surface disabled:opacity-50"
          >
            <Download className="h-5 w-5 shrink-0 text-secondary" />
            <div>
              <div className="text-sm font-semibold">현재 기록 파일로 저장</div>
              <div className="text-xs text-secondary">현재 화면의 셀러 기록을 백업 파일로 저장합니다.</div>
            </div>
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
