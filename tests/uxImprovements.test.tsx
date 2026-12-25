import { cloneElement, isValidElement, type ReactElement } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children?: ReactElement }) =>
      isValidElement(children)
        ? cloneElement(children as ReactElement<{ width?: number; height?: number }>, {
            width: 480,
            height: 240,
          })
        : null,
  };
});
import type { WineDatabase } from '@/types/schema';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';
import { calculateGrapeTop10 } from '@/services/analytics/statsCalculator';
import { useWineStore } from '@/store/useWineStore';
import { AppShell } from '@/components/layout/AppShell';
import { ToastBar } from '@/components/common/ToastBar';
import { FilterBar } from '@/components/wines/FilterBar';
import { BottleRow } from '@/components/wines/BottleRow';
import { QuickConsumeModal } from '@/components/wines/QuickConsumeModal';
import { QuickAddModal } from '@/components/wines/QuickAddModal';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { MoveBottlePicker } from '@/components/cellar/MoveBottlePicker';
import { ShelfDetailDrawer } from '@/components/cellar/ShelfDetailDrawer';
import { InventoryPage } from '@/pages/InventoryPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { CellarMapPage } from '@/pages/CellarMapPage';
import StatsPage from '@/pages/StatsPage';

vi.mock('@/services/storage/localCache', () => ({
  loadCachedState: vi.fn(async () => null),
  saveCachedState: vi.fn(async () => undefined),
  clearCachedState: vi.fn(async () => undefined),
  saveLocalBackup: vi.fn(async () => undefined),
  listLocalBackups: vi.fn(async () => []),
  loadLocalBackup: vi.fn(async () => null),
  clearAllLocalBackups: vi.fn(async () => undefined),
  getCachedPhoto: vi.fn(async () => null),
  putCachedPhoto: vi.fn(async () => undefined),
  deleteCachedPhoto: vi.fn(async () => undefined),
  clearAllCachedPhotos: vi.fn(async () => undefined),
}));

function buildFreshStore(customizer?: (db: WineDatabase) => void): WineDatabase {
  const db = createDemoDatabase();
  if (customizer) customizer(db);
  useWineStore.setState({
    db,
    storageMode: 'local_test',
    syncStatus: 'synced',
    isQuickAddOpen: false,
    quickAddPresetWineId: null,
    isShareModalOpen: false,
    pendingCellarShelfId: null,
    toast: null,
    hasUnsyncedChanges: false,
  });
  useWineStore.getState().resetFilters();
  return db;
}

function LocationSpy() {
  const location = useLocation();
  return <div data-testid="current-path">{location.pathname}</div>;
}

beforeEach(() => {
  localStorage.removeItem('jh-wine-forest-compact-view');
});

afterEach(() => {
  localStorage.removeItem('jh-wine-forest-compact-view');
  vi.restoreAllMocks();
});

describe('UX Improvements — 12-Item Cross-Platform Polish', () => {
  // 1. Active detail filter chips with 1-tap individual dismiss
  it('#1 displays active detail filter chips and dismisses each filter individually in FilterBar', () => {
    buildFreshStore();
    useWineStore.getState().setFilters({
      country: '프랑스',
      region: '보르도',
      ratingFilter: '4.5',
      includeOutOfStock: true,
    });

    render(<FilterBar resultCount={3} />);

    expect(screen.getByLabelText('프랑스 필터 해제')).toBeInTheDocument();
    expect(screen.getByLabelText('보르도 필터 해제')).toBeInTheDocument();
    expect(screen.getByLabelText('★ 4.5 이상 필터 해제')).toBeInTheDocument();
    expect(screen.getByLabelText('품절 포함 필터 해제')).toBeInTheDocument();

    // 1-tap dismiss of region leaves country/ratingFilter intact
    fireEvent.click(screen.getByLabelText('보르도 필터 해제'));
    expect(useWineStore.getState().filters.region).toBe('');
    expect(useWineStore.getState().filters.country).toBe('프랑스');
    expect(useWineStore.getState().filters.ratingFilter).toBe('4.5');

    // 1-tap dismiss of includeOutOfStock
    fireEvent.click(screen.getByLabelText('품절 포함 필터 해제'));
    expect(useWineStore.getState().filters.includeOutOfStock).toBe(false);
  });

  // 2. Open WineDetailSheet directly from ShelfDetailDrawer & HistoryCard
  it('#2 opens WineDetailSheet directly when tapping a wine in ShelfDetailDrawer or HistoryCard', () => {
    const db = buildFreshStore((draft) => {
      const targetBottle = draft.bottles.find((b) => b.status === 'IN_STOCK');
      if (targetBottle) {
        draft.bottles.push({
          ...targetBottle,
          id: 'b_consumed_for_history',
          status: 'CONSUMED',
          locationId: null,
        });
        draft.tastings.push({
          id: 't_history_open',
          bottleId: 'b_consumed_for_history',
          type: 'CONSUMED',
          eventDate: '2026-04-01',
          occasion: '저녁 식사',
          rating: 4.5,
          tastingNote: '균형감이 뛰어남',
          photoFileIds: [],
          createdAt: '2026-04-01T12:00:00Z',
        });
      }
    });

    // 2a. ShelfDetailDrawer -> WineDetailSheet
    const firstInStock = db.bottles.find((b) => b.status === 'IN_STOCK' && b.locationId)!;
    const shelf = db.locations.find((l) => l.id === firstInStock.locationId)!;
    const shelfWine = db.wines.find((w) => w.id === firstInStock.wineId)!;

    const { unmount } = render(
      <ShelfDetailDrawer location={shelf} onClose={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: new RegExp(shelfWine.name) }));
    expect(screen.getByText('와인 정보 수정')).toBeInTheDocument();
    unmount();

    // 2b. HistoryPage (HistoryCard) -> WineDetailSheet
    render(<HistoryPage />);
    fireEvent.click(screen.getAllByTitle('와인 상세 보기')[0]);
    expect(screen.getByText('와인 정보 수정')).toBeInTheDocument();
  });

  // 3. HistoryPage search clear '×' button, text-base iOS font, & [초기화] reset button
  it('#3 provides search clear button, mobile text-base font, and filter reset in HistoryPage', () => {
    buildFreshStore();
    render(<HistoryPage />);

    const searchInput = screen.getByPlaceholderText(
      '와인명, 품종, 모임, 동반자, 시음노트, 메모 검색...',
    );
    expect(searchInput.className).toContain('text-base');

    fireEvent.change(searchInput, { target: { value: '존재하지않는검색어' } });
    const clearBtn = screen.getByLabelText('이력 검색어 지우기');
    expect(clearBtn).toBeInTheDocument();

    // Switch filter to trigger [초기화]
    fireEvent.click(screen.getByRole('button', { name: /선물·양도/ }));
    const resetButtons = screen.getAllByRole('button', { name: /초기화/ });
    expect(resetButtons.length).toBeGreaterThan(0);

    fireEvent.click(resetButtons[0]);
    expect((searchInput as HTMLInputElement).value).toBe('');
    expect(screen.queryByLabelText('이력 검색어 지우기')).not.toBeInTheDocument();
  });

  // 4. QuickConsumeModal star rating outside accordion + dynamic top-5 occasion/companion chips
  it('#4 renders star rating outside the accordion and surfaces dynamic top occasion/companion chips in QuickConsumeModal', () => {
    const db = buildFreshStore((draft) => {
      const b0 = draft.bottles[0];
      draft.tastings.push(
        {
          id: 't_dyn_1',
          bottleId: b0.id,
          type: 'CONSUMED',
          eventDate: '2026-01-10',
          occasion: '생일파티',
          companions: '민수, 지혜',
          photoFileIds: [],
          createdAt: '2026-01-10T10:00:00Z',
        },
        {
          id: 't_dyn_2',
          bottleId: b0.id,
          type: 'CONSUMED',
          eventDate: '2026-02-10',
          occasion: '생일파티',
          companions: '민수',
          photoFileIds: [],
          createdAt: '2026-02-10T10:00:00Z',
        },
      );
    });

    const wine = db.wines[0];
    const bottles = db.bottles.filter((b) => b.wineId === wine.id && b.status === 'IN_STOCK');

    render(
      <QuickConsumeModal
        open
        wine={wine}
        bottles={bottles}
        onClose={vi.fn()}
      />,
    );

    // Star rating is visible immediately without expanding the accordion
    expect(screen.getByText('평점 (5.0 만점 · 선택)')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '생일파티' })).toBeInTheDocument();

    // Clicking dynamic occasion chip populates input
    fireEvent.click(screen.getByRole('button', { name: '생일파티' }));
    expect((screen.getByLabelText(/모임/) as HTMLInputElement).value).toBe('생일파티');

    // Expand optional tasting section -> dynamic companion chips appear
    fireEvent.click(screen.getByRole('button', { name: /상세 시음 기록/ }));
    expect(screen.getByRole('button', { name: '민수' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '민수' }));
    expect((screen.getByLabelText('함께한 사람 (동반자)') as HTMLInputElement).value).toBe('민수');
  });

  // 5. Scroll-to-top floating button (>400px) & BottomNav active tab re-tap preserving filters
  it('#5 shows scroll-to-top button past 400px and scrolls to top on active BottomNav re-tap without clearing filters', () => {
    buildFreshStore();
    useWineStore.getState().setFilters({ country: '프랑스' });

    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true });

    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <div>목록 컨텐츠</div>
        </AppShell>
      </MemoryRouter>,
    );

    expect(screen.queryByLabelText('맨 위로 이동')).not.toBeInTheDocument();

    // Simulate scrolling past 400px
    act(() => {
      Object.defineProperty(window, 'scrollY', { value: 520, writable: true, configurable: true });
      window.dispatchEvent(new Event('scroll'));
    });

    const topBtn = screen.getByLabelText('맨 위로 이동');
    expect(topBtn).toBeInTheDocument();
    fireEvent.click(topBtn);
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });

    // Re-tapping active '목록' tab scrolls to top while keeping active country filter
    scrollToSpy.mockClear();
    fireEvent.click(screen.getByRole('link', { name: '목록' }));
    expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    expect(useWineStore.getState().filters.country).toBe('프랑스');
  });

  // 6. BottleRow unwrapped memo (break-words) + MoveBottlePicker batch move of same-location siblings
  it('#6 renders full wrapped memo in BottleRow and batch-moves all same-location sibling bottles', async () => {
    const db = buildFreshStore((draft) => {
      const targetWine = draft.wines[0];
      const locA = draft.locations[0].id;
      // Ensure 2 bottles of targetWine sit on locA
      const existing = draft.bottles.find(
        (b) => b.wineId === targetWine.id && b.status === 'IN_STOCK',
      )!;
      existing.locationId = locA;
      draft.bottles.push({
        ...existing,
        id: 'b_sibling_batch_2',
        locationId: locA,
        memo: '아주 긴 보틀 메모 텍스트가 생략되지 않고 전체 줄바꿈으로 표시되어야 합니다.',
      });
    });

    const locA = db.locations[0];
    const locB = db.locations[1];
    const b1 = db.bottles.find((b) => b.wineId === db.wines[0].id && b.locationId === locA.id && b.id !== 'b_sibling_batch_2')!;
    const b2 = db.bottles.find((b) => b.id === 'b_sibling_batch_2')!;

    // 6a. Memo uses break-words without truncate
    const { unmount } = render(
      <BottleRow
        bottle={b2}
        locationName={locA.displayName}
        onConsume={vi.fn()}
        onMove={vi.fn()}
      />,
    );
    const memoEl = screen.getByText(/아주 긴 보틀 메모 텍스트/);
    expect(memoEl.className).toContain('break-words');
    expect(memoEl.className).not.toContain('truncate');
    unmount();

    // 6b. MoveBottlePicker batch-moves both bottles together
    const onClose = vi.fn();
    render(
      <MoveBottlePicker
        open
        bottleId={b1.id}
        siblingBottleIds={[b1.id, b2.id]}
        currentLocationId={locA.id}
        wineLabel={db.wines[0].name}
        onClose={onClose}
      />,
    );

    const moveAllRadio = screen.getByRole('radio', { name: '같은 위치 2병 모두 이동' });
    fireEvent.click(moveAllRadio);
    expect(moveAllRadio).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('button', { name: new RegExp(locB.displayName) }));

    await waitFor(() => {
      const updated = useWineStore.getState().db!.bottles;
      expect(updated.find((b) => b.id === b1.id)?.locationId).toBe(locB.id);
      expect(updated.find((b) => b.id === b2.id)?.locationId).toBe(locB.id);
    });
    expect(onClose).toHaveBeenCalled();
  });

  // 7. QuickAddModal dirty-form close confirmation & [저장 후 계속] continuous intake
  it('#7 warns before closing a dirty QuickAddModal and supports continuous intake via [저장 후 계속]', async () => {
    const db = buildFreshStore();
    const initialCount = db.bottles.length;
    const altLocation = db.locations[1];

    useWineStore.getState().openQuickAdd(null);
    render(<QuickAddModal />);

    // Clean close works immediately without ConfirmDialog
    fireEvent.click(screen.getByLabelText('닫기'));
    expect(useWineStore.getState().isQuickAddOpen).toBe(false);

    // Re-open, type name, attempt close -> ConfirmDialog blocks accidental close
    act(() => {
      useWineStore.getState().openQuickAdd(null);
    });
    const nameInput = screen.getByLabelText(/와인명/) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Continuous Barolo Test' } });
    fireEvent.click(screen.getByLabelText('닫기'));
    expect(screen.getByText('작성 중인 입고 내용을 닫을까요?')).toBeInTheDocument();

    // Cancel discard keeps modal open with typed value
    fireEvent.click(screen.getByRole('button', { name: '취소' }));
    expect(useWineStore.getState().isQuickAddOpen).toBe(true);
    expect(nameInput.value).toBe('Continuous Barolo Test');

    // Set purchaseDate, purchaseSource, locationId and click [저장 후 계속]
    const dateInput = screen.getByLabelText('구입일') as HTMLInputElement;
    const sourceInput = screen.getByLabelText('구매처') as HTMLInputElement;
    const locSelect = screen.getByLabelText('보관 위치') as HTMLSelectElement;

    fireEvent.change(dateInput, { target: { value: '2026-03-15' } });
    fireEvent.change(sourceInput, { target: { value: '코스트코' } });
    fireEvent.change(locSelect, { target: { value: altLocation.id } });

    fireEvent.click(screen.getByRole('button', { name: '저장 후 계속' }));

    await waitFor(() => {
      expect(useWineStore.getState().db!.bottles.length).toBe(initialCount + 1);
    });

    // Modal remains open; wine name cleared; purchaseDate/source/location preserved
    expect(useWineStore.getState().isQuickAddOpen).toBe(true);
    expect((screen.getByLabelText(/와인명/) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('구입일') as HTMLInputElement).value).toBe('2026-03-15');
    expect((screen.getByLabelText('구매처') as HTMLInputElement).value).toBe('코스트코');
    expect((screen.getByLabelText('보관 위치') as HTMLSelectElement).value).toBe(altLocation.id);

    // Closing immediately after [저장 후 계속] does NOT trigger discard confirmation
    fireEvent.click(screen.getByLabelText('닫기'));
    expect(useWineStore.getState().isQuickAddOpen).toBe(false);
  });

  // 8. CellarMapPage shelf search/highlight + WineDetailSheet location badge jumps directly to shelf drawer
  it('#8 searches shelves in CellarMapPage and jumps directly to shelf drawer when tapping location badge in WineDetailSheet', async () => {
    const db = buildFreshStore();
    const targetBottle = db.bottles.find((b) => b.status === 'IN_STOCK' && b.locationId)!;
    const targetWine = db.wines.find((w) => w.id === targetBottle.wineId)!;
    const targetShelf = db.locations.find((l) => l.id === targetBottle.locationId)!;

    // 8a. CellarMapPage search highlights matching shelf
    const { unmount } = render(<CellarMapPage />);
    const cellarSearch = screen.getByLabelText('선반 내 와인 찾기');
    fireEvent.change(cellarSearch, { target: { value: targetWine.name } });
    expect(screen.getAllByText(/일치 \d+병/).length).toBeGreaterThanOrEqual(1);
    unmount();

    // 8b. Tapping 📍 location badge in WineDetailSheet navigates to /cellar & opens that shelf drawer
    render(
      <MemoryRouter initialEntries={['/']}>
        <AppShell>
          <LocationSpy />
          <Routes>
            <Route
              path="/"
              element={<WineDetailSheet wineId={targetWine.id} onClose={vi.fn()} />}
            />
            <Route path="/cellar" element={<CellarMapPage />} />
          </Routes>
        </AppShell>
      </MemoryRouter>,
    );

    fireEvent.click(screen.getAllByTitle('셀러 배치도에서 이 보관 위치 보기')[0]);

    await waitFor(() => {
      expect(screen.getByTestId('current-path').textContent).toBe('/cellar');
    });
    // ShelfDetailDrawer for targetShelf is automatically opened
    expect(screen.getByText('보관 수량 (정원)')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: targetShelf.displayName })).toBeInTheDocument();
  });

  // 9. Consume/Gift 1-tap Undo action on ToastBar
  it('#9 provides a 1-tap [실행 취소] Undo button in ToastBar after consume/gift and restores bottle to stock', async () => {
    const db = buildFreshStore();
    const targetBottle = db.bottles.find((b) => b.status === 'IN_STOCK' && b.locationId)!;
    const originalLocationId = targetBottle.locationId;

    render(<ToastBar />);

    await act(async () => {
      await useWineStore.getState().consumeOrGiftBottle({
        bottleId: targetBottle.id,
        type: 'CONSUMED',
        eventDate: '2026-04-10',
        occasion: '홈파티',
      });
    });

    expect(
      useWineStore.getState().db!.bottles.find((b) => b.id === targetBottle.id)?.status,
    ).toBe('CONSUMED');

    const undoBtn = screen.getByRole('button', { name: '실행 취소' });
    expect(undoBtn).toBeInTheDocument();

    fireEvent.click(undoBtn);

    await waitFor(() => {
      const restored = useWineStore
        .getState()
        .db!.bottles.find((b) => b.id === targetBottle.id);
      expect(restored?.status).toBe('IN_STOCK');
      expect(restored?.locationId).toBe(originalLocationId);
    });
  });

  // 10. StatsPage "품종별 보유 Top 10" chart & InventoryPage drilldown
  it('#10 calculates primary/all grape Top 10 and drills down from StatsPage GrapeBarChart to InventoryPage', async () => {
    const db = buildFreshStore((draft) => {
      draft.wines[0].grapes = ['피노 누아'];
      draft.wines[1].grapes = ['카베르네 소비뇽', '메를로'];
      if (draft.wines[2]) {
        draft.wines[2].grapes = ['샤르도네', '피노 누아'];
      }
    });

    const primaryStats = calculateGrapeTop10(db, 'primary');
    const allStats = calculateGrapeTop10(db, 'all');
    expect(primaryStats.length).toBeGreaterThan(0);
    // In 'all' mode, secondary grapes like 메를로 appear
    expect(allStats.some((g) => g.grape === '메를로')).toBe(true);
    expect(primaryStats.some((g) => g.grape === '메를로')).toBe(false);

    const { container } = render(
      <MemoryRouter initialEntries={['/stats']}>
        <LocationSpy />
        <Routes>
          <Route path="/stats" element={<StatsPage />} />
          <Route path="/" element={<InventoryPage />} />
        </Routes>
      </MemoryRouter>,
    );

    expect(screen.getByText('품종별 보유 Top 10')).toBeInTheDocument();
    // Switch to '전체 포함' so 메를로 becomes visible in the SVG chart
    fireEvent.click(screen.getByRole('button', { name: '전체 포함' }));
    expect(screen.getByText('메를로')).toBeInTheDocument();

    // Click the bar corresponding to '메를로' inside the GrapeBarChart card
    const grapeHeading = screen.getByText('품종별 보유 Top 10');
    const grapeCard = grapeHeading.closest('div.rounded-2xl') as HTMLElement;
    const merlotIdx = allStats.findIndex((g) => g.grape === '메를로');
    expect(merlotIdx).toBeGreaterThanOrEqual(0);
    await waitFor(() => {
      expect(grapeCard.querySelectorAll('.recharts-bar-rectangle path').length).toBe(
        allStats.length,
      );
    });
    const barPaths = grapeCard.querySelectorAll('.recharts-bar-rectangle path');
    fireEvent.click(barPaths[merlotIdx]);

    await waitFor(() => {
      expect(screen.getByTestId('current-path').textContent).toBe('/');
    });
    expect(useWineStore.getState().filters.grape).toBe('메를로');
    expect(useWineStore.getState().filters.grapePrimaryOnly).toBe(false);
    expect(container).toBeTruthy();
  });

  // 11. Mobile compact view toggle & localStorage persistence
  it('#11 toggles mobile compact view in InventoryPage and persists preference in localStorage', () => {
    buildFreshStore();

    const { unmount } = render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );

    const toggleBtn = screen.getByLabelText('컴팩트 보기로 전환');
    fireEvent.click(toggleBtn);
    expect(localStorage.getItem('jh-wine-forest-compact-view')).toBe('true');
    expect(screen.getByLabelText('카드 보기로 전환')).toBeInTheDocument();
    unmount();

    // Remount restores compact mode from localStorage
    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );
    expect(screen.getByLabelText('카드 보기로 전환')).toBeInTheDocument();
  });

  // 12. Single open swipe card coordination + PC '/' search shortcut
  it('#12 coordinates single open swipe card (and auto-closes on scroll) and focuses search on PC "/" shortcut', () => {
    buildFreshStore();

    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );

    // 12a. PC '/' shortcut focuses search input
    const searchInput = screen.getByPlaceholderText('와인명, 품종, 지역, 보관 위치 검색');
    expect(document.activeElement).not.toBe(searchInput);

    fireEvent.keyDown(window, { key: '/' });
    expect(document.activeElement).toBe(searchInput);

    // Blur so we can test swipe cards cleanly
    searchInput.blur();

    // 12b. Swiping card 1 opens it, swiping card 2 closes card 1, and scrolling closes card 2
    const cardButtons = screen
      .getAllByRole('button')
      .filter((el) => el.tagName === 'DIV' && el.hasAttribute('tabindex'));
    expect(cardButtons.length).toBeGreaterThanOrEqual(2);

    const swipeLeft = (cardEl: HTMLElement) => {
      const wrapper = cardEl.parentElement!;
      fireEvent.touchStart(wrapper, { touches: [{ clientX: 220, clientY: 100 }] });
      fireEvent.touchMove(wrapper, { touches: [{ clientX: 110, clientY: 102 }] });
      fireEvent.touchEnd(wrapper);
    };

    swipeLeft(cardButtons[0]);
    expect(cardButtons[0].getAttribute('style')).toContain('translateX(-76px)');

    swipeLeft(cardButtons[1]);
    expect(cardButtons[0].getAttribute('style') ?? '').not.toContain('translateX(-76px)');
    expect(cardButtons[1].getAttribute('style')).toContain('translateX(-76px)');

    // Window scroll closes the currently open swipe card
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(cardButtons[1].getAttribute('style') ?? '').not.toContain('translateX(-76px)');
  });
});
