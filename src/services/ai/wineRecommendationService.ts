import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { WINE_COLORS, type WineColor } from '@/types/schema';
import { normalizeGrapeList, parseGrapesTextInput } from '@/services/domain/grapeDictionary';
import { compressImageFile } from '@/services/media/imageProcessor';
import {
  DEFAULT_GEMINI_MODEL,
  hasGeminiConfigured,
  hasImageSearchConfigured,
  isPremiumGeminiModel,
  type AiRecommendationConfig,
  type CachedGeminiModelOption,
} from './aiConfig';

export interface WineRecommendationRequest {
  name: string;
  vintage: string;
  color?: WineColor;
  country?: string;
  region?: string;
  subRegion?: string;
  producer?: string;
  grapes?: string[];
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
  grapes?: string[];
  sources: Array<{ title: string; uri: string }>;
}

export interface WineLabelOcrResult extends WineAiRecommendation {
  name: string;
  vintage?: string;
  bottleSizeMl?: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface WineImageCandidate {
  id: string;
  imageUrl: string;
  thumbnailUrl?: string;
  title?: string;
  width?: number;
  height?: number;
  sourceDomain?: string;
  provider: 'serper';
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

export function parseCleanText(value: unknown, maxLen = 80): string | undefined {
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

function parseGrapesField(value: unknown): string[] | undefined {
  if (Array.isArray(value)) {
    const rawItems = value
      .filter((item): item is string => typeof item === 'string')
      .map((s) => s.trim())
      .filter((s) => Boolean(s) && s.toLowerCase() !== 'null' && s.toLowerCase() !== 'none');
    return normalizeGrapeList(rawItems);
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed || trimmed.toLowerCase() === 'null' || trimmed.toLowerCase() === 'none') {
      return undefined;
    }
    return normalizeGrapeList(parseGrapesTextInput(trimmed));
  }
  return undefined;
}

function extractGoogleErrorMessage(bodyText: string): string | null {
  if (!bodyText) return null;
  try {
    const parsed = JSON.parse(bodyText) as { error?: { message?: unknown }; message?: unknown };
    const raw =
      typeof parsed?.error?.message === 'string'
        ? parsed.error.message
        : typeof parsed?.message === 'string'
          ? parsed.message
          : null;
    if (!raw) return null;
    const oneLine = raw.replace(/\s+/g, ' ').trim();
    return oneLine ? oneLine.slice(0, 140) : null;
  } catch {
    return null;
  }
}

export function mapGeminiHttpError(status: number, bodyText: string, model: string): Error {
  const detail = extractGoogleErrorMessage(bodyText);
  const suffix = detail ? ` (${detail})` : '';

  if (status === 401 || status === 403) {
    return new Error(
      `Gemini API 키가 유효하지 않거나 권한이 없습니다. 설정에서 키를 확인해 주세요.${suffix}`,
    );
  }
  if (status === 404) {
    return new Error(
      `선택한 모델(${model})을 찾을 수 없습니다. 설정에서 다른 Gemini 모델(예: gemini-helium 또는 gemini-flash-latest)로 변경해 보세요.${suffix}`,
    );
  }
  if (status === 429) {
    return new Error(
      `Gemini API 호출 한도(429)에 도달했습니다. 잠시 후 다시 시도하거나 할당량을 확인해 주세요.${suffix}`,
    );
  }
  if (status === 400 && /api[_ ]?key/i.test(bodyText)) {
    return new Error(
      `Gemini API 키 형식이 올바르지 않습니다. 설정에서 키를 다시 확인해 주세요.${suffix}`,
    );
  }
  return new Error(`Gemini API 요청 실패 (HTTP ${status})${suffix}`);
}

export function buildGeminiGenerationConfig(
  model: string,
  options?: {
    temperature?: number;
    includeThinkingOverride?: boolean;
    thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  },
): Record<string, unknown> {
  const cfg: Record<string, unknown> = {};
  if (options?.temperature !== undefined) {
    cfg.temperature = options.temperature;
  }
  if (options?.includeThinkingOverride !== false) {
    if (/^gemini-(helium|4-|3)/i.test(model)) {
      cfg.thinkingConfig = { thinkingLevel: options?.thinkingLevel ?? 'LOW' };
    } else if (/^gemini-2\.5/i.test(model)) {
      cfg.thinkingConfig = { thinkingBudget: 0 };
    }
  }
  return cfg;
}

export interface GeminiHttpResponse {
  status: number;
  data: unknown;
  rawText: string;
}

function normalizeNetworkError(err: unknown): Error {
  if (err instanceof Error) {
    if (/timeout|timed out|SocketTimeoutException|NSURLErrorTimedOut/i.test(err.message)) {
      return new Error('요청 시간이 초과되었습니다. 네트워크 상태를 확인해 주세요.');
    }
    return err;
  }
  return new Error('네트워크 요청에 실패했습니다.');
}

function buildNativeTimeoutOptions(
  connectTimeoutMs: number,
  readTimeoutMs: number,
): { connectTimeout?: number; readTimeout: number } {
  // Capacitor 8 iOS HttpRequestHandler.swift는 (connectTimeout ?? readTimeout)을 단일 URLRequest 타임아웃으로
  // 사용하므로 iOS에서 connectTimeout을 넘기면 readTimeout(예: 25초)이 8초로 절단됨 → iOS는 readTimeout만 전달
  if (Capacitor.getPlatform() === 'ios') {
    return { readTimeout: Math.max(connectTimeoutMs, readTimeoutMs) };
  }
  return {
    connectTimeout: connectTimeoutMs,
    readTimeout: readTimeoutMs,
  };
}

export async function requestGeminiJson(params: {
  method: 'GET' | 'POST';
  url: string;
  apiKey: string;
  body?: Record<string, unknown>;
  connectTimeoutMs: number;
  readTimeoutMs: number;
  signal?: AbortSignal;
}): Promise<GeminiHttpResponse> {
  const native = Capacitor.isNativePlatform();
  const headers: Record<string, string> = {
    'x-goog-api-key': params.apiKey.trim(),
  };
  if (params.method === 'POST') {
    headers['Content-Type'] = 'application/json';
  }

  if (native) {
    const timeouts = buildNativeTimeoutOptions(params.connectTimeoutMs, params.readTimeoutMs);
    try {
      const res =
        params.method === 'GET'
          ? await CapacitorHttp.get({
              url: params.url,
              headers,
              ...timeouts,
            })
          : await CapacitorHttp.post({
              url: params.url,
              headers,
              data: params.body ?? {},
              ...timeouts,
            });

      if (params.signal?.aborted) {
        throw params.signal.reason instanceof Error
          ? params.signal.reason
          : new Error('요청이 취소되었습니다.');
      }

      let data: unknown = res.data;
      let rawText = '';
      if (typeof res.data === 'string') {
        rawText = res.data;
        try {
          data = JSON.parse(res.data);
        } catch {
          data = res.data;
        }
      } else if (res.data !== undefined && res.data !== null) {
        rawText = JSON.stringify(res.data);
      }
      return { status: res.status, data, rawText };
    } catch (err) {
      throw normalizeNetworkError(err);
    }
  }

  const { signal, cleanup } = withTimeoutSignal(params.signal, params.readTimeoutMs);
  try {
    const res = await fetch(params.url, {
      method: params.method,
      headers,
      body: params.method === 'POST' ? JSON.stringify(params.body ?? {}) : undefined,
      signal,
    });
    const rawText = await res.text().catch(() => '');
    let data: unknown = null;
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = rawText;
      }
    }
    return { status: res.status, data, rawText };
  } catch (err) {
    throw normalizeNetworkError(err);
  } finally {
    cleanup();
  }
}

function buildGeminiPrompt(req: WineRecommendationRequest): string {
  const cleanVintage = req.vintage.trim().toUpperCase() || 'NV';
  const contextHints = [
    req.producer ? `생산자 힌트: ${req.producer}` : null,
    req.country ? `국가 힌트: ${req.country}` : null,
    req.region ? `지역 힌트: ${req.region}` : null,
    req.subRegion ? `세부지역 힌트: ${req.subRegion}` : null,
    req.grapes && req.grapes.length > 0 ? `품종 힌트: ${req.grapes.join(', ')}` : null,
  ]
    .filter(Boolean)
    .join(', ');

  return [
    '당신은 전문 소믈리에입니다. Google 검색 결과를 근거로 아래 와인의 정확한 산지, 색상, 생산자, 포도 품종, 그리고 Wine Spectator / Robert Parker / CellarTracker 합의 수준의 적정 음용 시기(drinking window)를 추천하세요.',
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
    '  "producer": "생산자명 (확실하지 않으면 빈 문자열)",',
    '  "grapes": ["한국어 표준 품종명 배열 (주품종을 반드시 첫 번째에 배치, 단일 품종이면 1개, 블렌드이면 비중순 최대 5개; 예: [\\"카베르네 소비뇽\\", \\"메를로\\", \\"프티 베르도\\"], [\\"피노 누아\\"], [\\"샤르도네\\"], [\\"네비올로\\"], [\\"산지오베제\\"], [\\"시라\\"], [\\"소비뇽 블랑\\"], [\\"리슬링\\"]; 불확실하면 빈 배열)"]',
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
 * Google Gemini API (기본 gemini-helium + Google Search Grounding)로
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
  const genConfig = buildGeminiGenerationConfig(model, { temperature: 0.2 });
  const buildPayload = (includeThinkingOverride: boolean): Record<string, unknown> => ({
    contents: [
      {
        parts: [{ text: buildGeminiPrompt(req) }],
      },
    ],
    // 공식 REST 제약: Google Search Grounding 사용 시 responseMimeType: "application/json" 동시 지정 불가
    tools: [{ google_search: {} }],
    generationConfig: buildGeminiGenerationConfig(model, {
      temperature: 0.2,
      includeThinkingOverride,
    }),
  });

  let httpRes = await requestGeminiJson({
    method: 'POST',
    url: endpoint,
    apiKey: config.geminiApiKey,
    body: buildPayload(true),
    connectTimeoutMs: 8_000,
    readTimeoutMs: 25_000,
    signal: options?.signal,
  });

  // 일부 모델에서 thinkingConfig 미지원 400 반환 시 thinkingConfig 제거 후 1회 재시도
  if (
    httpRes.status === 400 &&
    'thinkingConfig' in genConfig &&
    /thinking/i.test(httpRes.rawText)
  ) {
    httpRes = await requestGeminiJson({
      method: 'POST',
      url: endpoint,
      apiKey: config.geminiApiKey,
      body: buildPayload(false),
      connectTimeoutMs: 8_000,
      readTimeoutMs: 25_000,
      signal: options?.signal,
    });
  }

  if (httpRes.status < 200 || httpRes.status >= 300) {
    throw mapGeminiHttpError(httpRes.status, httpRes.rawText, model);
  }

  const data = (httpRes.data ?? {}) as {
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
  const grapes = parseGrapesField(parsed.grapes);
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
    grapes,
    sources,
  };
}

const EXCLUDED_MODEL_SUBSTRING_RE =
  /(embedding|tts|image|nano-banana|live|transcribe|robotics|decision|omni|computer-use|deep-research|antigravity|aqa|vision|learnlm|-exp\b|experimental|-\d{3}$)/i;
const DEPRECATED_MODEL_ID_RE =
  /^(gemini-(1\.0|1\.5|2\.0|2\.5)\b|gemini-4-argon\b|gemini-pro$)/i;

const MODEL_PRIORITY_ORDER: readonly string[] = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-flash-latest',
  'gemini-4-neon',
  'gemini-3.1-pro-preview',
  'gemini-4-carbon',
];

interface RawGeminiModelEntry {
  name?: unknown;
  baseModelId?: unknown;
  displayName?: unknown;
  description?: unknown;
  supportedGenerationMethods?: unknown;
}

/**
 * Gemini API /v1beta/models 응답에서 와인 추천·Vision OCR에 바로 사용 가능한
 * 최신 멀티모달 텍스트 생성 모델만 선별하고 우선순위 순으로 정렬한다.
 */
export function filterAndSortGeminiModels(rawModels: RawGeminiModelEntry[]): CachedGeminiModelOption[] {
  const seen = new Set<string>();
  const collected: CachedGeminiModelOption[] = [];

  for (const entry of rawModels) {
    const rawName = typeof entry.name === 'string' ? entry.name.trim() : '';
    const id = rawName.replace(/^models\//i, '').trim();
    if (!id || !/^gemini-/i.test(id)) continue;

    const methods = Array.isArray(entry.supportedGenerationMethods)
      ? entry.supportedGenerationMethods.filter((m): m is string => typeof m === 'string')
      : [];
    if (!methods.includes('generateContent')) continue;
    if (EXCLUDED_MODEL_SUBSTRING_RE.test(id)) continue;
    if (DEPRECATED_MODEL_ID_RE.test(id)) continue;

    const dedupeKey = id.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const displayName =
      typeof entry.displayName === 'string' && entry.displayName.trim()
        ? entry.displayName.trim()
        : id;
    const description =
      typeof entry.description === 'string' && entry.description.trim()
        ? entry.description.trim().slice(0, 140)
        : undefined;

    collected.push({
      id,
      displayName,
      description,
      tier: isPremiumGeminiModel(id) ? 'premium' : 'standard',
    });
  }

  return collected.sort((a, b) => {
    if (a.tier !== b.tier) return a.tier === 'standard' ? -1 : 1;
    const idxA = MODEL_PRIORITY_ORDER.indexOf(a.id.toLowerCase());
    const idxB = MODEL_PRIORITY_ORDER.indexOf(b.id.toLowerCase());
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return b.id.localeCompare(a.id, 'en', { numeric: true });
  });
}

/**
 * GET /v1beta/models 로 현재 API 키에서 사용 가능한 최신 Gemini 모델 목록을 실시간 조회한다 (토큰 소모 0).
 */
export async function fetchAvailableGeminiModels(
  apiKey: string,
  options?: { signal?: AbortSignal },
): Promise<CachedGeminiModelOption[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new Error('모델 목록을 불러오려면 Gemini API 키를 먼저 입력해 주세요.');
  }

  const allEntries: RawGeminiModelEntry[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 3; page += 1) {
    const query = new URLSearchParams({ pageSize: '100' });
    if (pageToken) query.set('pageToken', pageToken);
    const url = `https://generativelanguage.googleapis.com/v1beta/models?${query.toString()}`;

    const res = await requestGeminiJson({
      method: 'GET',
      url,
      apiKey: cleanKey,
      connectTimeoutMs: 8_000,
      readTimeoutMs: 12_000,
      signal: options?.signal,
    });

    if (res.status < 200 || res.status >= 300) {
      throw mapGeminiHttpError(res.status, res.rawText, 'models');
    }

    const payload = (res.data ?? {}) as {
      models?: RawGeminiModelEntry[];
      nextPageToken?: unknown;
    };
    if (Array.isArray(payload.models)) {
      allEntries.push(...payload.models);
    }
    const nextToken =
      typeof payload.nextPageToken === 'string' && payload.nextPageToken.trim()
        ? payload.nextPageToken.trim()
        : undefined;
    if (!nextToken) break;
    pageToken = nextToken;
  }

  return filterAndSortGeminiModels(allEntries);
}

async function blobToBase64(blob: Blob): Promise<string> {
  if (typeof blob.arrayBuffer === 'function') {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const chunkSize = 0x2000;
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += chunkSize) {
      const slice = bytes.subarray(i, i + chunkSize);
      chunks.push(String.fromCharCode(...slice));
    }
    return btoa(chunks.join(''));
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = res.indexOf(',');
      resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
    };
    reader.onerror = () => reject(new Error('이미지 인코딩에 실패했습니다.'));
    reader.readAsDataURL(blob);
  });
}

function buildLabelVisionPrompt(): string {
  return [
    '당신은 전문 소믈리에이자 와인 라벨 OCR 전문가입니다.',
    '첨부된 와인 보틀/라벨 사진에서 텍스트와 디자인을 정밀 판독하고, 필요하면 Google 검색으로 정확한 아펠라시옹·포도 품종·시음 적기(Wine Spectator / Robert Parker / CellarTracker 합의 수준)를 검증하세요.',
    '',
    '주의사항:',
    '- 와인명(name)에는 빈티지 연도를 넣지 마세요. 라벨에 표기된 생산자+와인명(영문/불어 원명 또는 한국어 통용명)을 깔끔하게 표기하세요.',
    '- 빈티지(vintage)는 라벨에서 확실히 읽히는 4자리 연도(예: "2019") 또는 샴페인/스파클링 등의 "NV"만 기입하고, 안 보이면 빈 문자열("")로 두세요.',
    '- 용량(bottleSizeMl)은 확실하면 정수(예: 750, 375, 1500), 불확실하면 null로 두세요.',
    '',
    '반드시 아래 JSON 객체 1개만 응답하세요 (설명 문장이나 마크다운 없이 JSON만 출력):',
    '{',
    '  "name": "와인명 (빈티지 제외)",',
    '  "vintage": "2019 | NV | 빈 문자열",',
    '  "bottleSizeMl": 750,',
    '  "color": "R | W | SP | SW | RO 중 하나 (레드=R, 화이트=W, 스파클링/샴페인=SP, 스위트/주정강화=SW, 로제=RO)",',
    '  "country": "한국어 국가명 (예: 프랑스, 이탈리아, 미국, 독일, 스페인, 호주, 칠레)",',
    '  "region": "한국어 대분류 지역명 (예: 부르고뉴, 보르도, 상파뉴, 론, 토스카나, 피에몬테, 나파, 소노마, 모젤, 리오하)",',
    '  "subRegion": "한국어 세부지역/마을/밭 (해당 없으면 빈 문자열)",',
    '  "producer": "생산자명 (확실하지 않으면 빈 문자열)",',
    '  "grapes": ["한국어 표준 품종명 배열 (주품종 우선, 최대 5개, 불확실하면 빈 배열)"],',
    '  "drinkingWindowStart": 2026,',
    '  "drinkingWindowEnd": 2036,',
    '  "reason": "라벨 판독 및 적기 추천 근거 (한국어 60자 이내)",',
    '  "confidence": "high | medium | low"',
    '}',
  ].join('\n');
}

function parseVintageField(value: unknown): string | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 1900 && value <= 2150) {
    return String(value);
  }
  if (typeof value !== 'string') return undefined;
  const cleaned = value.trim().toUpperCase();
  if (/^\d{4}$/.test(cleaned)) {
    const year = Number(cleaned);
    return year >= 1900 && year <= 2150 ? cleaned : undefined;
  }
  if (cleaned === 'NV' || cleaned === 'N.V.' || cleaned === 'NON-VINTAGE') {
    return 'NV';
  }
  return undefined;
}

function parseBottleSizeField(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isInteger(value) && value >= 50 && value <= 18000) {
    return value;
  }
  if (typeof value === 'string') {
    const m = value.trim().match(/^(\d{2,5})\s*(?:ml)?$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isInteger(n) && n >= 50 && n <= 18000) return n;
    }
  }
  return undefined;
}

/**
 * Gemini Vision + Google Search Grounding 1회 통합 호출로 와인 라벨 사진에서
 * 와인명·빈티지·산지·품종·색상·용량·시음 적기를 자동 판독한다.
 */
export async function analyzeWineLabelWithGemini(
  imageBlob: Blob,
  config: AiRecommendationConfig,
  options?: { signal?: AbortSignal },
): Promise<WineLabelOcrResult> {
  if (!hasGeminiConfigured(config)) {
    throw new Error('Gemini API 키가 설정되어 있지 않습니다.');
  }

  // OCR 가독성 확보 + 페이로드 경량화를 위해 1024px(tasting 프리셋)로 전처리
  const processed = await compressImageFile(imageBlob, 'tasting');
  if (options?.signal?.aborted) {
    throw options.signal.reason instanceof Error
      ? options.signal.reason
      : new Error('요청이 취소되었습니다.');
  }

  const base64Data = await blobToBase64(processed.blob);
  const mimeType = processed.mimeType.startsWith('image/') ? processed.mimeType : 'image/jpeg';

  const model = config.geminiModel.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const genConfig = buildGeminiGenerationConfig(model, { temperature: 0.1 });

  const buildPayload = (includeThinkingOverride: boolean): Record<string, unknown> => ({
    contents: [
      {
        parts: [
          {
            inline_data: {
              mime_type: mimeType,
              data: base64Data,
            },
          },
          { text: buildLabelVisionPrompt() },
        ],
      },
    ],
    tools: [{ google_search: {} }],
    generationConfig: buildGeminiGenerationConfig(model, {
      temperature: 0.1,
      includeThinkingOverride,
    }),
  });

  let httpRes = await requestGeminiJson({
    method: 'POST',
    url: endpoint,
    apiKey: config.geminiApiKey,
    body: buildPayload(true),
    connectTimeoutMs: 8_000,
    readTimeoutMs: 30_000,
    signal: options?.signal,
  });

  if (
    httpRes.status === 400 &&
    'thinkingConfig' in genConfig &&
    /thinking/i.test(httpRes.rawText)
  ) {
    httpRes = await requestGeminiJson({
      method: 'POST',
      url: endpoint,
      apiKey: config.geminiApiKey,
      body: buildPayload(false),
      connectTimeoutMs: 8_000,
      readTimeoutMs: 30_000,
      signal: options?.signal,
    });
  }

  if (httpRes.status < 200 || httpRes.status >= 300) {
    throw mapGeminiHttpError(httpRes.status, httpRes.rawText, model);
  }

  const data = (httpRes.data ?? {}) as {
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
    throw new Error('라벨 판독 응답 형식을 해석하지 못했습니다. 다시 시도해 주세요.');
  }

  const name = parseCleanText(parsed.name, 120);
  if (!name) {
    throw new Error('사진에서 와인명을 판독하지 못했습니다. 라벨 정면이 선명하게 보이도록 다시 촬영해 주세요.');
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

  const vintage = parseVintageField(parsed.vintage);
  const bottleSizeMl = parseBottleSizeField(parsed.bottleSizeMl);
  const color = parseWineColor(parsed.color);
  const country = parseCleanText(parsed.country, 40);
  const region = parseCleanText(parsed.region, 40);
  const subRegion = parseCleanText(parsed.subRegion, 50);
  const producer = parseCleanText(parsed.producer, 80);
  const grapes = parseGrapesField(parsed.grapes);
  const rawConfidence = typeof parsed.confidence === 'string' ? parsed.confidence.trim().toLowerCase() : '';
  const confidence: 'high' | 'medium' | 'low' =
    rawConfidence === 'high' || rawConfidence === 'low' ? rawConfidence : 'medium';
  const reason =
    parseCleanText(parsed.reason, 120) ??
    (start && end ? `라벨 OCR + 검색 기반 추천 (${start}~${end})` : '라벨 사진 자동 판독 완료');

  return {
    name,
    vintage,
    bottleSizeMl,
    confidence,
    drinkingWindowStart: start,
    drinkingWindowEnd: end,
    reason,
    country,
    region,
    subRegion: subRegion && subRegion !== region && subRegion !== country ? subRegion : undefined,
    color,
    producer,
    grapes,
    sources,
  };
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
 * 이미 입고된 와인의 라벨 교체 시 사용자가 편집할 수 있는 기본 검색어 생성
 * - producer가 와인명에 포함되어 있지 않으면 앞에 보강해 검색 정확도를 높임
 */
export function buildEditableWineImageQuery(req: {
  name: string;
  producer?: string;
  vintage: string;
  color?: WineColor;
  includeVintage?: boolean;
}): string {
  const cleanName = req.name.trim();
  const cleanProducer = req.producer?.trim() ?? '';
  const parts: string[] = [];

  if (cleanProducer && !cleanName.toLowerCase().includes(cleanProducer.toLowerCase())) {
    parts.push(cleanProducer);
  }
  if (cleanName) {
    parts.push(cleanName);
  }
  const v = req.vintage.trim().toUpperCase();
  if (req.includeVintage !== false && /^\d{4}$/.test(v)) {
    parts.push(v);
  }
  parts.push(req.color === 'SP' ? 'champagne bottle' : 'wine bottle');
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
 * Serper.dev Google Images API로 보틀 후보 이미지 검색
 * - 네이티브(Android/iOS)에서는 CapacitorHttp 사용(CORS 제약 없음), 웹에서는 fetch 사용
 */
export async function searchWineLabelImages(
  req: Pick<WineRecommendationRequest, 'name' | 'vintage' | 'color'>,
  config: AiRecommendationConfig,
  options?: { signal?: AbortSignal; limit?: number; queryOverride?: string },
): Promise<WineImageCandidate[]> {
  if (!hasImageSearchConfigured(config)) {
    return [];
  }
  const query = options?.queryOverride?.trim() || buildWineImageSearchQuery(req);
  if (!query) return [];
  const limit = options?.limit ?? 6;
  const native = Capacitor.isNativePlatform();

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
      ...buildNativeTimeoutOptions(10_000, 12_000),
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
          ...buildNativeTimeoutOptions(10_000, 12_000),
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
    const encodedModel = encodeURIComponent(model);
    const modelMetaUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodedModel}`;
    const generateUrl = `${modelMetaUrl}:generateContent`;
    try {
      // 1단계: 모델 메타 조회(0.2초, 토큰 소모 0)로 API 키·모델 ID 유효성 즉시 검증
      const metaRes = await requestGeminiJson({
        method: 'GET',
        url: modelMetaUrl,
        apiKey: config.geminiApiKey,
        connectTimeoutMs: 8_000,
        readTimeoutMs: 10_000,
      });
      if (metaRes.status < 200 || metaRes.status >= 300) {
        result.gemini = {
          ok: false,
          message: mapGeminiHttpError(metaRes.status, metaRes.rawText, model).message,
        };
      } else {
        // 2단계: 경량 generateContent로 실제 추론·할당량 검증 (사고 모델 호환을 위해 maxOutputTokens: 8 제거 + LOW thinking)
        const testGenConfig = buildGeminiGenerationConfig(model);
        const buildTestBody = (includeThinkingOverride: boolean): Record<string, unknown> => {
          const genCfg = buildGeminiGenerationConfig(model, { includeThinkingOverride });
          const body: Record<string, unknown> = {
            contents: [{ parts: [{ text: 'Reply with OK' }] }],
          };
          if (Object.keys(genCfg).length > 0) {
            body.generationConfig = genCfg;
          }
          return body;
        };

        let genRes = await requestGeminiJson({
          method: 'POST',
          url: generateUrl,
          apiKey: config.geminiApiKey,
          body: buildTestBody(true),
          connectTimeoutMs: 8_000,
          readTimeoutMs: 15_000,
        });

        if (
          genRes.status === 400 &&
          'thinkingConfig' in testGenConfig &&
          /thinking/i.test(genRes.rawText)
        ) {
          genRes = await requestGeminiJson({
            method: 'POST',
            url: generateUrl,
            apiKey: config.geminiApiKey,
            body: buildTestBody(false),
            connectTimeoutMs: 8_000,
            readTimeoutMs: 15_000,
          });
        }

        if (genRes.status >= 200 && genRes.status < 300) {
          result.gemini = { ok: true, message: `Gemini 연결 성공 (${model})` };
        } else {
          result.gemini = {
            ok: false,
            message: mapGeminiHttpError(genRes.status, genRes.rawText, model).message,
          };
        }
      }
    } catch (err) {
      result.gemini = {
        ok: false,
        message: err instanceof Error ? err.message : 'Gemini 연결에 실패했습니다.',
      };
    }
  }

  if (hasImageSearchConfigured(config)) {
    try {
      const items = await searchWineLabelImages(
        { name: 'Dom Perignon', vintage: '2013', color: 'SP' },
        config,
        { limit: 1 },
      );
      result.imageSearch =
        items.length > 0
          ? { ok: true, message: 'Serper.dev 연결 성공 (이미지 후보 확인됨)' }
          : { ok: true, message: 'Serper.dev 연결됨 (검색 결과 0건)' };
    } catch (err) {
      result.imageSearch = {
        ok: false,
        message: err instanceof Error ? err.message : '이미지 검색 API 연결에 실패했습니다.',
      };
    }
  }

  return result;
}
