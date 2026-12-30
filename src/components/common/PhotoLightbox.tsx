import { X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { usePhotoUrl } from '@/services/media/photoLoader';
import { registerModalLayer } from './BottomSheet';

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;
const ZOOM_EPSILON = 0.02;
const DOUBLE_TAP_MAX_DELAY_MS = 300;
const DOUBLE_TAP_MAX_DISTANCE_PX = 36;
const TAP_MAX_MOVE_PX = 12;
const SYNTHETIC_CLICK_GUARD_MS = 450;

export interface LightboxTransform {
  scale: number;
  x: number;
  y: number;
}

export interface LightboxBounds {
  stageWidth: number;
  stageHeight: number;
  baseWidth: number;
  baseHeight: number;
}

const IDENTITY_TRANSFORM: LightboxTransform = { scale: 1, x: 0, y: 0 };

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function clampLightboxTransform(
  transform: LightboxTransform,
  bounds: LightboxBounds,
): LightboxTransform {
  const scale = clamp(transform.scale, MIN_SCALE, MAX_SCALE);
  if (scale <= MIN_SCALE + 0.001) {
    return IDENTITY_TRANSFORM;
  }

  const hasValidBounds =
    bounds.stageWidth > 0 &&
    bounds.stageHeight > 0 &&
    bounds.baseWidth > 0 &&
    bounds.baseHeight > 0;

  if (!hasValidBounds) {
    return { scale, x: transform.x, y: transform.y };
  }

  const maxX = Math.max(0, (bounds.baseWidth * scale - bounds.stageWidth) / 2);
  const maxY = Math.max(0, (bounds.baseHeight * scale - bounds.stageHeight) / 2);

  return {
    scale,
    x: clamp(transform.x, -maxX, maxX),
    y: clamp(transform.y, -maxY, maxY),
  };
}

/**
 * 스테이지 중앙 기준 오프셋 (focalOffsetFromX, focalOffsetFromY)에 있던 이미지 지점이
 * 배율 변경 후 (focalOffsetToX, focalOffsetToY) 위치에 유지되도록 변환을 계산한다.
 */
export function computeFocalZoomTransform(
  current: LightboxTransform,
  nextScale: number,
  focalOffsetFromX: number,
  focalOffsetFromY: number,
  focalOffsetToX: number,
  focalOffsetToY: number,
  bounds: LightboxBounds,
): LightboxTransform {
  const clampedScale = clamp(nextScale, MIN_SCALE, MAX_SCALE);
  if (clampedScale <= MIN_SCALE + 0.001) {
    return IDENTITY_TRANSFORM;
  }
  const ratio = clampedScale / Math.max(current.scale, MIN_SCALE);
  const rawX = focalOffsetToX - (focalOffsetFromX - current.x) * ratio;
  const rawY = focalOffsetToY - (focalOffsetFromY - current.y) * ratio;
  return clampLightboxTransform({ scale: clampedScale, x: rawX, y: rawY }, bounds);
}

function getTouchDistance(t1: Touch, t2: Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

function getTouchMidpoint(t1: Touch, t2: Touch): { x: number; y: number } {
  return {
    x: (t1.clientX + t2.clientX) / 2,
    y: (t1.clientY + t2.clientY) / 2,
  };
}

/**
 * 터치(touchend)로 라이트박스를 닫은 직후 WebView/모바일 브라우저가 지연 합성 click을
 * 하위 시트 버튼(소비/삭제 등)으로 관통시키는 Ghost-Click을 차단
 * - 새 touchstart가 시작되면 즉시 해제해 의도적인 연속 탭은 지연 없이 통과
 */
function suppressGhostClickAfterTouchClose(): void {
  if (typeof window === 'undefined') return;
  let timerId = 0;
  const cleanup = () => {
    window.removeEventListener('click', blockClick, true);
    window.removeEventListener('touchstart', onNextTouchStart, true);
    window.clearTimeout(timerId);
  };
  const blockClick = (ev: MouseEvent) => {
    ev.preventDefault();
    ev.stopPropagation();
    cleanup();
  };
  const onNextTouchStart = () => {
    cleanup();
  };
  timerId = window.setTimeout(cleanup, SYNTHETIC_CLICK_GUARD_MS);
  window.addEventListener('click', blockClick, true);
  window.addEventListener('touchstart', onNextTouchStart, true);
}

interface PhotoLightboxProps {
  fileId: string | null;
  alt?: string;
  onClose: () => void;
}

export function PhotoLightbox({ fileId, alt = '와인 사진', onClose }: PhotoLightboxProps) {
  const url = usePhotoUrl(fileId);
  const latestOnCloseRef = useRef(onClose);
  latestOnCloseRef.current = onClose;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);

  const [transform, setTransform] = useState<LightboxTransform>(IDENTITY_TRANSFORM);
  const [isAnimating, setIsAnimating] = useState(false);
  const [isDraggingMouse, setIsDraggingMouse] = useState(false);

  const transformRef = useRef<LightboxTransform>(IDENTITY_TRANSFORM);
  transformRef.current = transform;

  const lastTapRef = useRef<{ time: number; x: number; y: number } | null>(null);
  const lastTouchEndTimeRef = useRef(0);
  const suppressNextClickRef = useRef(false);

  const touchStateRef = useRef<{
    mode: 'idle' | 'tap-candidate' | 'pan' | 'pinch';
    hadMultiTouch: boolean;
    moved: boolean;
    startedOnImage: boolean;
    startX: number;
    startY: number;
    startTransform: LightboxTransform;
    pinchStartDistance: number;
    pinchStartMidOffsetX: number;
    pinchStartMidOffsetY: number;
  }>({
    mode: 'idle',
    hadMultiTouch: false,
    moved: false,
    startedOnImage: false,
    startX: 0,
    startY: 0,
    startTransform: IDENTITY_TRANSFORM,
    pinchStartDistance: 0,
    pinchStartMidOffsetX: 0,
    pinchStartMidOffsetY: 0,
  });

  const mouseDragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    startTransform: LightboxTransform;
  }>({
    active: false,
    moved: false,
    startX: 0,
    startY: 0,
    startTransform: IDENTITY_TRANSFORM,
  });

  const getBounds = useCallback((): LightboxBounds => {
    const stage = stageRef.current;
    const img = imgRef.current;
    if (!stage || !img) {
      return { stageWidth: 0, stageHeight: 0, baseWidth: 0, baseHeight: 0 };
    }
    const stageRect = stage.getBoundingClientRect();
    const imgRect = img.getBoundingClientRect();
    const stageWidth = stage.clientWidth || stageRect.width;
    const stageHeight = stage.clientHeight || stageRect.height;
    const currentScale = Math.max(transformRef.current.scale, MIN_SCALE);
    const baseWidth = img.offsetWidth || imgRect.width / currentScale;
    const baseHeight = img.offsetHeight || imgRect.height / currentScale;
    return { stageWidth, stageHeight, baseWidth, baseHeight };
  }, []);

  const getStageOffset = useCallback((clientX: number, clientY: number) => {
    const stage = stageRef.current;
    if (!stage) return { x: 0, y: 0 };
    const rect = stage.getBoundingClientRect();
    return {
      x: clientX - (rect.left + rect.width / 2),
      y: clientY - (rect.top + rect.height / 2),
    };
  }, []);

  const applyTransform = useCallback((next: LightboxTransform, animated: boolean) => {
    setIsAnimating(animated);
    transformRef.current = next;
    setTransform(next);
  }, []);

  const resetZoom = useCallback(
    (animated = true) => {
      applyTransform(IDENTITY_TRANSFORM, animated);
    },
    [applyTransform],
  );

  const toggleDoubleTapZoom = useCallback(
    (clientX: number, clientY: number, onImage: boolean) => {
      const current = transformRef.current;
      if (current.scale > MIN_SCALE + ZOOM_EPSILON) {
        resetZoom(true);
        return;
      }
      if (!onImage) return;
      const offset = getStageOffset(clientX, clientY);
      const next = computeFocalZoomTransform(
        IDENTITY_TRANSFORM,
        DOUBLE_TAP_SCALE,
        offset.x,
        offset.y,
        offset.x,
        offset.y,
        getBounds(),
      );
      applyTransform(next, true);
    },
    [applyTransform, getBounds, getStageOffset, resetZoom],
  );

  // 모달 스택 등록 (Escape / Android 뒤로가기 / body 스크롤 잠금)
  useEffect(() => {
    if (!fileId) return;
    return registerModalLayer(
      () => true,
      () => latestOnCloseRef.current(),
    );
  }, [fileId]);

  // 사진이 열리거나 바뀔 때마다 배율·제스처 상태 초기화
  useEffect(() => {
    transformRef.current = IDENTITY_TRANSFORM;
    setTransform(IDENTITY_TRANSFORM);
    setIsAnimating(false);
    setIsDraggingMouse(false);
    lastTapRef.current = null;
    suppressNextClickRef.current = false;
    touchStateRef.current.mode = 'idle';
    touchStateRef.current.hadMultiTouch = false;
    touchStateRef.current.moved = false;
    mouseDragRef.current.active = false;
  }, [fileId, url]);

  // 화면 회전·리사이즈 시 확대 오프셋 재보정
  useEffect(() => {
    if (!fileId || !url) return;
    const handleResize = () => {
      const current = transformRef.current;
      if (current.scale <= MIN_SCALE + ZOOM_EPSILON) return;
      applyTransform(clampLightboxTransform(current, getBounds()), false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [applyTransform, fileId, getBounds, url]);

  // iOS/Android 멀티터치 핀치·드래그·더블탭 및 PC 마우스 휠 확대 (non-passive 리스너)
  useEffect(() => {
    const stage = stageRef.current;
    if (!fileId || !url || !stage) return;

    const isInsideImage = (target: EventTarget | null) => {
      const img = imgRef.current;
      return Boolean(img && target instanceof Node && (target === img || img.contains(target)));
    };

    const beginPinch = (t1: Touch, t2: Touch) => {
      const mid = getTouchMidpoint(t1, t2);
      const midOffset = getStageOffset(mid.x, mid.y);
      const state = touchStateRef.current;
      state.mode = 'pinch';
      state.hadMultiTouch = true;
      state.moved = true;
      state.startTransform = transformRef.current;
      state.pinchStartDistance = Math.max(getTouchDistance(t1, t2), 1);
      state.pinchStartMidOffsetX = midOffset.x;
      state.pinchStartMidOffsetY = midOffset.y;
      lastTapRef.current = null;
      setIsAnimating(false);
    };

    const handleTouchStart = (e: TouchEvent) => {
      if (e.touches.length >= 2) {
        e.preventDefault();
        beginPinch(e.touches[0], e.touches[1]);
        return;
      }
      if (e.touches.length === 1) {
        const touch = e.touches[0];
        const state = touchStateRef.current;
        state.mode = 'tap-candidate';
        state.hadMultiTouch = false;
        state.moved = false;
        state.startedOnImage = isInsideImage(e.target);
        state.startX = touch.clientX;
        state.startY = touch.clientY;
        state.startTransform = transformRef.current;
        setIsAnimating(false);
      }
    };

    const handleTouchMove = (e: TouchEvent) => {
      const state = touchStateRef.current;
      if (e.touches.length >= 2) {
        e.preventDefault();
        if (state.mode !== 'pinch') {
          beginPinch(e.touches[0], e.touches[1]);
          return;
        }
        const distance = getTouchDistance(e.touches[0], e.touches[1]);
        const mid = getTouchMidpoint(e.touches[0], e.touches[1]);
        const midOffset = getStageOffset(mid.x, mid.y);
        const nextScale =
          state.startTransform.scale * (distance / Math.max(state.pinchStartDistance, 1));
        const next = computeFocalZoomTransform(
          state.startTransform,
          nextScale,
          state.pinchStartMidOffsetX,
          state.pinchStartMidOffsetY,
          midOffset.x,
          midOffset.y,
          getBounds(),
        );
        applyTransform(next, false);
        return;
      }

      if (e.touches.length === 1) {
        const touch = e.touches[0];
        const dx = touch.clientX - state.startX;
        const dy = touch.clientY - state.startY;
        const dist = Math.hypot(dx, dy);

        if (dist > TAP_MAX_MOVE_PX) {
          state.moved = true;
          lastTapRef.current = null;
        }

        if (transformRef.current.scale > MIN_SCALE + ZOOM_EPSILON) {
          e.preventDefault();
          if (state.mode !== 'pan' && dist > TAP_MAX_MOVE_PX) {
            state.mode = 'pan';
            state.startX = touch.clientX;
            state.startY = touch.clientY;
            state.startTransform = transformRef.current;
            return;
          }
          if (state.mode === 'pan') {
            const panDx = touch.clientX - state.startX;
            const panDy = touch.clientY - state.startY;
            const next = clampLightboxTransform(
              {
                scale: state.startTransform.scale,
                x: state.startTransform.x + panDx,
                y: state.startTransform.y + panDy,
              },
              getBounds(),
            );
            applyTransform(next, false);
          }
        } else {
          // 1x 상태에서도 iOS/Android 배경 스크롤·바운스 전파 차단
          e.preventDefault();
        }
      }
    };

    const handleTouchEnd = (e: TouchEvent) => {
      const state = touchStateRef.current;

      // 2손가락 -> 1손가락 전환 시 남은 손가락으로 자연스럽게 이동(pan) 이어가기
      if (e.touches.length === 1) {
        const remaining = e.touches[0];
        if (transformRef.current.scale > MIN_SCALE + ZOOM_EPSILON) {
          state.mode = 'pan';
          state.startX = remaining.clientX;
          state.startY = remaining.clientY;
          state.startTransform = transformRef.current;
        } else {
          state.mode = 'idle';
          resetZoom(true);
        }
        return;
      }

      if (e.touches.length >= 2) {
        beginPinch(e.touches[0], e.touches[1]);
        return;
      }

      // 모든 손가락을 뗀 시점
      lastTouchEndTimeRef.current = Date.now();
      const wasTap = state.mode === 'tap-candidate' && !state.hadMultiTouch && !state.moved;
      const startedOnImage = state.startedOnImage;
      state.mode = 'idle';
      state.hadMultiTouch = false;
      state.moved = false;

      if (transformRef.current.scale < MIN_SCALE + ZOOM_EPSILON) {
        if (
          transformRef.current.scale !== MIN_SCALE ||
          transformRef.current.x !== 0 ||
          transformRef.current.y !== 0
        ) {
          resetZoom(true);
        }
      }

      if (!wasTap || e.type === 'touchcancel') {
        return;
      }

      const changed = e.changedTouches[0];
      if (!changed) return;

      const now = Date.now();
      const prevTap = lastTapRef.current;
      const isDoubleTap =
        prevTap !== null &&
        now - prevTap.time <= DOUBLE_TAP_MAX_DELAY_MS &&
        Math.hypot(changed.clientX - prevTap.x, changed.clientY - prevTap.y) <=
          DOUBLE_TAP_MAX_DISTANCE_PX;

      if (isDoubleTap) {
        e.preventDefault();
        lastTapRef.current = null;
        toggleDoubleTapZoom(changed.clientX, changed.clientY, startedOnImage);
        return;
      }

      // 1x 상태에서 배경(사진 바깥) 단탭은 즉시 닫기 (touchend 합성 click 관통 차단)
      if (transformRef.current.scale <= MIN_SCALE + ZOOM_EPSILON && !startedOnImage) {
        e.preventDefault();
        lastTapRef.current = null;
        suppressGhostClickAfterTouchClose();
        latestOnCloseRef.current();
        return;
      }

      lastTapRef.current = { time: now, x: changed.clientX, y: changed.clientY };
    };

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      const current = transformRef.current;
      const factor = Math.exp(-e.deltaY * 0.0025);
      const nextScale = clamp(current.scale * factor, MIN_SCALE, MAX_SCALE);
      const offset = getStageOffset(e.clientX, e.clientY);
      const next = computeFocalZoomTransform(
        current,
        nextScale,
        offset.x,
        offset.y,
        offset.x,
        offset.y,
        getBounds(),
      );
      applyTransform(next, false);
    };

    const handlePreventGesture = (e: Event) => {
      e.preventDefault();
    };

    stage.addEventListener('touchstart', handleTouchStart, { passive: false });
    stage.addEventListener('touchmove', handleTouchMove, { passive: false });
    stage.addEventListener('touchend', handleTouchEnd, { passive: false });
    stage.addEventListener('touchcancel', handleTouchEnd, { passive: false });
    stage.addEventListener('wheel', handleWheel, { passive: false });
    stage.addEventListener('gesturestart', handlePreventGesture, { passive: false });
    stage.addEventListener('gesturechange', handlePreventGesture, { passive: false });

    return () => {
      stage.removeEventListener('touchstart', handleTouchStart);
      stage.removeEventListener('touchmove', handleTouchMove);
      stage.removeEventListener('touchend', handleTouchEnd);
      stage.removeEventListener('touchcancel', handleTouchEnd);
      stage.removeEventListener('wheel', handleWheel);
      stage.removeEventListener('gesturestart', handlePreventGesture);
      stage.removeEventListener('gesturechange', handlePreventGesture);
    };
  }, [applyTransform, fileId, getBounds, getStageOffset, resetZoom, toggleDoubleTapZoom, url]);

  // PC 마우스 드래그 이동(pan)
  useEffect(() => {
    if (!fileId || !url) return;

    const handleMouseMove = (e: MouseEvent) => {
      const drag = mouseDragRef.current;
      if (!drag.active) return;
      const dx = e.clientX - drag.startX;
      const dy = e.clientY - drag.startY;
      if (Math.hypot(dx, dy) > 4) {
        drag.moved = true;
      }
      const next = clampLightboxTransform(
        {
          scale: drag.startTransform.scale,
          x: drag.startTransform.x + dx,
          y: drag.startTransform.y + dy,
        },
        getBounds(),
      );
      applyTransform(next, false);
    };

    const handleMouseUp = () => {
      const drag = mouseDragRef.current;
      if (!drag.active) return;
      drag.active = false;
      setIsDraggingMouse(false);
      if (drag.moved) {
        suppressNextClickRef.current = true;
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [applyTransform, fileId, getBounds, url]);

  if (!fileId) return null;

  const isZoomed = transform.scale > MIN_SCALE + ZOOM_EPSILON;

  const handleStageMouseDown = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !isZoomed) return;
    if (Date.now() - lastTouchEndTimeRef.current < SYNTHETIC_CLICK_GUARD_MS) return;
    e.preventDefault();
    mouseDragRef.current = {
      active: true,
      moved: false,
      startX: e.clientX,
      startY: e.clientY,
      startTransform: transformRef.current,
    };
    setIsDraggingMouse(true);
    setIsAnimating(false);
  };

  const handleStageClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastTouchEndTimeRef.current < SYNTHETIC_CLICK_GUARD_MS) return;
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    // 확대 중에는 배경 클릭으로 닫히지 않도록 보호 (우상단 X 또는 더블탭 복귀 후 닫기)
    if (isZoomed) return;
    const img = imgRef.current;
    if (img && e.target instanceof Node && (e.target === img || img.contains(e.target))) {
      return;
    }
    onClose();
  };

  const handleStageDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (Date.now() - lastTouchEndTimeRef.current < SYNTHETIC_CLICK_GUARD_MS) return;
    const img = imgRef.current;
    const onImage = Boolean(
      img && e.target instanceof Node && (e.target === img || img.contains(e.target)),
    );
    toggleDoubleTapZoom(e.clientX, e.clientY, onImage);
  };

  return (
    <div
      className="fixed inset-0 z-[60] select-none overflow-hidden bg-black/80 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={alt}
    >
      {/* 우상단 X 버튼: 줌 스테이지와 분리해 확대 상태에서도 항상 제자리 고정 */}
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onClose();
        }}
        className="absolute right-4 top-[calc(1rem+env(safe-area-inset-top,0px))] z-20 rounded-full bg-black/60 p-2 text-white hover:bg-black/80"
        aria-label="사진 닫기"
      >
        <X className="h-5 w-5" />
      </button>

      {/* 사진 확대/이동 스테이지 */}
      <div
        ref={stageRef}
        data-testid="photo-lightbox-stage"
        onMouseDown={handleStageMouseDown}
        onClick={handleStageClick}
        onDoubleClick={handleStageDoubleClick}
        className={`flex h-full w-full touch-none items-center justify-center p-4 ${
          isZoomed ? (isDraggingMouse ? 'cursor-grabbing' : 'cursor-grab') : 'cursor-default'
        }`}
      >
        {url ? (
          <img
            ref={imgRef}
            src={url}
            alt={alt}
            draggable={false}
            data-scale={transform.scale.toFixed(2)}
            style={{
              transform: `translate3d(${transform.x}px, ${transform.y}px, 0) scale(${transform.scale})`,
              transformOrigin: 'center center',
            }}
            className={`max-h-[85dvh] max-w-[92vw] rounded-2xl object-contain shadow-2xl will-change-transform ${
              isAnimating ? 'transition-transform duration-200 ease-out' : 'transition-none'
            }`}
          />
        ) : (
          <div
            onClick={(e) => e.stopPropagation()}
            className="rounded-2xl border border-subtle bg-surface px-5 py-4 text-center text-xs text-secondary shadow-2xl"
          >
            사진을 불러올 수 없습니다. 네트워크 연결이나 로그인 상태를 확인해 주세요.
          </div>
        )}
      </div>
    </div>
  );
}

interface TastingPhotoThumbProps {
  fileId: string;
  alt?: string;
  onClick?: () => void;
  onRemove?: () => void;
}

export function TastingPhotoThumb({ fileId, alt = '시음 사진', onClick, onRemove }: TastingPhotoThumbProps) {
  const url = usePhotoUrl(fileId);

  return (
    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border border-subtle bg-elevated">
      {url ? (
        onClick ? (
          <button
            type="button"
            onClick={onClick}
            className="h-full w-full cursor-pointer overflow-hidden"
            title="클릭하여 확대"
          >
            <img src={url} alt={alt} className="h-full w-full object-cover" loading="lazy" />
          </button>
        ) : (
          <div className="h-full w-full overflow-hidden">
            <img src={url} alt={alt} className="h-full w-full object-cover" loading="lazy" />
          </div>
        )
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[10px] text-secondary">
          로딩중
        </div>
      )}
      {onRemove && (
        <button
          type="button"
          onClick={onRemove}
          className="absolute right-1 top-1 rounded-full bg-black/65 p-0.5 text-white hover:bg-black"
          aria-label="사진 제거"
          title="사진 제거"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </div>
  );
}
