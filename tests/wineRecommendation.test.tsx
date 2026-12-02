import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockCap = vi.hoisted(() => ({
  isNative: false,
  httpGet: vi.fn(),
  httpPost: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => mockCap.isNative,
    getPlatform: () => (mockCap.isNative ? 'android' : 'web'),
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
  hasGeminiConfigured,
  hasImageSearchConfigured,
  loadAiConfig,
  saveAiConfig,
} from '@/services/ai/aiConfig';
import {
  downloadCandidateImageBlob,
  extractJsonObjectFromText,
  ImageDownloadCorsError,
  rankWineImageCandidates,
  recommendWineWithGemini,
  searchWineLabelImages,
  testAiConfigConnection,
} from '@/services/ai/wineRecommendationService';
import * as recommendationService from '@/services/ai/wineRecommendationService';
import * as imageProcessor from '@/services/media/imageProcessor';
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
import { SettingsPage } from '@/pages/SettingsPage';

describe('Serverless BYOK AI Wine Recommendation (Gemini 3.8 Flash + Serper.dev)', () => {
  beforeEach(() => {
    clearAiConfig();
    mockCap.isNative = false;
    mockCap.httpGet.mockReset();
    mockCap.httpPost.mockReset();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    clearAiConfig();
  });

  it('defaults Gemini model to gemini-3.8-flash, persists Serper.dev key, ignores legacy keys, and clears on local reset', async () => {
    const initial = loadAiConfig();
    expect(initial.geminiModel).toBe(DEFAULT_GEMINI_MODEL);
    expect(initial.geminiModel).toBe('gemini-3.8-flash');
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
    expect(afterReset.geminiModel).toBe('gemini-3.8-flash');
  });

  it('calls gemini-3.8-flash with Google Search grounding without responseMimeType and parses fenced JSON safely', async () => {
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
    expect(String(calledUrl)).toContain('/models/gemini-3.8-flash:generateContent');
    expect((init?.headers as Record<string, string>)['x-goog-api-key']).toBe('demo-key');
    const sentBody = JSON.parse(String(init?.body));
    expect(sentBody.tools).toEqual([{ google_search: {} }]);
    expect(sentBody.generationConfig?.responseMimeType).toBeUndefined();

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

  it('renders AiRecommendationSettingsCard with gemini-3.8-flash default, Serper.dev key input, and connection test', async () => {
    vi.spyOn(recommendationService, 'testAiConfigConnection').mockResolvedValueOnce({
      gemini: { ok: true, message: 'Gemini 연결 성공 (gemini-3.8-flash)' },
      imageSearch: { ok: true, message: 'Serper.dev 연결 성공 (이미지 후보 확인됨)' },
    });

    render(<AiRecommendationSettingsCard defaultOpen />);

    const modelSelect = screen.getByLabelText('Gemini 모델 선택') as HTMLSelectElement;
    expect(modelSelect.value).toBe('gemini-3.8-flash');

    fireEvent.change(screen.getByLabelText('Gemini API 키'), {
      target: { value: 'AIzaTestGemini' },
    });
    fireEvent.change(screen.getByLabelText('Serper.dev API 키 (Google 이미지 검색 · 2,500회 무료)'), {
      target: { value: 'serper-demo-key' },
    });

    fireEvent.click(screen.getByText('설정 저장'));
    const saved = loadAiConfig();
    expect(saved.geminiApiKey).toBe('AIzaTestGemini');
    expect(saved.serperApiKey).toBe('serper-demo-key');

    fireEvent.click(screen.getByText('연결 테스트'));
    await waitFor(() =>
      expect(screen.getByText('Gemini 연결 성공 (gemini-3.8-flash)')).toBeInTheDocument(),
    );
    expect(
      screen.getByText('Serper.dev 연결 성공 (이미지 후보 확인됨)'),
    ).toBeInTheDocument();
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
      fireEvent.click(screen.getByText('AI 사진 · 적기 · 산지 추천'));

      await waitFor(() =>
        expect(screen.getByText(/AI 시음 적기:/)).toBeInTheDocument(),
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

  it('places 누적 지출 기준일 directly above 로컬 캐시 초기화, collapsed by default with title only, and expands on click', async () => {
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

      // 섹션 순서 검증: AI 추천 설정 -> 누적 지출 기준일 -> 로컬 캐시 초기화
      const headings = Array.from(container.querySelectorAll('section h3')).map(
        (el) => el.textContent?.trim() ?? '',
      );
      const aiIdx = headings.findIndex((t) => t.includes('AI 와인 추천 설정'));
      const trackingIdx = headings.findIndex((t) => t.includes('누적 지출 기준일'));
      const resetIdx = headings.findIndex((t) => t.includes('로컬 캐시 초기화'));
      expect(aiIdx).toBeGreaterThan(-1);
      expect(trackingIdx).toBe(aiIdx + 1);
      expect(resetIdx).toBe(trackingIdx + 1);

      // 기본 접힘 상태: 제목 버튼만 노출되고 날짜 입력칸·저장 버튼 숨김
      const toggleBtn = screen.getByRole('button', { name: /누적 지출 기준일/ });
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'false');
      expect(screen.queryByLabelText('누적 지출 기준일')).not.toBeInTheDocument();
      expect(screen.queryByText('기준일 저장')).not.toBeInTheDocument();

      // 클릭하여 펼치면 입력칸과 저장 버튼 표시
      fireEvent.click(toggleBtn);
      expect(toggleBtn).toHaveAttribute('aria-expanded', 'true');
      expect(screen.getByLabelText('누적 지출 기준일')).toBeInTheDocument();
      expect(screen.getByText('기준일 저장')).toBeInTheDocument();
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
      data: { name: 'models/gemini-3.8-flash' },
    });
    mockCap.httpPost.mockResolvedValueOnce({
      status: 200,
      headers: { 'content-type': 'application/json' },
      data: { candidates: [{ content: { parts: [{ text: 'OK' }] } }] },
    });

    const cfg = saveAiConfig({ geminiApiKey: 'native-gemini-key' });
    const testRes = await testAiConfigConnection(cfg);
    expect(testRes.gemini).toEqual({ ok: true, message: 'Gemini 연결 성공 (gemini-3.8-flash)' });
    expect(fetchSpy).not.toHaveBeenCalled();

    expect(mockCap.httpGet).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash',
        connectTimeout: 8000,
        readTimeout: 10000,
      }),
    );
    expect(mockCap.httpPost).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent',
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
        new Response(JSON.stringify({ name: 'models/gemini-3.8-flash' }), { status: 200 }),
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
        new Response(JSON.stringify({ name: 'models/gemini-3.8-flash' }), { status: 200 }),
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
    expect(retryRes.gemini).toEqual({ ok: true, message: 'Gemini 연결 성공 (gemini-3.8-flash)' });
  });
});
