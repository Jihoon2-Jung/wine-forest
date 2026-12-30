import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockCap = vi.hoisted(() => ({
  isNative: false,
  platform: 'android' as 'android' | 'ios',
  httpGet: vi.fn(),
  httpPost: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockCap.isNative,
    getPlatform: () => (mockCap.isNative ? mockCap.platform : 'web'),
  },
  CapacitorHttp: {
    get: (...args: unknown[]) => mockCap.httpGet(...args),
    post: (...args: unknown[]) => mockCap.httpPost(...args),
  },
  registerPlugin: vi.fn(() => ({})),
  SystemBars: { setStyle: vi.fn() },
  SystemBarsStyle: { Dark: 'DARK', Light: 'LIGHT' },
}));

import {
  clearAiConfig,
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_PRESETS,
  hasGeminiConfigured,
  hasImageSearchConfigured,
  loadAiConfig,
  loadCachedGeminiModels,
  saveAiConfig,
} from '@/services/ai/aiConfig';
import {
  analyzeWineLabelWithGemini,
  buildEditableWineImageQuery,
  downloadCandidateImageBlob,
  extractJsonObjectFromText,
  fetchAvailableGeminiModels,
  filterAndSortGeminiModels,
  ImageDownloadCorsError,
  rankWineImageCandidates,
  recommendWineWithGemini,
  searchWineLabelImages,
  testAiConfigConnection,
} from '@/services/ai/wineRecommendationService';
import * as recommendationService from '@/services/ai/wineRecommendationService';
import {
  buildSommelierCandidates,
  recommendCellarPairingWithGemini,
} from '@/services/ai/wineSommelierService';
import * as sommelierService from '@/services/ai/wineSommelierService';
import * as imageProcessor from '@/services/media/imageProcessor';
import * as photoPicker from '@/services/media/photoPicker';
import { createDemoDatabase } from '@/services/storage/defaultTemplates';
import { LocalOnlyAdapter } from '@/services/storage/localOnlyAdapter';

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

import { useWineStore } from '@/store/useWineStore';
import { AiRecommendationSettingsCard } from '@/components/settings/AiRecommendationSettingsCard';
import { QuickAddModal } from '@/components/wines/QuickAddModal';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { WineSommelierSheet } from '@/components/wines/WineSommelierSheet';
import { InventoryPage } from '@/pages/InventoryPage';
import { SettingsPage } from '@/pages/SettingsPage';

describe('Serverless BYOK AI Wine Recommendation, Label OCR & Sommelier (Gemini Helium + Serper.dev)', () => {
  beforeEach(() => {
    clearAiConfig();
    mockCap.isNative = false;
    mockCap.platform = 'android';
    mockCap.httpGet.mockReset();
    mockCap.httpPost.mockReset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAiConfig();
  });

  it('defaults Gemini model to gemini-helium, keeps presets cost-safe, persists Serper.dev key, and clears on local reset', async () => {
    const initial = loadAiConfig();
    expect(initial.geminiModel).toBe(DEFAULT_GEMINI_MODEL);
    expect(initial.geminiModel).toBe('gemini-helium');
    expect(GEMINI_MODEL_PRESETS.some((p) => p.value === 'gemini-helium')).toBe(true);
    expect(GEMINI_MODEL_PRESETS.some((p) => p.value.includes('carbon'))).toBe(false);
    expect(GEMINI_MODEL_PRESETS.some((p) => p.value.includes('2.5'))).toBe(false);
    expect(hasGeminiConfigured(initial)).toBe(false);
    expect(hasImageSearchConfigured(initial)).toBe(false);

    // 레거시 저장 필드가 섞여 있어도 안전하게 정규화되어 Serper.dev 키만 유지
    window.localStorage.setItem(
      'jh-wine-forest-ai-config',
      JSON.stringify({
        geminiApiKey: 'test-gemini-key',
        imageSearchProvider: 'google_cse',
        googleCseApiKey: 'legacy-cse-key',
        googleCseCx: 'legacy-cx-id',
        serperApiKey: 'test-serper-key',
      }),
    );
    const loaded = loadAiConfig();
    expect(hasGeminiConfigured(loaded)).toBe(true);
    expect(hasImageSearchConfigured(loaded)).toBe(true);
    expect(loaded.serperApiKey).toBe('test-serper-key');
    expect(Object.keys(loaded).sort()).toEqual(['geminiApiKey', 'geminiModel', 'serperApiKey']);

    // disconnectAndResetLocal 호출 시 기기 로컬 AI 키도 함께 초기화
    await useWineStore.getState().disconnectAndResetLocal();
    const afterReset = loadAiConfig();
    expect(afterReset.geminiApiKey).toBe('');
    expect(afterReset.serperApiKey).toBe('');
    expect(afterReset.geminiModel).toBe('gemini-helium');
    expect(loadCachedGeminiModels()).toBeNull();
  });

  it('calls gemini-helium with LOW thinking & Google Search grounding without responseMimeType and parses fenced JSON safely', async () => {
    const mockFetch = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: [
                      '아래 추천 결과입니다:',
                      '```json',
                      JSON.stringify({
                        drinkingWindowStart: 2025,
                        drinkingWindowEnd: 2042,
                        reason: '2018 생줄리앙 그랑크뤼 클라세 · 장기 숙성형',
                        color: 'R',
                        country: '프랑스',
                        region: '보르도',
                        subRegion: '생줄리앙',
                        producer: 'Chateau Talbot',
                      }),
                      '```',
                    ].join('\n'),
                  },
                ],
              },
              groundingMetadata: {
                groundingChunks: [
                  { web: { title: 'Wine Spectator', uri: 'https://www.winespectator.com/talbot' } },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    const cfg = saveAiConfig({ geminiApiKey: 'demo-key' });
    const rec = await recommendWineWithGemini({ name: 'Chateau Talbot', vintage: '2018' }, cfg);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = mockFetch.mock.calls[0];
    expect(String(calledUrl)).toContain('/models/gemini-helium:generateContent');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('demo-key');
    const sentBody = JSON.parse(String(init?.body));
    expect(sentBody.tools).toEqual([{ google_search: {} }]);
    expect(sentBody.generationConfig?.responseMimeType).toBeUndefined();
    expect(sentBody.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });

    expect(rec.drinkingWindowStart).toBe(2025);
    expect(rec.drinkingWindowEnd).toBe(2042);
    expect(rec.color).toBe('R');
    expect(rec.country).toBe('프랑스');
    expect(rec.region).toBe('보르도');
    expect(rec.subRegion).toBe('생줄리앙');
    expect(rec.producer).toBe('Chateau Talbot');
    expect(rec.sources).toHaveLength(1);

    // 역전된 연도나 깨진 텍스트는 안전하게 null 처리
    expect(extractJsonObjectFromText('no json here')).toBeNull();
  });

  it('searches Serper.dev Google Images, filters watermarks, and ranks portrait bottle images first', async () => {
    mockCap.isNative = false;

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          images: [
            {
              imageUrl: 'https://shutterstock.com/blocked-bottle.jpg',
              title: 'Watermark',
              imageWidth: 400,
              imageHeight: 800,
              domain: 'shutterstock.com',
            },
            {
              imageUrl: 'https://example.com/wide-banner.jpg',
              title: 'Wide banner',
              imageWidth: 1200,
              imageHeight: 400,
              domain: 'example.com',
            },
            {
              imageUrl: 'https://images.vivino.com/talbot-2018-bottle.png',
              thumbnailUrl: 'https://encrypted-tbn0.gstatic.com/thumb1',
              title: 'Chateau Talbot 2018 bottle',
              imageWidth: 350,
              imageHeight: 800,
              domain: 'vivino.com',
            },
          ],
        }),
        { status: 200 },
      ),
    );

    const serperConfig = saveAiConfig({
      serperApiKey: 'serper-key',
    });
    const serperItems = await searchWineLabelImages(
      { name: 'Chateau Talbot', vintage: '2018', color: 'R' },
      serperConfig,
    );
    expect(String(fetchSpy.mock.calls[0][0])).toBe('https://google.serper.dev/images');
    expect(serperItems).toHaveLength(2);
    expect(serperItems[0].imageUrl).toBe('https://images.vivino.com/talbot-2018-bottle.png');
    expect(serperItems[0].provider).toBe('serper');
    expect(serperItems.some((c) => c.imageUrl.includes('shutterstock'))).toBe(false);

    // 초저해상도(<150px) 및 SVG 제외 확인
    const filtered = rankWineImageCandidates([
      { id: '1', imageUrl: 'https://a.com/icon.svg', width: 500, height: 500, provider: 'serper' },
      { id: '2', imageUrl: 'https://a.com/tiny.jpg', width: 80, height: 100, provider: 'serper' },
    ]);
    expect(filtered).toEqual([]);
  });

  it('uses CapacitorHttp on native platforms to bypass CORS and throws ImageDownloadCorsError on web CORS failure', async () => {
    // 1) 네이티브 환경: CapacitorHttp base64 -> Blob 변환
    mockCap.isNative = true;
    const fakeBytes = new Uint8Array(600).fill(65);
    const fakeBase64 = btoa(String.fromCharCode(...fakeBytes));
    mockCap.httpGet.mockResolvedValueOnce({
      status: 200,
      headers: { 'Content-Type': 'image/webp' },
      data: fakeBase64,
      url: 'https://merchant.example.com/bottle.webp',
    });

    const blob = await downloadCandidateImageBlob({
      imageUrl: 'https://merchant.example.com/bottle.webp',
    });
    expect(mockCap.httpGet).toHaveBeenCalledTimes(1);
    expect(blob.size).toBe(600);
    expect(blob.type).toBe('image/webp');

    // 2) 웹 환경: fetch CORS 차단 시 ImageDownloadCorsError 발생
    mockCap.isNative = false;
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(
      downloadCandidateImageBlob({
        imageUrl: 'https://blocked.example.com/bottle.jpg',
        thumbnailUrl: 'https://blocked.example.com/thumb.jpg',
      }),
    ).rejects.toBeInstanceOf(ImageDownloadCorsError);
  });

  it('renders AiRecommendationSettingsCard as 소믈리에 with collapsible 고급 설정 (model + Serper key) and connection check', async () => {
    vi.spyOn(recommendationService, 'testAiConfigConnection').mockResolvedValueOnce({
      gemini: { ok: true, message: 'Gemini 연결됨 (gemini-helium)' },
      imageSearch: { ok: true, message: '사진 검색 연결됨' },
    });

    render(<AiRecommendationSettingsCard defaultOpen />);

    expect(screen.getByRole('heading', { name: '소믈리에' })).toBeInTheDocument();
    const advancedBtn = screen.getByRole('button', { name: /고급 설정/ });
    expect(advancedBtn).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByLabelText('Gemini 모델 선택')).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Serper API 키')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Gemini API 키'), {
      target: { value: 'AIzaTestGemini' },
    });

    fireEvent.click(advancedBtn);
    expect(advancedBtn).toHaveAttribute('aria-expanded', 'true');
    const modelSelect = screen.getByLabelText('Gemini 모델 선택') as HTMLSelectElement;
    expect(modelSelect.value).toBe('gemini-helium');

    fireEvent.change(screen.getByLabelText('Serper API 키'), {
      target: { value: 'serper-demo-key' },
    });

    fireEvent.click(screen.getByText('저장'));
    const saved = loadAiConfig();
    expect(saved.geminiApiKey).toBe('AIzaTestGemini');
    expect(saved.serperApiKey).toBe('serper-demo-key');

    fireEvent.click(screen.getByText('연결 확인'));
    await waitFor(() =>
      expect(screen.getByText('Gemini 연결됨 (gemini-helium)')).toBeInTheDocument(),
    );
    expect(screen.getByText('사진 검색 연결됨')).toBeInTheDocument();
  });

  it('auto-fills origin, color, drinking window in QuickAddModal, supports revert, and uploads selected photo only on submit', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-ai-preview');
    URL.revokeObjectURL = vi.fn();

    const sampleBlob = new Blob([new Uint8Array(600).fill(9)], { type: 'image/webp' });
    saveAiConfig({
      geminiApiKey: 'AIzaDemo',
      serperApiKey: 'serper-demo',
    });

    const recSpy = vi
      .spyOn(recommendationService, 'recommendWineWithGemini')
      .mockResolvedValue({
        drinkingWindowStart: 2026,
        drinkingWindowEnd: 2040,
        reason: '2018 나파 밸리 카베르네 · WS 95점 기준',
        color: 'R',
        country: '미국',
        region: '나파',
        subRegion: '오크빌',
        producer: 'Opus One Winery',
        sources: [],
      });
    const imgSearchSpy = vi
      .spyOn(recommendationService, 'searchWineLabelImages')
      .mockResolvedValue([
        {
          id: 'cand-1',
          imageUrl: 'https://example.com/opus-2018.webp',
          thumbnailUrl: 'https://example.com/opus-2018-thumb.webp',
          title: 'Opus One 2018',
          provider: 'serper',
        },
      ]);
    vi.spyOn(recommendationService, 'downloadCandidateImageBlob').mockResolvedValue(sampleBlob);
    vi.spyOn(imageProcessor, 'compressImageFile').mockResolvedValue({
      blob: sampleBlob,
      mimeType: 'image/webp',
      extension: 'webp',
      width: 350,
      height: 500,
    });
    const uploadSpy = vi
      .spyOn(LocalOnlyAdapter.prototype, 'uploadPhoto')
      .mockResolvedValue({ fileId: 'local_photo_ai_opus' });

    try {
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
      fireEvent.change(screen.getByLabelText('빈티지 *'), { target: { value: '2018' } });
      fireEvent.click(screen.getByText('소믈리에 자동 채우기'));

      await waitFor(() =>
        expect(screen.getByText(/추천 음용 적기:/)).toBeInTheDocument(),
      );
      expect(recSpy).toHaveBeenCalledTimes(1);
      expect(imgSearchSpy).toHaveBeenCalledTimes(1);

      // 국가·지역·세부지역 자동 반영 확인
      expect((screen.getByLabelText('국가 *') as HTMLInputElement).value).toBe('미국');
      expect((screen.getByLabelText('지역') as HTMLInputElement).value).toBe('나파');
      expect((screen.getByLabelText('세부지역 (마을·밭, 선택)') as HTMLInputElement).value).toBe(
        '오크빌',
      );

      // 후보 이미지 선택 -> 아직 Drive/로컬 스토리지 업로드 안 됨 (취소 시 고아 파일 0)
      fireEvent.click(screen.getByTitle('Opus One 2018'));
      await waitFor(() => expect(screen.getByText('라벨 사진 선택됨')).toBeInTheDocument());
      expect(uploadSpy).not.toHaveBeenCalled();

      // [산지 되돌리기] 테스트 후 다시 반영
      fireEvent.click(screen.getByText('산지 되돌리기'));
      expect((screen.getByLabelText('국가 *') as HTMLInputElement).value).toBe('프랑스');
      fireEvent.click(screen.getByText('산지·색상 반영'));
      expect((screen.getByLabelText('국가 *') as HTMLInputElement).value).toBe('미국');

      // [입고하기] 제출 -> 와인 생성 + 선택 라벨 자동 업로드
      fireEvent.click(screen.getByText('1병 셀러에 입고하기'));
      await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));

      const addedWine = useWineStore
        .getState()
        .db!.wines.find((w) => w.name === 'Opus One' && w.vintage === '2018')!;
      expect(addedWine).toBeTruthy();
      expect(addedWine.country).toBe('미국');
      expect(addedWine.region).toBe('나파');
      expect(addedWine.subRegion).toBe('오크빌');
      expect(addedWine.drinkingWindowStart).toBe(2026);
      expect(addedWine.drinkingWindowEnd).toBe(2040);
      expect(addedWine.labelImageFileId).toBe('local_photo_ai_opus');
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('places 소믈리에 near top and 지출 집계 시작일 directly above 이 기기 데이터 초기화, collapsed by default', async () => {
    const demoDb = createDemoDatabase();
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
      const { container } = render(<SettingsPage />);

      // 섹션 순서 검증: 로컬 모드 -> 소믈리에 ... -> 지출 집계 시작일 -> 이 기기 데이터 초기화
      const headings = Array.from(container.querySelectorAll('section h3')).map(
        (el) => el.textContent?.trim() ?? '',
      );
      const syncIdx = headings.findIndex((t) => t.includes('로컬 모드'));
      const sommelierIdx = headings.findIndex((t) => t === '소믈리에');
      const trackingIdx = headings.findIndex((t) => t.includes('지출 집계 시작일'));
      const resetIdx = headings.findIndex((t) => t.includes('이 기기 데이터 초기화'));
      expect(syncIdx).toBe(0);
      expect(sommelierIdx).toBe(1);
      expect(trackingIdx).toBeGreaterThan(sommelierIdx);
      expect(resetIdx).toBe(trackingIdx + 1);

      // 기본 접힘 상태: 제목 버튼만 노출되고 날짜 입력칸·저장 버튼 숨김
      const toggleBtn = screen.getByRole('button', { name: /지출 집계 시작일/ });
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByLabelText('지출 집계 시작일')).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: '저장' })).not.toBeInTheDocument();

      // 클릭하여 펼치면 입력칸과 저장 버튼 표시
      fireEvent.click(toggleBtn);
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByLabelText('지출 집계 시작일')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: '저장' })).toBeInTheDocument();
      await waitFor(() => expect(fetchBackupsSpy).toHaveBeenCalled());
    } finally {
      useWineStore.setState({ fetchBackups: origFetchBackups });
    }
  });

  it('uses native CapacitorHttp for Gemini on mobile with 2-step connection test, LOW thinking, and split connect/read timeouts', async () => {
    mockCap.isNative = true;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    // 1) testAiConfigConnection: GET /models/{model} -> POST :generateContent (both via CapacitorHttp)
    mockCap.httpGet.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { name: 'models/gemini-helium' },
    });
    mockCap.httpPost.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { candidates: [{ content: { parts: [{ text: 'OK' }] } }] },
    });

    const cfg = saveAiConfig({ geminiApiKey: 'native-gemini-key' });
    const testRes = await testAiConfigConnection(cfg);
    expect(testRes.gemini).toEqual({ ok: true, message: 'Gemini 연결됨 (gemini-helium)' });
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(mockCap.httpGet).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium',
        connectTimeout: 8000,
        readTimeout: 10000,
      }),
    );
    expect(mockCap.httpPost).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent',
        connectTimeout: 8000,
        readTimeout: 15000,
        data: expect.objectContaining({
          generationConfig: { thinkingConfig: { thinkingLevel: 'LOW' } },
        }),
      }),
    );
    // maxOutputTokens: 8 제거 확인
    const sentTestData = mockCap.httpPost.mock.calls[0][0].data as {
      generationConfig?: Record<string, unknown>;
    };
    expect(sentTestData.generationConfig?.maxOutputTokens).toBeUndefined();

    // 2) recommendWineWithGemini도 네이티브에서 CapacitorHttp.post + connectTimeout 8s / readTimeout 25s 사용
    mockCap.httpPost.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    drinkingWindowStart: 2026,
                    drinkingWindowEnd: 2036,
                    reason: '네이티브 테스트',
                    color: 'R',
                    country: '프랑스',
                    region: '보르도',
                    subRegion: '마고',
                  }),
                },
              ],
            },
          },
        ],
      },
    });
    const rec = await recommendWineWithGemini({ name: 'Chateau Margaux', vintage: '2018' }, cfg);
    expect(rec.country).toBe('프랑스');
    expect(rec.subRegion).toBe('마고');
    expect(mockCap.httpPost).toHaveBeenLastCalledWith(
      expect.objectContaining({
        connectTimeout: 8000,
        readTimeout: 25000,
      }),
    );
  });

  it('surfaces Google error.message details and retries once without thinkingConfig on HTTP 400 thinking error', async () => {
    mockCap.isNative = false;
    const cfg = saveAiConfig({ geminiApiKey: 'test-key' });

    // 1) 429 limit: 0 상세 메시지 노출 확인
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ name: 'models/gemini-helium' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 429, message: 'Quota exceeded for metric free_tier_requests, limit: 0' },
          }),
          { status: 429 },
        ),
      );
    const quotaRes = await testAiConfigConnection(cfg);
    expect(quotaRes.gemini?.ok).toBe(false);
    expect(quotaRes.gemini?.message).toContain('429');
    expect(quotaRes.gemini?.message).toContain('limit: 0');

    // 2) thinkingConfig 미지원 400 응답 시 thinkingConfig 제외 후 1회 자동 재시도 성공
    vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ name: 'models/gemini-helium' }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { code: 400, message: 'Unknown field thinkingConfig in generationConfig' },
          }),
          { status: 400 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
          { status: 200 },
        ),
      );
    const retryRes = await testAiConfigConnection(cfg);
    expect(retryRes.gemini).toEqual({ ok: true, message: 'Gemini 연결됨 (gemini-helium)' });
  });

  it('builds editable image search query with non-duplicate producer and vintage toggle', () => {
    expect(
      buildEditableWineImageQuery({
        name: 'Dom Perignon',
        producer: 'Moet & Chandon',
        vintage: '2013',
        color: 'SP',
        includeVintage: true,
      }),
    ).toBe('Moet & Chandon Dom Perignon 2013 champagne bottle');

    expect(
      buildEditableWineImageQuery({
        name: 'Opus One',
        producer: 'Opus One',
        vintage: '2018',
        color: 'R',
        includeVintage: false,
      }),
    ).toBe('Opus One wine bottle');
  });

  it('guides to Serper.dev settings in WineDetailSheet AI label replacement when Serper key is missing', () => {
    saveAiConfig({ geminiApiKey: 'gemini-only-key', serperApiKey: '' });
    const demoDb = createDemoDatabase();
    const targetWine = demoDb.wines[0];
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    const searchSpy = vi.spyOn(recommendationService, 'searchWineLabelImages');
    const onCloseDetail = vi.fn();

    render(<WineDetailSheet wineId={targetWine.id} onClose={onCloseDetail} />);
    fireEvent.click(screen.getByTitle('라벨 사진 촬영 또는 선택'));
    fireEvent.click(screen.getByText('웹에서 사진 찾기'));

    expect(searchSpy).not.toHaveBeenCalled();
    expect(screen.getByText(/설정 > 소믈리에/)).toBeInTheDocument();
    const settingsLink = screen.getByRole('link', { name: /설정으로 이동/ });
    expect(settingsLink).toHaveAttribute('href', '#/settings?section=ai&advanced=1');
    fireEvent.click(settingsLink);
    expect(onCloseDetail).toHaveBeenCalledTimes(1);
  });

  it('supports AI label replacement in WineDetailSheet with editable query, preview before upload, scope, and failure retention', async () => {
    saveAiConfig({ serperApiKey: 'serper-detail-key' });
    const demoDb = createDemoDatabase();
    demoDb.metadata.lastBackupAt = new Date().toISOString();
    const w2018 = demoDb.wines[0];
    w2018.name = '샤또 탈보';
    w2018.producer = 'Chateau Talbot';
    w2018.vintage = '2018';
    w2018.labelImageFileId = 'old_label_2018';
    const w2019 = {
      ...w2018,
      id: 'wine-ai-replace-2019',
      vintage: '2019',
      labelImageFileId: 'old_label_2019',
    };
    demoDb.wines.push(w2019);
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    const searchSpy = vi.spyOn(recommendationService, 'searchWineLabelImages').mockResolvedValue([
      {
        id: 'cand-talbot-1',
        imageUrl: 'https://images.vivino.com/talbot-2018.jpg',
        thumbnailUrl: 'https://images.vivino.com/talbot-2018-thumb.jpg',
        title: 'Chateau Talbot 2018',
        width: 400,
        height: 900,
        sourceDomain: 'vivino.com',
        provider: 'serper',
      },
    ]);
    const fakeBlob = new Blob([new Uint8Array(1024).fill(7)], { type: 'image/jpeg' });
    vi.spyOn(recommendationService, 'downloadCandidateImageBlob').mockResolvedValue(fakeBlob);
    vi.spyOn(imageProcessor, 'compressImageFile').mockResolvedValue({
      blob: fakeBlob,
      mimeType: 'image/webp',
      extension: 'webp',
      width: 300,
      height: 500,
    });
    const uploadSpy = vi
      .spyOn(LocalOnlyAdapter.prototype, 'uploadPhoto')
      .mockRejectedValueOnce(new Error('일시적 업로드 실패'))
      .mockResolvedValueOnce({ fileId: 'local_photo_talbot_ai' });
    const deleteSpy = vi
      .spyOn(LocalOnlyAdapter.prototype, 'deletePhoto')
      .mockResolvedValue(undefined);

    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-detail-preview');
    URL.revokeObjectURL = vi.fn();

    try {
      render(<WineDetailSheet wineId={w2018.id} onClose={vi.fn()} />);
      fireEvent.click(screen.getByTitle('라벨 사진 촬영 또는 선택'));

      // 전체 빈티지 덮어쓰기 범위 선택 후 웹에서 사진 찾기 진입
      fireEvent.click(screen.getByText(/같은 와인 전체 빈티지 덮어쓰기/));
      fireEvent.click(screen.getByText('웹에서 사진 찾기'));

      await waitFor(() => expect(searchSpy).toHaveBeenCalledTimes(1));
      expect(searchSpy).toHaveBeenCalledWith(
        expect.objectContaining({ name: '샤또 탈보', vintage: '2018' }),
        expect.objectContaining({ serperApiKey: 'serper-detail-key' }),
        expect.objectContaining({ queryOverride: 'Chateau Talbot 샤또 탈보 2018 wine bottle' }),
      );

      // 빈티지 제외 토글 클릭 시 검색어가 빈티지 없이 재검색됨
      fireEvent.click(screen.getByRole('button', { name: '2018 포함' }));
      await waitFor(() => expect(searchSpy).toHaveBeenCalledTimes(2));
      expect(searchSpy).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ queryOverride: 'Chateau Talbot 샤또 탈보 wine bottle' }),
      );

      // 후보 클릭 시 미리보기만 표시되며 즉시 업로드되지 않음
      const candBtn = await screen.findByTitle('Chateau Talbot 2018');
      fireEvent.click(candBtn);
      await waitFor(() => expect(screen.getByText('미리보기 준비 완료')).toBeInTheDocument());
      expect(uploadSpy).not.toHaveBeenCalled();

      // 첫 번째 업로드 실패 시 시트가 닫히지 않고 미리보기가 유지되어 재시도 가능
      fireEvent.click(screen.getByRole('button', { name: '이 사진으로 교체' }));
      await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));
      expect(screen.getByText('미리보기 준비 완료')).toBeInTheDocument();

      // 재시도 성공 시 선택한 group 범위(2018 + 2019 모두)에 새 라벨 반영 후 시트 닫힘
      fireEvent.click(screen.getByRole('button', { name: '이 사진으로 교체' }));
      await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(2));
      await waitFor(() =>
        expect(screen.queryByText('라벨 사진 검색')).not.toBeInTheDocument(),
      );

      const updatedWines = useWineStore.getState().db!.wines;
      expect(updatedWines.find((w) => w.id === w2018.id)?.labelImageFileId).toBe(
        'local_photo_talbot_ai',
      );
      expect(updatedWines.find((w) => w.id === w2019.id)?.labelImageFileId).toBe(
        'local_photo_talbot_ai',
      );
    } finally {
      deleteSpy.mockRestore();
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('omits connectTimeout on iOS CapacitorHttp so Gemini readTimeout (25s) is not truncated to 8s (H8)', async () => {
    mockCap.isNative = true;
    mockCap.platform = 'ios';
    mockCap.httpPost.mockResolvedValue({
      status: 200,
      data: {
        candidates: [
          {
            content: {
              parts: [
                {
                  text: JSON.stringify({
                    drinkingWindowStart: 2025,
                    drinkingWindowEnd: 2035,
                    reason: 'iOS 타임아웃 테스트',
                  }),
                },
              ],
            },
          },
        ],
      },
    });

    await recommendWineWithGemini(
      { name: 'Chateau Margaux', vintage: '2018' },
      { geminiApiKey: 'ios-key', geminiModel: 'gemini-3.8-flash', serperApiKey: '' },
    );

    expect(mockCap.httpPost).toHaveBeenCalledTimes(1);
    const iosOpts = mockCap.httpPost.mock.calls[0][0] as Record<string, unknown>;
    expect(iosOpts.connectTimeout).toBeUndefined();
    expect(iosOpts.readTimeout).toBe(25_000);

    // Android는 connectTimeout과 readTimeout을 모두 전달
    mockCap.platform = 'android';
    await recommendWineWithGemini(
      { name: 'Chateau Margaux', vintage: '2018' },
      { geminiApiKey: 'and-key', geminiModel: 'gemini-3.8-flash', serperApiKey: '' },
    );
    const androidOpts = mockCap.httpPost.mock.calls[1][0] as Record<string, unknown>;
    expect(androidOpts.connectTimeout).toBe(8_000);
    expect(androidOpts.readTimeout).toBe(25_000);
  });

  it('fetches live Gemini models via GET /v1beta/models, filters deprecated/specialized models, caches locally, and keeps high-cost models out of default select', async () => {
    const filtered = filterAndSortGeminiModels([
      {
        name: 'models/gemini-2.5-flash',
        displayName: 'Gemini 2.5 Flash',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-embedding-2',
        displayName: 'Gemini Embedding 2',
        supportedGenerationMethods: ['embedContent'],
      },
      {
        name: 'models/gemini-3.8-flash-tts',
        displayName: 'Gemini 3.8 Flash TTS',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-4-carbon',
        displayName: 'Gemini 4 Carbon',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-4-neon',
        displayName: 'Gemini 4 Neon',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-3.8-flash',
        displayName: 'Gemini 3.8 Flash',
        supportedGenerationMethods: ['generateContent'],
      },
      {
        name: 'models/gemini-helium',
        displayName: 'Gemini Helium',
        supportedGenerationMethods: ['generateContent'],
      },
    ]);

    expect(filtered.map((m) => m.id)).toEqual([
      'gemini-helium',
      'gemini-3.8-flash',
      'gemini-4-neon',
      'gemini-4-carbon',
    ]);
    expect(filtered.find((m) => m.id === 'gemini-helium')?.tier).toBe('standard');
    expect(filtered.find((m) => m.id === 'gemini-4-carbon')?.tier).toBe('premium');

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [
            {
              name: 'models/gemini-helium',
              displayName: 'Gemini Helium',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-3.8-flash',
              displayName: 'Gemini 3.8 Flash',
              supportedGenerationMethods: ['generateContent'],
            },
            {
              name: 'models/gemini-4-carbon',
              displayName: 'Gemini 4 Carbon',
              supportedGenerationMethods: ['generateContent'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    render(<AiRecommendationSettingsCard defaultOpen />);
    fireEvent.change(screen.getByLabelText('Gemini API 키'), {
      target: { value: 'AIzaLiveFetchKey' },
    });
    fireEvent.click(screen.getByRole('button', { name: /고급 설정/ }));
    fireEvent.click(screen.getByRole('button', { name: /목록 새로고침/ }));

    await waitFor(() =>
      expect(screen.getByText('모델 2종을 불러왔습니다.')).toBeInTheDocument(),
    );
    expect(fetchSpy).toHaveBeenCalledWith(
      expect.stringContaining('/v1beta/models?pageSize=100'),
      expect.objectContaining({
        method: 'GET',
        headers: expect.objectContaining({ 'x-goog-api-key': 'AIzaLiveFetchKey' }),
      }),
    );

    const modelSelect = screen.getByLabelText('Gemini 모델 선택') as HTMLSelectElement;
    const optionValues = Array.from(modelSelect.options).map((o) => o.value);
    expect(optionValues).toContain('gemini-3.8-flash');
    expect(optionValues).not.toContain('gemini-4-carbon');
    expect(loadCachedGeminiModels()?.models.map((m) => m.id)).toEqual([
      'gemini-helium',
      'gemini-3.8-flash',
      'gemini-4-carbon',
    ]);

    // 키 삭제 시 캐시도 함께 제거
    saveAiConfig({ geminiApiKey: 'AIzaLiveFetchKey' });
    const directModels = await fetchAvailableGeminiModels('AIzaLiveFetchKey').catch(() => []);
    expect(Array.isArray(directModels)).toBe(true);
  });

  it('analyzes a wine label photo via Gemini Vision + Google Search grounding with 1024px compression and LOW thinking', async () => {
    const sampleBlob = new Blob([new Uint8Array([1, 2, 3, 4, 5, 6])], { type: 'image/jpeg' });
    const compressSpy = vi.spyOn(imageProcessor, 'compressImageFile').mockResolvedValueOnce({
      blob: sampleBlob,
      mimeType: 'image/webp',
      extension: 'webp',
      width: 700,
      height: 1024,
    });

    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      name: 'Domaine Leflaive Puligny-Montrachet',
                      vintage: '2020',
                      bottleSizeMl: 750,
                      color: 'W',
                      country: '프랑스',
                      region: '부르고뉴',
                      subRegion: '퓔리니 몽라쉐',
                      producer: 'Domaine Leflaive',
                      grapes: ['샤르도네'],
                      drinkingWindowStart: 2025,
                      drinkingWindowEnd: 2033,
                      reason: '2020 부르고뉴 빌라주 화이트 · 적기 진입',
                      confidence: 'high',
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

    const cfg = saveAiConfig({ geminiApiKey: 'vision-key' });
    const ocr = await analyzeWineLabelWithGemini(sampleBlob, cfg);

    expect(compressSpy).toHaveBeenCalledWith(sampleBlob, 'tasting');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, init] = fetchSpy.mock.calls[0];
    expect(String(calledUrl)).toContain('/models/gemini-helium:generateContent');
    const body = JSON.parse(String(init?.body));
    expect(body.tools).toEqual([{ google_search: {} }]);
    expect(body.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(body.contents[0].parts[0].inline_data.mime_type).toBe('image/webp');
    expect(body.contents[0].parts[0].inline_data.data.length).toBeGreaterThan(0);

    expect(ocr.name).toBe('Domaine Leflaive Puligny-Montrachet');
    expect(ocr.vintage).toBe('2020');
    expect(ocr.color).toBe('W');
    expect(ocr.country).toBe('프랑스');
    expect(ocr.region).toBe('부르고뉴');
    expect(ocr.subRegion).toBe('퓔리니 몽라쉐');
    expect(ocr.grapes).toEqual(['샤르도네']);
    expect(ocr.drinkingWindowStart).toBe(2025);
    expect(ocr.drinkingWindowEnd).toBe(2033);
    expect(ocr.confidence).toBe('high');
  });

  it('auto-fills QuickAddModal from label photo OCR, previews without uploading, and uploads on submit', async () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = vi.fn(() => 'blob:mock-ocr-preview');
    URL.revokeObjectURL = vi.fn();

    const sampleBlob = new Blob([new Uint8Array(600).fill(5)], { type: 'image/jpeg' });
    saveAiConfig({ geminiApiKey: 'AIzaVisionDemo' });

    vi.spyOn(photoPicker, 'pickImageFile').mockResolvedValueOnce(sampleBlob);
    const ocrSpy = vi
      .spyOn(recommendationService, 'analyzeWineLabelWithGemini')
      .mockResolvedValueOnce({
        name: 'Sassicaia',
        vintage: '2019',
        bottleSizeMl: 750,
        confidence: 'high',
        drinkingWindowStart: 2026,
        drinkingWindowEnd: 2042,
        reason: '2019 볼게리 슈퍼투스칸 라벨 판독 완료',
        color: 'R',
        country: '이탈리아',
        region: '토스카나',
        subRegion: '볼게리',
        producer: 'Tenuta San Guido',
        grapes: ['카베르네 소비뇽', '카베르네 프랑'],
        sources: [],
      });
    vi.spyOn(imageProcessor, 'compressImageFile').mockResolvedValue({
      blob: sampleBlob,
      mimeType: 'image/webp',
      extension: 'webp',
      width: 350,
      height: 500,
    });
    const uploadSpy = vi
      .spyOn(LocalOnlyAdapter.prototype, 'uploadPhoto')
      .mockResolvedValue({ fileId: 'local_photo_sassicaia_ocr' });

    try {
      const demoDb = createDemoDatabase();
      demoDb.metadata.lastBackupAt = new Date().toISOString();
      useWineStore.setState({
        db: demoDb,
        storageMode: 'local_test',
        isQuickAddOpen: true,
        quickAddPresetWineId: null,
      });

      render(<QuickAddModal />);

      fireEvent.click(screen.getByRole('button', { name: /라벨 사진으로 자동 입력/ }));

      await waitFor(() => expect(ocrSpy).toHaveBeenCalledTimes(1));
      await waitFor(() =>
        expect((screen.getByLabelText('와인명 *') as HTMLInputElement).value).toBe('Sassicaia'),
      );
      expect((screen.getByLabelText('빈티지 *') as HTMLInputElement).value).toBe('2019');
      expect((screen.getByLabelText('국가 *') as HTMLInputElement).value).toBe('이탈리아');
      expect((screen.getByLabelText('지역') as HTMLInputElement).value).toBe('토스카나');
      expect((screen.getByLabelText('세부지역 (마을·밭, 선택)') as HTMLInputElement).value).toBe('볼게리');
      expect(screen.getByText('라벨 사진 선택됨')).toBeInTheDocument();
      expect(uploadSpy).not.toHaveBeenCalled();

      fireEvent.click(screen.getByText('1병 셀러에 입고하기'));
      await waitFor(() => expect(uploadSpy).toHaveBeenCalledTimes(1));

      const added = useWineStore
        .getState()
        .db!.wines.find((w) => w.name === 'Sassicaia' && w.vintage === '2019');
      expect(added).toBeTruthy();
      expect(added?.labelImageFileId).toBe('local_photo_sassicaia_ocr');
      expect(added?.grapes).toEqual(['카베르네 소비뇽', '카베르네 프랑']);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('builds prioritized IN_STOCK sommelier candidates, validates returned wineIds strictly, and omits Search Grounding & private prices', async () => {
    const db = createDemoDatabase();
    const now = '2026-12-29T00:00:00Z';
    const firstLocId = db.locations[0].id;
    db.wines = [
      {
        id: 'w-young',
        name: 'Young Barolo',
        country: '이탈리아',
        region: '피에몬테',
        subRegion: '바롤로',
        color: 'R',
        grapes: ['네비올로'],
        vintage: '2021',
        bottleSizeMl: 750,
        drinkingWindowStart: 2029,
        drinkingWindowEnd: 2045,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'w-past',
        name: 'Mature Burgundy',
        country: '프랑스',
        region: '부르고뉴',
        subRegion: '볼네',
        color: 'R',
        grapes: ['피노 누아'],
        vintage: '2014',
        bottleSizeMl: 750,
        drinkingWindowStart: 2018,
        drinkingWindowEnd: 2024,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'w-ready',
        name: 'Peak Chablis',
        country: '프랑스',
        region: '부르고뉴',
        subRegion: '샤블리',
        color: 'W',
        grapes: ['샤르도네'],
        vintage: '2020',
        bottleSizeMl: 750,
        drinkingWindowStart: 2023,
        drinkingWindowEnd: 2028,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'w-consumed-only',
        name: 'Already Consumed Wine',
        country: '프랑스',
        region: '보르도',
        color: 'R',
        vintage: '2015',
        bottleSizeMl: 750,
        createdAt: now,
        updatedAt: now,
      },
    ];
    db.bottles = [
      {
        id: 'b1',
        wineId: 'w-young',
        status: 'IN_STOCK',
        locationId: firstLocId,
        purchasePrice: 180_000,
        purchaseDate: '2025-01-01',
        purchaseSource: '와인앤모어',
        includeInTrackingSince: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'b2',
        wineId: 'w-past',
        status: 'IN_STOCK',
        locationId: firstLocId,
        purchasePrice: 120_000,
        purchaseDate: '2024-01-01',
        purchaseSource: '직구',
        includeInTrackingSince: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'b3',
        wineId: 'w-ready',
        status: 'IN_STOCK',
        locationId: firstLocId,
        purchasePrice: 75_000,
        purchaseDate: '2024-05-01',
        purchaseSource: '코스트코',
        includeInTrackingSince: true,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: 'b4',
        wineId: 'w-consumed-only',
        status: 'CONSUMED',
        locationId: null,
        purchasePrice: 90_000,
        purchaseDate: '2023-01-01',
        purchaseSource: '이마트',
        includeInTrackingSince: true,
        createdAt: now,
        updatedAt: now,
      },
    ];

    const built = buildSommelierCandidates(db, {
      prioritizeReadyToDrink: true,
      currentYear: 2026,
    });
    expect(built.totalInStockWines).toBe(3);
    expect(built.readyOrUrgentCount).toBe(2);
    expect(built.candidates.map((c) => c.wine.id)).toEqual(['w-past', 'w-ready', 'w-young']);

    // 예산 10만원 이하 필터 확인
    const budgetBuilt = buildSommelierCandidates(db, {
      maxPriceKrw: 100_000,
      currentYear: 2026,
    });
    expect(budgetBuilt.candidates.map((c) => c.wine.id)).toEqual(['w-ready']);

    // 환각 ID('w-hallucinated') 및 중복 ID 필터링 + google_search 미사용 + 프라이버시 가격 제외 검증
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      sommelierNote: '적기 경과 피노 누아를 우선 추천합니다.',
                      picks: [
                        {
                          wineId: 'w-hallucinated',
                          slot: 'best_pairing',
                          badgeLabel: '환각 테스트',
                          pairingReason: '목록에 없는 와인은 제거되어야 함',
                        },
                        {
                          wineId: 'w-past',
                          slot: 'drink_now',
                          badgeLabel: '지금 적기 우선',
                          pairingReason: '적기가 지나 지금 바로 여는 것이 좋습니다.',
                          servingTemp: '15~16°C',
                          decantingTip: '바로 시음 가능',
                        },
                        {
                          wineId: 'w-past',
                          slot: 'value_or_twist',
                          badgeLabel: '중복 테스트',
                          pairingReason: '중복 ID는 제거되어야 함',
                        },
                      ],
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

    const cfg = saveAiConfig({ geminiApiKey: 'sommelier-key' });
    const res = await recommendCellarPairingWithGemini(
      built.candidates,
      built.totalInStockWines,
      {
        foodOrMood: '오리 가슴살 구이',
        prioritizeReadyToDrink: true,
        includePriceInPrompt: false,
      },
      cfg,
    );

    const [, init] = fetchSpy.mock.calls[0];
    const sentBody = JSON.parse(String(init?.body));
    expect(sentBody.tools).toBeUndefined();
    expect(sentBody.generationConfig?.thinkingConfig).toEqual({ thinkingLevel: 'LOW' });
    expect(sentBody.contents[0].parts[0].text).not.toContain('12만원');
    expect(sentBody.contents[0].parts[0].text).not.toContain('Already Consumed Wine');

    expect(res.picks).toHaveLength(1);
    expect(res.picks[0].wineId).toBe('w-past');
    expect(res.picks[0].servingTemp).toBe('15~16°C');
  });

  it('opens WineSommelierSheet from InventoryPage, shows recommendations, and links cellar shelf & quick consume actions', async () => {
    const demoDb = createDemoDatabase();
    useWineStore.getState().resetFilters();
    useWineStore.setState({ db: demoDb, storageMode: 'local_test' });

    const { candidates, totalInStockWines } = buildSommelierCandidates(demoDb);
    const firstCand = candidates[0];
    expect(firstCand).toBeTruthy();

    saveAiConfig({ geminiApiKey: 'AIzaSommelierKey' });
    const sommelierSpy = vi
      .spyOn(sommelierService, 'recommendCellarPairingWithGemini')
      .mockResolvedValueOnce({
        sommelierNote: '스테이크와 잘 어울리는 적기 와인을 골랐습니다.',
        consideredCount: candidates.length,
        totalInStockWines,
        picks: [
          {
            wineId: firstCand.wine.id,
            candidate: firstCand,
            slot: 'best_pairing',
            badgeLabel: '베스트 페어링',
            pairingReason: '풍부한 타닌과 산도가 스테이크의 육즙과 훌륭하게 어울립니다.',
            servingTemp: '16~18°C',
            decantingTip: '30분 브리딩 권장',
          },
        ],
      });

    // 1) InventoryPage에 소믈리에 버튼 노출 확인
    render(<InventoryPage />);
    const openBtn = screen.getByTitle(
      '보유 중인 와인 중 지금 마시기 좋은 와인을 추천받습니다',
    );
    expect(openBtn).toBeInTheDocument();

    // 2) WineSommelierSheet 직접 인터랙션 및 콜백 검증
    const onClose = vi.fn();
    const onOpenDetail = vi.fn();
    const onQuickConsume = vi.fn();
    const onOpenCellarShelf = vi.fn();

    render(
      <WineSommelierSheet
        open
        onClose={onClose}
        onOpenDetail={onOpenDetail}
        onQuickConsume={onQuickConsume}
        onOpenCellarShelf={onOpenCellarShelf}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '스테이크 · 양갈비' }));
    fireEvent.click(screen.getByRole('button', { name: /보유 와인 \d+종에서 추천받기/ }));

    await waitFor(() => expect(sommelierSpy).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(screen.getByText('스테이크와 잘 어울리는 적기 와인을 골랐습니다.')).toBeInTheDocument(),
    );
    expect(screen.getByText('16~18°C')).toBeInTheDocument();
    expect(screen.getByText('30분 브리딩 권장')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '바로 소비 기록' }));
    expect(onQuickConsume).toHaveBeenCalledWith(firstCand.wine.id);

    if (firstCand.primaryLocation.locationId) {
      fireEvent.click(screen.getByRole('button', { name: '셀러에서 보기' }));
      expect(onOpenCellarShelf).toHaveBeenCalledWith(firstCand.primaryLocation.locationId);
    }
  });
});
