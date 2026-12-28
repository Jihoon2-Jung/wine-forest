import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BottleInstance, TastingRecord, WineMaster } from '@/types/schema';
import { parseWineDatabase } from '@/types/validation';
import { calculateDrinkingWindowSummary } from '@/services/analytics/statsCalculator';
import {
  calculateWineRatingsMap,
  formatDrinkingWindowRange,
  getDrinkingWindowStatus,
  matchesRatingFilter,
  resolveDefaultIntakeLocationId,
} from '@/services/domain/wineHelpers';
import { estimateDrinkingWindow } from '@/services/domain/drinkingWindowEstimator';
import { computeScaledDimensions, dataUrlToBlob } from '@/services/media/imageProcessor';
import * as imageProcessor from '@/services/media/imageProcessor';
import { pickImageFile } from '@/services/media/photoPicker';
import * as photoPicker from '@/services/media/photoPicker';
import { usePhotoUrl } from '@/services/media/photoLoader';
import { GoogleDriveAdapter } from '@/services/storage/googleDriveAdapter';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';
import { AuthRequiredError } from '@/services/storage/types';
import * as localCache from '@/services/storage/localCache';
import * as googleAuth from '@/services/auth/googleAuth';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';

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

import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import * as nativeBridge from '@/services/native/nativeBridge';
import { useWineStore } from '@/store/useWineStore';
import { CellarMapPage } from '@/pages/CellarMapPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { InventoryPage } from '@/pages/InventoryPage';
import { SettingsPage } from '@/pages/SettingsPage';
import { BottomNav } from '@/components/layout/BottomNav';
import { DesktopSidebar } from '@/components/layout/DesktopSidebar';
import { TopHeader } from '@/components/layout/TopHeader';
import { MoveBottlePicker } from '@/components/cellar/MoveBottlePicker';
import { ShelfDetailDrawer } from '@/components/cellar/ShelfDetailDrawer';
import { HistoryCard } from '@/components/history/HistoryCard';
import { QuickAddModal } from '@/components/wines/QuickAddModal';
import { QuickConsumeModal } from '@/components/wines/QuickConsumeModal';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { WineGroupCard } from '@/components/wines/WineGroupCard';
import { StarRatingBadge } from '@/components/common/StarRating';
import { WineThumbnail } from '@/components/common/WineThumbnail';

describe('Phase 2-1 — Drinking Window Logic & Stats', () => {
  it('classifies drinking window status accurately across boundary years', () => {
    expect(getDrinkingWindowStatus({ drinkingWindowStart: null, drinkingWindowEnd: null }, 2026)).toBe('unset');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: 2028, drinkingWindowEnd: 2035 }, 2026)).toBe('too_young');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: 2024, drinkingWindowEnd: 2030 }, 2026)).toBe('ready');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: 2024, drinkingWindowEnd: 2027 }, 2026)).toBe('closing_soon');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: 2024, drinkingWindowEnd: 2026 }, 2026)).toBe('closing_soon');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: 2020, drinkingWindowEnd: 2025 }, 2026)).toBe('past_peak');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: 2025, drinkingWindowEnd: null }, 2026)).toBe('ready');
    expect(getDrinkingWindowStatus({ drinkingWindowStart: null, drinkingWindowEnd: 2027 }, 2026)).toBe('closing_soon');

    expect(formatDrinkingWindowRange({ drinkingWindowStart: 2026, drinkingWindowEnd: 2032 })).toBe('2026~2032');
    expect(formatDrinkingWindowRange({ drinkingWindowStart: 2026, drinkingWindowEnd: null })).toBe('2026~');
    expect(formatDrinkingWindowRange({ drinkingWindowStart: null, drinkingWindowEnd: 2030 })).toBe('~2030');
    expect(formatDrinkingWindowRange({ drinkingWindowStart: null, drinkingWindowEnd: null })).toBeNull();
  });

  it('aggregates in-stock drinking window summary counts without including consumed bottles', () => {
    const db = createDemoDatabase();
    db.wines[0].drinkingWindowStart = 2024;
    db.wines[0].drinkingWindowEnd = 2030; // ready
    db.wines[1].drinkingWindowStart = 2024;
    db.wines[1].drinkingWindowEnd = 2027; // closing_soon
    db.wines[2].drinkingWindowStart = 2020;
    db.wines[2].drinkingWindowEnd = 2024; // past_peak
    db.wines[3].drinkingWindowStart = 2029;
    db.wines[3].drinkingWindowEnd = 2038; // too_young

    const summary = calculateDrinkingWindowSummary(db, 2026);
    expect(summary.readyWines).toBe(1);
    expect(summary.closingSoonWines).toBe(1);
    expect(summary.pastPeakWines).toBe(1);
    expect(summary.tooYoungWines).toBe(1);
    expect(summary.configuredBottles).toBe(
      summary.readyBottles + summary.closingSoonBottles + summary.pastPeakBottles + summary.tooYoungBottles,
    );
  });

  it('estimates drinking windows from regional/grade/vintage chart and handles NV', () => {
    const bdx2019 = estimateDrinkingWindow({
      name: 'Chateau Talbot',
      country: '프랑스',
      region: '보르도',
      subRegion: '생줄리앙',
      color: 'R',
      vintage: '2019',
    });
    expect(bdx2019).toEqual(expect.objectContaining({ start: 2028, end: 2047 }));

    const bdx2017 = estimateDrinkingWindow({
      name: 'Chateau Talbot',
      country: '프랑스',
      region: '보르도',
      subRegion: '생줄리앙',
      color: 'R',
      vintage: '2017',
    });
    expect(bdx2017).toEqual(expect.objectContaining({ start: 2024, end: 2040 }));

    const burgGc2019 = estimateDrinkingWindow({
      name: 'Domaine Test Echezeaux Grand Cru',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '에세죠',
      color: 'R',
      vintage: '2019',
    });
    expect(burgGc2019).toEqual(expect.objectContaining({ start: 2027, end: 2043 }));

    const champNv = estimateDrinkingWindow({
      name: 'Krug Grande Cuvee',
      country: '프랑스',
      region: '상파뉴',
      color: 'SP',
      vintage: 'NV',
      referenceYear: 2025,
    });
    expect(champNv).toEqual(expect.objectContaining({ start: 2025, end: 2028 }));
  });

  it('auto-fills only missing drinking windows without overwriting manually configured wines', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    demoDb.wines[0].drinkingWindowStart = 2025;
    demoDb.wines[0].drinkingWindowEnd = 2031;
    for (let i = 1; i < demoDb.wines.length; i += 1) {
      demoDb.wines[i].drinkingWindowStart = null;
      demoDb.wines[i].drinkingWindowEnd = null;
    }

    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });
    const filled = await useWineStore.getState().autoFillMissingDrinkingWindows();
    expect(filled).toBe(demoDb.wines.length - 1);

    const dbAfter = useWineStore.getState().db!;
    // 수동 입력 와인 보존 확인
    expect(dbAfter.wines[0].drinkingWindowStart).toBe(2025);
    expect(dbAfter.wines[0].drinkingWindowEnd).toBe(2031);
    // 나머지 미입력 와인 자동 채움 확인
    for (let i = 1; i < dbAfter.wines.length; i += 1) {
      expect(dbAfter.wines[i].drinkingWindowStart).toBeTypeOf('number');
      expect(dbAfter.wines[i].drinkingWindowEnd).toBeTypeOf('number');
      expect(dbAfter.wines[i].drinkingWindowEnd!).toBeGreaterThan(
        dbAfter.wines[i].drinkingWindowStart!,
      );
    }
  });
});

describe('Phase 2-2 — 5-Star Ratings, Structured Tasting Notes & Privacy 2-A', () => {
  beforeEach(() => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({
      db: demoDb,
      storageMode: 'local_test',
      isPrivacyMode: false,
    });
  });

  it('persists 0.5-step rating, companions, tastingNote, and photoFileIds cleanly through Zod', async () => {
    const targetBottle = useWineStore.getState().db!.bottles.find((b) => b.status === 'IN_STOCK')!;

    await useWineStore.getState().consumeOrGiftBottle({
      bottleId: targetBottle.id,
      type: 'CONSUMED',
      eventDate: '2026-11-24',
      occasion: '기념일 디너',
      memo: '직구 15만 구매분',
      rating: 4.5,
      companions: '가족',
      tastingNote: '체리·장미 아로마, 실키한 타닌',
      photoFileIds: ['local_photo_test_1'],
    });

    const dbAfter = parseWineDatabase(useWineStore.getState().db!);
    const tasting = dbAfter.tastings.find((t) => t.bottleId === targetBottle.id)!;
    expect(tasting.rating).toBe(4.5);
    expect(tasting.companions).toBe('가족');
    expect(tasting.tastingNote).toBe('체리·장미 아로마, 실키한 타닌');
    expect(tasting.photoFileIds).toEqual(['local_photo_test_1']);
  });

  it('keeps tastingNote, companions, and rating visible while masking price & legacy memo in Privacy Mode', () => {
    useWineStore.setState({ isPrivacyMode: true });

    const wine: WineMaster = {
      id: 'w-1',
      name: 'Domaine Test',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '볼네',
      color: 'R',
      vintage: '2019',
      bottleSizeMl: 750,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const bottle: BottleInstance = {
      id: 'b-1',
      wineId: 'w-1',
      status: 'CONSUMED',
      locationId: null,
      purchaseDate: '2025-05-01',
      purchaseSource: '와인샵',
      purchasePrice: 185000,
      includeInTrackingSince: true,
      createdAt: '2025-05-01T00:00:00Z',
      updatedAt: '2026-11-24T00:00:00Z',
    };
    const tasting: TastingRecord = {
      id: 't-1',
      bottleId: 'b-1',
      type: 'CONSUMED',
      eventDate: '2026-11-24',
      occasion: '홈파티',
      memo: '추가 18.5만 구매분',
      companions: '대학 동기들',
      rating: 4.5,
      tastingNote: '붉은 과실과 은은한 오크, 지금이 딱 적기',
      createdAt: '2026-11-24T00:00:00Z',
    };

    render(<HistoryCard tasting={tasting} bottle={bottle} wine={wine} locations={[]} />);

    // 2-A 정책: 평점·동반자·상세 시음노트는 표시
    expect(screen.getByText('4.5')).toBeInTheDocument();
    expect(screen.getByText('대학 동기들')).toBeInTheDocument();
    expect(screen.getByText('붉은 과실과 은은한 오크, 지금이 딱 적기')).toBeInTheDocument();

    // 가격 및 기존 memo는 100% 마스킹
    expect(screen.queryByText('₩185,000')).not.toBeInTheDocument();
    expect(screen.queryByText('추가 18.5만 구매분')).not.toBeInTheDocument();
    expect(screen.getByText('••••원')).toBeInTheDocument();
    expect(screen.getByText('•••• (메모 숨김)')).toBeInTheDocument();
  });
});

describe('Phase 2-3A — Image Scaling & Unified Photo Picker', () => {
  it('scales landscape and portrait images within maxDim without upscaling small images', () => {
    expect(computeScaledDimensions(2000, 1000, 500)).toEqual({ width: 500, height: 250 });
    expect(computeScaledDimensions(1200, 2400, 1024)).toEqual({ width: 512, height: 1024 });
    expect(computeScaledDimensions(400, 300, 500)).toEqual({ width: 400, height: 300 });
  });

  it('triggers hidden image file input and resolves the picked file via pickImageFile', async () => {
    const fakeFile = new File(['webp-bytes'], 'label.webp', { type: 'image/webp' });
    const clickSpy = vi
      .spyOn(HTMLInputElement.prototype, 'click')
      .mockImplementation(function (this: HTMLInputElement) {
        Object.defineProperty(this, 'files', {
          value: [fakeFile],
          configurable: true,
        });
        this.dispatchEvent(new Event('change'));
      });

    try {
      const picked = await pickImageFile({ preset: 'label', source: 'camera' });
      expect(picked).toBe(fakeFile);
    } finally {
      clickSpy.mockRestore();
    }
  });

  it('converts base64 Data URLs to Blobs and applies approved_labels bundle in bulk', async () => {
    const sampleDataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const { blob, extension } = dataUrlToBlob(sampleDataUrl);
    expect(extension).toBe('webp');
    expect(blob.type).toBe('image/webp');
    expect(blob.size).toBeGreaterThan(0);

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-label-1');
    URL.revokeObjectURL = vi.fn();

    try {
      const demoDb = createDemoDatabase();
      demoDb.metadata.lastBackupAt = new Date().toISOString();
      // 동일 와인명·색상의 다른 빈티지 추가 (빈티지 무관 공통 라벨 적용 검증)
      const baseWine = demoDb.wines[0];
      const siblingWine: WineMaster = {
        ...baseWine,
        id: 'wine-sibling-vintage',
        vintage: '2022',
        labelImageFileId: null,
      };
      demoDb.wines.push(siblingWine);
      useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

      const result = await useWineStore.getState().importApprovedLabelsBundle({
        schemaVersion: 1,
        generatedAt: '2026-11-24T00:00:00Z',
        items: [
          {
            wineId: baseWine.id,
            wineIds: [baseWine.id, siblingWine.id],
            wineName: baseWine.name,
            color: baseWine.color,
            mimeType: 'image/webp',
            dataUrl: sampleDataUrl,
          },
          {
            wineId: 'non-existent-wine-id',
            dataUrl: sampleDataUrl,
          },
        ],
      });

      expect(result).toEqual({ applied: 2, skipped: 1, failed: 0 });
      const updatedBase = useWineStore.getState().db!.wines.find((w) => w.id === baseWine.id)!;
      const updatedSibling = useWineStore.getState().db!.wines.find((w) => w.id === siblingWine.id)!;
      expect(updatedBase.labelImageFileId).toBeTruthy();
      expect(updatedBase.labelImageFileId).toBe(updatedSibling.labelImageFileId);

      // 추후 새 빈티지 입고 시 기존 (와인명, 색상) 라벨 자동 상속 검증
      await useWineStore.getState().addBottles({
        name: baseWine.name,
        country: baseWine.country,
        region: baseWine.region,
        subRegion: baseWine.subRegion,
        color: baseWine.color,
        vintage: '2024',
        bottleSizeMl: 750,
        quantity: 1,
        purchasePrice: 90000,
        locationId: demoDb.locations[0].id,
        purchaseDate: '2026-11-24',
        purchaseSource: '와인샵',
      });
      const newVintageWine = useWineStore
        .getState()
        .db!.wines.find((w) => w.name === baseWine.name && w.vintage === '2024')!;
      expect(newVintageWine.labelImageFileId).toBe(updatedBase.labelImageFileId);

      // 동일 번들 재업로드: overwriteExisting=false 시 기존 라벨 건너뛰기(파일 ID 유지), true 시 새 파일로 교체
      const firstFileId = updatedBase.labelImageFileId;
      const skipRes = await useWineStore.getState().importApprovedLabelsBundle(
        {
          schemaVersion: 1,
          items: [
            {
              wineId: baseWine.id,
              wineIds: [baseWine.id, siblingWine.id],
              wineName: baseWine.name,
              color: baseWine.color,
              dataUrl: sampleDataUrl,
            },
          ],
        },
        { overwriteExisting: false },
      );
      expect(skipRes).toEqual({ applied: 0, skipped: 1, failed: 0 });
      expect(useWineStore.getState().db!.wines.find((w) => w.id === baseWine.id)!.labelImageFileId).toBe(
        firstFileId,
      );

      const overwriteRes = await useWineStore.getState().importApprovedLabelsBundle(
        {
          schemaVersion: 1,
          items: [
            {
              wineId: baseWine.id,
              wineIds: [baseWine.id, siblingWine.id],
              wineName: baseWine.name,
              color: baseWine.color,
              dataUrl: sampleDataUrl,
            },
          ],
        },
        { overwriteExisting: true },
      );
      expect(overwriteRes).toEqual({ applied: 3, skipped: 0, failed: 0 });
      expect(
        useWineStore.getState().db!.wines.find((w) => w.id === baseWine.id)!.labelImageFileId,
      ).not.toBe(firstFileId);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});

describe('Code Review Regression Fixes — Estimator, HistoryCard Edit, & Reauth Photo Reload', () => {
  it('classifies Burgundy village communes separately from Grand Cru, supports Korean spellings, and handles RO/SP', () => {
    // 1) 부르고뉴 빌라쥬 와인이 그랑크뤼(+7~+22)로 오분류되지 않고 1er/주요 마을(+5~+16, 2018 shift -1/-1 → 2022~2033)로 분류되어야 함
    const gevreyVillage = estimateDrinkingWindow({
      name: 'Domaine Test Gevrey-Chambertin',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '쥬브레 샹베르탱',
      color: 'R',
      vintage: '2018',
    });
    expect(gevreyVillage).toEqual(expect.objectContaining({ start: 2022, end: 2033 }));
    expect(gevreyVillage?.basis).toContain('1er/주요 마을');

    const vosneVillage = estimateDrinkingWindow({
      name: 'Domaine Test Vosne-Romanée',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '본 로마네',
      color: 'R',
      vintage: '2018',
    });
    expect(vosneVillage).toEqual(expect.objectContaining({ start: 2022, end: 2033 }));
    expect(vosneVillage?.basis).toContain('1er/주요 마을');

    const chambolleVillage = estimateDrinkingWindow({
      name: 'Domaine Test Chambolle-Musigny',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '샹볼 뮈지니',
      color: 'R',
      vintage: '2018',
    });
    expect(chambolleVillage).toEqual(expect.objectContaining({ start: 2022, end: 2033 }));
    expect(chambolleVillage?.basis).toContain('1er/주요 마을');

    // 화이트 주요 마을(+4~+12, 2018 shift -1/-1 → 2021~2029)
    const chassagneVillage = estimateDrinkingWindow({
      name: 'Domaine Test Chassagne-Montrachet',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '샤샤뉴 몽라쉐',
      color: 'W',
      vintage: '2018',
    });
    expect(chassagneVillage).toEqual(expect.objectContaining({ start: 2021, end: 2029 }));
    expect(chassagneVillage?.basis).toContain('1er/주요 마을');

    // 2) 실제 그랑크뤼(+7~+22 / +5~+16, 2018 shift -1/-1) 및 기존 이관 데이터 한글 표기('꼬르똥', '샤또뇌프 뒤 빠쁘') 정상 매칭
    const charmesGc = estimateDrinkingWindow({
      name: 'Domaine Test Charmes-Chambertin',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '쥬브레 샹베르탱',
      color: 'R',
      vintage: '2018',
    });
    expect(charmesGc).toEqual(expect.objectContaining({ start: 2024, end: 2039 }));
    expect(charmesGc?.basis).toContain('그랑크뤼');

    const cortonCharlemagne = estimateDrinkingWindow({
      name: 'Domaine Test 꼬르똥 샤를마뉴',
      country: '프랑스',
      region: '부르고뉴',
      subRegion: '꼬르똥',
      color: 'W',
      vintage: '2018',
    });
    expect(cortonCharlemagne).toEqual(expect.objectContaining({ start: 2022, end: 2033 }));
    expect(cortonCharlemagne?.basis).toContain('그랑크뤼');

    const cdp = estimateDrinkingWindow({
      name: 'Chateau Test',
      country: '프랑스',
      region: '론',
      subRegion: '샤또뇌프 뒤 빠쁘',
      color: 'R',
      vintage: '2018',
    });
    expect(cdp).toEqual(expect.objectContaining({ start: 2023, end: 2034 }));
    expect(cdp?.basis).toContain('CDP');

    // 3) 로제(RO)와 비-상파뉴 프랑스 스파클링(크레망 SP)이 레드/빈티지 상파뉴로 오분류되지 않아야 함
    const bdxRose = estimateDrinkingWindow({
      name: 'Chateau Test Rose',
      country: '프랑스',
      region: '보르도',
      color: 'RO',
      vintage: '2022',
    });
    expect(bdxRose).toEqual(expect.objectContaining({ start: 2023, end: 2025 }));

    const cremant = estimateDrinkingWindow({
      name: 'Domaine Test Cremant de Bourgogne',
      country: '프랑스',
      region: '부르고뉴',
      color: 'SP',
      vintage: '2020',
    });
    expect(cremant).toEqual(expect.objectContaining({ start: 2022, end: 2026 }));

    const vintageChamp = estimateDrinkingWindow({
      name: 'Dom Perignon',
      country: '프랑스',
      region: '상파뉴',
      color: 'SP',
      vintage: '2015',
    });
    expect(vintageChamp).toEqual(expect.objectContaining({ start: 2022, end: 2035 }));
  });

  it('defers existing photo deletion until save and resets draft on cancel in HistoryCard', async () => {
    const deletePhotoMock = vi.fn(async () => undefined);
    const updateTastingMock = vi.fn(async () => 'synced' as const);

    const origDelete = useWineStore.getState().deleteTastingPhotoFile;
    const origUpdate = useWineStore.getState().updateTastingRecord;
    useWineStore.setState({
      isPrivacyMode: false,
      deleteTastingPhotoFile: deletePhotoMock,
      updateTastingRecord: updateTastingMock,
    });

    const wine: WineMaster = {
      id: 'w-edit-1',
      name: 'Test Wine',
      country: '프랑스',
      region: '부르고뉴',
      color: 'R',
      vintage: '2020',
      bottleSizeMl: 750,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const bottle: BottleInstance = {
      id: 'b-edit-1',
      wineId: 'w-edit-1',
      status: 'CONSUMED',
      locationId: null,
      purchaseDate: '2025-01-01',
      purchaseSource: '와인샵',
      purchasePrice: 100000,
      includeInTrackingSince: true,
      createdAt: '2025-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    };
    const tasting: TastingRecord = {
      id: 't-edit-1',
      bottleId: 'b-edit-1',
      type: 'CONSUMED',
      eventDate: '2026-11-24',
      occasion: '원본 모임',
      tastingNote: '원본 노트',
      photoFileIds: ['https://example.com/saved-photo.webp'],
      createdAt: '2026-11-24T00:00:00Z',
    };

    try {
      render(<HistoryCard tasting={tasting} bottle={bottle} wine={wine} locations={[]} />);

      // 1) 편집 열기 → 텍스트 수정 + 기존 사진 X 클릭 → [취소]
      fireEvent.click(screen.getByRole('button', { name: '이력 수정' }));
      const occasionInput = screen.getByPlaceholderText('모임 / 대상');
      fireEvent.change(occasionInput, { target: { value: '임시 수정값' } });
      fireEvent.click(screen.getByRole('button', { name: '사진 제거' }));

      // 저장 전 삭제 호출되면 안 됨
      expect(deletePhotoMock).not.toHaveBeenCalled();

      fireEvent.click(screen.getByRole('button', { name: '취소' }));
      expect(deletePhotoMock).not.toHaveBeenCalled();
      expect(updateTastingMock).not.toHaveBeenCalled();

      // 2) 편집 재진입 시 직전 취소한 임시값이 리셋되고 기존 사진이 유지되어야 함
      fireEvent.click(screen.getByRole('button', { name: '이력 수정' }));
      expect((screen.getByPlaceholderText('모임 / 대상') as HTMLInputElement).value).toBe('원본 모임');
      expect(screen.getByRole('button', { name: '사진 제거' })).toBeInTheDocument();

      // 3) 기존 사진 삭제 후 [저장] → 그제서야 deleteTastingPhotoFile 호출
      fireEvent.click(screen.getByRole('button', { name: '사진 제거' }));
      fireEvent.click(screen.getByRole('button', { name: '저장' }));

      await waitFor(() => {
        expect(updateTastingMock).toHaveBeenCalledWith(
          't-edit-1',
          expect.objectContaining({ photoFileIds: [] }),
        );
        expect(deletePhotoMock).toHaveBeenCalledWith('https://example.com/saved-photo.webp');
      });
    } finally {
      useWineStore.setState({
        deleteTastingPhotoFile: origDelete,
        updateTastingRecord: origUpdate,
      });
    }
  });

  it('reloads uncached Drive photos via usePhotoUrl when authRevision increments even if googleConnected stays true', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:reloaded-drive-photo');
    URL.revokeObjectURL = vi.fn();

    let tokenValid = false;
    const isTokenSpy = vi.spyOn(googleAuth, 'isTokenValid').mockImplementation(() => tokenValid);
    const downloadSpy = vi
      .spyOn(GoogleDriveAdapter.prototype, 'downloadPhoto')
      .mockResolvedValue(new Blob(['img-bytes'], { type: 'image/webp' }));

    function PhotoProbe({ fileId }: { fileId: string }) {
      const url = usePhotoUrl(fileId);
      return <div data-testid="photo-url">{url ?? 'EMPTY'}</div>;
    }

    try {
      // 1시간 만료 상황: googleConnected는 true 유지, 토큰은 무효
      useWineStore.setState({
        storageMode: 'google_drive',
        googleConnected: true,
        authRevision: 1,
      });

      render(<PhotoProbe fileId="drive_uncached_photo_1" />);
      await waitFor(() => {
        expect(screen.getByTestId('photo-url').textContent).toBe('EMPTY');
      });
      expect(downloadSpy).not.toHaveBeenCalled();

      // 재인증 완료: googleConnected는 여전히 true이지만 authRevision 증가
      tokenValid = true;
      act(() => {
        useWineStore.setState({ authRevision: 2 });
      });

      await waitFor(() => {
        expect(screen.getByTestId('photo-url').textContent).toBe('blob:reloaded-drive-photo');
      });
      expect(downloadSpy).toHaveBeenCalledWith('drive_uncached_photo_1');
    } finally {
      isTokenSpy.mockRestore();
      downloadSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      act(() => {
        useWineStore.setState({ storageMode: 'local_test', googleConnected: false });
      });
    }
  });
});

describe('Medium Code Review Fixes — Orphans, Modal Preservation, Bulk Labels & Rating Display', () => {
  it('clears photoCache on disconnect, inherits metadata on master merge, and cleans up unreferenced photos on delete/restore', async () => {
    const clearPhotosSpy = vi.mocked(localCache.clearAllCachedPhotos);
    clearPhotosSpy.mockClear();
    const deletePhotoSpy = vi
      .spyOn(LocalOnlyAdapter.prototype, 'deletePhoto')
      .mockResolvedValue(undefined);

    try {
      // 1) updateWineMaster 병합 시 원본의 labelImageFileId & drinkingWindow 계승
      const db = createDemoDatabase();
      db.metadata.lastBackupAt = new Date().toISOString();
      const sourceWine = db.wines[0];
      const targetWine = db.wines[1];
      sourceWine.labelImageFileId = 'shared_label_from_source';
      sourceWine.drinkingWindowStart = 2026;
      sourceWine.drinkingWindowEnd = 2034;
      targetWine.labelImageFileId = null;
      targetWine.drinkingWindowStart = null;
      targetWine.drinkingWindowEnd = null;
      useWineStore.setState({ db, storageMode: 'local_test' });

      await useWineStore.getState().updateWineMaster(sourceWine.id, {}, targetWine.id);
      const mergedTarget = useWineStore.getState().db!.wines.find((w) => w.id === targetWine.id)!;
      expect(mergedTarget.labelImageFileId).toBe('shared_label_from_source');
      expect(mergedTarget.drinkingWindowStart).toBe(2026);
      expect(mergedTarget.drinkingWindowEnd).toBe(2034);

      // 2) restoreBottleToStock 시 삭제되는 tasting의 photoFileIds 정리
      const consumedBottle = useWineStore.getState().db!.bottles.find((b) => b.status === 'CONSUMED')!;
      const tasting = useWineStore.getState().db!.tastings.find((t) => t.bottleId === consumedBottle.id)!;
      tasting.photoFileIds = ['orphan_tasting_photo_restore'];
      deletePhotoSpy.mockClear();

      await useWineStore.getState().restoreBottleToStock(consumedBottle.id, null);
      expect(deletePhotoSpy).toHaveBeenCalledWith('orphan_tasting_photo_restore');

      // 3) deleteBottle 시 고아 마스터 라벨 파일 정리
      const singleBottleWine = useWineStore.getState().db!.wines[0];
      const bottlesOfWine = useWineStore
        .getState()
        .db!.bottles.filter((b) => b.wineId === singleBottleWine.id);
      singleBottleWine.labelImageFileId = 'orphan_label_on_delete';
      deletePhotoSpy.mockClear();
      for (const b of bottlesOfWine) {
        await useWineStore.getState().deleteBottle(b.id);
      }
      expect(deletePhotoSpy).toHaveBeenCalledWith('orphan_label_on_delete');

      // 4) disconnectAndResetLocal 시 IndexedDB photoCache도 함께 초기화
      await useWineStore.getState().disconnectAndResetLocal();
      expect(clearPhotosSpy).toHaveBeenCalled();
    } finally {
      deletePhotoSpy.mockRestore();
    }
  });

  it('preserves user tasting input in QuickConsumeModal when bottles array reference changes while open', () => {
    const db = createDemoDatabase();
    useWineStore.setState({ db, storageMode: 'local_test' });
    const wine = db.wines[0];
    const bottlesV1 = db.bottles.filter((b) => b.wineId === wine.id && b.status === 'IN_STOCK');

    const { rerender } = render(
      <QuickConsumeModal open wine={wine} bottles={bottlesV1} onClose={() => undefined} />,
    );

    const occasionInput = screen.getByLabelText('모임 / 장소') as HTMLInputElement;
    fireEvent.change(occasionInput, { target: { value: '결혼기념일 디너' } });
    expect(occasionInput.value).toBe('결혼기념일 디너');

    // 동기화 등으로 새로운 배열 참조가 전달되어도 입력 중인 폼이 초기화되지 않아야 함
    const bottlesV2 = bottlesV1.map((b) => ({ ...b }));
    rerender(<QuickConsumeModal open wine={wine} bottles={bottlesV2} onClose={() => undefined} />);
    expect((screen.getByLabelText('모임 / 장소') as HTMLInputElement).value).toBe('결혼기념일 디너');
  });

  it('keeps 1-label consistency on partial groups (overwrite=false) and aborts immediately on 401 AuthRequiredError', async () => {
    const sampleDataUrl = 'data:image/webp;base64,UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA=';
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-partial');
    URL.revokeObjectURL = vi.fn();

    const localUploadSpy = vi.spyOn(LocalOnlyAdapter.prototype, 'uploadPhoto');
    const driveUploadSpy = vi.spyOn(GoogleDriveAdapter.prototype, 'uploadPhoto');
    const tokenSpy = vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);

    try {
      // 1) 부분 라벨 그룹(2019에 기존 라벨 A, 2020은 null): overwriteExisting=false 시 중복 업로드 없이 라벨 A 공유
      const db = createDemoDatabase();
      db.metadata.lastBackupAt = new Date().toISOString();
      const baseWine = db.wines[0];
      baseWine.labelImageFileId = 'existing_label_A';
      const siblingWine: WineMaster = {
        ...baseWine,
        id: 'wine-partial-sibling',
        vintage: '2023',
        labelImageFileId: null,
      };
      db.wines.push(siblingWine);
      useWineStore.setState({ db, storageMode: 'local_test' });
      localUploadSpy.mockClear();

      const partialRes = await useWineStore.getState().importApprovedLabelsBundle(
        {
          schemaVersion: 1,
          items: [
            {
              wineId: baseWine.id,
              wineIds: [baseWine.id, siblingWine.id],
              wineName: baseWine.name,
              color: baseWine.color,
              dataUrl: sampleDataUrl,
            },
          ],
        },
        { overwriteExisting: false },
      );
      expect(partialRes).toEqual({ applied: 0, skipped: 1, failed: 0 });
      expect(localUploadSpy).not.toHaveBeenCalled();
      expect(
        useWineStore.getState().db!.wines.find((w) => w.id === siblingWine.id)!.labelImageFileId,
      ).toBe('existing_label_A');

      // 2) 대량 업로드 중 401 AuthRequiredError 발생 시 남은 항목 즉시 중단 + auth_required 전환
      const driveDb = createDemoDatabase();
      driveDb.wines[0].labelImageFileId = null;
      driveDb.wines[1].labelImageFileId = null;
      driveDb.wines[2].labelImageFileId = null;
      useWineStore.setState({ db: driveDb, storageMode: 'google_drive', syncStatus: 'synced' });

      driveUploadSpy.mockReset();
      driveUploadSpy.mockRejectedValueOnce(new AuthRequiredError('토큰 만료'));

      const authRes = await useWineStore.getState().importApprovedLabelsBundle({
        schemaVersion: 1,
        items: [
          { wineId: driveDb.wines[0].id, dataUrl: sampleDataUrl },
          { wineId: driveDb.wines[1].id, dataUrl: sampleDataUrl },
          { wineId: driveDb.wines[2].id, dataUrl: sampleDataUrl },
        ],
      });

      // 첫 번째 401에서 즉시 중단되어 uploadPhoto는 1회만 호출되고 남은 3건 모두 실패 처리
      expect(driveUploadSpy).toHaveBeenCalledTimes(1);
      expect(authRes).toEqual({ applied: 0, skipped: 0, failed: 3 });
      expect(useWineStore.getState().syncStatus).toBe('auth_required');
    } finally {
      localUploadSpy.mockRestore();
      driveUploadSpy.mockRestore();
      tokenSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
      useWineStore.setState({ storageMode: 'local_test', syncStatus: 'synced' });
    }
  });

  it('displays 5-point scale as decimal stars and legacy 100-point imported ratings cleanly with 점 suffix', () => {
    const { rerender } = render(<StarRatingBadge rating={4.5} />);
    expect(screen.getByText('4.5')).toBeInTheDocument();

    rerender(<StarRatingBadge rating={92} />);
    expect(screen.getByText('92점')).toBeInTheDocument();
  });

  it('bounds WineThumbnail md size with valid Tailwind v3 explicit width/height so wide label photos never overflow', () => {
    const { container } = render(
      <WineThumbnail
        color="R"
        vintage="2020"
        labelImageFileId="https://example.com/wide-label.webp"
        size="md"
      />,
    );
    const box = container.firstElementChild as HTMLElement;
    expect(box.className).toContain('w-[52px]');
    expect(box.className).toContain('h-[74px]');
    expect(box.className).not.toContain('w-13');
    expect(box.className).toContain('overflow-hidden');

    const img = screen.getByAltText('와인 라벨');
    expect(img.className).toContain('object-cover');
    expect(img.className).toContain('max-w-full');
  });
});

describe('Per-Vintage Label Scope Selection (Option 1 — Schema-Free)', () => {
  const sampleBlob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'image/webp' });

  it('supports single-vintage upload, preserve_other_labels replacement, majority-label inheritance, and safe photo cleanup', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-vintage-label');
    URL.revokeObjectURL = vi.fn();

    const compressSpy = vi.spyOn(imageProcessor, 'compressImageFile').mockResolvedValue({
      blob: sampleBlob,
      mimeType: 'image/webp',
      extension: 'webp',
      width: 350,
      height: 500,
    });
    const deleteSpy = vi.spyOn(LocalOnlyAdapter.prototype, 'deletePhoto').mockResolvedValue(undefined);
    let uploadSeq = 0;
    const uploadSpy = vi
      .spyOn(LocalOnlyAdapter.prototype, 'uploadPhoto')
      .mockImplementation(async () => ({ fileId: `local_photo_seq_${++uploadSeq}` }));

    try {
      const demoDb = createDemoDatabase();
      demoDb.metadata.lastBackupAt = new Date().toISOString();
      const baseWine = demoDb.wines[0];
      baseWine.vintage = '2018';
      baseWine.labelImageFileId = 'local_photo_common_v1';

      const w2019: WineMaster = {
        ...baseWine,
        id: 'wine-sibling-2019',
        vintage: '2019',
        labelImageFileId: 'local_photo_common_v1',
      };
      const w2020: WineMaster = {
        ...baseWine,
        id: 'wine-sibling-2020',
        vintage: '2020',
        labelImageFileId: 'local_photo_common_v1',
      };
      demoDb.wines.push(w2019, w2020);
      useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

      // 1) 2018만 개별 라벨 교체: 2019/2020은 기존 공통 라벨 유지 + 기존 공통 라벨 파일은 삭제되지 않아야 함
      await useWineStore.getState().uploadWineLabelPhoto(baseWine.id, sampleBlob, 'single');
      let wines = useWineStore.getState().db!.wines;
      expect(wines.find((w) => w.id === baseWine.id)!.labelImageFileId).toBe('local_photo_seq_1');
      expect(wines.find((w) => w.id === w2019.id)!.labelImageFileId).toBe('local_photo_common_v1');
      expect(wines.find((w) => w.id === w2020.id)!.labelImageFileId).toBe('local_photo_common_v1');
      expect(deleteSpy).not.toHaveBeenCalledWith('local_photo_common_v1');

      // 2) 2019에서 preserve_other_labels로 교체: 2019·2020은 새 공통 라벨로 변경, 2018 개별 라벨은 보호, 고아된 common_v1은 삭제
      await useWineStore
        .getState()
        .uploadWineLabelPhoto(w2019.id, sampleBlob, 'preserve_other_labels');
      wines = useWineStore.getState().db!.wines;
      expect(wines.find((w) => w.id === baseWine.id)!.labelImageFileId).toBe('local_photo_seq_1');
      expect(wines.find((w) => w.id === w2019.id)!.labelImageFileId).toBe('local_photo_seq_2');
      expect(wines.find((w) => w.id === w2020.id)!.labelImageFileId).toBe('local_photo_seq_2');
      expect(deleteSpy).toHaveBeenCalledWith('local_photo_common_v1');

      // 3) 새 빈티지(2021) 입고 시 배열 앞쪽의 2018 개별 라벨이 아니라 다수결 공통 라벨(seq_2)을 상속
      await useWineStore.getState().addBottles({
        name: baseWine.name,
        country: baseWine.country,
        region: baseWine.region,
        subRegion: baseWine.subRegion,
        color: baseWine.color,
        vintage: '2021',
        bottleSizeMl: 750,
        quantity: 1,
        purchasePrice: 120000,
        locationId: demoDb.locations[0].id,
        purchaseDate: '2026-11-29',
        purchaseSource: '와인샵',
      });
      const added2021 = useWineStore
        .getState()
        .db!.wines.find((w) => w.name === baseWine.name && w.vintage === '2021')!;
      expect(added2021.labelImageFileId).toBe('local_photo_seq_2');
    } finally {
      compressSpy.mockRestore();
      deleteSpy.mockRestore();
      uploadSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('supports single-vintage and preserve_other_labels removal plus adoptGroupLabelPhoto without re-upload', async () => {
    const deleteSpy = vi.spyOn(LocalOnlyAdapter.prototype, 'deletePhoto').mockResolvedValue(undefined);
    try {
      const demoDb = createDemoDatabase();
      demoDb.metadata.lastBackupAt = new Date().toISOString();
      const w2018 = demoDb.wines[0];
      w2018.vintage = '2018';
      w2018.labelImageFileId = 'label_custom_2018';

      const w2019: WineMaster = {
        ...w2018,
        id: 'wine-rem-2019',
        vintage: '2019',
        labelImageFileId: 'label_shared_group',
      };
      const w2020: WineMaster = {
        ...w2018,
        id: 'wine-rem-2020',
        vintage: '2020',
        labelImageFileId: 'label_shared_group',
      };
      demoDb.wines.push(w2019, w2020);
      useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

      // 1) 2018 개별 라벨만 삭제 -> 2019/2020 유지 + 고아 label_custom_2018 삭제
      await useWineStore.getState().removeWineLabelPhoto(w2018.id, 'single');
      let wines = useWineStore.getState().db!.wines;
      expect(wines.find((w) => w.id === w2018.id)!.labelImageFileId).toBeNull();
      expect(wines.find((w) => w.id === w2019.id)!.labelImageFileId).toBe('label_shared_group');
      expect(deleteSpy).toHaveBeenCalledWith('label_custom_2018');

      // 2) adoptGroupLabelPhoto로 재업로드 없이 기존 공통 라벨을 2018에 복원 적용
      await useWineStore.getState().adoptGroupLabelPhoto(w2018.id, 'label_shared_group');
      wines = useWineStore.getState().db!.wines;
      expect(wines.find((w) => w.id === w2018.id)!.labelImageFileId).toBe('label_shared_group');

      // 3) 2018에 다시 다른 개별 라벨 부여 후 2019에서 preserve_other_labels 삭제 -> 2019/2020만 삭제되고 2018 보호
      useWineStore.setState({
        db: {
          ...useWineStore.getState().db!,
          wines: useWineStore.getState().db!.wines.map((w) =>
            w.id === w2018.id ? { ...w, labelImageFileId: 'label_keep_2018' } : w,
          ),
        },
      });
      deleteSpy.mockClear();
      await useWineStore.getState().removeWineLabelPhoto(w2019.id, 'preserve_other_labels');
      wines = useWineStore.getState().db!.wines;
      expect(wines.find((w) => w.id === w2018.id)!.labelImageFileId).toBe('label_keep_2018');
      expect(wines.find((w) => w.id === w2019.id)!.labelImageFileId).toBeNull();
      expect(wines.find((w) => w.id === w2020.id)!.labelImageFileId).toBeNull();
      expect(deleteSpy).toHaveBeenCalledWith('label_shared_group');
      expect(deleteSpy).not.toHaveBeenCalledWith('label_keep_2018');
    } finally {
      deleteSpy.mockRestore();
    }
  });

  it('renders scope selection sheet and 개별 라벨 badge in WineDetailSheet when sibling vintages exist', async () => {
    const pickSpy = vi.spyOn(photoPicker, 'pickImageFile').mockResolvedValue(null);
    const deleteSpy = vi.spyOn(LocalOnlyAdapter.prototype, 'deletePhoto').mockResolvedValue(undefined);
    try {
      const demoDb = createDemoDatabase();
      demoDb.metadata.lastBackupAt = new Date().toISOString();
      const soloWine = demoDb.wines[1];
      soloWine.labelImageFileId = null;

      const w2018 = demoDb.wines[0];
      w2018.vintage = '2018';
      w2018.labelImageFileId = 'label_art_2018';
      const w2019: WineMaster = {
        ...w2018,
        id: 'wine-ui-2019',
        vintage: '2019',
        labelImageFileId: 'label_std_group',
      };
      const w2020: WineMaster = {
        ...w2018,
        id: 'wine-ui-2020',
        vintage: '2020',
        labelImageFileId: 'label_std_group',
      };
      demoDb.wines.push(w2019, w2020);
      useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

      // 1) 단독 빈티지 와인은 범위 선택 없이 통합 라벨 선택 시트(AI 사진 추천·앨범·카메라)를 표시하고 앨범 선택 시 source:'photos'로 호출
      const { rerender } = render(<WineDetailSheet wineId={soloWine.id} onClose={vi.fn()} />);
      fireEvent.click(screen.getByTitle('라벨 사진 촬영 또는 선택'));
      expect(screen.getByText('라벨 사진 등록')).toBeInTheDocument();
      expect(screen.getByText('AI 사진 추천')).toBeInTheDocument();
      expect(screen.getByText('앨범에서 선택')).toBeInTheDocument();
      expect(screen.getByText('카메라로 촬영')).toBeInTheDocument();
      expect(screen.queryByRole('radiogroup', { name: '라벨 사진 적용 범위' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('앨범에서 선택'));
      await waitFor(() =>
        expect(pickSpy).toHaveBeenCalledWith({ source: 'photos', preset: 'label' }),
      );
      fireEvent.click(screen.getByText('취소'));

      // 2) 개별 라벨이 설정된 2018 와인은 '개별 라벨' 배지 표시 + 통합 교체 시트에 범위 라디오 & 기존 라벨 그대로 쓰기 제공
      rerender(<WineDetailSheet wineId={w2018.id} onClose={vi.fn()} />);
      expect(screen.getByText('개별 라벨')).toBeInTheDocument();
      fireEvent.click(screen.getByTitle('라벨 사진 촬영 또는 선택'));
      expect(screen.getByText('교체 적용 범위')).toBeInTheDocument();
      expect(screen.getByText('2018 빈티지만 교체')).toBeInTheDocument();
      expect(screen.getByText('AI 사진 추천')).toBeInTheDocument();
      expect(screen.getByText('다른 빈티지 기존 라벨 그대로 쓰기')).toBeInTheDocument();

      // '다른 빈티지 기존 라벨 그대로 쓰기' 클릭 시 2018이 공통 라벨(label_std_group)로 전환
      fireEvent.click(screen.getByText('다른 빈티지 기존 라벨 그대로 쓰기'));
      await waitFor(() =>
        expect(
          useWineStore.getState().db!.wines.find((w) => w.id === w2018.id)!.labelImageFileId,
        ).toBe('label_std_group'),
      );

      // 3) 2018을 다시 개별 라벨로 되돌린 뒤 2019에서 교체·삭제 범위 모달에 '개별 라벨 제외 / 같은 라벨만 삭제' 표시 확인
      act(() => {
        useWineStore.setState({
          db: {
            ...useWineStore.getState().db!,
            wines: useWineStore.getState().db!.wines.map((w) =>
              w.id === w2018.id ? { ...w, labelImageFileId: 'label_art_2018_v2' } : w,
            ),
          },
        });
      });
      rerender(<WineDetailSheet wineId={w2019.id} onClose={vi.fn()} />);
      expect(screen.queryByText('개별 라벨')).not.toBeInTheDocument();

      fireEvent.click(screen.getByTitle('라벨 사진 촬영 또는 선택'));
      expect(screen.getByText('개별 라벨 제외하고 적용 (2개)')).toBeInTheDocument();
      fireEvent.click(screen.getByText('취소'));

      fireEvent.click(screen.getByLabelText('라벨 사진 삭제'));
      expect(screen.getByText('라벨 사진 삭제 범위')).toBeInTheDocument();
      expect(screen.getByText('2019 빈티지만 삭제')).toBeInTheDocument();
      expect(screen.getByText('같은 라벨 빈티지만 삭제 (2개)')).toBeInTheDocument();
    } finally {
      pickSpy.mockRestore();
      deleteSpy.mockRestore();
    }
  });

  it('filters HistoryPage by missing/present tastingNote and missing rating across CONSUMED and GIFTED records', () => {
    const demoDb = createDemoDatabase();
    const wConsumedWithNote = { ...demoDb.wines[0], id: 'w-hist-1', name: '후기있는 소비와인' };
    const wConsumedNoNote = { ...demoDb.wines[0], id: 'w-hist-2', name: '후기없는 소비와인' };
    const wGiftedNoNote = { ...demoDb.wines[0], id: 'w-hist-3', name: '후기없는 선물와인' };
    demoDb.wines = [wConsumedWithNote, wConsumedNoNote, wGiftedNoNote];
    demoDb.bottles = [
      {
        id: 'b-hist-1',
        wineId: 'w-hist-1',
        status: 'CONSUMED',
        locationId: demoDb.locations[0].id,
        purchaseDate: '2026-01-01',
        purchaseSource: '테스트',
        purchasePrice: 100000,
        includeInTrackingSince: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-02-01T00:00:00Z',
      },
      {
        id: 'b-hist-2',
        wineId: 'w-hist-2',
        status: 'CONSUMED',
        locationId: demoDb.locations[0].id,
        purchaseDate: '2026-01-01',
        purchaseSource: '테스트',
        purchasePrice: 100000,
        includeInTrackingSince: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-02-02T00:00:00Z',
      },
      {
        id: 'b-hist-3',
        wineId: 'w-hist-3',
        status: 'GIFTED',
        locationId: demoDb.locations[0].id,
        purchaseDate: '2026-01-01',
        purchaseSource: '테스트',
        purchasePrice: 100000,
        includeInTrackingSince: true,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-02-03T00:00:00Z',
      },
    ];
    demoDb.tastings = [
      {
        id: 't-hist-1',
        bottleId: 'b-hist-1',
        type: 'CONSUMED',
        eventDate: '2026-02-01',
        rating: 4.5,
        tastingNote: '밸런스가 아주 좋다.',
        createdAt: '2026-02-01T00:00:00Z',
      },
      {
        id: 't-hist-2',
        bottleId: 'b-hist-2',
        type: 'CONSUMED',
        eventDate: '2026-02-02',
        rating: null,
        tastingNote: '',
        createdAt: '2026-02-02T00:00:00Z',
      },
      {
        id: 't-hist-3',
        bottleId: 'b-hist-3',
        type: 'GIFTED',
        eventDate: '2026-02-03',
        rating: null,
        createdAt: '2026-02-03T00:00:00Z',
      },
    ];
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<HistoryPage />);
    expect(screen.getByText('총 3병 기록됨')).toBeInTheDocument();

    const noteFilter = screen.getByLabelText('후기 필터');
    const ratingFilter = screen.getByLabelText('평점 필터');

    // 후기 없음 -> 소비 1 + 선물 1 = 2건
    fireEvent.change(noteFilter, { target: { value: 'NO_NOTE' } });
    expect(screen.getByText('총 2병 기록됨')).toBeInTheDocument();
    expect(screen.queryByText('후기있는 소비와인')).not.toBeInTheDocument();
    expect(screen.getByText('후기없는 소비와인')).toBeInTheDocument();
    expect(screen.getByText('후기없는 선물와인')).toBeInTheDocument();

    // 소비완료 탭 + 후기 없음 -> 1건
    fireEvent.click(screen.getByRole('button', { name: '🍷 소비완료' }));
    expect(screen.getByText('총 1병 기록됨')).toBeInTheDocument();
    expect(screen.getByText('후기없는 소비와인')).toBeInTheDocument();
    expect(screen.queryByText('후기없는 선물와인')).not.toBeInTheDocument();

    // 선물·양도 탭 + 후기 없음 -> 1건
    fireEvent.click(screen.getByRole('button', { name: '🎁 선물·양도' }));
    expect(screen.getByText('총 1병 기록됨')).toBeInTheDocument();
    expect(screen.getByText('후기없는 선물와인')).toBeInTheDocument();

    // 전체 + 후기 있음 -> 1건
    fireEvent.click(screen.getByRole('button', { name: '전체' }));
    fireEvent.change(noteFilter, { target: { value: 'HAS_NOTE' } });
    expect(screen.getByText('총 1병 기록됨')).toBeInTheDocument();
    expect(screen.getByText('후기있는 소비와인')).toBeInTheDocument();

    // 후기 전체 + 평점 없음 -> 2건
    fireEvent.change(noteFilter, { target: { value: 'ALL' } });
    fireEvent.change(ratingFilter, { target: { value: 'UNRATED' } });
    expect(screen.getByText('총 2병 기록됨')).toBeInTheDocument();
    expect(screen.queryByText('후기있는 소비와인')).not.toBeInTheDocument();
  });

  it('evaluates granular rating filters (5.0 ~ 2.5, UNDER_2.5, RATED, UNRATED) and calculates wine average ratings', () => {
    expect(matchesRatingFilter(5.0, '5.0')).toBe(true);
    expect(matchesRatingFilter(4.5, '5.0')).toBe(false);
    expect(matchesRatingFilter(4.5, '4.5')).toBe(true);
    expect(matchesRatingFilter(4.0, '4.5')).toBe(false);
    expect(matchesRatingFilter(3.5, '3.5')).toBe(true);
    expect(matchesRatingFilter(3.0, '3.0')).toBe(true);
    expect(matchesRatingFilter(2.5, '2.5')).toBe(true);
    expect(matchesRatingFilter(2.0, '2.5')).toBe(false);
    expect(matchesRatingFilter(2.0, 'UNDER_2.5')).toBe(true);
    expect(matchesRatingFilter(2.5, 'UNDER_2.5')).toBe(false);
    expect(matchesRatingFilter(null, 'UNDER_2.5')).toBe(false);
    expect(matchesRatingFilter(null, 'RATED')).toBe(false);
    expect(matchesRatingFilter(null, 'UNRATED')).toBe(true);
    expect(matchesRatingFilter(undefined, 'UNRATED')).toBe(true);
    expect(matchesRatingFilter(4.0, 'UNRATED')).toBe(false);

    const ratings = calculateWineRatingsMap(
      [
        { id: 'b1', wineId: 'w1', status: 'CONSUMED' },
        { id: 'b2', wineId: 'w1', status: 'CONSUMED' },
        { id: 'b3', wineId: 'w1', status: 'IN_STOCK' },
        { id: 'b4', wineId: 'w2', status: 'CONSUMED' },
      ],
      [
        { bottleId: 'b1', rating: 5.0 },
        { bottleId: 'b2', rating: 4.0 },
        { bottleId: 'b3', rating: 1.0 }, // IN_STOCK 병 연결 이력은 무시
        { bottleId: 'b4', rating: null },
      ],
    );
    expect(ratings.get('w1')).toEqual({ avgRating: 4.5, ratedCount: 2 });
    expect(ratings.has('w2')).toBe(false);
  });

  it('filters InventoryPage by granular rating bands (5.0 ~ 2.5, UNDER_2.5, UNRATED) and excludes unrated wines from rating_desc sort', () => {
    const demoDb = createDemoDatabase();
    const now = '2026-11-29T00:00:00Z';
    const makeWine = (id: string, name: string): WineMaster => ({
      id,
      name,
      country: '프랑스',
      region: '부르고뉴',
      color: 'R',
      vintage: '2020',
      bottleSizeMl: 750,
      labelImageFileId: null,
      drinkingWindowStart: null,
      drinkingWindowEnd: null,
      createdAt: now,
      updatedAt: now,
    });
    const makeBottle = (
      id: string,
      wineId: string,
      status: 'IN_STOCK' | 'CONSUMED',
      purchaseDate: string,
    ): BottleInstance => ({
      id,
      wineId,
      status,
      locationId: demoDb.locations[0].id,
      purchaseDate,
      purchaseSource: '테스트샵',
      purchasePrice: 50000,
      includeInTrackingSince: true,
      createdAt: now,
      updatedAt: now,
    });

    demoDb.wines = [
      makeWine('w-50', '와인 5.0 만점'),
      makeWine('w-45', '와인 4.5 우수'),
      makeWine('w-35', '와인 3.5 보통'),
      makeWine('w-25', '와인 2.5 경계'),
      makeWine('w-20', '와인 2.0 미만'),
      makeWine('w-unrated', '와인 별점없음'),
    ];
    demoDb.bottles = [
      makeBottle('bs-50', 'w-50', 'IN_STOCK', '2026-01-01'),
      makeBottle('bc-50', 'w-50', 'CONSUMED', '2026-01-01'),
      makeBottle('bs-45', 'w-45', 'IN_STOCK', '2026-01-02'),
      makeBottle('bc-45', 'w-45', 'CONSUMED', '2026-01-02'),
      makeBottle('bs-35', 'w-35', 'IN_STOCK', '2026-01-03'),
      makeBottle('bc-35', 'w-35', 'CONSUMED', '2026-01-03'),
      makeBottle('bs-25', 'w-25', 'IN_STOCK', '2026-01-04'),
      makeBottle('bc-25', 'w-25', 'CONSUMED', '2026-01-04'),
      makeBottle('bs-20', 'w-20', 'IN_STOCK', '2026-01-05'),
      makeBottle('bc-20', 'w-20', 'CONSUMED', '2026-01-05'),
      makeBottle('bs-un', 'w-unrated', 'IN_STOCK', '2026-01-06'),
    ];
    demoDb.tastings = [
      { id: 't-50', bottleId: 'bc-50', type: 'CONSUMED', eventDate: '2026-02-01', rating: 5.0, createdAt: now },
      { id: 't-45', bottleId: 'bc-45', type: 'CONSUMED', eventDate: '2026-02-02', rating: 4.5, createdAt: now },
      { id: 't-35', bottleId: 'bc-35', type: 'CONSUMED', eventDate: '2026-02-03', rating: 3.5, createdAt: now },
      { id: 't-25', bottleId: 'bc-25', type: 'CONSUMED', eventDate: '2026-02-04', rating: 2.5, createdAt: now },
      { id: 't-20', bottleId: 'bc-20', type: 'CONSUMED', eventDate: '2026-02-05', rating: 2.0, createdAt: now },
    ];
    useWineStore.getState().resetFilters();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<InventoryPage />);
    expect(screen.getByText('와인 별점없음')).toBeInTheDocument();
    expect(screen.getByText('5.0')).toBeInTheDocument();

    // 상세 필터 바텀 시트 열기 후 평점 필터 조작
    fireEvent.click(screen.getByLabelText('상세 필터'));
    const ratingSelect = screen.getByLabelText('평점 필터');
    const sortSelect = screen.getByLabelText('정렬 기준');

    // ★ 5.0 -> 1종만 표시
    fireEvent.change(ratingSelect, { target: { value: '5.0' } });
    expect(screen.getByText('와인 5.0 만점')).toBeInTheDocument();
    expect(screen.queryByText('와인 4.5 우수')).not.toBeInTheDocument();

    // ★ 3.5 이상 -> 5.0, 4.5, 3.5 (3종)
    fireEvent.change(ratingSelect, { target: { value: '3.5' } });
    expect(screen.getByText('와인 5.0 만점')).toBeInTheDocument();
    expect(screen.getByText('와인 4.5 우수')).toBeInTheDocument();
    expect(screen.getByText('와인 3.5 보통')).toBeInTheDocument();
    expect(screen.queryByText('와인 2.5 경계')).not.toBeInTheDocument();
    expect(screen.queryByText('와인 별점없음')).not.toBeInTheDocument();

    // ★ 2.5 미만 -> 2.0만 표시
    fireEvent.change(ratingSelect, { target: { value: 'UNDER_2.5' } });
    expect(screen.getByText('와인 2.0 미만')).toBeInTheDocument();
    expect(screen.queryByText('와인 2.5 경계')).not.toBeInTheDocument();
    expect(screen.queryByText('와인 별점없음')).not.toBeInTheDocument();

    // 별점 없음 -> 미평가 와인만 표시
    fireEvent.change(ratingSelect, { target: { value: 'UNRATED' } });
    expect(screen.getByText('와인 별점없음')).toBeInTheDocument();
    expect(screen.queryByText('와인 5.0 만점')).not.toBeInTheDocument();

    // 별점 없음 상태에서 '평점 높은순' 선택 시 자동으로 평점 필터 해제 + 별점 없는 와인 제외 + 내림차순 정렬
    fireEvent.change(sortSelect, { target: { value: 'rating_desc' } });
    expect((ratingSelect as HTMLSelectElement).value).toBe('ALL');
    expect(screen.queryByText('와인 별점없음')).not.toBeInTheDocument();
    const headings = screen.getAllByRole('heading', { level: 3 }).map((el) => el.textContent);
    expect(headings).toEqual([
      '와인 5.0 만점',
      '와인 4.5 우수',
      '와인 3.5 보통',
      '와인 2.5 경계',
      '와인 2.0 미만',
    ]);

    // '평점 높은순' 상태에서 '별점 없음' 선택 시 자동으로 기본 정렬로 전환해 미평가 와인 표시
    fireEvent.change(ratingSelect, { target: { value: 'UNRATED' } });
    expect((sortSelect as HTMLSelectElement).value).toBe('recent_purchase');
    expect(screen.getByText('와인 별점없음')).toBeInTheDocument();
  });

  it('excludes unrated records when HistoryPage sorts by rating_desc and supports 5.0~2.5 rating bands', () => {
    const demoDb = createDemoDatabase();
    const now = '2026-11-29T00:00:00Z';
    const makeWine = (id: string, name: string): WineMaster => ({
      id,
      name,
      country: '프랑스',
      region: '보르도',
      color: 'R',
      vintage: '2019',
      bottleSizeMl: 750,
      labelImageFileId: null,
      drinkingWindowStart: null,
      drinkingWindowEnd: null,
      createdAt: now,
      updatedAt: now,
    });
    const makeBottle = (id: string, wineId: string): BottleInstance => ({
      id,
      wineId,
      status: 'CONSUMED',
      locationId: null,
      purchaseDate: '2026-01-01',
      purchaseSource: '테스트샵',
      purchasePrice: 40000,
      includeInTrackingSince: true,
      createdAt: now,
      updatedAt: now,
    });

    demoDb.wines = [
      makeWine('wh-1', '이력 5.0 와인'),
      makeWine('wh-2', '이력 3.0 와인'),
      makeWine('wh-3', '이력 미평가 와인'),
    ];
    demoDb.bottles = [
      makeBottle('bh-1', 'wh-1'),
      makeBottle('bh-2', 'wh-2'),
      makeBottle('bh-3', 'wh-3'),
    ];
    demoDb.tastings = [
      { id: 'th-1', bottleId: 'bh-1', type: 'CONSUMED', eventDate: '2026-03-01', rating: 5.0, createdAt: now },
      { id: 'th-2', bottleId: 'bh-2', type: 'CONSUMED', eventDate: '2026-03-02', rating: 3.0, createdAt: now },
      { id: 'th-3', bottleId: 'bh-3', type: 'CONSUMED', eventDate: '2026-03-03', rating: null, createdAt: now },
    ];
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<HistoryPage />);
    expect(screen.getByText('총 3병 기록됨')).toBeInTheDocument();

    const ratingSelect = screen.getByLabelText('평점 필터');
    const sortSelect = screen.getByLabelText('이력 정렬');

    // 평점 높은순 선택 시 미평가 와인은 자동 제외 (2병만 표시)
    fireEvent.change(sortSelect, { target: { value: 'rating_desc' } });
    expect(screen.getByText('총 2병 기록됨')).toBeInTheDocument();
    expect(screen.getByText('이력 5.0 와인')).toBeInTheDocument();
    expect(screen.getByText('이력 3.0 와인')).toBeInTheDocument();
    expect(screen.queryByText('이력 미평가 와인')).not.toBeInTheDocument();

    // ★ 5.0 필터 -> 1병
    fireEvent.change(ratingSelect, { target: { value: '5.0' } });
    expect(screen.getByText('총 1병 기록됨')).toBeInTheDocument();
    expect(screen.getByText('이력 5.0 와인')).toBeInTheDocument();

    // 평점 높은순 상태에서 별점 없음 선택 -> 최신순 전환 + 미평가 1병 표시
    fireEvent.change(ratingSelect, { target: { value: 'UNRATED' } });
    expect((sortSelect as HTMLSelectElement).value).toBe('date_desc');
    expect(screen.getByText('총 1병 기록됨')).toBeInTheDocument();
    expect(screen.getByText('이력 미평가 와인')).toBeInTheDocument();
  });

  it('sorts HistoryPage by price_desc and price_asc with 0-price records last, date tie-breaking, UNRATED compatibility, and privacy mode allowed', () => {
    const demoDb = createDemoDatabase();
    const now = '2026-12-28T00:00:00Z';
    const makeWine = (id: string, name: string): WineMaster => ({
      id,
      name,
      country: '프랑스',
      region: '부르고뉴',
      color: 'R',
      vintage: '2020',
      bottleSizeMl: 750,
      labelImageFileId: null,
      drinkingWindowStart: null,
      drinkingWindowEnd: null,
      createdAt: now,
      updatedAt: now,
    });
    const makeBottle = (id: string, wineId: string, purchasePrice: number): BottleInstance => ({
      id,
      wineId,
      status: 'CONSUMED',
      locationId: null,
      purchaseDate: '2026-01-01',
      purchaseSource: '테스트샵',
      purchasePrice,
      includeInTrackingSince: true,
      createdAt: now,
      updatedAt: now,
    });

    demoDb.wines = [
      makeWine('wp-1', '고가 와인 20만'),
      makeWine('wp-2', '동가 구형 8만'),
      makeWine('wp-3', '동가 최신 8만'),
      makeWine('wp-4', '저가 와인 3만'),
      makeWine('wp-5', '미입력 0원 구형'),
      makeWine('wp-6', '미입력 0원 최신'),
    ];
    demoDb.bottles = [
      makeBottle('bp-1', 'wp-1', 200000),
      makeBottle('bp-2', 'wp-2', 80000),
      makeBottle('bp-3', 'wp-3', 80000),
      makeBottle('bp-4', 'wp-4', 30000),
      makeBottle('bp-5', 'wp-5', 0),
      makeBottle('bp-6', 'wp-6', 0),
    ];
    demoDb.tastings = [
      { id: 'tp-1', bottleId: 'bp-1', type: 'CONSUMED', eventDate: '2026-01-10', rating: 4.5, createdAt: now },
      { id: 'tp-2', bottleId: 'bp-2', type: 'CONSUMED', eventDate: '2026-02-01', rating: null, createdAt: now },
      { id: 'tp-3', bottleId: 'bp-3', type: 'CONSUMED', eventDate: '2026-05-01', rating: 4.0, createdAt: now },
      { id: 'tp-4', bottleId: 'bp-4', type: 'CONSUMED', eventDate: '2026-04-01', rating: null, createdAt: now },
      { id: 'tp-5', bottleId: 'bp-5', type: 'CONSUMED', eventDate: '2026-03-01', rating: null, createdAt: now },
      { id: 'tp-6', bottleId: 'bp-6', type: 'CONSUMED', eventDate: '2026-06-01', rating: 3.5, createdAt: now },
    ];
    useWineStore.setState({ db: demoDb, storageMode: 'local_test', isPrivacyMode: false });

    const getOrderedTitles = () =>
      screen
        .getAllByTitle('와인 상세 보기')
        .map((el) => el.textContent?.trim());

    render(<HistoryPage />);
    const sortSelect = screen.getByLabelText('이력 정렬') as HTMLSelectElement;
    const ratingSelect = screen.getByLabelText('평점 필터') as HTMLSelectElement;

    // 가격 높은순: 20만 → 동가(최신 8만 → 구형 8만) → 3만 → 0원(최신 → 구형), 총 6병 유지
    fireEvent.change(sortSelect, { target: { value: 'price_desc' } });
    expect(screen.getByText('총 6병 기록됨')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /가격 높은순/ })).toBeInTheDocument();
    expect(getOrderedTitles()).toEqual([
      '고가 와인 20만',
      '동가 최신 8만',
      '동가 구형 8만',
      '저가 와인 3만',
      '미입력 0원 최신',
      '미입력 0원 구형',
    ]);

    // 가격 낮은순: 3만 → 동가(최신 8만 → 구형 8만) → 20만 → 0원(최신 → 구형)
    fireEvent.change(sortSelect, { target: { value: 'price_asc' } });
    expect(screen.getByText('총 6병 기록됨')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /가격 낮은순/ })).toBeInTheDocument();
    expect(getOrderedTitles()).toEqual([
      '저가 와인 3만',
      '동가 최신 8만',
      '동가 구형 8만',
      '고가 와인 20만',
      '미입력 0원 최신',
      '미입력 0원 구형',
    ]);

    // 별점 없음 필터와 가격순 조합 가능 (정렬 유지)
    fireEvent.change(ratingSelect, { target: { value: 'UNRATED' } });
    expect(sortSelect.value).toBe('price_asc');
    expect(screen.getByText('총 3병 기록됨')).toBeInTheDocument();
    expect(getOrderedTitles()).toEqual([
      '저가 와인 3만',
      '동가 구형 8만',
      '미입력 0원 구형',
    ]);

    // 프라이버시 모드 ON에서도 가격순 정렬 허용, 금액은 마스킹
    act(() => {
      useWineStore.setState({ isPrivacyMode: true });
    });
    expect(sortSelect.value).toBe('price_asc');
    expect(screen.getAllByLabelText('금액 숨김')).toHaveLength(3);
    expect(getOrderedTitles()).toEqual([
      '저가 와인 3만',
      '동가 구형 8만',
      '미입력 0원 구형',
    ]);

    // 초기화 버튼 클릭 시 최신순으로 복귀
    fireEvent.click(screen.getByRole('button', { name: '초기화' }));
    expect(sortSelect.value).toBe('date_desc');
    expect(ratingSelect.value).toBe('ALL');
    expect(screen.getByText('총 6병 기록됨')).toBeInTheDocument();
  });
});

describe('Inventory Mobile UI Overhaul — Bottom Sheet Filter, Badge-Diet Card, & 5-Tab Nav', () => {
  it('hides detailed filters inside the bottom sheet with numeric badge while keeping quick chips visible', () => {
    const demoDb = createDemoDatabase();
    useWineStore.getState().resetFilters();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<InventoryPage />);

    // 검색창 축약 플레이스홀더 및 빠른 칩 1줄 표시, 상세 필터(국가 등)는 초기 미노출
    expect(screen.getByPlaceholderText('와인명, 품종, 지역, 보관 위치 검색')).toBeInTheDocument();
    expect(screen.getByText('지금 적기')).toBeInTheDocument();
    expect(screen.queryByLabelText('국가 필터')).not.toBeInTheDocument();

    // 상세 필터 시트 오픈 -> 국가 + 평점 + 품절 포함 3개 적용 시 숫자 배지 '3' 표시
    const filterBtn = screen.getByLabelText('상세 필터');
    fireEvent.click(filterBtn);
    fireEvent.change(screen.getByLabelText('국가 필터'), { target: { value: demoDb.wines[0].country } });
    fireEvent.change(screen.getByLabelText('평점 필터'), { target: { value: 'RATED' } });
    fireEvent.click(screen.getByLabelText(/품절 \/ 소비완료 와인 포함/));

    expect(filterBtn).toHaveTextContent('3');

    // 시트 닫기 후에도 숫자 배지 유지
    fireEvent.click(screen.getByText(/종 보기$/));
    expect(screen.queryByLabelText('국가 필터')).not.toBeInTheDocument();
    expect(screen.getByLabelText('상세 필터')).toHaveTextContent('3');

    // 빠른 초기화 클릭 시 배지 사라짐
    fireEvent.click(screen.getByText('초기화'));
    expect(screen.getByLabelText('상세 필터')).not.toHaveTextContent('3');
  });

  it('renders badge-diet WineGroupCard with left-swipe quick consume and 5-tab BottomNav center add CTA', () => {
    const demoDb = createDemoDatabase();
    const wine: WineMaster = {
      ...demoDb.wines[0],
      vintage: '2013',
      name: 'Perrier-Jouet Belle Epoque Rose',
      country: '프랑스',
      region: '상파뉴',
      subRegion: undefined,
      color: 'RO',
      drinkingWindowStart: 2022,
      drinkingWindowEnd: 2035,
    };
    const bottles = demoDb.bottles.filter((b) => b.wineId === wine.id);
    const onQuickConsume = vi.fn();
    const onOpenDetail = vi.fn();

    const { container } = render(
      <WineGroupCard
        group={{
          wine,
          inStockBottles: bottles,
          allBottles: bottles,
          locationSummary: '거실',
          latestPurchaseDate: '2026-01-01',
        }}
        onOpenDetail={onOpenDetail}
        onQuickConsume={onQuickConsume}
      />,
    );

    // 평소에는 빠른 소비 버튼 숨김 + 축약 적기 표기('적기 22–35') + 에메랄드 강조
    expect(screen.queryByLabelText(`${wine.name} 빠른 소비`)).not.toBeInTheDocument();
    const dwEl = screen.getByText('적기 22–35');
    expect(dwEl.className).toContain('text-status-ok');

    // 왼쪽 스와이프 시 빠른 소비 버튼 노출 및 클릭 시 콜백 호출
    const swipeWrapper = container.firstElementChild as HTMLElement;
    fireEvent.touchStart(swipeWrapper, { touches: [{ clientX: 220, clientY: 100 }] });
    fireEvent.touchMove(swipeWrapper, { touches: [{ clientX: 140, clientY: 102 }] });
    fireEvent.touchEnd(swipeWrapper);

    const swipeConsumeBtn = screen.getByLabelText(`${wine.name} 빠른 소비`);
    fireEvent.click(swipeConsumeBtn);
    expect(onQuickConsume).toHaveBeenCalledTimes(1);

    // 5단 하단 네비게이션(목록·셀러·입고·이력·통계) 중앙 '+ 입고' 버튼 검증
    useWineStore.setState({ isQuickAddOpen: false });
    render(
      <MemoryRouter initialEntries={['/']}>
        <BottomNav />
      </MemoryRouter>,
    );
    expect(screen.getByText('목록')).toBeInTheDocument();
    expect(screen.getByText('셀러')).toBeInTheDocument();
    expect(screen.getByText('입고')).toBeInTheDocument();
    expect(screen.getByText('이력')).toBeInTheDocument();
    expect(screen.getByText('통계')).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('와인 입고'));
    expect(useWineStore.getState().isQuickAddOpen).toBe(true);
  });
});

describe('Intake Modal Title, Default Intake Location & Collapsible Settings', () => {
  it('shows "와인 입고" title and defaults location to 거실, respecting configured defaultIntakeLocationId', () => {
    const demoDb = createDemoDatabase();
    expect(resolveDefaultIntakeLocationId(demoDb.locations, undefined)).toBe('loc_living_room');
    expect(resolveDefaultIntakeLocationId(demoDb.locations, 'loc_samsung_1_2')).toBe('loc_samsung_1_2');
    expect(resolveDefaultIntakeLocationId(demoDb.locations, null)).toBe('');
    expect(resolveDefaultIntakeLocationId(demoDb.locations, 'deleted_shelf_id')).toBe('loc_living_room');

    useWineStore.setState({
      db: demoDb,
      isQuickAddOpen: true,
      quickAddPresetWineId: null,
    });

    const { rerender } = render(<QuickAddModal />);
    expect(screen.getByRole('heading', { name: '와인 입고' })).toBeInTheDocument();
    expect(screen.queryByText(/와인 초고속 입고/)).not.toBeInTheDocument();

    const locationSelect = screen.getByLabelText('보관 위치') as HTMLSelectElement;
    expect(locationSelect.value).toBe('loc_living_room');

    // 설정에서 기본 위치를 '삼성 1-2'로 바꾼 뒤 모달을 다시 열면 해당 위치가 기본 선택됨
    act(() => {
      useWineStore.setState({
        isQuickAddOpen: false,
        db: {
          ...demoDb,
          metadata: { ...demoDb.metadata, defaultIntakeLocationId: 'loc_samsung_1_2' },
        },
      });
    });
    rerender(<QuickAddModal />);
    act(() => {
      useWineStore.setState({ isQuickAddOpen: true });
    });
    rerender(<QuickAddModal />);
    expect((screen.getByLabelText('보관 위치') as HTMLSelectElement).value).toBe('loc_samsung_1_2');

    // 설정에서 기본 위치를 '미지정'(null)으로 바꾼 경우 '' 선택
    act(() => {
      useWineStore.setState({
        isQuickAddOpen: false,
        db: {
          ...demoDb,
          metadata: { ...demoDb.metadata, defaultIntakeLocationId: null },
        },
      });
    });
    rerender(<QuickAddModal />);
    act(() => {
      useWineStore.setState({ isQuickAddOpen: true });
    });
    rerender(<QuickAddModal />);
    expect((screen.getByLabelText('보관 위치') as HTMLSelectElement).value).toBe('');
  });

  it('collapses all SettingsPage sections by default except sync mode and local cache reset, and expands each on click', async () => {
    const demoDb = createDemoDatabase();
    const fetchBackupsSpy = vi.fn(async () => undefined);
    const origFetchBackups = useWineStore.getState().fetchBackups;
    useWineStore.setState({
      db: demoDb,
      storageMode: 'google_drive',
      backups: [],
      isLoadingBackups: false,
      fetchBackups: fetchBackupsSpy,
    });

    try {
      render(<SettingsPage />);

      // 예외 2개 섹션은 항상 펼침 상태로 노출
      expect(screen.getByText('Google Drive 동기화 모드')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '지금 동기화' })).toBeInTheDocument();
      expect(screen.getByText('로컬 캐시 초기화')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '초기화' })).toBeInTheDocument();

      // 나머지 6개 섹션은 모두 기본 접힘(aria-expanded="false") + 내부 본문 숨김
      const collapsibleTitles = [
        /와인 입고 기본 보관 위치/,
        /백업 스냅샷 관리/,
        /JSON 데이터 내보내기 \/ 가져오기/,
        /음용 적기\(Drinking Window\) 일괄 자동 채우기/,
        /AI 와인 추천 설정/,
        /누적 지출 기준일/,
      ];
      for (const pattern of collapsibleTitles) {
        const btn = screen.getByRole('button', { name: pattern });
        expect(btn).toHaveAttribute('aria-expanded', 'false');
      }
      expect(screen.queryByLabelText('와인 입고 기본 보관 위치')).not.toBeInTheDocument();
      expect(screen.queryByText('지금 수동 백업')).not.toBeInTheDocument();
      expect(screen.queryByText('로컬 JSON 내보내기')).not.toBeInTheDocument();
      expect(screen.queryByText(/미입력 .* 자동 채우기/)).not.toBeInTheDocument();

      // 각 섹션 클릭 시 펼쳐짐 확인
      fireEvent.click(screen.getByRole('button', { name: /와인 입고 기본 보관 위치/ }));
      expect(screen.getByLabelText('와인 입고 기본 보관 위치')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /백업 스냅샷 관리/ }));
      expect(screen.getByText('지금 수동 백업')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /JSON 데이터 내보내기 \/ 가져오기/ }));
      expect(screen.getByText('로컬 JSON 내보내기')).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: /음용 적기\(Drinking Window\) 일괄 자동 채우기/ }));
      expect(screen.getByText(/Wine Spectator/)).toBeInTheDocument();

      await waitFor(() => expect(fetchBackupsSpy).toHaveBeenCalled());
    } finally {
      useWineStore.setState({ fetchBackups: origFetchBackups });
    }
  });

  it('persists defaultIntakeLocationId via SettingsPage and resets cleanly if that shelf is deleted', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    const fetchBackupsSpy = vi.fn(async () => undefined);
    const origFetchBackups = useWineStore.getState().fetchBackups;
    useWineStore.setState({
      db: demoDb,
      storageMode: 'local_test',
      backups: [],
      isLoadingBackups: false,
      fetchBackups: fetchBackupsSpy,
    });

    try {
      render(<SettingsPage />);

      // 기본 보관 위치 아코디언을 열어 '삼성 2-7' 선택 후 저장
      fireEvent.click(screen.getByRole('button', { name: /와인 입고 기본 보관 위치/ }));
      const select = screen.getByLabelText('와인 입고 기본 보관 위치') as HTMLSelectElement;
      expect(select.value).toBe('loc_living_room');

      fireEvent.change(select, { target: { value: 'loc_samsung_2_7' } });
      fireEvent.click(screen.getByRole('button', { name: '기본 위치 저장' }));

      await waitFor(() =>
        expect(useWineStore.getState().db?.metadata.defaultIntakeLocationId).toBe('loc_samsung_2_7'),
      );
      const updatedDb = useWineStore.getState().db!;
      expect(() => parseWineDatabase(updatedDb)).not.toThrow();

      // 해당 선반이 비어 있으므로 삭제 시 defaultIntakeLocationId도 안전 초기화
      await useWineStore.getState().deleteLocation('loc_samsung_2_7');
      const afterDeleteDb = useWineStore.getState().db!;
      expect(afterDeleteDb.metadata.defaultIntakeLocationId).toBeUndefined();
      expect(
        resolveDefaultIntakeLocationId(
          afterDeleteDb.locations,
          afterDeleteDb.metadata.defaultIntakeLocationId,
        ),
      ).toBe('loc_living_room');
    } finally {
      useWineStore.setState({ fetchBackups: origFetchBackups });
    }
  });

  it('enforces minimum 1-bottle capacity, blocks duplicate (zone, shelf), and supports batch shelf creation', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    // 정원 0 입력 시 최소 1병으로 보정
    const created = await useWineStore.getState().addLocation({
      zone: '팬트리',
      shelf: '기본',
      displayName: '팬트리',
      maxCapacity: 0,
      sortOrder: 99,
    });
    expect(created).not.toBeNull();
    expect(created?.maxCapacity).toBe(1);

    // 동일 (zone, shelf) 중복 생성 차단
    const dup = await useWineStore.getState().addLocation({
      zone: '팬트리',
      shelf: '기본',
      displayName: '팬트리',
      maxCapacity: 10,
      sortOrder: 100,
    });
    expect(dup).toBeNull();
    expect(useWineStore.getState().toast?.tone).toBe('warning');

    // 정원 수정 시에도 최소 1병 보장
    await useWineStore.getState().updateLocation(created!.id, { maxCapacity: 0 });
    expect(
      useWineStore.getState().db!.locations.find((l) => l.id === created!.id)?.maxCapacity,
    ).toBe(1);

    // 여러 칸 일괄 생성
    const batch = await useWineStore.getState().addLocationsBatch([
      { zone: '유로까브', shelf: '1-1', displayName: '유로까브 1-1', maxCapacity: 8, sortOrder: 101 },
      { zone: '유로까브', shelf: '1-2', displayName: '유로까브 1-2', maxCapacity: 8, sortOrder: 102 },
    ]);
    expect(batch).toHaveLength(2);
    expect(useWineStore.getState().db!.locations.filter((l) => l.zone === '유로까브')).toHaveLength(2);
  });

  it('adds single/multi-shelf locations from CellarMapPage and adjusts capacity via ShelfDetailDrawer stepper', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<CellarMapPage />);

    // 1) 상단 [장소 추가] 버튼 -> 단일 보관 장소 추가 (안방, 12 + 5 = 17병)
    fireEvent.click(screen.getByRole('button', { name: '장소 추가' }));
    fireEvent.change(screen.getByLabelText('보관 장소 이름 *'), { target: { value: '안방' } });
    fireEvent.click(screen.getByRole('button', { name: '보관 장소 정원 5 증가' }));
    fireEvent.click(screen.getByRole('button', { name: '보관 장소 추가' }));

    await waitFor(() => {
      const added = useWineStore.getState().db!.locations.find((l) => l.zone === '안방');
      expect(added).toBeDefined();
      expect(added?.maxCapacity).toBe(17);
    });

    // 2) 생성된 '안방' 선반 카드 클릭 -> ShelfDetailDrawer에서 정원 +1 후 [정원 저장]
    const anbangCard = screen.getByRole('button', { name: /안방.*17병/ });
    fireEvent.click(anbangCard);
    fireEvent.click(screen.getByRole('button', { name: '장소 보관 정원 1 증가' }));
    fireEvent.click(screen.getByRole('button', { name: '정원 저장' }));

    await waitFor(() => {
      const updated = useWineStore.getState().db!.locations.find((l) => l.zone === '안방');
      expect(updated?.maxCapacity).toBe(18);
    });
  });

  it('allows creating a new storage location inline from QuickAddModal and MoveBottlePicker', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test', isQuickAddOpen: true });

    const { unmount } = render(<QuickAddModal />);
    fireEvent.click(screen.getByRole('button', { name: '새 장소' }));
    fireEvent.change(screen.getByLabelText('보관 장소 이름 *'), { target: { value: '베란다' } });
    fireEvent.click(screen.getByRole('button', { name: '보관 장소 추가' }));

    await waitFor(() => {
      const veranda = useWineStore.getState().db!.locations.find((l) => l.zone === '베란다');
      expect(veranda).toBeDefined();
      const select = screen.getByLabelText('보관 위치') as HTMLSelectElement;
      expect(select.value).toBe(veranda!.id);
    });
    unmount();

    // MoveBottlePicker에서 [+ 새 장소 추가] -> 생성 후 즉시 병 이동
    const bottle = useWineStore.getState().db!.bottles.find((b) => b.status === 'IN_STOCK')!;
    const onCloseMove = vi.fn();
    render(
      <MoveBottlePicker
        open
        bottleId={bottle.id}
        currentLocationId={bottle.locationId}
        wineLabel="테스트 와인"
        onClose={onCloseMove}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '새 장소 추가' }));
    fireEvent.change(screen.getByLabelText('보관 장소 이름 *'), { target: { value: '창고' } });
    fireEvent.click(screen.getByRole('button', { name: '장소 추가 후 바로 이동' }));

    await waitFor(() => {
      const warehouse = useWineStore.getState().db!.locations.find((l) => l.zone === '창고');
      expect(warehouse).toBeDefined();
      const movedBottle = useWineStore.getState().db!.bottles.find((b) => b.id === bottle.id);
      expect(movedBottle?.locationId).toBe(warehouse!.id);
    });
  });

  it('applies iOS-safe date input sizing classes on QuickConsumeModal date field', () => {
    const demoDb = createDemoDatabase();
    const wine = demoDb.wines[0];
    const bottles = demoDb.bottles.filter((b) => b.wineId === wine.id && b.status === 'IN_STOCK');
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(
      <QuickConsumeModal open wine={wine} bottles={bottles} onClose={vi.fn()} />,
    );
    const dateInput = screen.getByLabelText('소비일');
    expect(dateInput.className).toContain('appearance-none');
    expect(dateInput.className).toContain('min-w-0');
    expect(dateInput.className).toContain('max-w-full');
  });

  it('wraps long wine names without truncation in WineDetailSheet and copies full name on title click', async () => {
    const demoDb = createDemoDatabase();
    const longName =
      'Domaine de la Vougeraie Chassagne Montrachet 1er Cru Morgeot Clos de la Chapelle';
    demoDb.wines[0] = { ...demoDb.wines[0], name: longName };
    useWineStore.setState({ db: demoDb, storageMode: 'local_test', toast: null });

    const copySpy = vi.spyOn(nativeBridge, 'copyTextToClipboard').mockResolvedValue(true);

    try {
      render(<WineDetailSheet wineId={demoDb.wines[0].id} onClose={vi.fn()} />);

      const heading = screen.getByRole('heading', { name: longName });
      expect(heading.className).toContain('break-words');
      expect(heading.className).not.toContain('truncate');

      const copyBtn = screen.getByRole('button', { name: longName });
      expect(copyBtn).toHaveAttribute('title', '탭하여 와인명 복사');
      fireEvent.click(copyBtn);

      await waitFor(() => expect(copySpy).toHaveBeenCalledWith(longName));
      expect(useWineStore.getState().toast?.text).toBe('와인명을 복사했습니다.');
    } finally {
      copySpy.mockRestore();
    }
  });

  it('allows 2-line wine names in ShelfDetailDrawer and wraps BottomSheet subtitle without truncation', () => {
    const demoDb = createDemoDatabase();
    const longName =
      'Domaine de la Vougeraie Chassagne Montrachet 1er Cru Morgeot Clos de la Chapelle';
    const targetBottle = demoDb.bottles.find((b) => b.status === 'IN_STOCK' && b.locationId)!;
    const targetLocation = demoDb.locations.find((l) => l.id === targetBottle.locationId)!;
    demoDb.wines = demoDb.wines.map((w) =>
      w.id === targetBottle.wineId ? { ...w, name: longName } : w,
    );
    const targetWine = demoDb.wines.find((w) => w.id === targetBottle.wineId)!;
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    const { unmount } = render(
      <ShelfDetailDrawer location={targetLocation} onClose={vi.fn()} />,
    );

    const wineNameEl = screen.getByText(longName);
    expect(wineNameEl.className).toContain('line-clamp-2');
    expect(wineNameEl.className).toContain('break-words');
    expect(wineNameEl.className).not.toContain('truncate');
    unmount();

    // QuickConsumeModal subtitle에 들어가는 긴 와인명도 truncate 없이 줄바꿈 허용
    render(
      <QuickConsumeModal open wine={targetWine} bottles={[targetBottle]} onClose={vi.fn()} />,
    );
    const subtitleEl = screen.getByText(`${longName} (${targetWine.vintage})`);
    expect(subtitleEl.className).toContain('break-words');
    expect(subtitleEl.className).not.toContain('truncate');
  });

  it('navigates back to initial home (/) and resets filters & scroll when clicking Wine Forest button in TopHeader or DesktopSidebar', () => {
    const demoDb = createDemoDatabase();
    const scrollToSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);

    function PathIndicator() {
      const { pathname } = useLocation();
      return <div data-testid="current-path">{pathname}</div>;
    }

    try {
      // 1) 모바일 TopHeader: /settings에서 활성 검색/필터 상태로 Wine Forest 클릭 -> '/' 이동 + 필터 초기화 + 최상단 스크롤
      useWineStore.setState({
        db: demoDb,
        storageMode: 'local_test',
        isShareModalOpen: true,
        isQuickAddOpen: true,
      });
      useWineStore.getState().setFilters({
        query: 'vougeraie',
        colors: ['W'],
        sortBy: 'rating_desc',
      });

      const { unmount } = render(
        <MemoryRouter initialEntries={['/settings']}>
          <TopHeader />
          <Routes>
            <Route path="*" element={<PathIndicator />} />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByTestId('current-path')).toHaveTextContent('/settings');
      fireEvent.click(screen.getByRole('button', { name: 'Wine Forest 홈으로 이동' }));

      expect(screen.getByTestId('current-path')).toHaveTextContent('/');
      expect(useWineStore.getState().filters.query).toBe('');
      expect(useWineStore.getState().filters.colors).toEqual([]);
      expect(useWineStore.getState().filters.sortBy).toBe('recent_purchase');
      expect(useWineStore.getState().isShareModalOpen).toBe(false);
      expect(useWineStore.getState().isQuickAddOpen).toBe(false);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
      unmount();

      // 2) 데스크톱 DesktopSidebar: /cellar에서 필터 활성 상태로 Wine Forest 클릭 -> '/' 이동 + 필터 초기화
      scrollToSpy.mockClear();
      useWineStore.getState().setFilters({ query: 'talbot', colors: ['R'] });

      render(
        <MemoryRouter initialEntries={['/cellar']}>
          <DesktopSidebar />
          <Routes>
            <Route path="*" element={<PathIndicator />} />
          </Routes>
        </MemoryRouter>,
      );

      expect(screen.getByTestId('current-path')).toHaveTextContent('/cellar');
      fireEvent.click(screen.getByRole('button', { name: 'Wine Forest 홈으로 이동' }));

      expect(screen.getByTestId('current-path')).toHaveTextContent('/');
      expect(useWineStore.getState().filters.query).toBe('');
      expect(useWineStore.getState().filters.colors).toEqual([]);
      expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
    } finally {
      scrollToSpy.mockRestore();
    }
  });
});
