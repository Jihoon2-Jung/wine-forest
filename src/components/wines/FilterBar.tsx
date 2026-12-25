import { Clock, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { WINE_COLORS, WINE_COLOR_LABELS, type WineColor } from '@/types/schema';
import {
  useWineStore,
  type DrinkingWindowFilter,
  type InventorySortKey,
  type RatingFilterKey,
} from '@/store/useWineStore';
import { RATING_FILTER_LABELS, RATING_FILTER_OPTIONS } from '@/services/domain/wineHelpers';
import { BottomSheet } from '@/components/common/BottomSheet';
import {
  getWineColorBorderCssVar,
  getWineColorCssVar,
  getWineColorFgCssVar,
} from '@/components/common/WineColorBadge';

export const INVENTORY_SORT_OPTIONS: Array<{ value: InventorySortKey; label: string }> = [
  { value: 'recent_purchase', label: '최근 구입순' },
  { value: 'rating_desc', label: '평점 높은순' },
  { value: 'vintage_asc', label: '빈티지 오래된순' },
  { value: 'vintage_desc', label: '빈티지 최신순' },
  { value: 'price_desc', label: '가격 높은순' },
  { value: 'price_asc', label: '가격 낮은순' },
  { value: 'quantity_desc', label: '보유 수량순' },
  { value: 'name_asc', label: '가나다순' },
];

const DRINKING_WINDOW_CHIP_LABELS: Record<Exclude<DrinkingWindowFilter, ''>, string> = {
  ready_now: '지금 적기',
  closing_soon: '마감 임박',
  past_peak: '적기 경과',
  too_young: '숙성 중',
};

interface FilterBarProps {
  resultCount?: number;
}

export function FilterBar({ resultCount }: FilterBarProps) {
  const db = useWineStore((s) => s.db);
  const filters = useWineStore((s) => s.filters);
  const setFilters = useWineStore((s) => s.setFilters);
  const resetFilters = useWineStore((s) => s.resetFilters);

  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);

  // PC 웹 단축키: '/' 입력 시 검색창 즉시 포커스 (입력 필드·열린 모달 제외)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const active = document.activeElement;
      if (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const { countryCounts, regionCounts, subRegionCounts, grapeCounts, zones } = useMemo(() => {
    if (!db) {
      return {
        countryCounts: [] as Array<[string, number]>,
        regionCounts: [] as Array<[string, number]>,
        subRegionCounts: [] as Array<[string, number]>,
        grapeCounts: [] as Array<[string, number]>,
        zones: [] as string[],
      };
    }

    const wineMap = new Map(db.wines.map((w) => [w.id, w]));
    const cMap = new Map<string, number>();
    const rMap = new Map<string, number>();
    const srMap = new Map<string, number>();
    const gMap = new Map<string, number>();

    for (const b of db.bottles) {
      if (!filters.includeOutOfStock && b.status !== 'IN_STOCK') continue;
      const w = wineMap.get(b.wineId);
      if (!w) continue;

      cMap.set(w.country, (cMap.get(w.country) ?? 0) + 1);

      if (!filters.country || w.country === filters.country) {
        rMap.set(w.region, (rMap.get(w.region) ?? 0) + 1);
      }

      if (
        w.subRegion &&
        (!filters.country || w.country === filters.country) &&
        (!filters.region || w.region === filters.region)
      ) {
        srMap.set(w.subRegion, (srMap.get(w.subRegion) ?? 0) + 1);
      }

      if (w.grapes && w.grapes.length > 0) {
        if (filters.grapePrimaryOnly) {
          const primary = w.grapes[0];
          if (primary) gMap.set(primary, (gMap.get(primary) ?? 0) + 1);
        } else {
          for (const grape of w.grapes) {
            gMap.set(grape, (gMap.get(grape) ?? 0) + 1);
          }
        }
      }
    }

    const zoneSet = new Set<string>();
    for (const loc of [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder)) {
      zoneSet.add(loc.zone);
    }

    const byCountThenName = (a: [string, number], b: [string, number]) =>
      b[1] - a[1] || a[0].localeCompare(b[0], 'ko');

    return {
      countryCounts: [...cMap.entries()].sort(byCountThenName),
      regionCounts: [...rMap.entries()].sort(byCountThenName),
      subRegionCounts: [...srMap.entries()].sort(byCountThenName),
      grapeCounts: [...gMap.entries()].sort(byCountThenName),
      zones: [...zoneSet],
    };
  }, [db, filters.country, filters.region, filters.includeOutOfStock, filters.grapePrimaryOnly]);

  const toggleColor = (color: WineColor) => {
    const exists = filters.colors.includes(color);
    const next = exists
      ? filters.colors.filter((c) => c !== color)
      : [...filters.colors, color];
    setFilters({ colors: next });
  };

  // 바텀 시트 내부에 숨겨진 상세 필터 활성 개수 (메인 칩에 노출된 '지금 적기' 제외)
  const detailFilterCount =
    (filters.country ? 1 : 0) +
    (filters.region ? 1 : 0) +
    (filters.subRegion ? 1 : 0) +
    (filters.grape ? 1 : 0) +
    (filters.zone ? 1 : 0) +
    (filters.drinkingWindow && filters.drinkingWindow !== 'ready_now' ? 1 : 0) +
    (filters.ratingFilter !== 'ALL' ? 1 : 0) +
    (filters.includeOutOfStock ? 1 : 0);

  const hasActiveFilter =
    Boolean(filters.query.trim()) ||
    filters.colors.length > 0 ||
    detailFilterCount > 0 ||
    filters.drinkingWindow === 'ready_now' ||
    filters.sortBy === 'rating_desc';

  const activeDetailChips = useMemo(() => {
    const chips: Array<{ key: string; label: string; onRemove: () => void }> = [];
    if (filters.country) {
      chips.push({
        key: 'country',
        label: filters.country,
        onRemove: () => setFilters({ country: '', region: '', subRegion: '' }),
      });
    }
    if (filters.region) {
      chips.push({
        key: 'region',
        label: filters.region,
        onRemove: () => setFilters({ region: '', subRegion: '' }),
      });
    }
    if (filters.subRegion) {
      chips.push({
        key: 'subRegion',
        label: filters.subRegion,
        onRemove: () => setFilters({ subRegion: '' }),
      });
    }
    if (filters.grape) {
      chips.push({
        key: 'grape',
        label: filters.grapePrimaryOnly ? `${filters.grape}(주품종)` : filters.grape,
        onRemove: () => setFilters({ grape: '', grapePrimaryOnly: false }),
      });
    }
    if (filters.zone) {
      chips.push({
        key: 'zone',
        label: filters.zone === '__UNASSIGNED__' ? '보관: 미지정' : `보관: ${filters.zone}`,
        onRemove: () => setFilters({ zone: '' }),
      });
    }
    if (filters.drinkingWindow && filters.drinkingWindow !== 'ready_now') {
      chips.push({
        key: 'drinkingWindow',
        label: DRINKING_WINDOW_CHIP_LABELS[filters.drinkingWindow],
        onRemove: () => setFilters({ drinkingWindow: '' }),
      });
    }
    if (filters.ratingFilter !== 'ALL') {
      chips.push({
        key: 'ratingFilter',
        label: RATING_FILTER_LABELS[filters.ratingFilter],
        onRemove: () => setFilters({ ratingFilter: 'ALL' }),
      });
    }
    if (filters.includeOutOfStock) {
      chips.push({
        key: 'includeOutOfStock',
        label: '품절 포함',
        onRemove: () => setFilters({ includeOutOfStock: false }),
      });
    }
    return chips;
  }, [filters, setFilters]);

  return (
    <div className="space-y-2">
      {/* 1줄: 검색창 + 상세 필터 버튼 통합 */}
      <div className="flex items-center gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-secondary" />
          <input
            ref={searchInputRef}
            type="search"
            value={filters.query}
            onChange={(e) => setFilters({ query: e.target.value })}
            placeholder="와인명, 품종, 지역, 보관 위치 검색"
            className="w-full rounded-2xl border border-subtle bg-surface py-2.5 pl-10 pr-9 text-base text-primary shadow-card placeholder:text-secondary/70 focus:border-forest focus:outline-none sm:text-sm"
          />
          {filters.query && (
            <button
              type="button"
              onClick={() => setFilters({ query: '' })}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full p-1 text-secondary hover:bg-elevated hover:text-primary"
              aria-label="검색어 지우기"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setIsSheetOpen(true)}
          aria-label="상세 필터"
          title="상세 필터 열기"
          className={`relative inline-flex shrink-0 items-center gap-1.5 rounded-2xl border px-3.5 py-2.5 text-xs font-bold shadow-card transition-colors ${
            detailFilterCount > 0
              ? 'border-forest/60 bg-forest/10 text-forest'
              : 'border-subtle bg-surface text-primary hover:border-forest/40'
          }`}
        >
          <SlidersHorizontal className="h-4 w-4" />
          <span>필터</span>
          {detailFilterCount > 0 && (
            <span className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-forest px-1 text-[10px] font-extrabold text-white tabular-nums">
              {detailFilterCount}
            </span>
          )}
        </button>
      </div>

      {/* 2줄: 빠른 필터 칩 1줄 (전체 / R / W / SP / SW / RO + 지금 적기) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        <button
          type="button"
          onClick={() => setFilters({ colors: [] })}
          className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
            filters.colors.length === 0
              ? 'border-forest bg-forest text-white'
              : 'border-subtle bg-surface text-secondary hover:text-primary'
          }`}
        >
          전체
        </button>

        {WINE_COLORS.map((c) => {
          const active = filters.colors.includes(c);
          const borderVar = getWineColorBorderCssVar(c);
          return (
            <button
              key={c}
              type="button"
              onClick={() => toggleColor(c)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-bold transition-all ${
                active
                  ? 'shadow-sm'
                  : 'border-subtle bg-surface text-secondary hover:text-primary'
              }`}
              style={
                active
                  ? {
                      backgroundColor: getWineColorCssVar(c),
                      color: getWineColorFgCssVar(c),
                      borderColor: borderVar ?? 'transparent',
                    }
                  : undefined
              }
            >
              {!active && (
                <span
                  className="h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: getWineColorCssVar(c),
                    boxShadow: borderVar ? `inset 0 0 0 1px ${borderVar}` : undefined,
                  }}
                />
              )}
              <span>{c}</span>
              <span className="hidden font-medium opacity-85 sm:inline">{WINE_COLOR_LABELS[c]}</span>
            </button>
          );
        })}

        <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-subtle" />

        <button
          type="button"
          onClick={() =>
            setFilters({
              drinkingWindow: filters.drinkingWindow === 'ready_now' ? '' : 'ready_now',
            })
          }
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-3 py-1.5 text-xs font-bold transition-colors ${
            filters.drinkingWindow === 'ready_now'
              ? 'border-status-ok bg-status-ok/15 text-status-ok'
              : 'border-subtle bg-surface text-secondary hover:border-forest hover:text-forest'
          }`}
          title="지금 마시기 좋은 와인만 모아보기"
        >
          <Clock className="h-3.5 w-3.5" />
          <span>지금 적기</span>
        </button>

        {hasActiveFilter && (
          <button
            type="button"
            onClick={resetFilters}
            className="inline-flex shrink-0 items-center gap-1 rounded-full border border-burgundy/30 bg-burgundy/10 px-2.5 py-1.5 text-xs font-bold text-burgundy transition-colors hover:bg-burgundy/15"
            title="모든 필터 초기화"
          >
            <RotateCcw className="h-3 w-3" />
            <span>초기화</span>
          </button>
        )}
      </div>

      {/* 활성 상세 필터 칩 (1탭 개별 해제) */}
      {activeDetailChips.length > 0 && (
        <div
          className="flex flex-wrap items-center gap-1.5 pt-0.5"
          aria-label="적용 중인 상세 필터"
        >
          {activeDetailChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.onRemove}
              aria-label={`${chip.label} 필터 해제`}
              className="inline-flex items-center gap-1 rounded-full border border-forest/35 bg-forest/[0.1] px-2.5 py-1 text-[11px] font-bold text-forest transition-colors hover:bg-forest/15"
            >
              <span>{chip.label}</span>
              <X className="h-3 w-3 opacity-80" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}

      {/* 상세 필터 바텀 시트 */}
      <BottomSheet
        open={isSheetOpen}
        onClose={() => setIsSheetOpen(false)}
        title="상세 필터"
        subtitle={
          detailFilterCount > 0
            ? `상세 조건 ${detailFilterCount}개 적용 중`
            : '산지 · 품종 · 보관 위치 · 음용 적기 · 평점 조건을 선택하세요'
        }
        maxWidthClass="md:max-w-lg"
        footer={
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={!hasActiveFilter}
              onClick={resetFilters}
              className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-xs font-bold text-primary transition-colors hover:bg-surface disabled:cursor-not-allowed disabled:opacity-45"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>필터 초기화</span>
            </button>
            <button
              type="button"
              onClick={() => setIsSheetOpen(false)}
              className="flex-1 rounded-xl bg-forest px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-forest-hover"
            >
              {resultCount !== undefined ? `${resultCount}종 보기` : '적용하기'}
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          {/* 3단계 산지 */}
          <div className="space-y-2">
            <p className="text-xs font-bold text-secondary">산지 (국가 · 지역 · 세부지역)</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <select
                aria-label="국가 필터"
                value={filters.country}
                onChange={(e) => setFilters({ country: e.target.value, region: '', subRegion: '' })}
                className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold tabular-nums focus:border-forest focus:outline-none ${
                  filters.country
                    ? 'border-forest bg-forest/10 text-forest'
                    : 'border-subtle bg-elevated text-primary'
                }`}
              >
                <option value="">국가: 전체</option>
                {filters.country && !countryCounts.some(([c]) => c === filters.country) && (
                  <option value={filters.country}>{filters.country} (0)</option>
                )}
                {countryCounts.map(([country, cnt]) => (
                  <option key={country} value={country}>
                    {country} ({cnt})
                  </option>
                ))}
              </select>

              <select
                aria-label="지역 필터"
                value={filters.region}
                onChange={(e) => setFilters({ region: e.target.value, subRegion: '' })}
                className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold tabular-nums focus:border-forest focus:outline-none ${
                  filters.region
                    ? 'border-forest bg-forest/10 text-forest'
                    : 'border-subtle bg-elevated text-primary'
                }`}
              >
                <option value="">지역: 전체</option>
                {filters.region && !regionCounts.some(([r]) => r === filters.region) && (
                  <option value={filters.region}>{filters.region} (0)</option>
                )}
                {regionCounts.map(([region, cnt]) => (
                  <option key={region} value={region}>
                    {region} ({cnt})
                  </option>
                ))}
              </select>
            </div>

            {(subRegionCounts.length > 0 || Boolean(filters.subRegion)) && (
              <select
                aria-label="세부지역 필터"
                value={filters.subRegion}
                onChange={(e) => setFilters({ subRegion: e.target.value })}
                className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold tabular-nums focus:border-forest focus:outline-none ${
                  filters.subRegion
                    ? 'border-forest bg-forest/10 text-forest'
                    : 'border-subtle bg-elevated text-primary'
                }`}
              >
                <option value="">세부지역: 전체</option>
                {filters.subRegion && !subRegionCounts.some(([sr]) => sr === filters.subRegion) && (
                  <option value={filters.subRegion}>{filters.subRegion} (0)</option>
                )}
                {subRegionCounts.map(([sub, cnt]) => (
                  <option key={sub} value={sub}>
                    {sub} ({cnt})
                  </option>
                ))}
              </select>
            )}

            {/* 국가/지역 선택 시 하위 빠른 칩 */}
            {filters.country && !filters.region && regionCounts.length > 1 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                {regionCounts.slice(0, 12).map(([region, cnt]) => (
                  <button
                    key={region}
                    type="button"
                    onClick={() => setFilters({ region, subRegion: '' })}
                    className="rounded-lg bg-elevated px-2.5 py-1 text-[11px] font-semibold tabular-nums text-secondary transition-colors hover:bg-forest/10 hover:text-forest"
                  >
                    {region} <span className="opacity-75">{cnt}</span>
                  </button>
                ))}
              </div>
            )}

            {filters.region && subRegionCounts.length > 0 && (
              <div className="flex flex-wrap gap-1.5 pt-0.5">
                <button
                  type="button"
                  onClick={() => setFilters({ subRegion: '' })}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition-colors ${
                    !filters.subRegion
                      ? 'bg-forest/15 text-forest'
                      : 'bg-elevated text-secondary hover:text-primary'
                  }`}
                >
                  {filters.region} 전체
                </button>
                {subRegionCounts.slice(0, 16).map(([sub, cnt]) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() => setFilters({ subRegion: filters.subRegion === sub ? '' : sub })}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold tabular-nums transition-colors ${
                      filters.subRegion === sub
                        ? 'bg-forest text-white'
                        : 'bg-elevated text-secondary hover:text-primary'
                    }`}
                  >
                    {sub} <span className="opacity-75">{cnt}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* 품종 필터 */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label htmlFor="filter-grape" className="text-xs font-bold text-secondary">
                품종
              </label>
              <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] font-semibold text-secondary">
                <input
                  type="checkbox"
                  checked={filters.grapePrimaryOnly}
                  onChange={(e) => setFilters({ grapePrimaryOnly: e.target.checked })}
                  className="h-3.5 w-3.5 rounded accent-forest"
                />
                <span>주품종만 일치</span>
              </label>
            </div>
            <select
              id="filter-grape"
              aria-label="품종 필터"
              value={filters.grape}
              onChange={(e) => setFilters({ grape: e.target.value })}
              className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold tabular-nums focus:border-forest focus:outline-none ${
                filters.grape
                  ? 'border-forest bg-forest/10 text-forest'
                  : 'border-subtle bg-elevated text-primary'
              }`}
            >
              <option value="">품종: 전체</option>
              {filters.grape && !grapeCounts.some(([g]) => g === filters.grape) && (
                <option value={filters.grape}>{filters.grape} (0)</option>
              )}
              {grapeCounts.map(([grape, cnt]) => (
                <option key={grape} value={grape}>
                  {grape} ({cnt})
                </option>
              ))}
            </select>
            {grapeCounts.length === 0 && (
              <p className="text-[11px] text-secondary">
                품종이 등록된 와인이 아직 없습니다. 입고 또는 상세 수정에서 품종을 입력해 보세요.
              </p>
            )}
          </div>

          {/* 보관 위치 & 음용 적기 & 평점 */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label htmlFor="filter-zone" className="block text-xs font-bold text-secondary">
                보관 위치
              </label>
              <select
                id="filter-zone"
                aria-label="보관 위치 필터"
                value={filters.zone}
                onChange={(e) => setFilters({ zone: e.target.value })}
                className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold focus:border-forest focus:outline-none ${
                  filters.zone
                    ? 'border-forest bg-forest/10 text-forest'
                    : 'border-subtle bg-elevated text-primary'
                }`}
              >
                <option value="">보관 위치: 전체</option>
                {filters.zone &&
                  filters.zone !== '__UNASSIGNED__' &&
                  !zones.includes(filters.zone) && (
                    <option value={filters.zone}>{filters.zone} (삭제됨)</option>
                  )}
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
                <option value="__UNASSIGNED__">미지정</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="filter-dw" className="block text-xs font-bold text-secondary">
                음용 적기
              </label>
              <select
                id="filter-dw"
                aria-label="음용 적기 필터"
                value={filters.drinkingWindow}
                onChange={(e) =>
                  setFilters({ drinkingWindow: e.target.value as DrinkingWindowFilter })
                }
                className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold focus:border-forest focus:outline-none ${
                  filters.drinkingWindow
                    ? 'border-forest bg-forest/10 text-forest'
                    : 'border-subtle bg-elevated text-primary'
                }`}
              >
                <option value="">음용 적기: 전체</option>
                <option value="ready_now">지금 마시기 좋은 와인</option>
                <option value="closing_soon">마감 임박 (올해~내년)</option>
                <option value="past_peak">적기 경과</option>
                <option value="too_young">숙성 중</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="filter-rating" className="block text-xs font-bold text-secondary">
              평점
            </label>
            <select
              id="filter-rating"
              aria-label="평점 필터"
              value={filters.ratingFilter}
              onChange={(e) => setFilters({ ratingFilter: e.target.value as RatingFilterKey })}
              className={`w-full rounded-xl border px-3 py-2.5 text-xs font-semibold focus:border-forest focus:outline-none ${
                filters.ratingFilter !== 'ALL'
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
          </div>

          {/* 품절 / 소비완료 포함 */}
          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-subtle bg-elevated/60 px-3.5 py-3 text-xs font-semibold text-primary">
            <div>
              <span className="block">품절 / 소비완료 와인 포함</span>
              <span className="mt-0.5 block text-[11px] font-normal text-secondary">
                보유 수량이 0병인 과거 와인도 목록에 함께 표시합니다.
              </span>
            </div>
            <input
              type="checkbox"
              checked={filters.includeOutOfStock}
              onChange={(e) => setFilters({ includeOutOfStock: e.target.checked })}
              className="h-4 w-4 shrink-0 rounded accent-forest"
            />
          </label>
        </div>
      </BottomSheet>
    </div>
  );
}
