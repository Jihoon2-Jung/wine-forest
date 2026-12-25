import { Eye, EyeOff, Moon, Settings, Share2, Sun } from 'lucide-react';
import { useCallback } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useWineStore } from '@/store/useWineStore';
import { SyncBadge } from '@/components/common/SyncBadge';

/**
 * 상단/사이드바 "Wine Forest" 브랜드 버튼 클릭 시 처음 들어오는 홈(목록) 화면으로 복귀한다.
 * - 검색어·필터·정렬을 기본 상태로 초기화하고, 열린 공유/입고 모달과 포커스된 키보드를 정리한 뒤 '/' 최상단으로 이동
 */
export function useGoHome() {
  const resetFilters = useWineStore((s) => s.resetFilters);
  const closeShareModal = useWineStore((s) => s.closeShareModal);
  const closeQuickAdd = useWineStore((s) => s.closeQuickAdd);
  const location = useLocation();
  const navigate = useNavigate();

  return useCallback(() => {
    resetFilters();
    closeShareModal();
    closeQuickAdd();
    if (
      typeof document !== 'undefined' &&
      (document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement)
    ) {
      document.activeElement.blur();
    }
    if (location.pathname !== '/') {
      navigate('/');
    }
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [closeQuickAdd, closeShareModal, location.pathname, navigate, resetFilters]);
}

export function TopHeader() {
  const isPrivacyMode = useWineStore((s) => s.isPrivacyMode);
  const togglePrivacyMode = useWineStore((s) => s.togglePrivacyMode);
  const theme = useWineStore((s) => s.theme);
  const toggleTheme = useWineStore((s) => s.toggleTheme);
  const openShareModal = useWineStore((s) => s.openShareModal);
  const goHome = useGoHome();
  const location = useLocation();
  const isInventory = location.pathname === '/';
  const isSettings = location.pathname === '/settings';

  return (
    <header className="sticky top-0 z-30 border-b border-subtle bg-surface/90 backdrop-blur-md pt-safe lg:hidden">
      <div className="flex h-14 items-center justify-between px-3.5">
        <button
          type="button"
          onClick={goHome}
          aria-label="Wine Forest 홈으로 이동"
          title="처음 홈(목록) 화면으로 돌아가기"
          className="flex min-w-0 items-center gap-2 rounded-lg py-1 pr-1 text-left transition-opacity active:opacity-75"
        >
          <img
            src={`${import.meta.env.BASE_URL}favicon.svg`}
            alt="Wine Forest"
            className="h-8 w-8 shrink-0 rounded-lg shadow-sm"
          />
          <div className="min-w-0 leading-tight">
            <span className="block truncate font-serif text-sm font-bold tracking-tight text-primary">
              Wine Forest
            </span>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-0.5">
          <SyncBadge compact />

          <button
            type="button"
            onClick={togglePrivacyMode}
            className={`rounded-full p-2 transition-colors ${
              isPrivacyMode
                ? 'bg-burgundy/15 text-burgundy'
                : 'text-secondary hover:bg-elevated hover:text-primary'
            }`}
            aria-label={isPrivacyMode ? '가격 표시하기' : '가격 숨기기'}
            title={isPrivacyMode ? '가격 숨김 켜짐 (클릭하여 해제)' : '가격 숨김 끄기 (클릭하여 숨김)'}
          >
            {isPrivacyMode ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
          </button>

          <button
            type="button"
            onClick={toggleTheme}
            className="rounded-full p-2 text-secondary transition-colors hover:bg-elevated hover:text-primary"
            aria-label={theme === 'dark' ? '라이트 모드로 전환' : '다크 모드로 전환'}
            title={theme === 'dark' ? '라이트 모드' : '다크 모드'}
          >
            {theme === 'dark' ? <Sun className="h-[18px] w-[18px]" /> : <Moon className="h-[18px] w-[18px]" />}
          </button>

          {isInventory && (
            <button
              type="button"
              onClick={openShareModal}
              className="rounded-full p-2 text-secondary transition-colors hover:bg-elevated hover:text-primary"
              aria-label="와인 리스트 공유"
              title="현재 와인 리스트를 읽기 전용 링크로 공유"
            >
              <Share2 className="h-[18px] w-[18px]" />
            </button>
          )}

          <Link
            to="/settings"
            className={`rounded-full p-2 transition-colors ${
              isSettings
                ? 'bg-forest/15 text-forest'
                : 'text-secondary hover:bg-elevated hover:text-primary'
            }`}
            aria-label="설정"
            title="설정"
          >
            <Settings className="h-[18px] w-[18px]" />
          </Link>
        </div>
      </div>
    </header>
  );
}
