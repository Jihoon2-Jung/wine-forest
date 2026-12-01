import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { WINE_COLORS, type WineColor } from '@/types/schema';
import {
  DEFAULT_GEMINI_MODEL,
  hasGeminiConfigured,
  hasImageSearchConfigured,
  type AiRecommendationConfig,
} from './aiConfig';

export interface WineRecommendationRequest {
  name: string;
  vintage: string;
  color?: WineColor;
  country?: string;
  region?: string;
  subRegion?: string;
  producer?: string;
}

export interface WineAiRecommendation {
  drinkingWindowStart: number | null;
  drinkingWindowEnd: number | null;
  reason: string;
  country?: string;
  region?: string;
  subRegion?: string;
  color?: WineColor;
  producer?: string;
  sources: Array<{ title: string; uri: string }>;
}

export interface WineImageCandidate {
  id: string;
  imageUrl: string;
  thumbnailUrl?: string;
  title?: string;
  width?: number;
  height?: number;
  sourceDomain?: string;
  provider: 'google_cse' | 'serper';
}

export class ImageDownloadCorsError extends Error {
  constructor(message = '브라우저 보안 정책(CORS)으로 원본 이미지를 직접 가져올 수 없습니다.') {
    super(message);
    this.name = 'ImageDownloadCorsError';
  }
}

const BLOCKED_IMAGE_DOMAINS = [
  'shutterstock.com',
  'gettyimages.com',
  'alamy.com',
  'istockphoto.com',
  'dreamstime.com',
  '123rf.com',
  'vecteezy.com',
  'depositphotos.com',
];

const PREFERRED_WINE_DOMAINS = [
  'vivino.com',
  'wine-searcher.com',
  'totalwine.com',
  'klwines.com',
  'bbr.com',
  'millesima',
  'wine.com',
  'decantalo.com',
  'vinatis',
  'wine21.com',
];

const WINE_COLOR_SET = new Set<string>(WINE_COLORS);

function isValidHttpUrl(url: unknown): url is string {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Gemini 응답 텍스트(마크다운 코드 펜스 또는 부가 문구 포함 가능)에서 첫 번째 완전한 JSON 객체를 추출
 */
export function extractJsonObjectFromText(text: string): Record<string, unknown> | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenceMatch ? fenceMatch[1].trim() : trimmed;

  try {
    const parsed: unknown = JSON.parse(candidate);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through to balanced brace extraction
  }

  const startIdx = candidate.indexOf('{');
  if (startIdx < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIdx; i < candidate.length; i += 1) {
    const ch = candidate[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        try {
          const parsed: unknown = JSON.parse(candidate.slice(startIdx, i + 1));
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            return parsed as Record<string, unknown>;
          }
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

function parseValidYear(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1900 && value <= 2150) {
    return value;
  }
  if (typeof value === 'string' && /^\d{4}$/.test(value.trim())) {
    const n = Number(value.trim());
    return n >= 1900 && n <= 2150 ? n : null;
  }
  return null;
}

function parseCleanText(value: unknown, maxLen = 80): string | undefined {
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.toLowerCase() === 'null' || cleaned.toLowerCase() === 'none') {
    return undefined;
  }
  return cleaned.slice(0, maxLen);
}

function parseWineColor(value: unknown): WineColor | undefined {
  if (typeof value !== 'string') return undefined;
  const upper = value.trim().toUpperCase();
  if (WINE_COLOR_SET.has(upper)) return upper as WineColor;
  if (upper === 'RED' || upper === '레드') return 'R';
  if (upper === 'WHITE' || upper === '화이트') return 'W';
  if (upper === 'SPARKLING' || upper === 'CHAMPAGNE' || upper === '스파클링') return 'SP';
  if (upper === 'SWEET' || upper === 'FORTIFIED' || upper === '스위트') return 'SW';
  if (upper === 'ROSE' || upper === 'ROSÉ' || upper === '로제') return 'RO';
  return undefined;
}

function mapGeminiHttpError(status: number, bodyText: string, model: string): Error {
  if (status === 401 || status === 403) {
    return new Error('Gemini API 키가 유효하지 않거나 권한이 없습니다. 설정에서 키를 확인해 주세요.');
  }
  if (status === 404) {
    return new Error(
      `선택한 모델(${model})을 찾을 수 없습니다. 설정에서 다른 Gemini 모델(예: gemini-flash-latest)로 변경해 보세요.`,
    );
  }
  if (status === 429) {
    return new Error('Gemini API 호출 한도(429)에 도달했습니다. 잠시 후 다시 시도해 주세요.');
  }
  if (status === 400 && /api[_ ]?key/i.test(bodyText)) {
    return new Error('Gemini API 키 형식이 올바르지 않습니다. 설정에서 키를 다시 확인해 주세요.');
  }
  return new Error(`Gemini API 요청 실패 (HTTP ${status})`);
}

function buildGeminiPrompt(req: WineRecommendationRequest): string {
  const cleanVintage = req.vintage.trim().toUpperCase() || 'NV';
  const contextHints = [
    req.producer ? `생산자 힌트: ${req.producer}` : null,
    req.country ? `국가 힌트: ${req.country}` : null,
    req.region ? `지역 힌트: ${req.region}` : null,
    req.subRegion ? `세부지역 힌트: ${req.subRegion}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return [
    '당신은 전문 소믈리에입니다. Google 검색 결과를 근거로 아래 와인의 정확한 산지, 색상, 생산자, 그리고 Wine Spectator / Robert Parker / CellarTracker 합의 수준의 적정 음용 시기(drinking window)를 추천하세요.',
    `와인명: ${req.name.trim()}`,
    `빈티지: ${cleanVintage}`,
    contextHints ? `참고 정보: ${contextHints}` : null,
    '',
    '반드시 아래 JSON 객체 1개만 응답하세요 (설명 문장이나 마크다운 없이 JSON만 출력):',
    '{',
    '  "drinkingWindowStart": 2026,',
    '  "drinkingWindowEnd": 2036,',
    '  "reason": "한국어 1줄 근거 (50자 이내)",',
    '  "color": "R | W | SP | SW | RO 중 하나 (레드=R, 화이트=W, 스파클링/샴페인=SP, 스위트/주정강화=SW, 로제=RO)",',
    '  "country": "한국어 국가명 (예: 프랑스, 이탈리아, 미국, 독일, 스페인, 호주, 칠레)",',
    '  "region": "한국어 대분류 지역명 (예: 부르고뉴, 보르도, 상파뉴, 론, 루아르, 알자스, 토스카나, 피에몬테, 나파, 소노마, 모젤, 리오하; VDF 등 국가급은 국가명과 동일)",',
    '  "subRegion": "한국어 세부지역/마을/밭 (예: 에세죠, 본 로마네, 샹볼 뮈지니, 쥬브레 샹베르탱, 볼네, 뫼르소, 샤블리, 뽀이약, 마고, 생줄리앙, 생테스테프, 볼게리, 바롤로, 오크빌; 해당 없으면 빈 문자열)",',
    '  "producer": "생산자명 (확실하지 않으면 빈 문자열)"',
    '}',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function withTimeoutSignal(externalSignal?: AbortSignal, timeoutMs = 15_000): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('요청 시간이 초과되었습니다.')), timeoutMs);
  const onAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason);
    } else {
      externalSignal.addEventListener('abort', onAbort, { once: true });
    }
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      externalSignal?.removeEventListener('abort', onAbort);
    },
  };
}

/**
 * Google Gemini API (기본 gemini-3.8-flash + Google Search Grounding)로
 * 시음 적기 및 국가·지역·세부지역·색상·생산자 추천
 */
export async function recommendWineWithGemini(
  req: WineRecommendationRequest,
  config: AiRecommendationConfig,
  options?: { signal?: AbortSignal },
): Promise<WineAiRecommendation> {
  if (!hasGeminiConfigured(config)) {
    throw new Error('Gemini API 키가 설정되어 있지 않습니다.');
  }
  if (!req.name.trim()) {
    throw new Error('와인명을 먼저 입력해 주세요.');
  }

  const model = config.geminiModel.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const payload = {
    contents: [
      {
        parts: [{ text: buildGeminiPrompt(req) }],
      },
    ],
    // 공식 REST 제약: Google Search Grounding 사용 시 responseMimeType: "application/json" 동시 지정 불가
    tools: [{ google_search: {} }],
    generationConfig: {
      temperature: 0.2,
    },
  };

  const { signal, cleanup } = withTimeoutSignal(options?.signal, 18_000);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': config.geminiApiKey.trim(),
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw mapGeminiHttpError(res.status, errText, model);
    }

    const data = (await res.json()) as {
      candidates?: Array<{
        content?: { parts?: Array<{ text?: string }> };
        groundingMetadata?: {
          groundingChunks?: Array<{ web?: { title?: string; uri?: string } }>;
        };
      }>;
    };

    const candidate = data.candidates?.[0];
    const rawText = (candidate?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('\n')
      .trim();

    const parsed = extractJsonObjectFromText(rawText);
    if (!parsed) {
      throw new Error('AI 추천 응답 형식을 해석하지 못했습니다. 다시 시도해 주세요.');
    }

    let start = parseValidYear(parsed.drinkingWindowStart);
    let end = parseValidYear(parsed.drinkingWindowEnd);
    if (start !== null && end !== null && start > end) {
      start = null;
      end = null;
    }

    const sources: Array<{ title: string; uri: string }> = [];
    const seenUris = new Set<string>();
    for (const chunk of candidate?.groundingMetadata?.groundingChunks ?? []) {
      const uri = chunk.web?.uri;
      if (isValidHttpUrl(uri) && !seenUris.has(uri)) {
        seenUris.add(uri);
        sources.push({
          title: chunk.web?.title?.trim() || extractDomain(uri) || '참고 출처',
          uri,
        });
        if (sources.length >= 3) break;
      }
    }

    const color = parseWineColor(parsed.color);
    const country = parseCleanText(parsed.country, 40);
    const region = parseCleanText(parsed.region, 40);
    const subRegion = parseCleanText(parsed.subRegion, 50);
    const producer = parseCleanText(parsed.producer, 80);
    const reason =
      parseCleanText(parsed.reason, 120) ??
      (start && end ? `Google 검색 기반 추천 (${start}~${end})` : 'Google 검색 기반 와인 정보 추천');

    return {
      drinkingWindowStart: start,
      drinkingWindowEnd: end,
      reason,
      country,
      region,
      subRegion: subRegion && subRegion !== region && subRegion !== country ? subRegion : undefined,
      color,
      producer,
      sources,
    };
  } finally {
    cleanup();
  }
}

export function buildWineImageSearchQuery(req: Pick<WineRecommendationRequest, 'name' | 'vintage' | 'color'>): string {
  const parts = [req.name.trim()];
  const v = req.vintage.trim().toUpperCase();
  if (/^\d{4}$/.test(v)) {
    parts.push(v);
  }
  if (req.color === 'SP') {
    parts.push('champagne bottle');
  } else {
    parts.push('wine bottle');
  }
  return parts.join(' ').trim();
}

/**
 * 와인 보틀 사진 후보 정렬·필터링 (세로형 보틀 비율·고해상도·신뢰 도메인 우선, 워터마크·초저해상도 제외)
 */
export function rankWineImageCandidates(rawList: WineImageCandidate[], limit = 6): WineImageCandidate[] {
  const seen = new Set<string>();
  const scored: Array<{ item: WineImageCandidate; score: number }> = [];

  for (const item of rawList) {
    if (!isValidHttpUrl(item.imageUrl)) continue;
    if (/\.svg(\?|$)/i.test(item.imageUrl)) continue;
    if (seen.has(item.imageUrl)) continue;
    seen.add(item.imageUrl);

    const domain = item.sourceDomain || extractDomain(item.imageUrl);
    if (BLOCKED_IMAGE_DOMAINS.some((b) => domain.endsWith(b))) continue;

    const w = item.width ?? 0;
    const h = item.height ?? 0;
    if (w > 0 && h > 0 && Math.max(w, h) < 150) continue;

    let score = 0;
    if (w > 0 && h > 0) {
      const ratio = h / w;
      if (ratio >= 1.15 && ratio <= 4.5) score += 35;
      else if (ratio >= 0.85 && ratio < 1.15) score += 15;
      else if (ratio < 0.7) score -= 25;

      if (Math.max(w, h) >= 350) score += 15;
    }

    if (PREFERRED_WINE_DOMAINS.some((d) => domain.includes(d))) {
      score += 12;
    }
    if (/bottle|label|wine/i.test(`${item.title ?? ''} ${item.imageUrl}`)) {
      score += 5;
    }

    scored.push({
      item: { ...item, sourceDomain: domain },
      score,
    });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.item);
}

/**
 * Google Custom Search JSON API 또는 Serper.dev Google Images API로 보틀 후보 이미지 검색
 * - 네이티브(Android/iOS)에서는 CapacitorHttp 사용(CORS 제약 없음), 웹에서는 fetch 사용
 */
export async function searchWineLabelImages(
  req: Pick<WineRecommendationRequest, 'name' | 'vintage' | 'color'>,
  config: AiRecommendationConfig,
  options?: { signal?: AbortSignal; limit?: number },
): Promise<WineImageCandidate[]> {
  if (!hasImageSearchConfigured(config)) {
    return [];
  }
  const query = buildWineImageSearchQuery(req);
  if (!query) return [];
  const limit = options?.limit ?? 6;
  const native = Capacitor.isNativePlatform();

  if (config.imageSearchProvider === 'google_cse') {
    const params = new URLSearchParams({
      q: query,
      searchType: 'image',
      num: '8',
      imgType: 'photo',
      safe: 'active',
      key: config.googleCseApiKey.trim(),
      cx: config.googleCseCx.trim(),
    });
    const url = `https://www.googleapis.com/customsearch/v1?${params.toString()}`;

    let status = 0;
    let data: {
      items?: Array<{
        link?: string;
        title?: string;
        image?: { thumbnailLink?: string; width?: number; height?: number };
      }>;
      error?: { message?: string };
    } = {};

    if (native) {
      const res = await CapacitorHttp.get({ url, connectTimeout: 10_000, readTimeout: 12_000 });
      status = res.status;
      data = typeof res.data === 'string' ? JSON.parse(res.data) : (res.data ?? {});
    } else {
      const { signal, cleanup } = withTimeoutSignal(options?.signal, 12_000);
      try {
        const res = await fetch(url, { signal });
        status = res.status;
        data = await res.json().catch(() => ({}));
      } finally {
        cleanup();
      }
    }

    if (status < 200 || status >= 300) {
      if (status === 400 || status === 401 || status === 403) {
        throw new Error(
          `Google Custom Search 인증 오류(${status}): API 키 또는 검색엔진 ID(CX)를 확인해 주세요.`,
        );
      }
      if (status === 429) {
        throw new Error('Google Custom Search 일일 무료 한도(100회)를 초과했습니다.');
      }
      throw new Error(data.error?.message || `Google 이미지 검색 실패 (HTTP ${status})`);
    }

    const mapped: WineImageCandidate[] = (data.items ?? [])
      .filter((item) => isValidHttpUrl(item.link))
      .map((item, idx) => ({
        id: `cse_${idx}_${item.link}`,
        imageUrl: item.link!,
        thumbnailUrl: isValidHttpUrl(item.image?.thumbnailLink) ? item.image?.thumbnailLink : undefined,
        title: item.title,
        width: item.image?.width,
        height: item.image?.height,
        sourceDomain: extractDomain(item.link!),
        provider: 'google_cse',
      }));

    return rankWineImageCandidates(mapped, limit);
  }

  if (config.imageSearchProvider === 'serper') {
    const url = 'https://google.serper.dev/images';
    const headers = {
      'Content-Type': 'application/json',
      'X-API-KEY': config.serperApiKey.trim(),
    };
    const bodyObj = { q: query, num: 10 };

    let status = 0;
    let data: {
      images?: Array<{
        imageUrl?: string;
        thumbnailUrl?: string;
        title?: string;
        imageWidth?: number;
        imageHeight?: number;
        domain?: string;
      }>;
      message?: string;
    } = {};

    if (native) {
      const res = await CapacitorHttp.post({
        url,
        headers,
        data: bodyObj,
        connectTimeout: 10_000,
        readTimeout: 12_000,
      });
      status = res.status;
      data = typeof res.data === 'string' ? JSON.parse(res.data) : (res.data ?? {});
    } else {
      const { signal, cleanup } = withTimeoutSignal(options?.signal, 12_000);
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(bodyObj),
          signal,
        });
        status = res.status;
        data = await res.json().catch(() => ({}));
      } finally {
        cleanup();
      }
    }

    if (status < 200 || status >= 300) {
      if (status === 401 || status === 403) {
        throw new Error('Serper.dev API 키가 유효하지 않습니다. 설정에서 키를 확인해 주세요.');
      }
      if (status === 429) {
        throw new Error('Serper.dev API 호출 한도에 도달했습니다.');
      }
      throw new Error(data.message || `Serper 이미지 검색 실패 (HTTP ${status})`);
    }

    const mapped: WineImageCandidate[] = (data.images ?? [])
      .filter((item) => isValidHttpUrl(item.imageUrl))
      .map((item, idx) => ({
        id: `serper_${idx}_${item.imageUrl}`,
        imageUrl: item.imageUrl!,
        thumbnailUrl: isValidHttpUrl(item.thumbnailUrl) ? item.thumbnailUrl : undefined,
        title: item.title,
        width: item.imageWidth,
        height: item.imageHeight,
        sourceDomain: item.domain || extractDomain(item.imageUrl!),
        provider: 'serper',
      }));

    return rankWineImageCandidates(mapped, limit);
  }

  return [];
}

function getHeaderCaseInsensitive(headers: Record<string, string> | undefined, name: string): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return '';
}

function base64ToBlob(base64Raw: string, mimeType: string): Blob {
  const cleaned = base64Raw.includes(',') ? base64Raw.split(',')[1] : base64Raw;
  const binary = atob(cleaned.replace(/\s/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'image/jpeg' });
}

/**
 * 선택한 후보 이미지를 Blob으로 다운로드
 * - 모바일(Capacitor): CapacitorHttp.get(responseType: 'blob')로 CORS 없이 원본/썸네일 순차 다운로드
 * - 웹 브라우저: fetch(mode: 'cors') 순차 시도 후 모두 CORS 차단 시 ImageDownloadCorsError 발생
 */
export async function downloadCandidateImageBlob(
  candidate: Pick<WineImageCandidate, 'imageUrl' | 'thumbnailUrl'>,
  options?: { signal?: AbortSignal },
): Promise<Blob> {
  const urls = [candidate.imageUrl, candidate.thumbnailUrl].filter((u): u is string =>
    isValidHttpUrl(u),
  );
  if (urls.length === 0) {
    throw new Error('유효한 이미지 URL이 없습니다.');
  }

  const native = Capacitor.isNativePlatform();
  let sawCorsOrNetworkError = false;

  for (const url of urls) {
    try {
      if (native) {
        const res = await CapacitorHttp.get({
          url,
          responseType: 'blob',
          connectTimeout: 10_000,
          readTimeout: 12_000,
        });
        if (res.status < 200 || res.status >= 300) continue;
        const contentType = getHeaderCaseInsensitive(res.headers, 'content-type')
          .split(';')[0]
          .trim()
          .toLowerCase();
        if (contentType && !contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
          continue;
        }
        let blob: Blob | null = null;
        if (res.data instanceof Blob) {
          blob = res.data;
        } else if (typeof res.data === 'string' && res.data.length > 0) {
          blob = base64ToBlob(res.data, contentType.startsWith('image/') ? contentType : 'image/jpeg');
        }
        if (blob && blob.size >= 512) {
          return blob;
        }
      } else {
        const { signal, cleanup } = withTimeoutSignal(options?.signal, 10_000);
        try {
          const res = await fetch(url, { mode: 'cors', signal });
          if (!res.ok) continue;
          const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
          if (contentType && !contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
            continue;
          }
          const blob = await res.blob();
          if (blob.size >= 512) {
            return blob;
          }
        } finally {
          cleanup();
        }
      }
    } catch (err) {
      if (options?.signal?.aborted) throw err;
      sawCorsOrNetworkError = true;
    }
  }

  if (!native && sawCorsOrNetworkError) {
    throw new ImageDownloadCorsError();
  }
  throw new Error('선택한 이미지를 불러오지 못했습니다. 다른 후보를 고르거나 직접 사진을 선택해 주세요.');
}

export interface AiConnectionTestResult {
  gemini?: { ok: boolean; message: string };
  imageSearch?: { ok: boolean; message: string };
}

/**
 * 설정 화면 [연결 테스트]용 경량 API 검증
 */
export async function testAiConfigConnection(
  config: AiRecommendationConfig,
): Promise<AiConnectionTestResult> {
  const result: AiConnectionTestResult = {};

  if (hasGeminiConfigured(config)) {
    const model = config.geminiModel.trim() || DEFAULT_GEMINI_MODEL;
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const { signal, cleanup } = withTimeoutSignal(undefined, 12_000);
    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': config.geminiApiKey.trim(),
        },
        body: JSON.stringify({
          contents: [{ parts: [{ text: 'Reply with OK' }] }],
          generationConfig: { maxOutputTokens: 8, temperature: 0 },
        }),
        signal,
      });
      if (res.ok) {
        result.gemini = { ok: true, message: `Gemini 연결 성공 (${model})` };
      } else {
        const txt = await res.text().catch(() => '');
        result.gemini = { ok: false, message: mapGeminiHttpError(res.status, txt, model).message };
      }
    } catch (err) {
      result.gemini = {
        ok: false,
        message: err instanceof Error ? err.message : 'Gemini 연결에 실패했습니다.',
      };
    } finally {
      cleanup();
    }
  }

  if (hasImageSearchConfigured(config)) {
    try {
      const items = await searchWineLabelImages(
        { name: 'Dom Perignon', vintage: '2013', color: 'SP' },
        config,
        { limit: 1 },
      );
      const label = config.imageSearchProvider === 'google_cse' ? 'Google Custom Search' : 'Serper.dev';
      result.imageSearch =
        items.length > 0
          ? { ok: true, message: `${label} 연결 성공 (이미지 후보 확인됨)` }
          : { ok: true, message: `${label} 연결됨 (검색 결과 0건)` };
    } catch (err) {
      result.imageSearch = {
        ok: false,
        message: err instanceof Error ? err.message : '이미지 검색 API 연결에 실패했습니다.',
      };
    }
  }

  return result;
}
