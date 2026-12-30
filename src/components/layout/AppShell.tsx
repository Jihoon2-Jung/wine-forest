import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowUp, KeyRound } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { isNativeAuth } from '@/services/auth/googleAuth';
import { initAndroidBackButton, initAppLifecycleListeners } from '@/services/native/nativeBridge';
import { useWineStore } from '@/store/useWineStore';
import { ConflictModal } from '@/components/common/ConflictModal';
import { ToastBar } from '@/components/common/ToastBar';
import { QuickAddModal } from '@/components/wines/QuickAddModal';
import { BottomNav } from './BottomNav';
import { DesktopSidebar } from './DesktopSidebar';
import { TopHeader } from './TopHeader';

export function AppShell({ children }: { children: ReactNode }) {
  const syncStatus = useWineStore((s) => s.syncStatus);
  const hasUnsyncedChanges = useWineStore((s) => s.hasUnsyncedChanges);
  const storageMode = useWineStore((s) => s.storageMode);
  const reauthenticateAndSync = useWineStore((s) => s.reauthenticateAndSync);
  const syncOnForegroundResume = useWineStore((s) => s.syncOnForegroundResume);
  const showToast = useWineStore((s) => s.showToast);
  const pendingCellarShelfId = useWineStore((s) => s.pendingCellarShelfId);

  const [showScrollTop, setShowScrollTop] = useState(false);

  const location = useLocation();
  const navigate = useNavigate();
  const pathnameRef = useRef(location.pathname);
  pathnameRef.current = location.pathname;

  // 와인 상세 시트 등에서 특정 셀러 선반 열기를 요청하면 /cellar로 자동 이동
  useEffect(() => {
    if (pendingCellarShelfId && location.pathname !== '/cellar') {
      navigate('/cellar');
    }
  }, [pendingCellarShelfId, location.pathname, navigate]);

  // 스크롤 400px 초과 시 우측 하단 '맨 위로 이동' 플로팅 버튼 표시
  useEffect(() => {
    const updateScrollTopVisibility = () => {
      setShowScrollTop(window.scrollY > 400);
    };
    updateScrollTopVisibility();
    window.addEventListener('scroll', updateScrollTopVisibility, { passive: true });
    return () => {
      window.removeEventListener('scroll', updateScrollTopVisibility);
    };
  }, [location.pathname]);

  useEffect(() => {
    let active = true;
    let cleanupBack: (() => void) | undefined;
    let cleanupLifecycle: (() => void) | undefined;

    void initAndroidBackButton({
      getPathname: () => pathnameRef.current,
      navigateBack: () => navigate(-1),
      navigateHome: () => navigate('/', { replace: true }),
      showExitHint: () => showToast('한 번 더 누르면 앱이 종료됩니다.', 'info'),
    }).then((fn) => {
      if (active) {
        cleanupBack = fn;
      } else {
        fn();
      }
    });

    void initAppLifecycleListeners({
      onResume: () => {
        void syncOnForegroundResume();
      },
      onCameraRestored: () => {
        showToast('메모리 부족으로 화면이 재시작되어 방금 촬영한 사진을 다시 선택해 주세요.', 'warning');
      },
    }).then((fn) => {
      if (active) {
        cleanupLifecycle = fn;
      } else {
        fn();
      }
    });

    return () => {
      active = false;
      cleanupBack?.();
      cleanupLifecycle?.();
    };
  }, [navigate, showToast, syncOnForegroundResume]);

  const showReauthBanner =
    storageMode === 'google_drive' && (syncStatus === 'auth_required' || hasUnsyncedChanges);
  const nativeAuth = isNativeAuth();

  return (
    <div className="min-h-dvh bg-canvas text-primary">
      <DesktopSidebar />
      <TopHeader />

      <div className="lg:pl-60">
        {/* R2 보강: 팝업 차단 없이 동기 클릭 제스처로 즉시 Google 재인증 + 대기 변경사항 업로드 */}
        {showReauthBanner && (
          <div className="border-b border-status-warn/30 bg-status-warn/[0.12] px-4 py-2.5">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-primary">
                {hasUnsyncedChanges
                  ? '저장되지 않은 변경사항이 있어요. 다시 로그인하면 Google Drive에 저장됩니다.'
                  : nativeAuth
                    ? '로그인이 만료되었어요. 다시 로그인하면 자동으로 동기화됩니다.'
                    : '로그인이 만료되었어요. 조회는 계속 가능하며 변경 시 다시 로그인이 필요합니다.'}
              </span>
              <button
                type="button"
                onClick={() => void reauthenticateAndSync()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-forest px-3 py-1.5 text-xs font-bold text-white transition-colors hover:bg-forest-hover"
              >
                <KeyRound className="h-3.5 w-3.5" />
                <span>{hasUnsyncedChanges ? '다시 로그인하고 저장' : '다시 로그인'}</span>
              </button>
            </div>
          </div>
        )}

        <main className="mx-auto max-w-7xl px-4 pt-3.5 pb-[calc(5.5rem+env(safe-area-inset-bottom,0px))] lg:px-8 lg:py-7">
          {children}
        </main>
      </div>

      {showScrollTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          aria-label="맨 위로 이동"
          title="맨 위로 이동"
          className="fixed right-4 bottom-[calc(5rem+env(safe-area-inset-bottom,0px))] z-20 flex h-10 w-10 items-center justify-center rounded-full border border-subtle bg-surface/95 text-primary shadow-card backdrop-blur-md transition-all hover:border-forest/50 hover:text-forest active:scale-95 lg:right-6 lg:bottom-6"
        >
          <ArrowUp className="h-[18px] w-[18px]" />
        </button>
      )}

      <BottomNav />
      <QuickAddModal />
      <ConflictModal />
      <ToastBar hasSidebar />
    </div>
  );
}
