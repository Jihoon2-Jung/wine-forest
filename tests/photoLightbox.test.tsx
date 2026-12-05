import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const photoLoaderMock = vi.hoisted(() => ({
  usePhotoUrl: vi.fn((fileId: string | null) => (fileId ? `blob:mock-${fileId}` : null)),
}));

vi.mock('@/services/media/photoLoader', () => ({
  usePhotoUrl: photoLoaderMock.usePhotoUrl,
}));

import {
  PhotoLightbox,
  clampLightboxTransform,
  computeFocalZoomTransform,
} from '@/components/common/PhotoLightbox';

function createTouchList(points: Array<{ clientX: number; clientY: number }>) {
  return points.map((p, idx) => ({
    identifier: idx + 1,
    clientX: p.clientX,
    clientY: p.clientY,
    pageX: p.clientX,
    pageY: p.clientY,
    screenX: p.clientX,
    screenY: p.clientY,
  })) as unknown as Touch[];
}

function dispatchTouch(
  target: EventTarget,
  type: 'touchstart' | 'touchmove' | 'touchend' | 'touchcancel',
  touches: Array<{ clientX: number; clientY: number }>,
  changedTouches: Array<{ clientX: number; clientY: number }> = touches,
) {
  const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
  Object.defineProperty(event, 'touches', { value: createTouchList(touches) });
  Object.defineProperty(event, 'changedTouches', { value: createTouchList(changedTouches) });
  Object.defineProperty(event, 'targetTouches', { value: createTouchList(touches) });
  act(() => {
    target.dispatchEvent(event);
  });
  return event;
}

function mockStageAndImageLayout(stage: HTMLElement, img: HTMLElement) {
  Object.defineProperty(stage, 'clientWidth', { configurable: true, value: 400 });
  Object.defineProperty(stage, 'clientHeight', { configurable: true, value: 800 });
  stage.getBoundingClientRect = () =>
    ({
      left: 0,
      top: 0,
      right: 400,
      bottom: 800,
      width: 400,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;

  Object.defineProperty(img, 'offsetWidth', { configurable: true, value: 300 });
  Object.defineProperty(img, 'offsetHeight', { configurable: true, value: 600 });
  img.getBoundingClientRect = () =>
    ({
      left: 50,
      top: 100,
      right: 350,
      bottom: 700,
      width: 300,
      height: 600,
      x: 50,
      y: 100,
      toJSON: () => ({}),
    }) as DOMRect;
}

describe('PhotoLightbox pinch zoom, pan, and double-tap', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    photoLoaderMock.usePhotoUrl.mockImplementation((fileId: string | null) =>
      fileId ? `blob:mock-${fileId}` : null,
    );
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('clamps scale to [1, 4] and pan offsets within stage bounds while keeping focal point fixed', () => {
    const bounds = { stageWidth: 400, stageHeight: 800, baseWidth: 300, baseHeight: 600 };

    // 1x에서는 항상 원점으로 초기화
    expect(clampLightboxTransform({ scale: 0.5, x: 120, y: -80 }, bounds)).toEqual({
      scale: 1,
      x: 0,
      y: 0,
    });

    // 2x 시 scaledWidth=600 -> maxX=(600-400)/2=100, scaledHeight=1200 -> maxY=(1200-800)/2=200
    expect(clampLightboxTransform({ scale: 2, x: 250, y: -350 }, bounds)).toEqual({
      scale: 2,
      x: 100,
      y: -200,
    });

    // 최대 배율 4x 상한 클램프
    expect(clampLightboxTransform({ scale: 9, x: 0, y: 0 }, bounds).scale).toBe(4);

    // 탭 지점 (40, -60) 기준 2.5x 확대 시 초점 공식 x1 = ox * (1 - 2.5) = -60, y1 = 90
    const zoomed = computeFocalZoomTransform(
      { scale: 1, x: 0, y: 0 },
      2.5,
      40,
      -60,
      40,
      -60,
      bounds,
    );
    expect(zoomed).toEqual({ scale: 2.5, x: -60, y: 90 });
  });

  it('supports two-finger pinch zoom in/out, one-finger pan while zoomed, and double-tap reset to 1x', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T12:00:00Z'));

    const onClose = vi.fn();
    render(<PhotoLightbox fileId="label-1" alt="샤또 탈보" onClose={onClose} />);

    const stage = screen.getByTestId('photo-lightbox-stage');
    const img = screen.getByRole('img', { name: '샤또 탈보' });
    mockStageAndImageLayout(stage, img);

    expect(img.getAttribute('data-scale')).toBe('1.00');

    // 두 손가락 핀치 확대: 초기 거리 100 -> 200 (2.0x)
    dispatchTouch(img, 'touchstart', [
      { clientX: 150, clientY: 400 },
      { clientX: 250, clientY: 400 },
    ]);
    dispatchTouch(img, 'touchmove', [
      { clientX: 100, clientY: 400 },
      { clientX: 300, clientY: 400 },
    ]);
    dispatchTouch(img, 'touchend', [], [
      { clientX: 100, clientY: 400 },
      { clientX: 300, clientY: 400 },
    ]);

    expect(img.getAttribute('data-scale')).toBe('2.00');
    expect(onClose).not.toHaveBeenCalled();

    // 확대 상태에서 한 손가락 드래그 이동(pan)
    dispatchTouch(img, 'touchstart', [{ clientX: 200, clientY: 400 }]);
    dispatchTouch(img, 'touchmove', [{ clientX: 220, clientY: 400 }]); // 임계치 넘어 pan 시작
    dispatchTouch(img, 'touchmove', [{ clientX: 270, clientY: 440 }]); // dx=+50, dy=+40
    dispatchTouch(img, 'touchend', [], [{ clientX: 270, clientY: 440 }]);

    expect(img.style.transform).toContain('translate3d(50px, 40px, 0) scale(2)');
    expect(onClose).not.toHaveBeenCalled();

    // 확대 상태에서 더블탭 -> 원래 크기(1x, 0, 0)로 복귀
    vi.advanceTimersByTime(500);
    dispatchTouch(img, 'touchstart', [{ clientX: 200, clientY: 400 }]);
    dispatchTouch(img, 'touchend', [], [{ clientX: 200, clientY: 400 }]);
    vi.advanceTimersByTime(120);
    dispatchTouch(img, 'touchstart', [{ clientX: 205, clientY: 402 }]);
    dispatchTouch(img, 'touchend', [], [{ clientX: 205, clientY: 402 }]);

    expect(img.getAttribute('data-scale')).toBe('1.00');
    expect(img.style.transform).toBe('translate3d(0px, 0px, 0) scale(1)');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('toggles 1x <-> 2.5x on double-tap on the photo and protects zoomed view from backdrop click while keeping X close active', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-03T12:05:00Z'));

    const onClose = vi.fn();
    render(<PhotoLightbox fileId="label-2" alt="벨 에포크" onClose={onClose} />);

    const stage = screen.getByTestId('photo-lightbox-stage');
    const img = screen.getByRole('img', { name: '벨 에포크' });
    mockStageAndImageLayout(stage, img);

    // 1x에서 사진 더블탭 -> 2.5x 확대 (탭 지점 (240, 340) -> stage 중앙 (200, 400) 대비 오프셋 (+40, -60))
    dispatchTouch(img, 'touchstart', [{ clientX: 240, clientY: 340 }]);
    dispatchTouch(img, 'touchend', [], [{ clientX: 240, clientY: 340 }]);
    vi.advanceTimersByTime(150);
    dispatchTouch(img, 'touchstart', [{ clientX: 240, clientY: 340 }]);
    dispatchTouch(img, 'touchend', [], [{ clientX: 240, clientY: 340 }]);

    expect(img.getAttribute('data-scale')).toBe('2.50');
    expect(img.style.transform).toBe('translate3d(-60px, 90px, 0) scale(2.5)');

    // 확대 상태에서 배경 단탭은 닫히지 않아야 함
    vi.advanceTimersByTime(500);
    dispatchTouch(stage, 'touchstart', [{ clientX: 10, clientY: 10 }]);
    dispatchTouch(stage, 'touchend', [], [{ clientX: 10, clientY: 10 }]);
    expect(onClose).not.toHaveBeenCalled();

    // 확대 상태에서도 우상단 X 버튼은 즉시 닫기 동작
    fireEvent.click(screen.getByRole('button', { name: '사진 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes on backdrop tap at 1x, supports desktop wheel/double-click, and resets zoom when fileId changes', () => {
    const onClose = vi.fn();
    const { rerender } = render(<PhotoLightbox fileId="label-a" alt="와인 A" onClose={onClose} />);

    const stage = screen.getByTestId('photo-lightbox-stage');
    const img = screen.getByRole('img', { name: '와인 A' });
    mockStageAndImageLayout(stage, img);

    // 데스크톱 더블클릭으로 2.5x 확대
    fireEvent.doubleClick(img, { clientX: 200, clientY: 400 });
    expect(img.getAttribute('data-scale')).toBe('2.50');

    // 다른 사진(fileId 변경)으로 전환 시 1x 초기화
    rerender(<PhotoLightbox fileId="label-b" alt="와인 B" onClose={onClose} />);
    const imgB = screen.getByRole('img', { name: '와인 B' });
    mockStageAndImageLayout(stage, imgB);
    expect(imgB.getAttribute('data-scale')).toBe('1.00');

    // 데스크톱 마우스 휠 확대 후 더블클릭으로 1x 복귀
    fireEvent.wheel(stage, { deltaY: -300, clientX: 200, clientY: 400 });
    expect(Number(imgB.getAttribute('data-scale'))).toBeGreaterThan(1.5);

    fireEvent.doubleClick(imgB, { clientX: 200, clientY: 400 });
    expect(imgB.getAttribute('data-scale')).toBe('1.00');

    // 1x 상태에서 배경 클릭은 즉시 닫기
    fireEvent.click(stage);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('prevents ghost click-through onto underlying buttons when closing via 1x backdrop touch tap (H7)', () => {
    vi.useFakeTimers();
    const behindClick = vi.fn();
    let isOpen = true;
    const { rerender } = render(
      <div>
        <button type="button" onClick={behindClick}>
          하위 삭제 버튼
        </button>
        <PhotoLightbox
          fileId={isOpen ? 'label-ghost' : null}
          alt="와인 고스트 테스트"
          onClose={() => {
            isOpen = false;
          }}
        />
      </div>,
    );

    const stage = screen.getByTestId('photo-lightbox-stage');
    const img = screen.getByRole('img', { name: '와인 고스트 테스트' });
    mockStageAndImageLayout(stage, img);

    dispatchTouch(stage, 'touchstart', [{ clientX: 15, clientY: 15 }]);
    const endEvent = dispatchTouch(stage, 'touchend', [], [{ clientX: 15, clientY: 15 }]);
    expect(endEvent.defaultPrevented).toBe(true);
    expect(isOpen).toBe(false);

    rerender(
      <div>
        <button type="button" onClick={behindClick}>
          하위 삭제 버튼
        </button>
        <PhotoLightbox fileId={null} alt="와인 고스트 테스트" onClose={vi.fn()} />
      </div>,
    );

    // touchend 직후 지연 합성 click이 뒤쪽 버튼에 도달해도 차단되어야 함
    const behindBtn = screen.getByRole('button', { name: '하위 삭제 버튼' });
    fireEvent.click(behindBtn);
    expect(behindClick).not.toHaveBeenCalled();

    // 사용자가 새로 터치하거나 가드 시간 이후 클릭하면 정상 동작
    vi.advanceTimersByTime(500);
    fireEvent.click(behindBtn);
    expect(behindClick).toHaveBeenCalledTimes(1);
  });
});
