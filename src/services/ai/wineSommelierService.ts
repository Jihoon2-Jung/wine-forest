import type {
  BottleInstance,
  WineColor,
  WineDatabase,
  WineMaster,
} from '@/types/schema';
import { WINE_COLOR_LABELS } from '@/types/schema';
import { calculateWineGroupPrice } from '@/services/analytics/statsCalculator';
import {
  calculateWineRatingsMap,
  compareVintage,
  DRINKING_WINDOW_BADGE_META,
  formatDrinkingWindowRange,
  formatWineOrigin,
  getDrinkingWindowStatus,
  type DrinkingWindowStatus,
} from '@/services/domain/wineHelpers';
import {
  DEFAULT_GEMINI_MODEL,
  hasGeminiConfigured,
  type AiRecommendationConfig,
} from './aiConfig';
import {
  buildGeminiGenerationConfig,
  extractJsonObjectFromText,
  mapGeminiHttpError,
  parseCleanText,
  requestGeminiJson,
} from './wineRecommendationService';

export const MAX_SOMMELIER_CANDIDATES = 100;

export type SommelierSlot = 'best_pairing' | 'drink_now' | 'value_or_twist';

export interface SommelierLocationInfo {
  locationId: string | null;
  displayName: string;
}

export interface SommelierCandidate {
  wine: WineMaster;
  inStockBottles: BottleInstance[];
  inStockCount: number;
  origin: string;
  drinkingWindowStatus: DrinkingWindowStatus;
  drinkingWindowRange: string | null;
  avgPrice: number;
  locations: SommelierLocationInfo[];
  primaryLocation: SommelierLocationInfo;
  avgRating: number | null;
}

export interface SommelierFilterOptions {
  colors?: WineColor[];
  maxPriceKrw?: number | null;
  prioritizeReadyToDrink?: boolean;
  currentYear?: number;
}

export interface SommelierQuery {
  foodOrMood: string;
  prioritizeReadyToDrink: boolean;
  maxPriceKrw?: number | null;
  includePriceInPrompt?: boolean;
}

export interface SommelierRecommendationItem {
  wineId: string;
  candidate: SommelierCandidate;
  slot: SommelierSlot;
  badgeLabel: string;
  pairingReason: string;
  servingTemp?: string;
  decantingTip?: string;
}

export interface SommelierRecommendationResult {
  sommelierNote: string;
  picks: SommelierRecommendationItem[];
  consideredCount: number;
  totalInStockWines: number;
}

const DRINKING_WINDOW_PRIORITY: Record<DrinkingWindowStatus, number> = {
  past_peak: 0,
  closing_soon: 1,
  ready: 2,
  unset: 3,
  too_young: 4,
};

const SLOT_DEFAULT_LABELS: Record<SommelierSlot, string> = {
  best_pairing: '베스트 페어링',
  drink_now: '지금 적기 우선',
  value_or_twist: '가성비 · 색다른 픽',
};

/**
 * 보유 중(IN_STOCK) 와인만 추려 시음 적기·가격·색상 필터 및 우선순위 정렬을 수행한다.
 */
export function buildSommelierCandidates(
  db: WineDatabase,
  options: SommelierFilterOptions = {},
): {
  candidates: SommelierCandidate[];
  totalInStockWines: number;
  readyOrUrgentCount: number;
} {
  const currentYear = options.currentYear ?? new Date().getFullYear();
  const locationMap = new Map(db.locations.map((l) => [l.id, l]));
  const ratingsByWine = calculateWineRatingsMap(db.bottles, db.tastings);
  const inStockByWine = new Map<string, BottleInstance[]>();

  for (const bottle of db.bottles) {
    if (bottle.status !== 'IN_STOCK') continue;
    const list = inStockByWine.get(bottle.wineId) ?? [];
    list.push(bottle);
    inStockByWine.set(bottle.wineId, list);
  }

  const allInStock: SommelierCandidate[] = [];
  let readyOrUrgentCount = 0;

  for (const wine of db.wines) {
    const inStockBottles = inStockByWine.get(wine.id);
    if (!inStockBottles || inStockBottles.length === 0) continue;

    const dwStatus = getDrinkingWindowStatus(wine, currentYear);
    if (dwStatus === 'past_peak' || dwStatus === 'closing_soon' || dwStatus === 'ready') {
      readyOrUrgentCount += 1;
    }

    const { avgPrice } = calculateWineGroupPrice(inStockBottles);
    const seenLocs = new Set<string>();
    const locations: SommelierLocationInfo[] = [];

    const sortedBottles = [...inStockBottles].sort((a, b) => {
      const orderA = a.locationId ? (locationMap.get(a.locationId)?.sortOrder ?? 9999) : 99999;
      const orderB = b.locationId ? (locationMap.get(b.locationId)?.sortOrder ?? 9999) : 99999;
      return orderA - orderB;
    });

    for (const b of sortedBottles) {
      const key = b.locationId ?? '__UNASSIGNED__';
      if (seenLocs.has(key)) continue;
      seenLocs.add(key);
      const loc = b.locationId ? locationMap.get(b.locationId) : undefined;
      locations.push({
        locationId: loc ? loc.id : null,
        displayName: loc ? loc.displayName : '보관 위치 미지정',
      });
    }

    const primaryLocation = locations[0] ?? {
      locationId: null,
      displayName: '보관 위치 미지정',
    };

    allInStock.push({
      wine,
      inStockBottles,
      inStockCount: inStockBottles.length,
      origin: formatWineOrigin(wine),
      drinkingWindowStatus: dwStatus,
      drinkingWindowRange: formatDrinkingWindowRange(wine),
      avgPrice,
      locations,
      primaryLocation,
      avgRating: ratingsByWine.get(wine.id)?.avgRating ?? null,
    });
  }

  const colorSet =
    options.colors && options.colors.length > 0 ? new Set(options.colors) : null;
  const maxPrice =
    typeof options.maxPriceKrw === 'number' && options.maxPriceKrw > 0
      ? options.maxPriceKrw
      : null;

  const filtered = allInStock.filter((cand) => {
    if (colorSet && !colorSet.has(cand.wine.color)) return false;
    if (maxPrice !== null) {
      if (cand.avgPrice <= 0 || cand.avgPrice > maxPrice) return false;
    }
    return true;
  });

  const prioritizeReady = options.prioritizeReadyToDrink !== false;
  filtered.sort((a, b) => {
    if (prioritizeReady) {
      const dwDiff =
        DRINKING_WINDOW_PRIORITY[a.drinkingWindowStatus] -
        DRINKING_WINDOW_PRIORITY[b.drinkingWindowStatus];
      if (dwDiff !== 0) return dwDiff;
    }
    const vintageDiff = compareVintage(a.wine.vintage, b.wine.vintage, 'asc');
    if (vintageDiff !== 0) return vintageDiff;
    return b.inStockCount - a.inStockCount || a.wine.name.localeCompare(b.wine.name, 'ko');
  });

  return {
    candidates: filtered,
    totalInStockWines: allInStock.length,
    readyOrUrgentCount,
  };
}

function formatCandidatePromptLine(cand: SommelierCandidate, includePrice: boolean): string {
  const dwLabel =
    cand.drinkingWindowStatus === 'unset'
      ? '적기 미설정'
      : DRINKING_WINDOW_BADGE_META[cand.drinkingWindowStatus].label;
  const dwText = cand.drinkingWindowRange ? `${dwLabel}(${cand.drinkingWindowRange})` : dwLabel;
  const grapesText =
    cand.wine.grapes && cand.wine.grapes.length > 0 ? cand.wine.grapes.join('/') : '-';
  const parts = [
    cand.wine.id,
    cand.wine.name,
    cand.wine.vintage,
    `${WINE_COLOR_LABELS[cand.wine.color]}(${cand.wine.color})`,
    cand.origin,
    `품종:${grapesText}`,
    `적기:${dwText}`,
    `${cand.inStockCount}병`,
  ];
  if (includePrice && cand.avgPrice > 0) {
    parts.push(`약${Math.round(cand.avgPrice / 10000)}만원`);
  }
  return parts.join(' | ');
}

function buildSommelierPrompt(
  candidates: SommelierCandidate[],
  query: SommelierQuery,
): string {
  const maxPicks = Math.min(3, candidates.length);
  const includePrice = query.includePriceInPrompt !== false;
  const lines = candidates.map((c) => formatCandidatePromptLine(c, includePrice));

  return [
    '당신은 개인 와인 셀러 전담 소믈리에입니다.',
    '반드시 아래 [보유 셀러 와인 목록]에 존재하는 ID 중에서만 최대 ' +
      `${maxPicks}병을 엄선해 오늘 오픈하기 좋은 와인을 추천하세요. 목록에 없는 와인은 절대 추천하지 마세요.`,
    '',
    `[오늘의 음식 / 상황]: ${query.foodOrMood.trim() || '음식 없이 단독 시음 · 지금 열기 가장 좋은 와인'}`,
    `[적기 우선 여부]: ${
      query.prioritizeReadyToDrink
        ? '적기 경과(past_peak) · 마감 임박(closing_soon) · 지금 적기(ready) 와인을 우선 고려하고, 아직 숙성 중(too_young)인 와인은 특별한 이유가 없으면 피하세요.'
        : '시음 적기보다 음식·상황 궁합을 최우선으로 고르되, 숙성 중(too_young) 와인을 추천할 때는 디캔팅 팁을 함께 안내하세요.'
    }`,
    query.maxPriceKrw ? `[예산 상한]: ${Math.round(query.maxPriceKrw / 10000)}만원 이하` : null,
    '',
    '[보유 셀러 와인 목록 (형식: ID | 와인명 | 빈티지 | 색상 | 산지 | 품종 | 적기 | 수량)]:',
    ...lines,
    '',
    '슬롯 가이드(최대 3개, 중복 wineId 금지):',
    '- "best_pairing": 음식/상황과의 궁합이 가장 완벽한 1순위 와인',
    '- "drink_now": 지금 열어야 하는 시음 적기 우선(적기 경과·마감 임박·지금 적기) 추천',
    '- "value_or_twist": 부담 없이 즐기기 좋거나 의외의 매력을 주는 대안 픽',
    '',
    '반드시 아래 JSON 객체 1개만 응답하세요 (마크다운이나 부가 설명 없이 JSON만 출력):',
    '{',
    '  "sommelierNote": "오늘의 추천 방향을 한국어 1~2문장으로 간결하게 요약 (120자 이내)",',
    '  "picks": [',
    '    {',
    '      "wineId": "목록의 정확한 ID",',
    '      "slot": "best_pairing | drink_now | value_or_twist",',
    '      "badgeLabel": "한국어 짧은 배지 (예: 베스트 페어링, 지금 적기 우선, 의외의 조합)",',
    '      "pairingReason": "음식·산도·타닌·바디·시음적기 관점의 구체적 추천 이유 (한국어 2문장, 160자 이내)",',
    '      "servingTemp": "예: 16~18°C",',
    '      "decantingTip": "예: 30분 브리딩 권장 또는 바로 시음 가능"',
    '    }',
    '  ]',
    '}',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');
}

function parseSlot(value: unknown, fallbackIdx: number): SommelierSlot {
  if (value === 'best_pairing' || value === 'drink_now' || value === 'value_or_twist') {
    return value;
  }
  if (fallbackIdx === 0) return 'best_pairing';
  if (fallbackIdx === 1) return 'drink_now';
  return 'value_or_twist';
}

/**
 * 보유 셀러(IN_STOCK) 후보군과 음식/상황을 바탕으로 Gemini 소믈리에 Top 3 페어링·오픈 추천 실행
 * - Google Search 도구 미사용 (검색 그라운딩 비용 $0, 응답 속도 최적화)
 * - 반환된 wineId는 후보 화이트리스트로 엄격 검증해 환각 원천 차단
 */
export async function recommendCellarPairingWithGemini(
  candidates: SommelierCandidate[],
  totalInStockWines: number,
  query: SommelierQuery,
  config: AiRecommendationConfig,
  options?: { signal?: AbortSignal },
): Promise<SommelierRecommendationResult> {
  if (!hasGeminiConfigured(config)) {
    throw new Error('Gemini API 키가 설정되어 있지 않습니다.');
  }
  if (candidates.length === 0) {
    throw new Error('현재 조건에 맞는 보유 와인이 없습니다. 필터를 완화해 주세요.');
  }

  const scopedCandidates = candidates.slice(0, MAX_SOMMELIER_CANDIDATES);
  const candidateMap = new Map(scopedCandidates.map((c) => [c.wine.id, c]));

  const model = config.geminiModel.trim() || DEFAULT_GEMINI_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const genConfig = buildGeminiGenerationConfig(model, { temperature: 0.35 });

  const buildPayload = (includeThinkingOverride: boolean): Record<string, unknown> => ({
    contents: [
      {
        parts: [{ text: buildSommelierPrompt(scopedCandidates, query) }],
      },
    ],
    generationConfig: buildGeminiGenerationConfig(model, {
      temperature: 0.35,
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
    }>;
  };
  const rawText = (data.candidates?.[0]?.content?.parts ?? [])
    .map((p) => p.text ?? '')
    .join('\n')
    .trim();

  const parsed = extractJsonObjectFromText(rawText);
  if (!parsed) {
    throw new Error('AI 소믈리에 응답 형식을 해석하지 못했습니다. 다시 시도해 주세요.');
  }

  const rawPicks = Array.isArray(parsed.picks) ? parsed.picks : [];
  const seenIds = new Set<string>();
  const validatedPicks: SommelierRecommendationItem[] = [];

  for (const rawItem of rawPicks) {
    if (!rawItem || typeof rawItem !== 'object') continue;
    const obj = rawItem as Record<string, unknown>;
    const wineId = typeof obj.wineId === 'string' ? obj.wineId.trim() : '';
    if (!wineId || seenIds.has(wineId)) continue;
    const matched = candidateMap.get(wineId);
    if (!matched) continue;
    seenIds.add(wineId);

    const slot = parseSlot(obj.slot, validatedPicks.length);
    const badgeLabel = parseCleanText(obj.badgeLabel, 24) ?? SLOT_DEFAULT_LABELS[slot];
    const pairingReason =
      parseCleanText(obj.pairingReason, 220) ??
      '현재 시음 적기와 음식의 조화를 고려해 추천한 셀러 보유 와인입니다.';
    const servingTemp = parseCleanText(obj.servingTemp, 32);
    const decantingTip = parseCleanText(obj.decantingTip, 60);

    validatedPicks.push({
      wineId,
      candidate: matched,
      slot,
      badgeLabel,
      pairingReason,
      servingTemp,
      decantingTip,
    });
    if (validatedPicks.length >= 3) break;
  }

  if (validatedPicks.length === 0) {
    throw new Error('추천 결과에서 보유 셀러 와인을 매칭하지 못했습니다. 다시 시도해 주세요.');
  }

  const sommelierNote =
    parseCleanText(parsed.sommelierNote, 180) ??
    `보유 와인 ${scopedCandidates.length}종 중 지금 열기 가장 좋은 ${validatedPicks.length}병을 골랐습니다.`;

  return {
    sommelierNote,
    picks: validatedPicks,
    consideredCount: scopedCandidates.length,
    totalInStockWines,
  };
}
