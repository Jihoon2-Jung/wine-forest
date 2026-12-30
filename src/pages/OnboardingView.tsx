import {
  Cloud,
  FileUp,
  Moon,
  Smartphone,
  Sparkles,
  Sprout,
  Sun,
} from 'lucide-react';
import { useRef, useState } from 'react';
import { isGoogleAuthConfigured } from '@/services/auth/googleAuth';
import { useWineStore } from '@/store/useWineStore';
import { parseWineDatabase } from '@/types/validation';
import { ToastBar } from '@/components/common/ToastBar';

export function OnboardingView() {
  const connectGoogleAndLoad = useWineStore((s) => s.connectGoogleAndLoad);
  const startLocalTestMode = useWineStore((s) => s.startLocalTestMode);
  const initEmptyCellar = useWineStore((s) => s.initEmptyCellar);
  const importJsonDatabase = useWineStore((s) => s.importJsonDatabase);
  const googleConnected = useWineStore((s) => s.googleConnected);
  const theme = useWineStore((s) => s.theme);
  const toggleTheme = useWineStore((s) => s.toggleTheme);
  const showToast = useWineStore((s) => s.showToast);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [importTargetMode, setImportTargetMode] = useState<'google_drive' | 'local_test'>('google_drive');
  const clientIdReady = isGoogleAuthConfigured();

  const handleGoogleStart = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await connectGoogleAndLoad();
    } finally {
      setBusy(false);
    }
  };

  const handleInitEmpty = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await initEmptyCellar();
    } finally {
      setBusy(false);
    }
  };

  const handleStartLocal = async (withDemo: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      await startLocalTestMode(withDemo);
    } finally {
      setBusy(false);
    }
  };

  const triggerJsonImport = (mode: 'google_drive' | 'local_test') => {
    if (busy) return;
    setImportTargetMode(mode);
    fileInputRef.current?.click();
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || busy) return;

    setBusy(true);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as unknown;
      const validated = parseWineDatabase(parsed);
      useWineStore.setState({ storageMode: importTargetMode });
      await importJsonDatabase(validated);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '올바른 백업 파일이 아닙니다.';
      showToast(`파일을 불러오지 못했습니다: ${msg}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center justify-center bg-canvas px-4 pt-[calc(2.5rem+env(safe-area-inset-top,0px))] pb-[calc(2.5rem+env(safe-area-inset-bottom,0px))] text-primary">
      <button
        type="button"
        onClick={toggleTheme}
        className="absolute right-5 top-[calc(1.25rem+env(safe-area-inset-top,0px))] rounded-full border border-subtle bg-surface p-2.5 text-secondary shadow-card hover:text-primary"
        aria-label="테마 전환"
      >
        {theme === 'dark' ? <Sun className="h-5 w-5" /> : <Moon className="h-5 w-5" />}
      </button>

      <div className="w-full max-w-md space-y-5">
        {/* Hero */}
        <div className="text-center">
          <img
            src={`${import.meta.env.BASE_URL}favicon.svg`}
            alt="Wine Forest"
            className="mx-auto h-16 w-16 rounded-2xl shadow-card-hover"
          />
          <h1 className="mt-4 font-serif text-3xl font-bold tracking-tight text-primary">
            Wine Forest
          </h1>
          <p className="mt-1.5 text-sm text-secondary">
            나만의 와인 셀러 · 배치도 · 시음 기록
          </p>
        </div>

        {/* Google 계정으로 시작 */}
        <div className="space-y-4 rounded-3xl border border-subtle bg-surface p-6 shadow-card">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-forest/[0.12] text-forest">
              <Cloud className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-primary">Google 계정으로 시작</h2>
              <p className="text-xs text-secondary">
                내 Google Drive에 저장되어 여러 기기에서 이어서 관리할 수 있습니다.
              </p>
            </div>
          </div>

          {!googleConnected ? (
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={busy || !clientIdReady}
                onClick={() => void handleGoogleStart()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-forest px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Cloud className="h-4 w-4" />
                <span>{busy ? '연결 확인 중...' : 'Google로 계속하기'}</span>
              </button>

              {!clientIdReady && (
                <p className="rounded-xl bg-elevated px-3 py-2 text-[11px] leading-relaxed text-secondary">
                  현재 Google 로그인을 사용할 수 없는 환경입니다. 아래에서 로그인 없이 바로 시작해 보세요.
                </p>
              )}
            </div>
          ) : (
            <div className="space-y-2.5 pt-1">
              <p className="rounded-xl bg-forest/10 px-3 py-2 text-xs font-medium text-forest">
                Google 계정이 연결되었습니다. 시작 방법을 선택해 주세요.
              </p>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleInitEmpty()}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-forest px-4 py-3 text-sm font-bold text-white hover:bg-forest-hover disabled:opacity-50"
              >
                <Sprout className="h-4 w-4" />
                <span>새 셀러로 시작하기</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => triggerJsonImport('google_drive')}
                className="flex w-full items-center justify-center gap-2 rounded-xl border border-subtle bg-elevated px-4 py-3 text-sm font-bold text-primary hover:bg-surface disabled:opacity-50"
              >
                <FileUp className="h-4 w-4 text-forest" />
                <span>백업 파일 불러오기</span>
              </button>
              <p className="text-center text-[11px] leading-relaxed text-secondary">
                기존 백업 파일은 Google Drive에 직접 올리지 말고 위 버튼으로 불러와 주세요.
              </p>
            </div>
          )}
        </div>

        {/* 로그인 없이 둘러보기 */}
        <div className="space-y-3 rounded-3xl border border-subtle bg-surface p-5 shadow-card">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-gold/15 text-gold">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-primary">로그인 없이 둘러보기</h2>
              <p className="text-xs text-secondary">
                이 기기에만 저장되며, 설정에서 언제든 Google 계정으로 연결할 수 있습니다.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartLocal(true)}
              className="flex items-center justify-center gap-1.5 rounded-xl bg-gold px-3.5 py-2.5 text-xs font-bold text-white transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Sparkles className="h-4 w-4" />
              <span>샘플 와인으로 체험</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleStartLocal(false)}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-xs font-bold text-primary hover:bg-surface disabled:opacity-50"
            >
              <Sprout className="h-4 w-4 text-forest" />
              <span>빈 셀러로 시작</span>
            </button>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => triggerJsonImport('local_test')}
            className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-subtle py-2 text-xs font-semibold text-secondary hover:border-forest hover:text-forest"
          >
            <FileUp className="h-3.5 w-3.5" />
            <span>백업 파일 불러오기</span>
          </button>
        </div>
      </div>

      <input
        ref={fileInputRef}
        type="file"
        accept=".json,application/json,text/plain,*/*"
        className="hidden"
        onChange={(e) => void handleFileSelected(e)}
      />

      <ToastBar />
    </div>
  );
}
