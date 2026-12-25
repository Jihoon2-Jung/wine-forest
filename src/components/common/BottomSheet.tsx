import { useEffect, useRef, type ReactNode } from 'react';
import { Copy, X } from 'lucide-react';

interface ModalStackEntry {
  id: symbol;
  isDismissible: () => boolean;
  onEscape: () => void;
}

const modalStack: ModalStackEntry[] = [];
let savedHtmlOverflow: string | null = null;
let savedHtmlOverscroll: string | null = null;
let savedBodyOverflow: string | null = null;
let savedBodyOverscroll: string | null = null;
let keydownBound = false;

function handleGlobalModalKeyDown(e: KeyboardEvent) {
  if (e.key !== 'Escape') return;
  const top = modalStack[modalStack.length - 1];
  if (top && top.isDismissible()) {
    e.preventDefault();
    top.onEscape();
  }
}

/**
 * Android 하드웨어/제스처 뒤로가기 시 최상단 모달(BottomSheet/ConfirmDialog/PhotoLightbox)을 닫는다.
 * 닫을 수 없는 모달(ConflictModal 등)이 열려 있을 때도 true를 반환해 배경 라우트 이탈을 방지한다.
 */
export function handleTopModalBack(): boolean {
  const top = modalStack[modalStack.length - 1];
  if (!top) return false;
  if (top.isDismissible()) {
    top.onEscape();
  }
  return true;
}

export function registerModalLayer(
  isDismissible: () => boolean,
  onEscape: () => void,
): () => void {
  const id = Symbol('modal');
  if (modalStack.length === 0) {
    // html에 overflow-x: clip이 적용된 환경에서는 body.overflow만 잠가도 <html> 뷰포트 스크롤이 풀려 있으므로
    // <html>과 <body> 양쪽의 overflow · overscrollBehavior를 함께 잠근다.
    savedHtmlOverflow = document.documentElement.style.overflow;
    savedHtmlOverscroll = document.documentElement.style.overscrollBehavior;
    savedBodyOverflow = document.body.style.overflow;
    savedBodyOverscroll = document.body.style.overscrollBehavior;
    document.documentElement.style.overflow = 'hidden';
    document.documentElement.style.overscrollBehavior = 'none';
    document.body.style.overflow = 'hidden';
    document.body.style.overscrollBehavior = 'none';
  }
  modalStack.push({ id, isDismissible, onEscape });
  if (!keydownBound) {
    document.addEventListener('keydown', handleGlobalModalKeyDown);
    keydownBound = true;
  }

  return () => {
    const idx = modalStack.findIndex((entry) => entry.id === id);
    if (idx !== -1) {
      modalStack.splice(idx, 1);
    }
    if (modalStack.length === 0) {
      document.documentElement.style.overflow = savedHtmlOverflow ?? '';
      document.documentElement.style.overscrollBehavior = savedHtmlOverscroll ?? '';
      document.body.style.overflow = savedBodyOverflow ?? '';
      document.body.style.overscrollBehavior = savedBodyOverscroll ?? '';
      savedHtmlOverflow = null;
      savedHtmlOverscroll = null;
      savedBodyOverflow = null;
      savedBodyOverscroll = null;
      if (keydownBound) {
        document.removeEventListener('keydown', handleGlobalModalKeyDown);
        keydownBound = false;
      }
    }
  };
}

function isScrollableOverflowValue(value: string): boolean {
  return value === 'auto' || value === 'scroll' || value === 'overlay';
}

function canScrollWithinPanel(
  startEl: Element | null,
  panelEl: HTMLElement,
  dx: number,
  dy: number,
): boolean {
  const isHorizontalDominant = Math.abs(dx) > Math.abs(dy);
  let cur: Element | null = startEl;

  while (cur && panelEl.contains(cur)) {
    if (cur instanceof HTMLElement) {
      const style = window.getComputedStyle(cur);

      if (isHorizontalDominant && isScrollableOverflowValue(style.overflowX)) {
        const canScrollX = cur.scrollWidth > cur.clientWidth + 1;
        if (canScrollX) {
          const draggingRight = dx > 0;
          const draggingLeft = dx < 0;
          const atLeft = cur.scrollLeft <= 0;
          const atRight = cur.scrollLeft + cur.clientWidth >= cur.scrollWidth - 1;
          if ((draggingRight && !atLeft) || (draggingLeft && !atRight)) {
            return true;
          }
        }
      }

      if (!isHorizontalDominant && isScrollableOverflowValue(style.overflowY)) {
        const canScrollY = cur.scrollHeight > cur.clientHeight + 1;
        if (canScrollY) {
          const draggingDown = dy > 0;
          const draggingUp = dy < 0;
          const atTop = cur.scrollTop <= 0;
          const atBottom = cur.scrollTop + cur.clientHeight >= cur.scrollHeight - 1;
          if ((draggingDown && !atTop) || (draggingUp && !atBottom)) {
            return true;
          }
        }
      }
    }

    if (cur === panelEl) break;
    cur = cur.parentElement;
  }

  return false;
}

interface BottomSheetProps {
  open: boolean;
  onClose: () => void;
  title?: string;
  subtitle?: string;
  onTitleClick?: () => void;
  titleHint?: string;
  maxWidthClass?: string;
  dismissible?: boolean;
  children: ReactNode;
  footer?: ReactNode;
}

export function BottomSheet({
  open,
  onClose,
  title,
  subtitle,
  onTitleClick,
  titleHint,
  maxWidthClass = 'md:max-w-xl',
  dismissible = true,
  children,
  footer,
}: BottomSheetProps) {
  const latestOnCloseRef = useRef(onClose);
  latestOnCloseRef.current = onClose;
  const dismissibleRef = useRef(dismissible);
  dismissibleRef.current = dismissible;
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    return registerModalLayer(
      () => dismissibleRef.current,
      () => latestOnCloseRef.current(),
    );
  }, [open]);

  // iOS WKWebView / 모바일 브라우저 배경 스크롤 누수 방지:
  // 카드 내부에 실제로 스크롤 가능한 여유가 있을 때만 터치 이동을 허용하고,
  // 배경(Backdrop)·헤더·푸터·짧은 카드·스크롤 경계 초과 드래그는 차단한다.
  useEffect(() => {
    if (!open) return;
    const overlay = overlayRef.current;
    if (!overlay) return;

    let lastTouch: { x: number; y: number } | null = null;

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length === 1) {
        lastTouch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      } else {
        lastTouch = null;
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!e.cancelable) return;
      const targetEl = e.target instanceof Element ? e.target : null;
      const closestDialog = targetEl?.closest('[role="dialog"]');
      if (closestDialog && closestDialog !== overlay) return;

      if (e.touches.length !== 1) {
        e.preventDefault();
        return;
      }

      if (targetEl instanceof HTMLInputElement && targetEl.type === 'range') {
        return;
      }

      const touch = e.touches[0];
      if (!lastTouch) {
        lastTouch = { x: touch.clientX, y: touch.clientY };
        return;
      }

      const dx = touch.clientX - lastTouch.x;
      const dy = touch.clientY - lastTouch.y;
      lastTouch = { x: touch.clientX, y: touch.clientY };

      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) {
        return;
      }

      const panel = panelRef.current;
      if (!panel || !targetEl || !panel.contains(targetEl)) {
        e.preventDefault();
        return;
      }

      if (!canScrollWithinPanel(targetEl, panel, dx, dy)) {
        e.preventDefault();
      }
    };

    const handleTouchEnd = () => {
      lastTouch = null;
    };

    overlay.addEventListener('touchstart', handleTouchStart, { passive: true });
    overlay.addEventListener('touchmove', handleTouchMove, { passive: false });
    overlay.addEventListener('touchend', handleTouchEnd, { passive: true });
    overlay.addEventListener('touchcancel', handleTouchEnd, { passive: true });

    return () => {
      overlay.removeEventListener('touchstart', handleTouchStart);
      overlay.removeEventListener('touchmove', handleTouchMove);
      overlay.removeEventListener('touchend', handleTouchEnd);
      overlay.removeEventListener('touchcancel', handleTouchEnd);
    };
  }, [open]);

  if (!open) return null;

  return (
    <div
      ref={overlayRef}
      className="fixed inset-0 z-50 flex items-end justify-center overscroll-none md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
    >
      {/* Backdrop */}
      <div
        className="fixed inset-0 touch-none bg-black/50 backdrop-blur-[2px] transition-opacity"
        onClick={dismissible ? () => latestOnCloseRef.current() : undefined}
      />

      {/* Sheet / Dialog Panel */}
      <div
        ref={panelRef}
        className={`relative z-10 flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-subtle bg-surface shadow-sheet md:max-h-[88dvh] md:rounded-2xl ${maxWidthClass}`}
      >
        {/* Mobile Handle */}
        <div className="flex touch-none justify-center pt-2.5 pb-1 md:hidden">
          <div className="h-1 w-10 rounded-full bg-subtle" />
        </div>

        {/* Header */}
        {(title || subtitle) && (
          <div className="flex touch-none items-start justify-between gap-3 border-b border-subtle px-5 py-3.5">
            <div className="min-w-0 flex-1">
              {title &&
                (onTitleClick ? (
                  <h2 className="break-words text-base font-bold leading-snug text-primary md:text-lg">
                    <button
                      type="button"
                      onClick={onTitleClick}
                      title={titleHint}
                      className="group inline text-left transition-colors hover:text-forest active:opacity-75"
                    >
                      <span>{title}</span>
                      <Copy
                        className="ml-1.5 inline h-3.5 w-3.5 align-middle text-secondary/70 transition-colors group-hover:text-forest"
                        aria-hidden="true"
                      />
                    </button>
                  </h2>
                ) : (
                  <h2 className="break-words text-base font-bold leading-snug text-primary md:text-lg">
                    {title}
                  </h2>
                ))}
              {subtitle && (
                <p className="mt-0.5 break-words text-xs leading-snug text-secondary">{subtitle}</p>
              )}
            </div>
            {dismissible && (
              <button
                type="button"
                onClick={onClose}
                className="shrink-0 rounded-full p-1.5 text-secondary hover:bg-elevated hover:text-primary transition-colors"
                aria-label="닫기"
              >
                <X className="h-5 w-5" />
              </button>
            )}
          </div>
        )}

        {/* Body */}
        <div
          className={
            footer
              ? 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4'
              : 'min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]'
          }
        >
          {children}
        </div>

        {/* Footer */}
        {footer && (
          <div className="touch-none border-t border-subtle bg-surface px-5 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom,0px))]">
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
