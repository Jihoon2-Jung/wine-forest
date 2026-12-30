import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { WineDatabase } from '@/types/schema';
import { parseWineDatabase } from '@/types/validation';
import { estimateDrinkingWindow } from '@/services/domain/drinkingWindowEstimator';
import {
  buildWineLabelGroupKey,
  buildWineMasterKey,
  compareVintage,
  formatCompactKrw,
  sortBottlesFifo,
} from '@/services/domain/wineHelpers';
import { calculatePurchaseVsConsumptionTrend } from '@/services/analytics/statsCalculator';
import { dataUrlToBlob } from '@/services/media/imageProcessor';
import { SyncEngine } from '@/services/storage/syncEngine';
import { __setAuthAdapterForTesting } from '@/services/auth/googleAuth';
import { NativeGoogleAuthAdapter } from '@/services/auth/nativeGoogleAuthAdapter';
import { GoogleDriveAdapter } from '@/services/storage/googleDriveAdapter';
import { FileNotFoundError, type BackupSnapshot, type StorageAdapter } from '@/services/storage/types';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';

const localCacheMocks = vi.hoisted(() => ({
  saveCachedState: vi.fn(async () => undefined),
  clearCachedState: vi.fn(async () => undefined),
  clearAllLocalBackups: vi.fn(async () => undefined),
  clearAllCachedPhotos: vi.fn(async () => undefined),
}));

vi.mock('@/services/storage/localCache', () => ({
  loadCachedState: vi.fn(async () => null),
  saveCachedState: localCacheMocks.saveCachedState,
  clearCachedState: localCacheMocks.clearCachedState,
  saveLocalBackup: vi.fn(async () => undefined),
  listLocalBackups: vi.fn(async () => []),
  loadLocalBackup: vi.fn(async () => null),
  clearAllLocalBackups: localCacheMocks.clearAllLocalBackups,
  getCachedPhoto: vi.fn(async () => null),
  putCachedPhoto: vi.fn(async () => undefined),
  deleteCachedPhoto: vi.fn(async () => undefined),
  clearAllCachedPhotos: localCacheMocks.clearAllCachedPhotos,
}));

import { useWineStore } from '@/store/useWineStore';
import { BottomSheet, handleTopModalBack } from '@/components/common/BottomSheet';
import { PhotoLightbox } from '@/components/common/PhotoLightbox';
import { HistoryCard } from '@/components/history/HistoryCard';
import { TrendChart } from '@/components/stats/TrendChart';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { QuickAddModal } from '@/components/wines/QuickAddModal';
import { QuickConsumeModal } from '@/components/wines/QuickConsumeModal';

describe('Full Audit Regression Suite — Schema, Domain & Analytics', () => {
  it('rejects impossible calendar dates, duplicate IDs, and duplicate tasting bottleIds in Zod', () => {
    const base = createDemoDatabase();

    // 1. Impossible date 2025-02-31
    const badDate = structuredClone(base);
    badDate.bottles[0].purchaseDate = '2025-02-31';
    expect(() => parseWineDatabase(badDate)).toThrow();

    // 2. Duplicate wine primary key
    const dupWine = structuredClone(base);
    dupWine.wines.push({ ...dupWine.wines[0] });
    expect(() => parseWineDatabase(dupWine)).toThrow();

    // 3. Duplicate tasting.bottleId (breaks 1:1 invariant)
    const dupTasting = structuredClone(base);
    const bId = dupTasting.bottles[0].id;
    dupTasting.tastings = [
      {
        id: 't-1',
        bottleId: bId,
        type: 'CONSUMED',
        eventDate: '2025-05-01',
        createdAt: '2025-05-01T00:00:00Z',
      },
      {
        id: 't-2',
        bottleId: bId,
        type: 'CONSUMED',
        eventDate: '2025-05-02',
        createdAt: '2025-05-02T00:00:00Z',
      },
    ];
    expect(() => parseWineDatabase(dupTasting)).toThrow();
  });

  it('decodes multiline/whitespace base64 data URLs cleanly', () => {
    const multiline = 'data:image/webp;base64,UklG\nRgAA\r\n';
    const { blob, mimeType } = dataUrlToBlob(multiline);
    expect(mimeType).toBe('image/webp');
    expect(blob.size).toBe(6);
  });

  it('prevents Aloxe-Corton, Portia, Bonaparte, US SW, and NV referenceYear estimator bugs', () => {
    const aloxe = estimateDrinkingWindow({
      name: 'Domaine Test Aloxe-Corton',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '알록스 꼬르똥',
      color: 'R',
      vintage: '2020',
    });
    expect(aloxe?.basis).not.toContain('그랑크뤼');
    expect(aloxe?.end).toBeLessThan(2042);

    const portia = estimateDrinkingWindow({
      name: 'Bodegas Portia Crianza',
      country: '스페인',
      region: '리베라 델 두에로',
      color: 'R',
      vintage: '2020',
    });
    expect(portia?.basis).not.toContain('주정강화');

    const bonaparte = estimateDrinkingWindow({
      name: 'Cuvee Bonaparte Rouge',
      country: '프랑스',
      region: '랑그독',
      color: 'R',
      vintage: '2021',
    });
    expect(bonaparte?.basis).not.toContain('나파');

    const usSweet = estimateDrinkingWindow({
      name: 'Dolce Late Harvest',
      country: '미국',
      region: '나파',
      color: 'SW',
      vintage: '2018',
    });
    expect(usSweet?.basis).toContain('스위트');

    const echezeauxAccented = estimateDrinkingWindow({
      name: 'Domaine Test Échézeaux',
      country: '프랑스',
      region: '부르고뉴',
      color: 'R',
      vintage: '2019',
    });
    expect(echezeauxAccented?.basis).toContain('그랑크뤼');

    const nvBadRef = estimateDrinkingWindow({
      name: 'Krug Grande Cuvee',
      country: '프랑스',
      region: '상파뉴',
      color: 'SP',
      vintage: 'NV',
      referenceYear: 2,
    });
    expect(nvBadRef?.start).toBeGreaterThanOrEqual(2020);
  });

  it('formats compact KRW boundaries cleanly and normalizes NFC/NFD master keys', () => {
    expect(formatCompactKrw(99_950_000)).toBe('1.0억');
    expect(formatCompactKrw(9_999.5)).toBe('1만');
    expect(formatCompactKrw(18_000)).toBe('1.8만');
    expect(formatCompactKrw(20_000)).toBe('2만');

    const nfcName = '샤또  마고'.normalize('NFC');
    const nfdName = '샤또 마고'.normalize('NFD');
    expect(
      buildWineMasterKey({ name: nfcName, vintage: '2019', bottleSizeMl: 750, color: 'R' }),
    ).toBe(
      buildWineMasterKey({ name: nfdName, vintage: ' 2019 ', bottleSizeMl: 750, color: 'R' }),
    );
    expect(buildWineLabelGroupKey({ name: nfcName, color: 'R' })).toBe(
      buildWineLabelGroupKey({ name: nfdName, color: 'R' }),
    );
    expect(compareVintage(' 2018 ', '2020', 'asc')).toBeLessThan(0);

    const sorted = sortBottlesFifo([
      {
        id: 'b-empty',
        wineId: 'w1',
        status: 'IN_STOCK',
        locationId: null,
        purchaseDate: '',
        purchaseSource: '',
        purchasePrice: 10000,
        includeInTrackingSince: true,
        createdAt: '2024-01-01T00:00:00Z',
        updatedAt: '2024-01-01T00:00:00Z',
      },
      {
        id: 'b-dated',
        wineId: 'w1',
        status: 'IN_STOCK',
        locationId: null,
        purchaseDate: '2025-01-01',
        purchaseSource: '',
        purchasePrice: 10000,
        includeInTrackingSince: true,
        createdAt: '2025-01-01T00:00:00Z',
        updatedAt: '2025-01-01T00:00:00Z',
      },
    ]);
    expect(sorted[0].id).toBe('b-dated');
  });

  it('fills zero-activity intermediate years and guards non-consumed tastings in yearly trend', () => {
    const db = createDemoDatabase();
    db.bottles = [
      {
        ...db.bottles[0],
        id: 'b-2022',
        status: 'IN_STOCK',
        purchaseDate: '2022-03-01',
        purchasePrice: 50000,
      },
      {
        ...db.bottles[0],
        id: 'b-2025',
        status: 'CONSUMED',
        purchaseDate: '2025-04-01',
        purchasePrice: 80000,
      },
    ];
    db.tastings = [
      {
        id: 't-in-stock-stale',
        bottleId: 'b-2022', // still IN_STOCK -> must be ignored
        type: 'CONSUMED',
        eventDate: '2022-05-01',
        createdAt: '2022-05-01T00:00:00Z',
      },
      {
        id: 't-valid',
        bottleId: 'b-2025',
        type: 'CONSUMED',
        eventDate: '2025-06-01',
        createdAt: '2025-06-01T00:00:00Z',
      },
    ];

    const yearly = calculatePurchaseVsConsumptionTrend(db, 'yearly');
    expect(yearly.points.map((p) => p.period)).toEqual(['2022', '2023', '2024', '2025']);
    expect(yearly.points[0].consumedCount).toBe(0);
    expect(yearly.points[1].purchasedCount).toBe(0);
    expect(yearly.points[3].consumedCount).toBe(1);
  });
});

describe('Full Audit Regression Suite — Store, Sync & UI Safety', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    const demo = createDemoDatabase();
    demo.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({
      db: demo,
      storageMode: 'local_test',
      fileId: 'local-test-wine-db',
      lastSyncedModifiedTime: null,
      hasUnsyncedChanges: false,
      syncStatus: 'synced',
      syncError: null,
      conflict: null,
      toast: null,
      isPrivacyMode: false,
      isQuickAddOpen: false,
      quickAddPresetWineId: null,
    });
  });

  it('rejects invalid trackingSinceDate before mutating state or IndexedDB cache (C5)', async () => {
    const beforeDate = useWineStore.getState().db!.metadata.trackingSinceDate;
    await useWineStore.getState().updateTrackingSinceDate('', false);
    expect(useWineStore.getState().db!.metadata.trackingSinceDate).toBe(beforeDate);
    expect(localCacheMocks.saveCachedState).not.toHaveBeenCalled();
  });

  it('serializes concurrent commitMutation calls without self-conflict or lost updates (C3)', async () => {
    const demo = useWineStore.getState().db!;
    const b1 = demo.bottles.find((b) => b.status === 'IN_STOCK')!;
    const b2 = demo.bottles.find((b) => b.status === 'IN_STOCK' && b.id !== b1.id)!;
    const locA = demo.locations[0].id;
    const locB = demo.locations[1].id;

    await Promise.all([
      useWineStore.getState().moveBottle(b1.id, locA),
      useWineStore.getState().moveBottle(b2.id, locB),
    ]);

    const after = useWineStore.getState();
    expect(after.conflict).toBeNull();
    expect(after.syncStatus).toBe('synced');
    expect(after.db!.bottles.find((b) => b.id === b1.id)?.locationId).toBe(locA);
    expect(after.db!.bottles.find((b) => b.id === b2.id)?.locationId).toBe(locB);
  });

  it('atomically reorders cellar locations and clears localBackups on reset', async () => {
    const locs = [...useWineStore.getState().db!.locations].sort((a, b) => a.sortOrder - b.sortOrder);
    const reversedIds = [locs[1].id, locs[0].id, ...locs.slice(2).map((l) => l.id)];

    await useWineStore.getState().reorderLocations(reversedIds);
    const updatedLocs = [...useWineStore.getState().db!.locations].sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    expect(updatedLocs[0].id).toBe(locs[1].id);
    expect(updatedLocs[1].id).toBe(locs[0].id);

    await useWineStore.getState().disconnectAndResetLocal();
    expect(localCacheMocks.clearAllLocalBackups).toHaveBeenCalledTimes(1);
    expect(localCacheMocks.clearAllCachedPhotos).toHaveBeenCalledTimes(1);
  });

  it('backs up newer remote DB before restoring a snapshot in SyncEngine.restoreBackupSafely (M12)', async () => {
    const localDb = createDemoDatabase();
    const remoteNewerDb = createDemoDatabase();
    remoteNewerDb.metadata.deviceLabel = 'Other Device Newer';
    const targetBackupDb = createDemoDatabase();
    targetBackupDb.metadata.deviceLabel = 'Historical Snapshot';

    const createdBackups: Array<{ fileName: string; deviceLabel?: string }> = [];
    const mockAdapter: StorageAdapter = {
      ensureWorkspace: vi.fn(async () => ({
        rootFolderId: 'r',
        backupFolderId: 'b',
        photoFolderId: 'p',
      })),
      findDbFile: vi.fn(async () => ({ fileId: 'f1', modifiedTime: '2026-11-26T00:05:00Z' })),
      getFileModifiedTime: vi.fn(async () => '2026-11-26T00:05:00Z'),
      loadDb: vi.fn(async () => ({ data: remoteNewerDb, modifiedTime: '2026-11-26T00:05:00Z' })),
      saveDb: vi.fn(async () => ({ fileId: 'f1', modifiedTime: '2026-11-26T00:06:00Z' })),
      createBackup: vi.fn(async (data: WineDatabase, fileName: string): Promise<BackupSnapshot> => {
        createdBackups.push({ fileName, deviceLabel: data.metadata.deviceLabel });
        return { fileId: `bk-${createdBackups.length}`, name: fileName, createdTime: '2026-11-26T00:06:00Z' };
      }),
      listBackups: vi.fn(async () => []),
      loadBackup: vi.fn(async () => targetBackupDb),
      uploadPhoto: vi.fn(async () => ({ fileId: 'ph-1' })),
      downloadPhoto: vi.fn(async () => new Blob()),
      deletePhoto: vi.fn(async () => undefined),
    };

    const engine = new SyncEngine();
    const result = await engine.restoreBackupSafely(mockAdapter, {
      fileId: 'f1',
      currentData: localDb,
      expectedModifiedTime: '2026-11-26T00:00:00Z', // older than remote 00:05:00Z
      backupFileId: 'bk-target',
    });

    expect(result.savedData.metadata.deviceLabel).toBe('Historical Snapshot');
    expect(createdBackups.some((b) => b.deviceLabel === 'Other Device Newer')).toBe(true);
  });

  it('closes only top-most BottomSheet on Escape and safely unlocks html/body scroll on nested unmount (H2)', () => {
    const onCloseBottom = vi.fn();
    const onCloseTop = vi.fn();
    document.documentElement.style.overflow = '';
    document.documentElement.style.overscrollBehavior = '';
    document.body.style.overflow = '';
    document.body.style.overscrollBehavior = '';

    const { rerender } = render(
      <>
        <BottomSheet open title="하단 시트" onClose={onCloseBottom}>
          <div>Bottom</div>
        </BottomSheet>
        <BottomSheet open title="상단 시트" onClose={onCloseTop}>
          <div>Top</div>
        </BottomSheet>
      </>,
    );

    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.documentElement.style.overscrollBehavior).toBe('none');
    expect(document.body.style.overflow).toBe('hidden');
    expect(document.body.style.overscrollBehavior).toBe('none');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseTop).toHaveBeenCalledTimes(1);
    expect(onCloseBottom).not.toHaveBeenCalled();

    // Unmount bottom sheet FIRST while top sheet is still open
    rerender(
      <>
        <BottomSheet open={false} title="하단 시트" onClose={onCloseBottom}>
          <div>Bottom</div>
        </BottomSheet>
        <BottomSheet open title="상단 시트" onClose={onCloseTop}>
          <div>Top</div>
        </BottomSheet>
      </>,
    );
    expect(document.documentElement.style.overflow).toBe('hidden');
    expect(document.body.style.overflow).toBe('hidden');

    // Now close top sheet -> html & body scroll must be completely restored
    rerender(
      <>
        <BottomSheet open={false} title="하단 시트" onClose={onCloseBottom}>
          <div>Bottom</div>
        </BottomSheet>
        <BottomSheet open={false} title="상단 시트" onClose={onCloseTop}>
          <div>Top</div>
        </BottomSheet>
      </>,
    );
    expect(document.documentElement.style.overflow).toBe('');
    expect(document.documentElement.style.overscrollBehavior).toBe('');
    expect(document.body.style.overflow).toBe('');
    expect(document.body.style.overscrollBehavior).toBe('');
  });

  it('resets WineDetailSheet edit form when wineId changes so Wine A draft never overwrites Wine B (C7)', () => {
    const demo = useWineStore.getState().db!;
    const wineA = demo.wines[0];
    const wineB = demo.wines[1];

    const { rerender } = render(<WineDetailSheet wineId={wineA.id} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: /와인 정보 수정/ }));
    expect(screen.getByText('와인 마스터 정보 편집')).toBeInTheDocument();

    rerender(<WineDetailSheet wineId={wineB.id} onClose={vi.fn()} />);
    expect(screen.queryByText('와인 마스터 정보 편집')).not.toBeInTheDocument();
  });

  it('preserves preset wine custom drinking window in QuickAddModal on open (H3)', async () => {
    const demo = createDemoDatabase();
    demo.wines[0].drinkingWindowStart = 2033;
    demo.wines[0].drinkingWindowEnd = 2048;
    useWineStore.setState({
      db: demo,
      isQuickAddOpen: true,
      quickAddPresetWineId: demo.wines[0].id,
    });

    render(<QuickAddModal />);
    await waitFor(() => {
      expect(screen.getByText(/2033~2048/)).toBeInTheDocument();
    });
  });

  it('masks TrendChart completely in privacy mode when metric is value (H4)', () => {
    useWineStore.setState({ isPrivacyMode: true });
    const mockTrend = {
      points: [
        {
          period: '2026-01',
          label: '2026-01',
          purchasedCount: 2,
          purchasedValue: 200000,
          consumedCount: 1,
          consumedValue: 90000,
        },
      ],
      unknownPurchaseDateCount: 0,
      unknownEventDateCount: 0,
    };

    render(<TrendChart monthlyData={mockTrend} yearlyData={mockTrend} />);
    fireEvent.click(screen.getByRole('button', { name: '금액' }));
    expect(screen.getByText('가격 숨김(프라이버시) 모드 활성 중')).toBeInTheDocument();
  });

  it('shows dismissible fallback overlay in PhotoLightbox when photo URL is unavailable offline', () => {
    const onClose = vi.fn();
    render(<PhotoLightbox fileId="missing-offline-file" onClose={onClose} />);
    expect(screen.getByText(/네트워크 연결이나 로그인 상태를 확인해 주세요/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '사진 닫기' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('handles Android back modal stack cleanly for dismissible and locked modals', () => {
    const onCloseDismissible = vi.fn();
    const onCloseLocked = vi.fn();

    const { rerender } = render(
      <>
        <BottomSheet open title="일반 시트" onClose={onCloseDismissible}>
          <div>Normal</div>
        </BottomSheet>
        <BottomSheet open dismissible={false} title="충돌 잠금" onClose={onCloseLocked}>
          <div>Locked</div>
        </BottomSheet>
      </>,
    );

    // Locked top modal consumes back event without closing either modal
    expect(handleTopModalBack()).toBe(true);
    expect(onCloseLocked).not.toHaveBeenCalled();
    expect(onCloseDismissible).not.toHaveBeenCalled();

    // Once locked modal closes, back event closes the dismissible modal
    rerender(
      <>
        <BottomSheet open title="일반 시트" onClose={onCloseDismissible}>
          <div>Normal</div>
        </BottomSheet>
        <BottomSheet open={false} dismissible={false} title="충돌 잠금" onClose={onCloseLocked}>
          <div>Locked</div>
        </BottomSheet>
      </>,
    );
    expect(handleTopModalBack()).toBe(true);
    expect(onCloseDismissible).toHaveBeenCalledTimes(1);
  });

  it('keeps QuickConsumeModal open when consumeOrGiftBottle returns invalid', async () => {
    const demo = createDemoDatabase();
    const wine = demo.wines[0];
    const inStock = demo.bottles.filter((b) => b.wineId === wine.id && b.status === 'IN_STOCK');
    const onClose = vi.fn();
    const origConsume = useWineStore.getState().consumeOrGiftBottle;
    const consumeSpy = vi.fn(async () => 'invalid' as const);
    useWineStore.setState({ db: demo, consumeOrGiftBottle: consumeSpy });

    try {
      render(
        <QuickConsumeModal
          open
          wine={wine}
          bottles={inStock}
          initialBottleId={inStock[0].id}
          onClose={onClose}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: /소비 완료 저장/ }));
      await waitFor(() => {
        expect(consumeSpy).toHaveBeenCalledTimes(1);
      });
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      useWineStore.setState({ consumeOrGiftBottle: origConsume });
    }
  });

  it('preserves HistoryCard editing state when updateTastingRecord returns invalid', async () => {
    const demo = createDemoDatabase();
    const bottle = demo.bottles[0];
    const wine = demo.wines.find((w) => w.id === bottle.wineId)!;
    const tasting = {
      id: 't-invalid-1',
      bottleId: bottle.id,
      type: 'CONSUMED' as const,
      eventDate: '2026-11-20',
      occasion: '모임',
      createdAt: '2026-11-20T12:00:00.000Z',
    };
    const origUpdate = useWineStore.getState().updateTastingRecord;
    const updateSpy = vi.fn(async () => 'invalid' as const);
    useWineStore.setState({ db: demo, updateTastingRecord: updateSpy });

    try {
      render(
        <HistoryCard
          tasting={tasting}
          bottle={{ ...bottle, status: 'CONSUMED' }}
          wine={wine}
          locations={demo.locations}
        />,
      );
      fireEvent.click(screen.getByRole('button', { name: '이력 수정' }));
      expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: '저장' }));
      await waitFor(() => {
        expect(updateSpy).toHaveBeenCalledTimes(1);
      });
      // Edit panel stays open so user does not lose their draft
      expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument();
    } finally {
      useWineStore.setState({ updateTastingRecord: origUpdate });
    }
  });

  it('guards syncOnForegroundResume against unsynced changes and conflicts', async () => {
    const origSyncNow = useWineStore.getState().syncNow;
    const syncSpy = vi.fn(async () => undefined);
    useWineStore.setState({
      storageMode: 'google_drive',
      syncStatus: 'synced',
      hasUnsyncedChanges: true,
      conflict: null,
      syncNow: syncSpy,
    });

    try {
      await useWineStore.getState().syncOnForegroundResume();
      expect(syncSpy).not.toHaveBeenCalled();

      useWineStore.setState({
        hasUnsyncedChanges: false,
        conflict: {
          fileId: 'f1',
          expectedModifiedTime: 't1',
          remoteModifiedTime: 't2',
        },
      });
      await useWineStore.getState().syncOnForegroundResume();
      expect(syncSpy).not.toHaveBeenCalled();
    } finally {
      useWineStore.setState({ syncNow: origSyncNow, conflict: null, hasUnsyncedChanges: false });
    }
  });

  it('prevents background touch scroll chaining in BottomSheet on backdrop, short body, and scroll boundaries', () => {
    const { container } = render(
      <BottomSheet open title="와인 카드" onClose={vi.fn()}>
        <div data-testid="sheet-content">카드 내용</div>
      </BottomSheet>,
    );

    const dialog = screen.getByRole('dialog');
    const backdrop = dialog.firstElementChild as HTMLElement;
    const content = screen.getByTestId('sheet-content');
    const scrollBody = content.parentElement as HTMLElement;
    expect(scrollBody.className).toContain('overscroll-contain');
    expect(backdrop.className).toContain('touch-none');

    const dispatchTouch = (el: Element, type: 'touchstart' | 'touchmove', clientY: number) => {
      const ev = new Event(type, { bubbles: true, cancelable: true }) as unknown as TouchEvent;
      Object.defineProperty(ev, 'touches', {
        value: [{ clientX: 120, clientY }],
      });
      el.dispatchEvent(ev);
      return ev;
    };

    // 1) Backdrop 드래그는 배경 스크롤 차단 (preventDefault)
    dispatchTouch(backdrop, 'touchstart', 300);
    const backdropMove = dispatchTouch(backdrop, 'touchmove', 240);
    expect(backdropMove.defaultPrevented).toBe(true);

    // 2) 내용이 짧아 스크롤 여유가 없는 카드 본문 드래그도 차단
    Object.defineProperty(scrollBody, 'clientHeight', { value: 400, configurable: true });
    Object.defineProperty(scrollBody, 'scrollHeight', { value: 300, configurable: true });
    Object.defineProperty(scrollBody, 'scrollTop', { value: 0, writable: true, configurable: true });
    dispatchTouch(content, 'touchstart', 300);
    const shortBodyMove = dispatchTouch(content, 'touchmove', 240);
    expect(shortBodyMove.defaultPrevented).toBe(true);

    // 3) 본문이 길어 스크롤 가능한 경우: 내부 스크롤은 허용, 맨 위/맨 아래 경계 초과는 차단
    scrollBody.style.overflowY = 'auto';
    Object.defineProperty(scrollBody, 'scrollHeight', { value: 800, configurable: true });
    scrollBody.scrollTop = 100;
    dispatchTouch(content, 'touchstart', 300);
    const innerMoveUp = dispatchTouch(content, 'touchmove', 240);
    expect(innerMoveUp.defaultPrevented).toBe(false);

    // 맨 위(scrollTop=0)에서 아래로 더 당기면 차단
    scrollBody.scrollTop = 0;
    dispatchTouch(content, 'touchstart', 300);
    const topOverscroll = dispatchTouch(content, 'touchmove', 360);
    expect(topOverscroll.defaultPrevented).toBe(true);

    // 맨 아래(scrollTop=400, clientHeight=400, scrollHeight=800)에서 위로 더 당기면 차단
    scrollBody.scrollTop = 400;
    dispatchTouch(content, 'touchstart', 300);
    const bottomOverscroll = dispatchTouch(content, 'touchmove', 240);
    expect(bottomOverscroll.defaultPrevented).toBe(true);

    expect(container).toBeTruthy();
  });

  it('prevents microtask self-conflict across back-to-back mutations when lastSyncedModifiedTime is populated (H3)', async () => {
    const demo = createDemoDatabase();
    demo.metadata.lastBackupAt = new Date().toISOString();
    const b1 = demo.bottles.find((b) => b.status === 'IN_STOCK')!;
    const b2 = demo.bottles.find((b) => b.status === 'IN_STOCK' && b.id !== b1.id)!;
    const locA = demo.locations[0].id;
    const locB = demo.locations[1].id;

    // 먼저 1회 저장해 localOnlyAdapter.lastSavedModifiedTime과 store.lastSyncedModifiedTime을 실제 T0로 동기화
    useWineStore.setState({
      db: demo,
      storageMode: 'local_test',
      fileId: 'local-test-wine-db',
      lastSyncedModifiedTime: null,
      conflict: null,
      syncStatus: 'synced',
    });
    await useWineStore.getState().moveBottle(b1.id, locB);
    const syncedT0 = useWineStore.getState().lastSyncedModifiedTime;
    expect(syncedT0).toBeTruthy();

    // T0가 채워진 상태에서 2건 동시 호출 시에도 자가 ConflictError가 발생하지 않아야 함
    await Promise.all([
      useWineStore.getState().moveBottle(b1.id, locA),
      useWineStore.getState().moveBottle(b2.id, locB),
    ]);

    const after = useWineStore.getState();
    expect(after.conflict).toBeNull();
    expect(after.syncStatus).toBe('synced');
    expect(after.db!.bottles.find((b) => b.id === b1.id)?.locationId).toBe(locA);
    expect(after.db!.bottles.find((b) => b.id === b2.id)?.locationId).toBe(locB);
  });

  it('clears previous account DB and caches on account switch so Account A data is never uploaded to Account B Drive (C2)', async () => {
    const accountADb = createDemoDatabase();
    const nativeAdapter = new NativeGoogleAuthAdapter({
      signIn: vi.fn(async () => ({
        signedIn: true,
        accessToken: 'account-b-token',
        expiresAt: Date.now() + 3_600_000,
        email: 'account-b@gmail.com',
      })),
      restoreSession: vi.fn(async () => ({ signedIn: false })),
      getAccessToken: vi.fn(async () => ({
        signedIn: true,
        accessToken: 'account-b-token',
        expiresAt: Date.now() + 3_600_000,
        email: 'account-b@gmail.com',
      })),
      signOut: vi.fn(async () => undefined),
    });
    __setAuthAdapterForTesting(nativeAdapter);

    const findSpy = vi.spyOn(GoogleDriveAdapter.prototype, 'findDbFile').mockResolvedValue(null);
    const saveSpy = vi.spyOn(GoogleDriveAdapter.prototype, 'saveDb');

    useWineStore.setState({
      db: accountADb,
      storageMode: 'google_drive',
      googleConnected: true,
      authUserEmail: 'account-a@gmail.com',
      fileId: 'account-a-file-id',
      lastSyncedModifiedTime: '2026-12-01T00:00:00.000Z',
      hasUnsyncedChanges: true,
      conflict: null,
      syncStatus: 'auth_required',
    });

    try {
      await useWineStore.getState().reauthenticateAndSync();

      expect(findSpy).toHaveBeenCalledTimes(1);
      expect(saveSpy).not.toHaveBeenCalled();
      expect(localCacheMocks.clearCachedState).toHaveBeenCalled();
      expect(localCacheMocks.clearAllLocalBackups).toHaveBeenCalled();
      expect(localCacheMocks.clearAllCachedPhotos).toHaveBeenCalled();
      const after = useWineStore.getState();
      expect(after.authUserEmail).toBe('account-b@gmail.com');
      expect(after.db).toBeNull();
      expect(after.fileId).toBeNull();
      expect(after.hasUnsyncedChanges).toBe(false);
    } finally {
      __setAuthAdapterForTesting(null);
      findSpy.mockRestore();
      saveSpy.mockRestore();
    }
  });

  it('unlocks ConflictModal when remote wine_db.json is deleted (FileNotFoundError) during pull_remote or force_overwrite (H5)', async () => {
    const demo = createDemoDatabase();
    const loadSpy = vi
      .spyOn(GoogleDriveAdapter.prototype, 'loadDb')
      .mockRejectedValue(new FileNotFoundError('deleted-file-id'));
    const findSpy = vi.spyOn(GoogleDriveAdapter.prototype, 'findDbFile').mockResolvedValue(null);

    useWineStore.setState({
      db: demo,
      storageMode: 'google_drive',
      fileId: 'deleted-file-id',
      lastSyncedModifiedTime: '2026-12-01T00:00:00.000Z',
      conflict: {
        fileId: 'deleted-file-id',
        expectedModifiedTime: '2026-12-01T00:00:00.000Z',
        remoteModifiedTime: '2026-12-01T01:00:00.000Z',
      },
      syncStatus: 'conflict',
    });

    try {
      // 1) pull_remote 시 원격 파일이 삭제되어 있으면 충돌 모달 해제 및 로컬 데이터 보존
      await useWineStore.getState().resolveConflict('pull_remote');
      expect(useWineStore.getState().conflict).toBeNull();
      expect(useWineStore.getState().fileId).toBeNull();
      expect(useWineStore.getState().db).toBeTruthy();

      // 2) force_overwrite 시 원격 파일이 삭제되어 있으면 fileId=null로 안전 재생성 후 충돌 해제
      const saveSpy = vi
        .spyOn(GoogleDriveAdapter.prototype, 'saveDb')
        .mockRejectedValueOnce(new FileNotFoundError('deleted-file-id'))
        .mockResolvedValueOnce({
          fileId: 'recreated-file-id',
          modifiedTime: '2026-12-01T02:00:00.000Z',
        });
      useWineStore.setState({
        conflict: {
          fileId: 'deleted-file-id',
          expectedModifiedTime: '2026-12-01T00:00:00.000Z',
          remoteModifiedTime: '2026-12-01T01:00:00.000Z',
        },
        syncStatus: 'conflict',
      });
      await useWineStore.getState().resolveConflict('force_overwrite');
      expect(useWineStore.getState().conflict).toBeNull();
      expect(useWineStore.getState().fileId).toBe('recreated-file-id');
      expect(useWineStore.getState().syncStatus).toBe('synced');
      saveSpy.mockRestore();
    } finally {
      loadSpy.mockRestore();
      findSpy.mockRestore();
    }
  });
});
