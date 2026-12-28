import { ChevronDown, History, RotateCcw, Search, X } from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import type { BottleInstance, TastingRecord, WineMaster } from '@/types/schema';
import {
  matchesRatingFilter,
  RATING_FILTER_OPTIONS,
  type RatingFilterKey,
} from '@/services/domain/wineHelpers';
import { foldLatinAccents, matchesGrapeQuery } from '@/services/domain/grapeDictionary';
import { useWineStore } from '@/store/useWineStore';
import { HistoryCard } from '@/components/history/HistoryCard';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';

interface EnrichedHistoryItem {
  tasting: TastingRecord;
  bottle: BottleInstance;
  wine: WineMaster;
}

type HistorySortBy = 'date_desc' | 'rating_desc' | 'price_desc' | 'price_asc';

const HISTORY_SORT_GROUP_META: Record<
  Exclude<HistorySortBy, 'date_desc'>,
  { monthKey: string; label: string }
> = {
  rating_desc: { monthKey: 'BY_RATING', label: '평점 높은순' },
  price_desc: { monthKey: 'BY_PRICE_DESC', label: '가격 높은순' },
  price_asc: { monthKey: 'BY_PRICE_ASC', label: '가격 낮은순' },
};

const PAGE_SIZE = 50;

export function HistoryPage() {
  const db = useWineStore((s) => s.db);
  const [typeFilter, setTypeFilter] = useState<'ALL' | 'CONSUMED' | 'GIFTED'>('ALL');
  const [yearFilter, setYearFilter] = useState<string>('ALL');
  const [ratingFilter, setRatingFilter] = useState<RatingFilterKey>('ALL');
  const [noteFilter, setNoteFilter] = useState<'ALL' | 'NO_NOTE' | 'HAS_NOTE'>('ALL');
  const [sortBy, setSortBy] = useState<HistorySortBy>('date_desc');
  const [query, setQuery] = useState('');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [selectedWineId, setSelectedWineId] = useState<string | null>(null);
  const deferredQuery = useDeferredValue(query.trim().toLowerCase());

  const hasActiveFilter =
    typeFilter !== 'ALL' ||
    yearFilter !== 'ALL' ||
    ratingFilter !== 'ALL' ||
    noteFilter !== 'ALL' ||
    sortBy !== 'date_desc' ||
    Boolean(query.trim());

  const resetHistoryFilters = () => {
    setTypeFilter('ALL');
    setYearFilter('ALL');
    setRatingFilter('ALL');
    setNoteFilter('ALL');
    setSortBy('date_desc');
    setQuery('');
  };

  const handleRatingFilterChange = (next: RatingFilterKey) => {
    setRatingFilter(next);
    if (next === 'UNRATED' && sortBy === 'rating_desc') {
      setSortBy('date_desc');
    }
  };

  const handleSortByChange = (next: HistorySortBy) => {
    setSortBy(next);
    if (next === 'rating_desc' && ratingFilter === 'UNRATED') {
      setRatingFilter('ALL');
    }
  };

  useEffect(() => {
    setVisibleLimit(PAGE_SIZE);
  }, [typeFilter, yearFilter, ratingFilter, noteFilter, sortBy, deferredQuery]);

  const { years, groupedTimeline, totalCount, displayedCount, sortedLocations } = useMemo(() => {
    if (!db) {
      return {
        years: [] as string[],
        groupedTimeline: [] as Array<{
          monthKey: string;
          label: string;
          items: EnrichedHistoryItem[];
          totalInGroup: number;
        }>,
        totalCount: 0,
        displayedCount: 0,
        sortedLocations: [],
      };
    }

    const wineMap = new Map(db.wines.map((w) => [w.id, w]));
    const bottleMap = new Map(db.bottles.map((b) => [b.id, b]));
    const yearSet = new Set<string>();

    const allItems: EnrichedHistoryItem[] = [];
    for (const tasting of db.tastings) {
      const bottle = bottleMap.get(tasting.bottleId);
      if (!bottle || bottle.status === 'IN_STOCK') continue;
      const wine = wineMap.get(bottle.wineId);
      if (!wine) continue;
      if (tasting.eventDate) {
        yearSet.add(tasting.eventDate.slice(0, 4));
      }
      allItems.push({ tasting, bottle, wine });
    }

    const filtered = allItems.filter(({ tasting, wine }) => {
      if (typeFilter !== 'ALL' && tasting.type !== typeFilter) return false;
      if (yearFilter !== 'ALL') {
        if (yearFilter === 'UNKNOWN') {
          if (tasting.eventDate !== null) return false;
        } else if (!tasting.eventDate?.startsWith(yearFilter)) {
          return false;
        }
      }
      if (!matchesRatingFilter(tasting.rating, ratingFilter)) return false;
      // 평점 높은순 정렬 시 별점 없는 기록은 제외 (별점 없음은 평점 필터의 '별점 없음'으로 분리 조회)
      if (
        sortBy === 'rating_desc' &&
        (typeof tasting.rating !== 'number' || !Number.isFinite(tasting.rating))
      ) {
        return false;
      }
      if (noteFilter !== 'ALL') {
        const hasNote = Boolean(tasting.tastingNote?.trim());
        if (noteFilter === 'NO_NOTE' && hasNote) return false;
        if (noteFilter === 'HAS_NOTE' && !hasNote) return false;
      }
      if (deferredQuery && !matchesGrapeQuery(wine.grapes, deferredQuery)) {
        const hay = foldLatinAccents(
          `${wine.name} ${wine.country} ${wine.region} ${wine.subRegion ?? ''} ${wine.vintage} ${tasting.occasion ?? ''} ${tasting.companions ?? ''} ${tasting.tastingNote ?? ''} ${tasting.memo ?? ''}`,
        );
        if (!hay.includes(foldLatinAccents(deferredQuery))) return false;
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortBy === 'rating_desc') {
        const ra = a.tasting.rating ?? -1;
        const rb = b.tasting.rating ?? -1;
        if (ra !== rb) return rb - ra;
      } else if (sortBy === 'price_desc' || sortBy === 'price_asc') {
        const pa = a.bottle.purchasePrice;
        const pb = b.bottle.purchasePrice;
        const aHasPrice = pa > 0;
        const bHasPrice = pb > 0;
        // 가격 미입력/증정품(0원)은 정렬 방향과 무관하게 제외하지 않고 맨 뒤에 배치
        if (aHasPrice !== bHasPrice) return aHasPrice ? -1 : 1;
        if (pa !== pb) return sortBy === 'price_desc' ? pb - pa : pa - pb;
      }
      const da = a.tasting.eventDate ?? '0000-00-00';
      const dbDate = b.tasting.eventDate ?? '0000-00-00';
      if (da !== dbDate) return dbDate.localeCompare(da);
      return b.tasting.createdAt.localeCompare(a.tasting.createdAt);
    });

    const sliced = filtered.slice(0, visibleLimit);

    // 평점순·가격순 정렬 시 단일 랭킹 그룹, 날짜순 정렬 시 월별 그룹('날짜 미상' 최하단)
    if (sortBy !== 'date_desc') {
      const { monthKey, label } = HISTORY_SORT_GROUP_META[sortBy];
      return {
        years: [...yearSet].sort((a, b) => b.localeCompare(a)),
        groupedTimeline:
          sliced.length > 0
            ? [
                {
                  monthKey,
                  label,
                  items: sliced,
                  totalInGroup: filtered.length,
                },
              ]
            : [],
        totalCount: filtered.length,
        displayedCount: sliced.length,
        sortedLocations: [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder),
      };
    }

    // 전체 필터링 결과의 월별 총 건수를 먼저 집계 (페이지네이션 경계 월 카운트 오차 방지)
    const fullMonthTotals = new Map<string, number>();
    for (const item of filtered) {
      const monthKey = item.tasting.eventDate ? item.tasting.eventDate.slice(0, 7) : 'UNKNOWN';
      fullMonthTotals.set(monthKey, (fullMonthTotals.get(monthKey) ?? 0) + 1);
    }

    // M4 보강: eventDate === null은 최하단 '날짜 미상' 그룹으로 분리
    const groupsMap = new Map<string, EnrichedHistoryItem[]>();
    for (const item of sliced) {
      const monthKey = item.tasting.eventDate ? item.tasting.eventDate.slice(0, 7) : 'UNKNOWN';
      const list = groupsMap.get(monthKey) ?? [];
      list.push(item);
      groupsMap.set(monthKey, list);
    }

    const timeline = [...groupsMap.entries()]
      .sort(([a], [b]) => {
        if (a === 'UNKNOWN') return 1;
        if (b === 'UNKNOWN') return -1;
        return b.localeCompare(a);
      })
      .map(([monthKey, items]) => {
        const label =
          monthKey === 'UNKNOWN'
            ? '날짜 미상'
            : `${monthKey.slice(0, 4)}년 ${Number(monthKey.slice(5, 7))}월`;
        return {
          monthKey,
          label,
          items,
          totalInGroup: fullMonthTotals.get(monthKey) ?? items.length,
        };
      });

    return {
      years: [...yearSet].sort((a, b) => b.localeCompare(a)),
      groupedTimeline: timeline,
      totalCount: filtered.length,
      displayedCount: sliced.length,
      sortedLocations: [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder),
    };
  }, [db, typeFilter, yearFilter, ratingFilter, noteFilter, sortBy, deferredQuery, visibleLimit]);

  if (!db) return null;

  return (
    <div className="space-y-4">
      {/* 상단 필터 */}
      <div className="space-y-3 rounded-2xl border border-subtle bg-surface p-4 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-primary">소비 · 선물 이력</h2>
            <p className="text-xs text-secondary tabular-nums">총 {totalCount}병 기록됨</p>
          </div>

          <div className="flex items-center gap-1.5">
            {(
              [
                ['ALL', '전체'],
                ['CONSUMED', '🍷 소비완료'],
                ['GIFTED', '🎁 선물·양도'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setTypeFilter(key)}
                className={`rounded-full border px-3 py-1 text-xs font-bold transition-colors ${
                  typeFilter === key
                    ? 'border-forest bg-forest text-white'
                    : 'border-subtle bg-elevated text-secondary hover:text-primary'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary" />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="와인명, 품종, 모임, 동반자, 시음노트, 메모 검색..."
              className="w-full rounded-xl border border-subtle bg-elevated py-2 pl-9 pr-8 text-base text-primary focus:border-forest focus:outline-none sm:text-xs"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1 text-secondary hover:bg-surface hover:text-primary"
                aria-label="이력 검색어 지우기"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          <select
            aria-label="연도 필터"
            value={yearFilter}
            onChange={(e) => setYearFilter(e.target.value)}
            className="rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-semibold tabular-nums text-primary focus:border-forest focus:outline-none"
          >
            <option value="ALL">연도: 전체</option>
            {yearFilter !== 'ALL' && yearFilter !== 'UNKNOWN' && !years.includes(yearFilter) && (
              <option value={yearFilter}>{yearFilter}년 (0)</option>
            )}
            {years.map((y) => (
              <option key={y} value={y}>
                {y}년
              </option>
            ))}
            <option value="UNKNOWN">날짜 미상</option>
          </select>

          <select
            aria-label="평점 필터"
            value={ratingFilter}
            onChange={(e) => handleRatingFilterChange(e.target.value as RatingFilterKey)}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold focus:border-forest focus:outline-none ${
              ratingFilter !== 'ALL'
                ? 'border-gold bg-gold/10 text-gold'
                : 'border-subtle bg-elevated text-primary'
            }`}
          >
            {RATING_FILTER_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            aria-label="후기 필터"
            value={noteFilter}
            onChange={(e) => setNoteFilter(e.target.value as 'ALL' | 'NO_NOTE' | 'HAS_NOTE')}
            className={`rounded-xl border px-3 py-2 text-xs font-semibold focus:border-forest focus:outline-none ${
              noteFilter !== 'ALL'
                ? 'border-gold bg-gold/10 text-gold'
                : 'border-subtle bg-elevated text-primary'
            }`}
          >
            <option value="ALL">후기: 전체</option>
            <option value="NO_NOTE">후기 없음</option>
            <option value="HAS_NOTE">후기 있음</option>
          </select>

          <select
            aria-label="이력 정렬"
            value={sortBy}
            onChange={(e) => handleSortByChange(e.target.value as HistorySortBy)}
            className="rounded-xl border border-subtle bg-elevated px-3 py-2 text-xs font-semibold text-primary focus:border-forest focus:outline-none"
          >
            <option value="date_desc">최신순</option>
            <option value="rating_desc">평점 높은순</option>
            <option value="price_desc">가격 높은순</option>
            <option value="price_asc">가격 낮은순</option>
          </select>

          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetHistoryFilters}
              className="inline-flex items-center gap-1 rounded-xl border border-burgundy/30 bg-burgundy/10 px-3 py-2 text-xs font-bold text-burgundy transition-colors hover:bg-burgundy/15"
              title="이력 필터 초기화"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>초기화</span>
            </button>
          )}
        </div>
      </div>

      {/* 월별 그룹 타임라인 */}
      {groupedTimeline.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-3xl border border-dashed border-subtle bg-surface/60 px-6 py-16 text-center">
          <History className="h-8 w-8 text-secondary" />
          <p className="mt-3 text-sm font-bold text-primary">
            {hasActiveFilter ? '조건에 맞는 이력이 없습니다' : '표시할 이력이 없습니다'}
          </p>
          <p className="mt-1 text-xs text-secondary">
            {hasActiveFilter
              ? '검색어나 필터 조건을 초기화해 보세요.'
              : '와인 목록에서 병을 소비하거나 선물 처리하면 이곳에 타임라인으로 기록됩니다.'}
          </p>
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetHistoryFilters}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-surface px-4 py-2 text-xs font-bold text-primary hover:bg-elevated"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>필터 초기화</span>
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6">
          {groupedTimeline.map((group) => (
            <section key={group.monthKey} className="space-y-2.5">
              <div className="flex items-center justify-between px-1">
                <h3 className="text-sm font-extrabold text-primary tabular-nums">
                  {group.label}{' '}
                  <span className="font-semibold text-secondary">
                    (
                    {group.items.length < group.totalInGroup
                      ? `${group.items.length}/${group.totalInGroup}병`
                      : `${group.items.length}병`}
                    )
                  </span>
                </h3>
              </div>
              <div className="space-y-2">
                {group.items.map((item) => (
                  <HistoryCard
                    key={item.tasting.id}
                    tasting={item.tasting}
                    bottle={item.bottle}
                    wine={item.wine}
                    locations={sortedLocations}
                    onOpenWineDetail={setSelectedWineId}
                  />
                ))}
              </div>
            </section>
          ))}

          {/* T2 보강: 최근 50건씩 점진적 렌더링으로 모바일 60fps 확보 */}
          {displayedCount < totalCount && (
            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              <button
                type="button"
                onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-surface px-4 py-2.5 text-xs font-bold text-primary shadow-card transition-colors hover:border-forest hover:text-forest"
              >
                <ChevronDown className="h-4 w-4" />
                <span>
                  이전 이력 {Math.min(PAGE_SIZE, totalCount - displayedCount)}건 더보기 (남은{' '}
                  {totalCount - displayedCount}건)
                </span>
              </button>
              <button
                type="button"
                onClick={() => setVisibleLimit(totalCount)}
                className="rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-xs font-semibold text-secondary hover:text-primary"
              >
                전체 {totalCount}건 보기
              </button>
            </div>
          )}
        </div>
      )}
      <WineDetailSheet wineId={selectedWineId} onClose={() => setSelectedWineId(null)} />
    </div>
  );
}
