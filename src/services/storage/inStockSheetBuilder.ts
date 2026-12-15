import { WINE_COLOR_LABELS, type BottleInstance, type WineColor, type WineDatabase } from '@/types/schema';
import { calculateWineGroupPrice } from '@/services/analytics/statsCalculator';
import {
  calculateWineRatingsMap,
  compareVintage,
  DRINKING_WINDOW_BADGE_META,
  formatDrinkingWindowRange,
  getDrinkingWindowStatus,
} from '@/services/domain/wineHelpers';

export interface InStockSheetBuildResult {
  csv: string;
  wineCount: number;
  bottleCount: number;
}

const COLOR_SORT_ORDER: Record<WineColor, number> = {
  SP: 0,
  W: 1,
  RO: 2,
  R: 3,
  SW: 4,
};

const CSV_HEADERS = [
  '와인명',
  '빈티지',
  '색상',
  '국가',
  '지역',
  '세부지역',
  '주품종',
  '전체품종',
  '음용적기',
  '적기상태',
  '보유수량',
  '보관위치',
  '평균구매가(원)',
  '용량(ml)',
  '생산자',
  '평균별점',
] as const;

function escapeCsvCell(value: string | number | null | undefined, isText = true): string {
  if (value === null || value === undefined) return '';
  let str = String(value);
  // 스프레드시트 수식 인젝션 방어 (텍스트 컬럼이 =, +, @ 로 시작하면 앞에 작은따옴표 부착)
  if (isText && /^[=+@]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * 현재 보유 중인(IN_STOCK) 와인만 1행 1와인으로 평탄화한 RFC 4180 UTF-8 CSV 생성.
 * - Gemini 스킬 / NotebookLM이 보유 재고·품종·음용 적기·보관 위치·가격대를 즉시 파악할 수 있는 컬럼 구성
 */
export function buildInStockSheetCsv(
  db: WineDatabase,
  currentYear: number = new Date().getFullYear(),
): InStockSheetBuildResult {
  const locationMap = new Map(db.locations.map((l) => [l.id, l.displayName]));
  const ratingsByWine = calculateWineRatingsMap(db.bottles, db.tastings);

  const inStockByWine = new Map<string, BottleInstance[]>();
  for (const b of db.bottles) {
    if (b.status !== 'IN_STOCK') continue;
    const list = inStockByWine.get(b.wineId) ?? [];
    list.push(b);
    inStockByWine.set(b.wineId, list);
  }

  const rows: Array<{
    sortColor: number;
    country: string;
    region: string;
    name: string;
    vintage: string;
    cells: string[];
  }> = [];

  let totalBottles = 0;

  for (const wine of db.wines) {
    const bottles = inStockByWine.get(wine.id);
    if (!bottles || bottles.length === 0) continue;

    totalBottles += bottles.length;

    const dwStatus = getDrinkingWindowStatus(wine, currentYear);
    const dwRange = formatDrinkingWindowRange(wine) ?? '';
    const dwLabel = dwStatus === 'unset' ? '미입력' : DRINKING_WINDOW_BADGE_META[dwStatus].label;

    const locNames = [
      ...new Set(
        bottles.map((b) => (b.locationId ? locationMap.get(b.locationId) ?? '미지정' : '미지정')),
      ),
    ].join(', ');

    const priceStats = calculateWineGroupPrice(bottles);
    const ratingInfo = ratingsByWine.get(wine.id);
    const primaryGrape = wine.grapes?.[0] ?? '';
    const allGrapes = wine.grapes && wine.grapes.length > 0 ? wine.grapes.join(', ') : '';

    rows.push({
      sortColor: COLOR_SORT_ORDER[wine.color] ?? 9,
      country: wine.country,
      region: wine.region,
      name: wine.name,
      vintage: wine.vintage,
      cells: [
        escapeCsvCell(wine.name, true),
        escapeCsvCell(wine.vintage, true),
        escapeCsvCell(WINE_COLOR_LABELS[wine.color], true),
        escapeCsvCell(wine.country, true),
        escapeCsvCell(wine.region, true),
        escapeCsvCell(wine.subRegion ?? '', true),
        escapeCsvCell(primaryGrape, true),
        escapeCsvCell(allGrapes, true),
        escapeCsvCell(dwRange, true),
        escapeCsvCell(dwLabel, true),
        escapeCsvCell(bottles.length, false),
        escapeCsvCell(locNames, true),
        escapeCsvCell(Math.round(priceStats.avgPrice), false),
        escapeCsvCell(wine.bottleSizeMl, false),
        escapeCsvCell(wine.producer ?? '', true),
        escapeCsvCell(ratingInfo ? ratingInfo.avgRating : '', false),
      ],
    });
  }

  rows.sort(
    (a, b) =>
      a.sortColor - b.sortColor ||
      a.country.localeCompare(b.country, 'ko') ||
      a.region.localeCompare(b.region, 'ko') ||
      a.name.localeCompare(b.name, 'ko') ||
      compareVintage(a.vintage, b.vintage, 'asc'),
  );

  const lines = [CSV_HEADERS.join(','), ...rows.map((r) => r.cells.join(','))];

  return {
    csv: lines.join('\r\n'),
    wineCount: rows.length,
    bottleCount: totalBottles,
  };
}
