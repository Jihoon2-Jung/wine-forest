import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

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

import {
  formatPrimaryGrapeDisplay,
  matchesGrapeQuery,
  normalizeGrapeList,
  normalizeGrapeName,
  parseGrapesTextInput,
} from '@/services/domain/grapeDictionary';
import { safeParseWineDatabase } from '@/types/validation';
import { clearAiConfig, saveAiConfig } from '@/services/ai/aiConfig';
import * as recommendationService from '@/services/ai/wineRecommendationService';
import { recommendWineWithGemini } from '@/services/ai/wineRecommendationService';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';
import { useWineStore } from '@/store/useWineStore';
import { InventoryPage } from '@/pages/InventoryPage';
import { HistoryPage } from '@/pages/HistoryPage';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { QuickAddModal } from '@/components/wines/QuickAddModal';

describe('Grape Variety Search, Normalization, Blending Display & AI Integration', () => {
  beforeEach(() => {
    clearAiConfig();
    vi.restoreAllMocks();
    useWineStore.getState().resetFilters();
  });

  afterEach(() => {
    clearAiConfig();
  });

  it('normalizes Korean/English/diacritic/abbreviation grape names and preserves rare varieties', () => {
    expect(normalizeGrapeName('까쇼')).toBe('카베르네 소비뇽');
    expect(normalizeGrapeName('Cabernet Sauvignon')).toBe('카베르네 소비뇽');
    expect(normalizeGrapeName('cs')).toBe('카베르네 소비뇽');
    expect(normalizeGrapeName('Pinot Noir')).toBe('피노 누아');
    expect(normalizeGrapeName('Spätburgunder')).toBe('피노 누아');
    expect(normalizeGrapeName('Shiraz')).toBe('시라');
    expect(normalizeGrapeName('Sémillon')).toBe('세미용');
    expect(normalizeGrapeName('Xarel·lo')).toBe('샤렐로');
    expect(normalizeGrapeName('희귀토착품종')).toBe('희귀토착품종');

    // 중복 제거 시 주품종 우선 순서 유지
    expect(
      normalizeGrapeList(['까쇼', 'Merlot', 'Cabernet Sauvignon', '쁘띠 베르도']),
    ).toEqual(['카베르네 소비뇽', '메를로', '프티 베르도']);

    expect(parseGrapesTextInput('까쇼, 멜롯 / 프티 베르도')).toEqual([
      '카베르네 소비뇽',
      '메를로',
      '프티 베르도',
    ]);

    expect(formatPrimaryGrapeDisplay(['카베르네 소비뇽', '메를로', '프티 베르도'])).toEqual({
      primary: '카베르네 소비뇽',
      secondary: ['메를로', '프티 베르도'],
      extraCount: 2,
    });
    expect(formatPrimaryGrapeDisplay([])).toBeNull();
  });

  it('matches grape queries across Korean, English, spaceless, and exact short codes without Hangul Jamo false positives', () => {
    const bordeaux = ['카베르네 소비뇽', '메를로', '프티 베르도'];
    expect(matchesGrapeQuery(bordeaux, '까쇼')).toBe(true);
    expect(matchesGrapeQuery(bordeaux, 'cab')).toBe(true);
    expect(matchesGrapeQuery(bordeaux, 'cs')).toBe(true);
    expect(matchesGrapeQuery(bordeaux, '카베르네소비뇽')).toBe(true);
    expect(matchesGrapeQuery(bordeaux, 'merlot')).toBe(true);
    expect(matchesGrapeQuery(bordeaux, '피노')).toBe(false);
    expect(matchesGrapeQuery(bordeaux, 'pn')).toBe(false);

    // NFD 한글 자모 분리 오탐 방지: '가'가 '강'을 포함하는 임의 품종과 잘못 매칭되지 않아야 함
    expect(matchesGrapeQuery(['강원토착'], '가')).toBe(false);
    expect(matchesGrapeQuery(['가메'], '가')).toBe(true);
  });

  it('matches all accented European grape names and wine names using plain ASCII alphabet without accents', async () => {
    // 표준 사전의 악센트/특수문자 포함 유럽 품종을 순수 영문 알파벳만으로 검색 가능
    const plainAsciiCases: Array<[string, string]> = [
      ['세미용', 'semillon'],
      ['무르베드르', 'mourvedre'],
      ['게뷔르츠트라미너', 'gewurztraminer'],
      ['알바리뇨', 'albarino'],
      ['카르메네르', 'carmenere'],
      ['그뤼너 벨트리너', 'gruner veltliner'],
      ['피노 누아', 'spatburgunder'],
      ['피노 블랑', 'weissburgunder'],
      ['알리고테', 'aligote'],
      ['페드로 히메네스', 'pedro ximenez'],
      ['멘시아', 'mencia'],
      ['블라우프랜키쉬', 'blaufrankisch'],
      ['하르슈레벨뤼', 'harslevelu'],
      ['토론테스', 'torrontes'],
      ['샤렐로', 'xarello'],
    ];
    for (const [canonical, asciiQuery] of plainAsciiCases) {
      expect(matchesGrapeQuery([canonical], asciiQuery)).toBe(true);
      expect(normalizeGrapeName(asciiQuery)).toBe(canonical);
    }

    // 사전에 없는 커스텀 악센트/특수문자 품종도 순수 알파벳으로 검색 가능
    expect(matchesGrapeQuery(['Cœur de Lion', 'Weißer Riesling'], 'coeur')).toBe(true);
    expect(matchesGrapeQuery(['Cœur de Lion', 'Weißer Riesling'], 'weisser')).toBe(true);

    // InventoryPage에서 'chateau' / 'rose' / 'semillon' 같은 순수 알파벳으로 악센트 포함 와인/품종 검색
    const demoDb = createDemoDatabase();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });
    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );

    const searchInput = screen.getByPlaceholderText('와인명, 품종, 지역, 보관 위치 검색');
    fireEvent.change(searchInput, { target: { value: 'semillon' } });
    await waitFor(() => {
      expect(screen.getByText('Château Rieussec Sauternes')).toBeInTheDocument();
      expect(screen.queryByText('Château Lynch-Bages')).not.toBeInTheDocument();
    });

    fireEvent.change(searchInput, { target: { value: 'chateau' } });
    await waitFor(() => {
      expect(screen.getByText('Château Lynch-Bages')).toBeInTheDocument();
      expect(screen.getByText('Château Rieussec Sauternes')).toBeInTheDocument();
    });

    fireEvent.change(searchInput, { target: { value: 'rose' } });
    await waitFor(() => {
      expect(screen.getByText('Billecart-Salmon Brut Rosé')).toBeInTheDocument();
      expect(screen.queryByText('Château Lynch-Bages')).not.toBeInTheDocument();
    });
  });

  it('validates optional grapes field in schemaVersion 1 with full backward compatibility', () => {
    const db = createDemoDatabase();
    // 기존 grapes 없는 와인도 통과
    const withoutGrapes = {
      ...db,
      wines: db.wines.map(({ grapes: _g, ...rest }) => rest),
    };
    expect(safeParseWineDatabase(withoutGrapes).success).toBe(true);

    // 정상 grapes 배열 통과
    expect(safeParseWineDatabase(db).success).toBe(true);

    // 빈 문자열 또는 13개 초과는 거부
    const invalidEmpty = {
      ...db,
      wines: [{ ...db.wines[0], grapes: [''] }, ...db.wines.slice(1)],
    };
    expect(safeParseWineDatabase(invalidEmpty).success).toBe(false);

    const invalidTooMany = {
      ...db,
      wines: [
        { ...db.wines[0], grapes: Array.from({ length: 13 }, (_, i) => `품종${i + 1}`) },
        ...db.wines.slice(1),
      ],
    };
    expect(safeParseWineDatabase(invalidTooMany).success).toBe(false);
  });

  it('parses and normalizes grapes returned by Gemini recommendation', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      drinkingWindowStart: 2025,
                      drinkingWindowEnd: 2040,
                      reason: '보르도 좌안 블렌드',
                      color: 'R',
                      country: '프랑스',
                      region: '보르도',
                      subRegion: '뽀이약',
                      producer: 'Château Lynch-Bages',
                      grapes: ['Cabernet Sauvignon', 'Merlot', 'Cabernet Franc', 'Petit Verdot'],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const cfg = saveAiConfig({ geminiApiKey: 'test-key' });
    const rec = await recommendWineWithGemini(
      { name: 'Château Lynch-Bages', vintage: '2016' },
      cfg,
    );
    expect(rec.grapes).toEqual(['카베르네 소비뇽', '메를로', '카베르네 프랑', '프티 베르도']);
  });

  it('inherits grapes across sibling vintages on addBottles and propagates grapes on updateWineMaster', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    // 1) 기존 Lynch-Bages(2016)의 품종을 새 빈티지(2019)가 미입력 시 자동 상속
    await useWineStore.getState().addBottles({
      name: 'Château Lynch-Bages',
      country: '프랑스',
      region: '보르도',
      subRegion: '뽀이약',
      color: 'R',
      vintage: '2019',
      bottleSizeMl: 750,
      quantity: 1,
      purchasePrice: 200_000,
      locationId: 'loc_living_room',
      purchaseDate: '2026-12-10',
      purchaseSource: '와인앤모어',
    });

    const added2019 = useWineStore
      .getState()
      .db!.wines.find((w) => w.name === 'Château Lynch-Bages' && w.vintage === '2019')!;
    expect(added2019.grapes).toEqual(['카베르네 소비뇽', '메를로', '카베르네 프랑', '프티 베르도']);

    // 2) applyGrapesToGroup: true로 수정 시 형제 빈티지(2016, 2019) 모두 갱신
    await useWineStore.getState().updateWineMaster(
      added2019.id,
      { grapes: ['까쇼', '메를로'] },
      null,
      { applyGrapesToGroup: true },
    );

    const updatedWines = useWineStore
      .getState()
      .db!.wines.filter((w) => w.name === 'Château Lynch-Bages');
    expect(updatedWines).toHaveLength(2);
    for (const w of updatedWines) {
      expect(w.grapes).toEqual(['카베르네 소비뇽', '메를로']);
    }
  });

  it('searches by Korean/English/code grape aliases, filters by grape (blend vs primary-only), and keeps WineGroupCard clean (4-A)', async () => {
    const demoDb = createDemoDatabase();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(
      <MemoryRouter>
        <InventoryPage />
      </MemoryRouter>,
    );

    // 4-A 검증: 메인 목록 카드 자체에는 품종 텍스트를 노출하지 않음
    expect(screen.getByText('Château Lynch-Bages')).toBeInTheDocument();
    expect(screen.queryByText(/카베르네 소비뇽/)).not.toBeInTheDocument();

    // 1) 통합 검색창에서 한글 약어 '까쇼' 검색 -> Lynch-Bages 검색됨
    const searchInput = screen.getByPlaceholderText('와인명, 품종, 지역, 보관 위치 검색');
    fireEvent.change(searchInput, { target: { value: '까쇼' } });
    await waitFor(() => {
      expect(screen.getByText('Château Lynch-Bages')).toBeInTheDocument();
      expect(screen.queryByText('Domaine Leflaive Bourgogne Blanc')).not.toBeInTheDocument();
    });

    // 2) 초단축 약어 'cs' 및 블렌드 보조 품종 'merlot' 검색
    fireEvent.change(searchInput, { target: { value: 'cs' } });
    await waitFor(() => expect(screen.getByText('Château Lynch-Bages')).toBeInTheDocument());

    fireEvent.change(searchInput, { target: { value: 'merlot' } });
    await waitFor(() => {
      expect(screen.getByText('Château Lynch-Bages')).toBeInTheDocument();
      expect(screen.queryByText('Biondi-Santi Brunello di Montalcino')).not.toBeInTheDocument();
    });

    fireEvent.change(searchInput, { target: { value: '' } });

    // 3) 상세 필터 시트에서 '메를로' 선택 (기본: 블렌드 포함 매칭 -> Lynch-Bages 노출)
    fireEvent.click(screen.getByLabelText('상세 필터'));
    const grapeSelect = screen.getByLabelText('품종 필터');
    fireEvent.change(grapeSelect, { target: { value: '메를로' } });
    await waitFor(() => {
      expect(screen.getByText('Château Lynch-Bages')).toBeInTheDocument();
      expect(screen.queryByText('Biondi-Santi Brunello di Montalcino')).not.toBeInTheDocument();
    });

    // 4) [주품종만 일치] 체크 시 Lynch-Bages(주품종: 카베르네 소비뇽)는 제외됨
    fireEvent.click(screen.getByLabelText('주품종만 일치'));
    await waitFor(() => {
      expect(screen.queryByText('Château Lynch-Bages')).not.toBeInTheDocument();
    });
  });

  it('displays only primary grape by default for blends in WineDetailSheet with toggle to expand, and saves grape edits', async () => {
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<WineDetailSheet wineId="demo-wine-2" onClose={() => undefined} />);

    // 기본 상태: 주품종 1개만 보이고 보조 품종은 숨김
    expect(screen.getByText('카베르네 소비뇽')).toBeInTheDocument();
    const expandBtn = screen.getByRole('button', { name: /블렌딩 보조 품종 3종 더 보기/ });
    expect(expandBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByText(/메를로/)).not.toBeInTheDocument();

    // [외 3종] 클릭 시 전체 블렌드 펼침
    fireEvent.click(expandBtn);
    expect(
      screen.getByText('카베르네 소비뇽 · 메를로 · 카베르네 프랑 · 프티 베르도'),
    ).toBeInTheDocument();

    // 편집 모드에서도 기본은 주품종 칩 1개 + [+3종] 토글만 노출, 새 품종 입력 및 저장 검증
    fireEvent.click(screen.getByText('와인 정보 수정'));
    expect(screen.getByText('+3종')).toBeInTheDocument();

    const grapeInput = screen.getByLabelText('품종 (선택 · 첫 번째가 주품종)');
    fireEvent.change(grapeInput, { target: { value: '말벡' } });
    fireEvent.click(screen.getByRole('button', { name: '추가' }));
    expect(screen.getByText('말벡')).toBeInTheDocument();

    fireEvent.click(screen.getByText('변경 저장'));
    await waitFor(() => {
      const updated = useWineStore.getState().db!.wines.find((w) => w.id === 'demo-wine-2')!;
      expect(updated.grapes).toEqual([
        '카베르네 소비뇽',
        '메를로',
        '카베르네 프랑',
        '프티 베르도',
        '말벡',
      ]);
    });
  });

  it('auto-fills grapes from AI recommendation in QuickAddModal, shows primary grape by default, supports revert, and saves on submit', async () => {
    saveAiConfig({ geminiApiKey: 'AIzaTest' });
    vi.spyOn(recommendationService, 'recommendWineWithGemini').mockResolvedValue({
      drinkingWindowStart: 2026,
      drinkingWindowEnd: 2042,
      reason: '나파 보르도 블렌드',
      color: 'R',
      country: '미국',
      region: '나파',
      subRegion: '오크빌',
      producer: 'Opus One Winery',
      grapes: ['카베르네 소비뇽', '프티 베르도', '메를로'],
      sources: [],
    });

    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    useWineStore.setState({
      db: demoDb,
      storageMode: 'local_test',
      isQuickAddOpen: true,
      quickAddPresetWineId: null,
    });

    render(<QuickAddModal />);

    fireEvent.change(screen.getByLabelText('와인명 *'), { target: { value: 'Opus One' } });
    fireEvent.change(screen.getByLabelText('빈티지 *'), { target: { value: '2019' } });
    fireEvent.click(screen.getByText('AI 사진 · 적기 · 산지 추천'));

    await waitFor(() => expect(screen.getByText(/추천 품종:/)).toBeInTheDocument());

    // 블렌딩 기본 주품종 1개 노출 검증 (보조 품종 숨김)
    expect(screen.getAllByText('카베르네 소비뇽').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('외 2종')).toBeInTheDocument();
    expect(screen.queryByText('프티 베르도')).not.toBeInTheDocument();

    // [산지 되돌리기] 시 품종도 함께 원복, [산지·색상 반영] 시 다시 반영
    fireEvent.click(screen.getByText('산지 되돌리기'));
    expect(screen.queryByText('+2종')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('산지·색상 반영'));
    expect(screen.getByText('+2종')).toBeInTheDocument();

    fireEvent.click(screen.getByText('1병 셀러에 입고하기'));
    await waitFor(() => {
      const saved = useWineStore
        .getState()
        .db!.wines.find((w) => w.name === 'Opus One' && w.vintage === '2019');
      expect(saved?.grapes).toEqual(['카베르네 소비뇽', '프티 베르도', '메를로']);
    });
  });

  it('searches consumed/gifted tasting history by grape name and alias in HistoryPage', async () => {
    const demoDb = createDemoDatabase();
    // demo-wine-4 (Biondi-Santi Brunello di Montalcino, grapes: ['산지오베제']) 소비 이력 확인/추가
    const now = new Date().toISOString();
    demoDb.bottles.push({
      id: 'hist-bottle-sangiovese',
      wineId: 'demo-wine-4',
      status: 'CONSUMED',
      locationId: 'loc_living_room',
      purchaseDate: '2025-01-10',
      purchaseSource: '와인앤모어',
      purchasePrice: 300_000,
      includeInTrackingSince: true,
      createdAt: now,
      updatedAt: now,
    });
    demoDb.tastings.push({
      id: 'hist-tasting-sangiovese',
      bottleId: 'hist-bottle-sangiovese',
      type: 'CONSUMED',
      eventDate: '2026-12-01',
      occasion: '기념일 디너',
      rating: 4.5,
      createdAt: now,
    });

    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    render(<HistoryPage />);

    const searchInput = screen.getByPlaceholderText(
      '와인명, 품종, 모임, 동반자, 시음노트, 메모 검색...',
    );
    fireEvent.change(searchInput, { target: { value: 'sangiovese' } });

    await waitFor(() => {
      expect(screen.getByText('Biondi-Santi Brunello di Montalcino')).toBeInTheDocument();
    });
  });
});
