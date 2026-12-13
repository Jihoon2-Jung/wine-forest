import type { BottleInstance, CellarLocation, TastingRecord, WineColor, WineMaster } from '@/types/schema';

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function normalizeNameForKey(name: string): string {
  const nfc = typeof name.normalize === 'function' ? name.normalize('NFC') : name;
  return nfc.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * R6 보강: 와인 마스터 중복 병합 키에 color를 포함해
 * 동일 명칭·빈티지의 레드/화이트가 잘못 합쳐지는 오류 방지
 */
export function buildWineMasterKey(params: {
  name: string;
  vintage: string;
  bottleSizeMl: number;
  color: WineColor;
}): string {
  return [
    normalizeNameForKey(params.name),
    params.vintage.trim().toUpperCase(),
    String(params.bottleSizeMl),
    params.color,
  ].join('|');
}

/**
 * 라벨 사진 공통 매칭 키: 빈티지·용량 구분 없이 (와인명, 색상) 단위로 라벨 공유
 */
export function buildWineLabelGroupKey(params: { name: string; color: WineColor }): string {
  return `${normalizeNameForKey(params.name)}|${params.color}`;
}

/**
 * 동일 (와인명, 색상) 그룹에서 가장 많은 빈티지가 공유 중인 대표 라벨 ID 반환.
 * - 특정 빈티지만 개별 라벨로 변경했더라도 다수 빈티지가 쓰는 공통 라벨을 우선 상속
 * - 동률인 경우 먼저 등장한 라벨을 결정론적으로 반환
 */
export function findRepresentativeGroupLabelId(
  wines: readonly Pick<WineMaster, 'name' | 'color' | 'labelImageFileId'>[],
  labelGroupKey?: string,
): string | null {
  const counts = new Map<string, number>();
  for (const w of wines) {
    if (!w.labelImageFileId) continue;
    if (labelGroupKey !== undefined && buildWineLabelGroupKey(w) !== labelGroupKey) continue;
    counts.set(w.labelImageFileId, (counts.get(w.labelImageFileId) ?? 0) + 1);
  }
  let bestId: string | null = null;
  let bestCount = 0;
  for (const [fileId, count] of counts) {
    if (count > bestCount) {
      bestId = fileId;
      bestCount = count;
    }
  }
  return bestId;
}

/**
 * 동일 (와인명, 색상) 그룹에서 가장 많은 빈티지가 공유 중인 대표 품종 배열 반환.
 * - 새 빈티지 입고 시 품종을 비워두면 기존 형제 빈티지의 품종을 자연스럽게 상속
 */
export function findRepresentativeGroupGrapes(
  wines: readonly Pick<WineMaster, 'name' | 'color' | 'grapes'>[],
  labelGroupKey?: string,
): string[] | undefined {
  const counts = new Map<string, { grapes: string[]; count: number }>();
  for (const w of wines) {
    if (!w.grapes || w.grapes.length === 0) continue;
    if (labelGroupKey !== undefined && buildWineLabelGroupKey(w) !== labelGroupKey) continue;
    const sig = w.grapes.join('|');
    const existing = counts.get(sig);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(sig, { grapes: [...w.grapes], count: 1 });
    }
  }
  let best: string[] | undefined;
  let bestCount = 0;
  for (const entry of counts.values()) {
    if (entry.count > bestCount) {
      best = entry.grapes;
      bestCount = entry.count;
    }
  }
  return best;
}

export function findMatchingWineMaster(
  wines: WineMaster[],
  params: {
    name: string;
    vintage: string;
    bottleSizeMl: number;
    color: WineColor;
  },
): WineMaster | undefined {
  const targetKey = buildWineMasterKey(params);
  return wines.find((w) => buildWineMasterKey(w) === targetKey);
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function shouldIncludeInTrackingSince(
  purchaseDate: string | null,
  trackingSinceDate: string,
): boolean {
  if (!purchaseDate || !ISO_DATE_RE.test(purchaseDate) || !ISO_DATE_RE.test(trackingSinceDate)) {
    return false;
  }
  return purchaseDate >= trackingSinceDate;
}

export function formatKrw(value: number): string {
  return `₩${Math.round(value).toLocaleString('ko-KR')}`;
}

export function formatCompactKrw(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 99_950_000) {
    return `${(value / 100_000_000).toFixed(1)}억`;
  }
  if (abs >= 9_999.5) {
    if (abs < 1_000_000) {
      const man = Math.round((value / 10_000) * 10) / 10;
      const formatted = Number.isInteger(man) ? man.toLocaleString('ko-KR') : man.toFixed(1);
      return `${formatted}만`;
    }
    return `${Math.round(value / 10_000).toLocaleString('ko-KR')}만`;
  }
  return `${Math.round(value).toLocaleString('ko-KR')}원`;
}

/**
 * 빈티지 비교: NV 및 비숫자 값은 항상 뒤로 배치
 */
export function compareVintage(a: string, b: string, direction: 'asc' | 'desc' = 'asc'): number {
  const cleanA = a.trim().toUpperCase();
  const cleanB = b.trim().toUpperCase();
  const numA = /^\d{4}$/.test(cleanA) ? Number(cleanA) : NaN;
  const numB = /^\d{4}$/.test(cleanB) ? Number(cleanB) : NaN;
  const aInvalid = Number.isNaN(numA);
  const bInvalid = Number.isNaN(numB);
  if (aInvalid && bInvalid) return cleanA.localeCompare(cleanB);
  if (aInvalid) return 1;
  if (bInvalid) return -1;
  return direction === 'asc' ? numA - numB : numB - numA;
}

/**
 * M5 보강: 다수량 보유 병 소비 시 기본 선택 기준 = 오래된 구입일 순(FIFO)
 */
export function sortBottlesFifo(bottles: BottleInstance[]): BottleInstance[] {
  return [...bottles].sort((a, b) => {
    const dateA = a.purchaseDate || '9999-12-31';
    const dateB = b.purchaseDate || '9999-12-31';
    if (dateA !== dateB) return dateA.localeCompare(dateB);
    const tsA = Date.parse(a.createdAt);
    const tsB = Date.parse(b.createdAt);
    if (!Number.isNaN(tsA) && !Number.isNaN(tsB) && tsA !== tsB) {
      return tsA - tsB;
    }
    return a.createdAt.localeCompare(b.createdAt);
  });
}

export function formatBackupDateStamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

export function formatBackupDateTimeStamp(date = new Date()): string {
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${formatBackupDateStamp(date)}_${hh}${mm}${ss}`;
}

export function formatBottleSizeBadge(ml: number): string | null {
  if (ml === 750) return null;
  if (ml === 375) return '375ml HB';
  if (ml === 1500) return '1.5L Mag';
  return `${ml}ml`;
}

/**
 * 3단계 산지 표기: 국가 · 지역 · 세부지역 (상위에서 끝나면 중복 없이 간결히 표시)
 */
export function formatWineOrigin(wine: Pick<WineMaster, 'country' | 'region' | 'subRegion'>): string {
  const parts: string[] = [wine.country];
  if (wine.region && wine.region !== wine.country) {
    parts.push(wine.region);
  }
  if (wine.subRegion && wine.subRegion !== wine.region && wine.subRegion !== wine.country) {
    parts.push(wine.subRegion);
  }
  return parts.join(' · ');
}

/**
 * Phase 2-1: 적정 음용 시기(Drinking Window) 상태 판정 순수 함수
 */
export type DrinkingWindowStatus = 'unset' | 'too_young' | 'ready' | 'closing_soon' | 'past_peak';

export function getDrinkingWindowStatus(
  wine: Pick<WineMaster, 'drinkingWindowStart' | 'drinkingWindowEnd'>,
  currentYear: number = new Date().getFullYear(),
): DrinkingWindowStatus {
  const start = wine.drinkingWindowStart ?? null;
  const end = wine.drinkingWindowEnd ?? null;
  if (start === null && end === null) return 'unset';
  if (end !== null && currentYear > end) return 'past_peak';
  if (start !== null && currentYear < start) return 'too_young';
  if (end !== null && end - currentYear <= 1) return 'closing_soon';
  return 'ready';
}

export function formatDrinkingWindowRange(
  wine: Pick<WineMaster, 'drinkingWindowStart' | 'drinkingWindowEnd'>,
): string | null {
  const start = wine.drinkingWindowStart ?? null;
  const end = wine.drinkingWindowEnd ?? null;
  if (start === null && end === null) return null;
  if (start !== null && end !== null) return `${start}~${end}`;
  if (start !== null) return `${start}~`;
  return `~${end}`;
}

/**
 * 카드 3행용 압축 음용 적기 범위 (2000년대 연도는 2자리 축약: '22–35')
 */
export function formatCompactDrinkingWindowRange(
  wine: Pick<WineMaster, 'drinkingWindowStart' | 'drinkingWindowEnd'>,
): string | null {
  const start = wine.drinkingWindowStart ?? null;
  const end = wine.drinkingWindowEnd ?? null;
  if (start === null && end === null) return null;
  const fmt = (y: number) => (y >= 2000 && y <= 2099 ? String(y).slice(2) : String(y));
  if (start !== null && end !== null) return `${fmt(start)}–${fmt(end)}`;
  if (start !== null) return `${fmt(start)}–`;
  return `–${fmt(end!)}`;
}

export const DRINKING_WINDOW_BADGE_META: Record<
  Exclude<DrinkingWindowStatus, 'unset'>,
  { label: string; shortLabel: string; className: string }
> = {
  ready: {
    label: '지금 적기',
    shortLabel: '적기',
    className: 'bg-status-ok/15 text-status-ok border-status-ok/30',
  },
  closing_soon: {
    label: '마감 임박',
    shortLabel: '마감임박',
    className: 'bg-status-warn/15 text-status-warn border-status-warn/35',
  },
  past_peak: {
    label: '적기 경과',
    shortLabel: '경과',
    className: 'bg-status-danger/[0.12] text-status-danger border-status-danger/30',
  },
  too_young: {
    label: '숙성 중',
    shortLabel: '숙성중',
    className: 'bg-elevated text-secondary border-subtle',
  },
};

/**
 * 평점 필터 키 (와인 목록 · 소비/선물 이력 공용)
 * - 5.0 ~ 2.5 이상 0.5 단위 누적 구간 + 2.5 미만 + 평점 기록됨 + 별점 없음
 */
export type RatingFilterKey =
  | 'ALL'
  | '5.0'
  | '4.5'
  | '4.0'
  | '3.5'
  | '3.0'
  | '2.5'
  | 'UNDER_2.5'
  | 'RATED'
  | 'UNRATED';

export const RATING_FILTER_OPTIONS: ReadonlyArray<{ value: RatingFilterKey; label: string }> = [
  { value: 'ALL', label: '평점: 전체' },
  { value: '5.0', label: '★ 5.0' },
  { value: '4.5', label: '★ 4.5 이상' },
  { value: '4.0', label: '★ 4.0 이상' },
  { value: '3.5', label: '★ 3.5 이상' },
  { value: '3.0', label: '★ 3.0 이상' },
  { value: '2.5', label: '★ 2.5 이상' },
  { value: 'UNDER_2.5', label: '★ 2.5 미만' },
  { value: 'RATED', label: '평점 기록됨' },
  { value: 'UNRATED', label: '별점 없음' },
];

export const RATING_FILTER_LABELS: Record<Exclude<RatingFilterKey, 'ALL'>, string> = {
  '5.0': '★ 5.0',
  '4.5': '★ 4.5 이상',
  '4.0': '★ 4.0 이상',
  '3.5': '★ 3.5 이상',
  '3.0': '★ 3.0 이상',
  '2.5': '★ 2.5 이상',
  'UNDER_2.5': '★ 2.5 미만',
  RATED: '평점 기록됨',
  UNRATED: '별점 없음',
};

export function matchesRatingFilter(
  rating: number | null | undefined,
  filter: RatingFilterKey,
): boolean {
  if (filter === 'ALL') return true;
  const hasRating = typeof rating === 'number' && Number.isFinite(rating);
  if (filter === 'UNRATED') return !hasRating;
  if (!hasRating) return false;
  switch (filter) {
    case 'RATED':
      return true;
    case '5.0':
      return rating >= 5.0;
    case '4.5':
      return rating >= 4.5;
    case '4.0':
      return rating >= 4.0;
    case '3.5':
      return rating >= 3.5;
    case '3.0':
      return rating >= 3.0;
    case '2.5':
      return rating >= 2.5;
    case 'UNDER_2.5':
      return rating < 2.5;
    default:
      return true;
  }
}

export interface WineRatingSummary {
  avgRating: number;
  ratedCount: number;
}

/**
 * 와인 마스터(wineId)별 과거 소비/선물 시음 별점 평균(소수 첫째 자리 반올림) 및 평가 건수 집계
 * (WineDetailSheet의 평균 별점 산식과 100% 동일)
 */
export function calculateWineRatingsMap(
  bottles: readonly Pick<BottleInstance, 'id' | 'wineId' | 'status'>[],
  tastings: readonly Pick<TastingRecord, 'bottleId' | 'rating'>[],
): Map<string, WineRatingSummary> {
  const bottleMap = new Map(bottles.map((b) => [b.id, b]));
  const accum = new Map<string, { sum: number; count: number }>();

  for (const t of tastings) {
    if (typeof t.rating !== 'number' || !Number.isFinite(t.rating)) continue;
    const bottle = bottleMap.get(t.bottleId);
    if (!bottle || bottle.status === 'IN_STOCK') continue;
    const entry = accum.get(bottle.wineId) ?? { sum: 0, count: 0 };
    entry.sum += t.rating;
    entry.count += 1;
    accum.set(bottle.wineId, entry);
  }

  const result = new Map<string, WineRatingSummary>();
  for (const [wineId, { sum, count }] of accum) {
    result.set(wineId, {
      avgRating: Math.round((sum / count) * 10) / 10,
      ratedCount: count,
    });
  }
  return result;
}

/**
 * 와인 입고 시 기본 보관 위치 ID를 결정한다.
 * - configuredLocationId === null: 사용자가 명시적으로 '미지정'을 기본값으로 선택한 경우 ('')
 * - configuredLocationId가 현재 선반 목록에 존재하면 해당 ID 사용
 * - 미설정(undefined)이거나 삭제된 선반 ID인 경우 '거실'(loc_living_room 또는 zone/displayName === '거실') 우선, 없으면 첫 선반
 */
export function resolveDefaultIntakeLocationId(
  locations: ReadonlyArray<Pick<CellarLocation, 'id' | 'zone' | 'displayName'>>,
  configuredLocationId: string | null | undefined,
): string {
  if (configuredLocationId === null) {
    return '';
  }
  if (configuredLocationId && locations.some((loc) => loc.id === configuredLocationId)) {
    return configuredLocationId;
  }
  const livingRoom =
    locations.find((loc) => loc.id === 'loc_living_room') ??
    locations.find((loc) => loc.zone.trim() === '거실' || loc.displayName.trim() === '거실');
  if (livingRoom) {
    return livingRoom.id;
  }
  return locations[0]?.id ?? '';
}
