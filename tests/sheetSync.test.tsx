import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => false,
    getPlatform: () => 'web',
  },
  CapacitorHttp: {
    get: vi.fn(),
    post: vi.fn(),
  },
  registerPlugin: vi.fn(() => ({})),
  SystemBars: { setStyle: vi.fn() },
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT' },
}));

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

import * as googleAuth from '@/services/auth/googleAuth';
import { buildInStockSheetCsv } from '@/services/storage/inStockSheetBuilder';
import { GoogleDriveAdapter } from '@/services/storage/googleDriveAdapter';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';
import { useWineStore } from '@/store/useWineStore';
import { SettingsPage } from '@/pages/SettingsPage';

describe('Google Sheet In-Stock Export & Auto-Sync (Gemini Skills / NotebookLM)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.localStorage.removeItem('jh-wine-forest-sheet-auto-sync');
  });

  it('builds RFC 4180 CSV with only IN_STOCK wines, grape/window/location/price columns, and formula-injection escaping', () => {
    const db = createDemoDatabase();
    // demo-wine-1에 수식 인젝션 테스트용 특수문자 + 쉼표 포함 생산자 설정
    db.wines[0] = {
      ...db.wines[0],
      producer: '=SUM(A1:A2), Domaine "Leflaive"',
      drinkingWindowStart: 2024,
      drinkingWindowEnd: 2030,
    };

    const built = buildInStockSheetCsv(db, 2026);
    const lines = built.csv.split('\r\n');

    // 헤더 + 보유 중인 와인 5종 (demo-wine-6은 CONSUMED 0병이므로 제외)
    expect(lines[0]).toBe(
      '와인명,빈티지,색상,국가,지역,세부지역,주품종,전체품종,음용적기,적기상태,보유수량,보관위치,평균구매가(원),용량(ml),생산자,평균별점',
    );
    expect(built.wineCount).toBe(5);
    expect(built.bottleCount).toBeGreaterThanOrEqual(5);
    expect(built.csv).not.toContain('Domaines Ott By.Ott Rosé');

    // 품종(주품종 + 전체품종), 음용적기, 적기상태, 수식 방어('=SUM...) 확인
    expect(built.csv).toContain('카베르네 소비뇽,"카베르네 소비뇽, 메를로, 카베르네 프랑, 프티 베르도"');
    expect(built.csv).toContain('2024~2030,지금 적기');
    expect(built.csv).toContain(`"'=SUM(A1:A2), Domaine ""Leflaive"""`);
  });

  it('creates a native Google Spreadsheet on first sync, PATCHes same fileId on updates, and recreates on 404', async () => {
    vi.spyOn(googleAuth, 'ensureAccessToken').mockResolvedValue('mock-token');

    const adapter = new GoogleDriveAdapter();
    vi.spyOn(adapter, 'ensureWorkspace').mockResolvedValue({
      rootFolderId: 'root-folder-1',
      backupFolderId: 'backup-folder-1',
      photoFolderId: 'photo-folder-1',
    });

    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      // 1) findInStockSheet (tagged query -> empty)
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 2) findInStockSheet (fallback query -> empty)
      .mockResolvedValueOnce(new Response(JSON.stringify({ files: [] }), { status: 200 }))
      // 3) POST multipart create spreadsheet
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'sheet-id-1',
            modifiedTime: '2026-12-15T14:00:00Z',
            webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-id-1/edit',
          }),
          { status: 200 },
        ),
      )
      // 4) PATCH same fileId in-place
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'sheet-id-1',
            modifiedTime: '2026-12-15T14:05:00Z',
            webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-id-1/edit',
          }),
          { status: 200 },
        ),
      )
      // 5) PATCH 404 (remote deleted) -> 6) POST recreate
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'sheet-id-2',
            modifiedTime: '2026-12-15T14:10:00Z',
          }),
          { status: 200 },
        ),
      );

    // 1차 생성
    const first = await adapter.syncInStockSheet('와인명\r\nTest Wine');
    expect(first.fileId).toBe('sheet-id-1');
    expect(first.webViewLink).toBe('https://docs.google.com/spreadsheets/d/sheet-id-1/edit');
    const createCall = fetchMock.mock.calls[2];
    expect(String(createCall[0])).toContain('/upload/drive/v3/files?uploadType=multipart');
    expect(String(createCall[1]?.body)).toContain('application/vnd.google-apps.spreadsheet');
    expect(String(createCall[1]?.body)).toContain('text/csv; charset=UTF-8');

    // 2차 갱신: 동일 fileId에 PATCH(uploadType=media)
    const second = await adapter.syncInStockSheet('와인명\r\nUpdated Wine');
    expect(second.fileId).toBe('sheet-id-1');
    const patchCall = fetchMock.mock.calls[3];
    expect(String(patchCall[0])).toContain('/upload/drive/v3/files/sheet-id-1?uploadType=media');
    expect(patchCall[1]?.method).toBe('PATCH');

    // 3차: 원격 삭제(404) 시 자동 재생성
    const third = await adapter.syncInStockSheet('와인명\r\nRecreated Wine', 'sheet-id-1');
    expect(third.fileId).toBe('sheet-id-2');
    expect(third.webViewLink).toBe('https://docs.google.com/spreadsheets/d/sheet-id-2/edit');
  });

  it('auto-syncs Google Sheet after Drive DB mutation and isolates sheet errors from main DB sync', async () => {
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(googleAuth, 'isNativeAuth').mockReturnValue(false);

    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();

    vi.spyOn(GoogleDriveAdapter.prototype, 'saveDb').mockResolvedValue({
      fileId: 'drive-db-1',
      modifiedTime: '2026-12-15T14:20:00Z',
    });

    const sheetSpy = vi
      .spyOn(GoogleDriveAdapter.prototype, 'syncInStockSheet')
      .mockResolvedValueOnce({
        fileId: 'sheet-auto-1',
        modifiedTime: '2026-12-15T14:20:01Z',
        webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-auto-1/edit',
      });

    useWineStore.setState({
      db: demoDb,
      storageMode: 'google_drive',
      fileId: 'drive-db-1',
      lastSyncedModifiedTime: '2026-12-15T14:00:00Z',
      sheetAutoSync: true,
      sheetFileId: null,
      sheetWebViewUrl: null,
      sheetLastSyncedAt: null,
      sheetSyncError: null,
    });

    // 1) 와인 입고 성공 -> 백그라운드에서 Google 시트 자동 갱신
    const res = await useWineStore.getState().addBottles({
      name: 'Auto Sync Test Wine',
      country: '프랑스',
      region: '부르고뉴',
      color: 'R',
      grapes: ['피노 누아'],
      vintage: '2021',
      bottleSizeMl: 750,
      quantity: 1,
      purchasePrice: 90_000,
      locationId: 'loc_living_room',
      purchaseDate: '2026-12-15',
      purchaseSource: '와인앤모어',
    });
    expect(res).toBe('synced');

    await waitFor(() => {
      expect(sheetSpy).toHaveBeenCalledTimes(1);
      expect(useWineStore.getState().sheetFileId).toBe('sheet-auto-1');
    });
    expect(sheetSpy.mock.calls[0][0]).toContain('Auto Sync Test Wine');

    // 2) 시트 자동 갱신 실패 시에도 메인 DB syncStatus는 'synced' 유지
    sheetSpy.mockRejectedValueOnce(new Error('Sheet transient error'));
    const res2 = await useWineStore.getState().consumeOrGiftBottle({
      bottleId: useWineStore.getState().db!.bottles[0].id,
      type: 'CONSUMED',
      eventDate: '2026-12-15',
    });
    expect(res2).toBe('synced');
    await waitFor(() => {
      expect(useWineStore.getState().sheetSyncError).toBe('Sheet transient error');
    });
    expect(useWineStore.getState().syncStatus).toBe('synced');

    // 3) sheetAutoSync OFF 시 자동 호출 안 함
    useWineStore.getState().setSheetAutoSync(false);
    sheetSpy.mockClear();
    await useWineStore.getState().moveBottle(useWineStore.getState().db!.bottles[1].id, 'loc_living_room');
    expect(sheetSpy).not.toHaveBeenCalled();
  });

  it('renders Google 시트 동기화 accordion collapsed by default in SettingsPage and supports manual sync & open link', async () => {
    vi.spyOn(googleAuth, 'isTokenValid').mockReturnValue(true);
    vi.spyOn(googleAuth, 'isNativeAuth').mockReturnValue(false);

    const demoDb = createDemoDatabase();
    const fetchBackupsSpy = vi.fn(async () => undefined);
    const origFetchBackups = useWineStore.getState().fetchBackups;
    const sheetSpy = vi.spyOn(GoogleDriveAdapter.prototype, 'syncInStockSheet').mockResolvedValue({
      fileId: 'sheet-manual-1',
      modifiedTime: '2026-12-15T14:30:00Z',
      webViewLink: 'https://docs.google.com/spreadsheets/d/sheet-manual-1/edit',
    });

    useWineStore.setState({
      db: demoDb,
      storageMode: 'google_drive',
      backups: [],
      isLoadingBackups: false,
      sheetAutoSync: true,
      sheetSyncing: false,
      sheetFileId: null,
      sheetWebViewUrl: null,
      sheetLastSyncedAt: null,
      sheetSyncError: null,
      fetchBackups: fetchBackupsSpy,
    });

    try {
      render(<SettingsPage />);

      const toggleBtn = screen.getByRole('button', { name: /Google 시트 동기화/ });
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByText('지금 시트 갱신')).not.toBeInTheDocument();

      fireEvent.click(toggleBtn);
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');

      // 수동 갱신 버튼 클릭 -> 시트 동기화 후 [Google 시트 열기] 링크 노출
      fireEvent.click(screen.getByText('지금 시트 갱신'));
      await waitFor(() => expect(sheetSpy).toHaveBeenCalledTimes(1));

      const openLink = await screen.findByRole('link', { name: /Google 시트 열기/ });
      expect(openLink).toHaveAttribute(
        'href',
        'https://docs.google.com/spreadsheets/d/sheet-manual-1/edit',
      );
    } finally {
      useWineStore.setState({ fetchBackups: origFetchBackups });
    }
  });
});
