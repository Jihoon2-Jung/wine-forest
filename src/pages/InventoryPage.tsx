import { ChevronDown, LayoutGrid, List, Plus, RotateCcw, Share2, Sparkles, Wine } from 'lucide-react';
import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { WINE_COLOR_LABELS, type BottleInstance } from '@/types/schema';
import { calculateWineGroupPrice } from '@/services/analytics/statsCalculator';
import {
  calculateWineRatingsMap,
  compareVintage,
  getDrinkingWindowStatus,
  matchesRatingFilter,
  RATING_FILTER_LABELS,
} from '@/services/domain/wineHelpers';
import { foldLatinAccents, matchesGrapeQuery } from '@/services/domain/grapeDictionary';
import {
  useWineStore,
  type InventoryFilters,
  type InventorySortKey,
} from '@/store/useWineStore';
import { PriceText } from '@/components/common/PriceText';
import { FilterBar, INVENTORY_SORT_OPTIONS } from '@/components/wines/FilterBar';
import { QuickConsumeModal } from '@/components/wines/QuickConsumeModal';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { WineGroupCard, type WineGroupItem } from '@/components/wines/WineGroupCard';

const ShareListModal = lazy(() =>
  import('@/components/wines/ShareListModal').then((m) => ({ default: m.ShareListModal })),
);
const WineSommelierSheet = lazy(() =>
  import('@/components/wines/WineSommelierSheet').then((m) => ({ default: m.WineSommelierSheet })),
);

const DRINKING_WINDOW_FILTER_LABELS: Record<
  Exclude<InventoryFilters['drinkingWindow'], ''>,
  string
> = {
  ready_now: '지금 적기',
  closing_soon: '마감 임박',
  past_peak: '적기 경과',
  too_young: '숙성 중',
};

export function buildFilterSummaryText(filters: InventoryFilters): string | undefined {
  const parts: string[] = [];
  if (filters.colors.length > 0) {
    parts.push(filters.colors.map((c) => WINE_COLOR_LABELS[c]).join('·'));
  }
  const originParts = [filters.country, filters.region, filters.subRegion].filter(Boolean);
  if (originParts.length > 0) {
    parts.push(originParts.join(' · '));
  }
  if (filters.grape) {
    parts.push(filters.grapePrimaryOnly ? `${filters.grape}(주품종)` : filters.grape);
  }
  if (filters.zone) {
    parts.push(filters.zone === '__UNASSIGNED__' ? '보관 위치 미지정' : filters.zone);
  }
  if (filters.drinkingWindow) {
    parts.push(DRINKING_WINDOW_FILTER_LABELS[filters.drinkingWindow]);
  }
  if (filters.ratingFilter !== 'ALL') {
    parts.push(RATING_FILTER_LABELS[filters.ratingFilter]);
  }
  if (filters.query.trim()) {
    parts.push(`검색 "${filters.query.trim()}"`);
  }
  if (filters.includeOutOfStock) {
    parts.push('품절 포함');
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

const COMPACT_VIEW_STORAGE_KEY = 'jh-wine-forest-compact-view';

function loadInitialCompactView(): boolean {
  try {
    if (typeof window !== 'undefined' && typeof window.localStorage?.getItem === 'function') {
      return window.localStorage.getItem(COMPACT_VIEW_STORAGE_KEY) === 'true';
    }
  } catch {
    // ignore storage errors
  }
  return false;
}

export function InventoryPage() {
  const db = useWineStore((s) => s.db);
  const filters = useWineStore((s) => s.filters);
  const setFilters = useWineStore((s) => s.setFilters);
  const resetFilters = useWineStore((s) => s.resetFilters);
  const openQuickAdd = useWineStore((s) => s.openQuickAdd);
  const isShareModalOpen = useWineStore((s) => s.isShareModalOpen);
  const openShareModal = useWineStore((s) => s.openShareModal);
  const closeShareModal = useWineStore((s) => s.closeShareModal);
  const requestOpenCellarShelf = useWineStore((s) => s.requestOpenCellarShelf);
  const showToast = useWineStore((s) => s.showToast);

  const [selectedWineId, setSelectedWineId] = useState<string | null>(null);
  const [quickConsumeWineId, setQuickConsumeWineId] = useState<string | null>(null);
  const [sommelierOpen, setSommelierOpen] = useState(false);
  const [compactView, setCompactView] = useState<boolean>(loadInitialCompactView);
  const [swipedWineId, setSwipedWineId] = useState<string | null>(null);

  const updateCompactView = (next: boolean) => {
    setCompactView(next);
    setSwipedWineId(null);
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage?.setItem === 'function') {
        window.localStorage.setItem(COMPACT_VIEW_STORAGE_KEY, String(next));
      }
    } catch {
      // ignore storage errors
    }
  };

  useEffect(() => () => closeShareModal(), [closeShareModal]);

  // 목록 스크롤 시작 시 열려있던 스와이프 카드 자동 닫힘
  useEffect(() => {
    if (!swipedWineId) return;
    const handleScroll = () => setSwipedWineId(null);
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, [swipedWineId]);

  const filterSummary = useMemo(() => buildFilterSummaryText(filters), [filters]);

  const deferredQuery = useDeferredValue(filters.query.trim().toLowerCase());

  const { groups, totalVisibleBottles, totalVisibleValue } = useMemo(() => {
    if (!db) {
      return { groups: [] as WineGroupItem[], totalVisibleBottles: 0, totalVisibleValue: 0 };
    }

    const locationMap = new Map(db.locations.map((l) => [l.id, l]));
    const ratingsByWine = calculateWineRatingsMap(db.bottles, db.tastings);
    const bottlesByWine = new Map<string, BottleInstance[]>();
    for (const b of db.bottles) {
      const list = bottlesByWine.get(b.wineId) ?? [];
      list.push(b);
      bottlesByWine.set(b.wineId, list);
    }

    const result: WineGroupItem[] = [];
    let visibleBottleCount = 0;
    let visibleValue = 0;

    for (const wine of db.wines) {
      const allBottles = bottlesByWine.get(wine.id) ?? [];
      const inStockAll = allBottles.filter((b) => b.status === 'IN_STOCK');

      // 구역 필터가 있을 때는 해당 구역에 있는 보유 병 기준으로 필터링
      const matchingInStock = filters.zone
        ? inStockAll.filter((b) => {
            if (filters.zone === '__UNASSIGNED__') return b.locationId === null;
            const loc = b.locationId ? locationMap.get(b.locationId) : undefined;
            return loc?.zone === filters.zone;
          })
        : inStockAll;

      if (!filters.includeOutOfStock && matchingInStock.length === 0) continue;
      if (filters.zone && matchingInStock.length === 0) continue;

      if (filters.colors.length > 0 && !filters.colors.includes(wine.color)) continue;
      if (filters.country && wine.country !== filters.country) continue;
      if (filters.region && wine.region !== filters.region) continue;
      if (filters.subRegion && wine.subRegion !== filters.subRegion) continue;
      if (filters.grape) {
        const wineGrapes = wine.grapes ?? [];
        const matchedGrape = filters.grapePrimaryOnly
          ? wineGrapes[0] === filters.grape
          : wineGrapes.includes(filters.grape);
        if (!matchedGrape) continue;
      }
      if (filters.drinkingWindow) {
        const dwStatus = getDrinkingWindowStatus(wine);
        if (filters.drinkingWindow === 'ready_now') {
          if (dwStatus !== 'ready' && dwStatus !== 'closing_soon') continue;
        } else if (dwStatus !== filters.drinkingWindow) {
          continue;
        }
      }

      const ratingInfo = ratingsByWine.get(wine.id);
      const avgRating = ratingInfo?.avgRating ?? null;
      const ratedCount = ratingInfo?.ratedCount ?? 0;

      if (!matchesRatingFilter(avgRating, filters.ratingFilter)) continue;
      // 평점 높은순 정렬 시 별점 없는 와인은 제외 (별점 없음은 평점 필터의 '별점 없음'으로 분리 조회)
      if (filters.sortBy === 'rating_desc' && avgRating === null) continue;

      // 통합 검색 (와인명, 생산자, 국가, 지역, 세부지역, 품종[한/영/약어], 빈티지, 구매처, 보관 위치, 메모 — 영문 악센트 무시)
      if (deferredQuery && !matchesGrapeQuery(wine.grapes, deferredQuery)) {
        const bottleTokens = (matchingInStock.length > 0 ? matchingInStock : allBottles)
          .map((b) => {
            const locName = b.locationId ? locationMap.get(b.locationId)?.displayName ?? '' : '미지정';
            return `${b.purchaseSource} ${b.memo ?? ''} ${b.fxNote ?? ''} ${locName}`;
          })
          .join(' ');
        const haystack = foldLatinAccents(
          `${wine.name} ${wine.producer ?? ''} ${wine.country} ${wine.region} ${wine.subRegion ?? ''} ${wine.vintage} ${bottleTokens}`,
        );
        if (!haystack.includes(foldLatinAccents(deferredQuery))) continue;
      }

      // 보관 위치 요약
      const locNames = [
        ...new Set(
          matchingInStock.map((b) =>
            b.locationId ? locationMap.get(b.locationId)?.displayName ?? '미지정' : '미지정',
          ),
        ),
      ];
      const locationSummary =
        locNames.length === 0
          ? '보유 없음'
          : locNames.length === 1
            ? locNames[0]
            : `${locNames[0]} 외 ${locNames.length - 1}곳`;

      const latestPurchaseDate = (matchingInStock.length > 0 ? matchingInStock : allBottles)
        .map((b) => b.purchaseDate ?? '0000-00-00')
        .sort()
        .at(-1) ?? '0000-00-00';

      result.push({
        wine,
        inStockBottles: matchingInStock,
        allBottles,
        locationSummary,
        latestPurchaseDate,
        avgRating,
        ratedCount,
      });

      visibleBottleCount += matchingInStock.length;
      for (const b of matchingInStock) {
        visibleValue += b.purchasePrice;
      }
    }

    // 정렬
    result.sort((a, b) => {
      switch (filters.sortBy) {
        case 'rating_desc': {
          const ra = a.avgRating ?? -1;
          const rb = b.avgRating ?? -1;
          if (ra !== rb) return rb - ra;
          return (
            (b.ratedCount ?? 0) - (a.ratedCount ?? 0) ||
            b.latestPurchaseDate.localeCompare(a.latestPurchaseDate) ||
            a.wine.name.localeCompare(b.wine.name, 'ko')
          );
        }
        case 'vintage_asc':
          return (
            compareVintage(a.wine.vintage, b.wine.vintage, 'asc') ||
            a.wine.name.localeCompare(b.wine.name, 'ko')
          );
        case 'vintage_desc':
          return (
            compareVintage(a.wine.vintage, b.wine.vintage, 'desc') ||
            a.wine.name.localeCompare(b.wine.name, 'ko')
          );
        case 'price_desc': {
          const pa = calculateWineGroupPrice(a.inStockBottles.length ? a.inStockBottles : a.allBottles).avgPrice;
          const pb = calculateWineGroupPrice(b.inStockBottles.length ? b.inStockBottles : b.allBottles).avgPrice;
          return pb - pa;
        }
        case 'price_asc': {
          const pa = calculateWineGroupPrice(a.inStockBottles.length ? a.inStockBottles : a.allBottles).avgPrice;
          const pb = calculateWineGroupPrice(b.inStockBottles.length ? b.inStockBottles : b.allBottles).avgPrice;
          return pa - pb;
        }
        case 'quantity_desc':
          return (
            b.inStockBottles.length - a.inStockBottles.length ||
            a.wine.name.localeCompare(b.wine.name, 'ko')
          );
        case 'name_asc':
          return a.wine.name.localeCompare(b.wine.name, 'ko');
        case 'recent_purchase':
        default:
          return (
            b.latestPurchaseDate.localeCompare(a.latestPurchaseDate) ||
            a.wine.name.localeCompare(b.wine.name, 'ko')
          );
      }
    });

    return {
      groups: result,
      totalVisibleBottles: visibleBottleCount,
      totalVisibleValue: visibleValue,
    };
  }, [db, filters, deferredQuery]);

  const quickConsumeTarget = useMemo(() => {
    if (!db || !quickConsumeWineId) return null;
    const fromGroups = groups.find((g) => g.wine.id === quickConsumeWineId);
    if (fromGroups) {
      return { wine: fromGroups.wine, bottles: fromGroups.inStockBottles };
    }
    const wine = db.wines.find((w) => w.id === quickConsumeWineId) ?? null;
    if (!wine) return null;
    const bottles = db.bottles.filter(
      (b) => b.wineId === quickConsumeWineId && b.status === 'IN_STOCK',
    );
    return { wine, bottles };
  }, [db, groups, quickConsumeWineId]);

  useEffect(() => {
    if (isShareModalOpen && groups.length === 0) {
      closeShareModal();
      showToast('현재 조건에 공유할 와인이 없습니다.', 'info');
    }
  }, [isShareModalOpen, groups.length, closeShareModal, showToast]);

  if (!db) return null;

  const hasAnyWineInCellar = db.wines.length > 0;
  const hasInStockWines = db.bottles.some((b) => b.status === 'IN_STOCK');

  return (
    <div className="space-y-3">
      {/* 검색 + 상세 필터(바텀시트) + 빠른 필터 칩 1줄 */}
      <FilterBar resultCount={groups.length} />

      {/* 슬림 요약 텍스트 바 + 정렬 드롭다운 (테두리 박스 제거) */}
      <div className="flex items-center justify-between gap-2 px-0.5 pt-0.5">
        <div className="flex min-w-0 items-baseline gap-1.5 text-xs">
          <span className="shrink-0 font-bold text-primary tabular-nums">
            <strong className="text-forest">{totalVisibleBottles}병</strong> · {groups.length}종
          </span>
          <span className="text-subtle">|</span>
          <span className="truncate text-secondary">
            <span className="hidden sm:inline">보유 </span>총액{' '}
            <PriceText value={totalVisibleValue} className="font-bold text-primary" />
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {/* AI 소믈리에 페어링·오픈 추천 버튼 */}
          <button
            type="button"
            disabled={!hasInStockWines}
            onClick={() => setSommelierOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-gold/45 bg-gold/[0.12] px-2.5 py-1 text-xs font-bold text-primary transition-colors hover:bg-gold/25 disabled:cursor-not-allowed disabled:opacity-45"
            title="보유 중인 와인과 시음 적기를 바탕으로 오늘 마실 와인을 추천받습니다"
          >
            <Sparkles className="h-3.5 w-3.5 text-gold" />
            <span className="sm:hidden">소믈리에</span>
            <span className="hidden sm:inline">AI 소믈리에</span>
          </button>

          {/* 정렬 드롭다운 */}
          <div className="relative inline-flex items-center">
            <select
              aria-label="정렬 기준"
              value={filters.sortBy}
              onChange={(e) => setFilters({ sortBy: e.target.value as InventorySortKey })}
              className="appearance-none rounded-lg border border-subtle/80 bg-surface/85 py-1 pl-2.5 pr-6 text-xs font-semibold text-primary focus:border-forest focus:outline-none"
            >
              {INVENTORY_SORT_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute right-1.5 h-3.5 w-3.5 text-secondary" />
          </div>

          {/* 모바일용 카드/컴팩트 보기 전환 토글 */}
          <button
            type="button"
            onClick={() => updateCompactView(!compactView)}
            aria-label={compactView ? '카드 보기로 전환' : '컴팩트 보기로 전환'}
            title={compactView ? '카드 보기' : '컴팩트 보기'}
            className={`inline-flex items-center justify-center rounded-lg border p-1.5 transition-colors md:hidden ${
              compactView
                ? 'border-forest/50 bg-forest/10 text-forest'
                : 'border-subtle/80 bg-surface/85 text-secondary hover:text-primary'
            }`}
          >
            {compactView ? <LayoutGrid className="h-3.5 w-3.5" /> : <List className="h-3.5 w-3.5" />}
          </button>

          {/* 데스크톱(lg+)용 공유 버튼 (모바일에서는 TopHeader 우측 아이콘으로 통합) */}
          <button
            type="button"
            disabled={groups.length === 0}
            onClick={openShareModal}
            className="hidden items-center gap-1 rounded-lg border border-forest/30 bg-forest/10 px-2.5 py-1 text-xs font-bold text-forest transition-colors hover:bg-forest hover:text-white disabled:cursor-not-allowed disabled:opacity-45 lg:inline-flex"
            title="현재 필터링된 와인 리스트를 읽기 전용 링크로 공유"
          >
            <Share2 className="h-3.5 w-3.5" />
            <span>공유</span>
          </button>

          {/* 데스크톱 밀도 전환 */}
          <div className="hidden items-center gap-0.5 rounded-lg border border-subtle bg-elevated p-0.5 md:flex">
            <button
              type="button"
              onClick={() => updateCompactView(false)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                !compactView ? 'bg-surface text-primary shadow-sm' : 'text-secondary hover:text-primary'
              }`}
            >
              <LayoutGrid className="h-3 w-3" />
              <span>카드</span>
            </button>
            <button
              type="button"
              onClick={() => updateCompactView(true)}
              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors ${
                compactView ? 'bg-surface text-primary shadow-sm' : 'text-secondary hover:text-primary'
              }`}
            >
              <List className="h-3 w-3" />
              <span>컴팩트</span>
            </button>
          </div>
        </div>
      </div>

      {/* 와인 카드 그리드 / 리스트 */}
      {groups.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-subtle bg-surface/60 px-6 py-16 text-center">
          <div className="flex h-14 w-14 items-center justify-center rounded-2xl bg-forest/10 text-forest">
            <Wine className="h-7 w-7" />
          </div>
          <h3 className="mt-4 text-base font-bold text-primary">
            {hasAnyWineInCellar ? '조건에 맞는 와인이 없습니다' : '표시할 와인이 없습니다'}
          </h3>
          <p className="mt-1 max-w-sm text-xs text-secondary">
            {hasAnyWineInCellar
              ? '검색어나 필터 조건을 초기화하거나 완화해 보세요.'
              : '새로운 와인을 셀러에 입고해 보세요.'}
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
            {hasAnyWineInCellar && (
              <button
                type="button"
                onClick={resetFilters}
                className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-surface px-4 py-2.5 text-sm font-bold text-primary hover:bg-elevated"
              >
                <RotateCcw className="h-4 w-4" />
                <span>필터 초기화</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => openQuickAdd(null)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-4 py-2.5 text-sm font-bold text-white hover:bg-forest-hover"
            >
              <Plus className="h-4 w-4" />
              <span>{hasAnyWineInCellar ? '와인 입고하기' : '첫 와인 입고하기'}</span>
            </button>
          </div>
        </div>
      ) : compactView ? (
        <div className="space-y-2">
          {groups.map((group) => (
            <WineGroupCard
              key={group.wine.id}
              group={group}
              compact
              onOpenDetail={setSelectedWineId}
              onQuickConsume={(g) => setQuickConsumeWineId(g.wine.id)}
            />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {groups.map((group) => (
            <WineGroupCard
              key={group.wine.id}
              group={group}
              isSwipeOpen={swipedWineId === group.wine.id}
              onSwipeOpenChange={setSwipedWineId}
              onOpenDetail={setSelectedWineId}
              onQuickConsume={(g) => setQuickConsumeWineId(g.wine.id)}
            />
          ))}
        </div>
      )}

      {/* 상세 바텀시트 */}
      <WineDetailSheet wineId={selectedWineId} onClose={() => setSelectedWineId(null)} />

      {/* 빠른 소비/선물 모달 */}
      <QuickConsumeModal
        open={Boolean(quickConsumeTarget)}
        wine={quickConsumeTarget?.wine ?? null}
        bottles={quickConsumeTarget?.bottles ?? []}
        onClose={() => setQuickConsumeWineId(null)}
      />

      {/* 읽기 전용 리스트 공유 모달 (열릴 때 지연 로드) */}
      {isShareModalOpen && groups.length > 0 && (
        <Suspense fallback={null}>
          <ShareListModal
            open={isShareModalOpen}
            onClose={closeShareModal}
            groups={groups}
            filterSummary={filterSummary}
          />
        </Suspense>
      )}

      {/* 보유 와인 기반 AI 소믈리에 페어링·오픈 추천 시트 (열릴 때 지연 로드) */}
      {sommelierOpen && (
        <Suspense fallback={null}>
          <WineSommelierSheet
            open={sommelierOpen}
            onClose={() => setSommelierOpen(false)}
            onOpenDetail={(wineId) => setSelectedWineId(wineId)}
            onQuickConsume={(wineId) => setQuickConsumeWineId(wineId)}
            onOpenCellarShelf={(locationId) => requestOpenCellarShelf(locationId)}
          />
        </Suspense>
      )}
    </div>
  );
}
