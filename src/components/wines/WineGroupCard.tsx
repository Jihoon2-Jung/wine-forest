import { MapPin, Wine } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { WINE_COLOR_LABELS, type BottleInstance, type WineMaster } from '@/types/schema';
import { calculateWineGroupPrice } from '@/services/analytics/statsCalculator';
import {
  DRINKING_WINDOW_BADGE_META,
  formatBottleSizeBadge,
  formatCompactDrinkingWindowRange,
  formatDrinkingWindowRange,
  formatWineOrigin,
  getDrinkingWindowStatus,
} from '@/services/domain/wineHelpers';
import { useWineStore } from '@/store/useWineStore';
import { PriceText } from '@/components/common/PriceText';
import { StarRatingBadge } from '@/components/common/StarRating';
import {
  getWineColorBorderCssVar,
  getWineColorCssVar,
} from '@/components/common/WineColorBadge';
import { WineThumbnail } from '@/components/common/WineThumbnail';

export interface WineGroupItem {
  wine: WineMaster;
  inStockBottles: BottleInstance[];
  allBottles: BottleInstance[];
  locationSummary: string;
  latestPurchaseDate: string;
  avgRating?: number | null;
  ratedCount?: number;
}

interface WineGroupCardProps {
  group: WineGroupItem;
  compact?: boolean;
  isSwipeOpen?: boolean;
  onSwipeOpenChange?: (wineId: string | null) => void;
  onOpenDetail: (wineId: string) => void;
  onQuickConsume: (group: WineGroupItem) => void;
}

const SWIPE_ACTION_WIDTH = 76;
const SWIPE_SNAP_THRESHOLD = 36;

export function WineGroupCard({
  group,
  compact = false,
  isSwipeOpen,
  onSwipeOpenChange,
  onOpenDetail,
  onQuickConsume,
}: WineGroupCardProps) {
  const { wine, inStockBottles, locationSummary } = group;
  const isPrivacyMode = useWineStore((s) => s.isPrivacyMode);
  const count = inStockBottles.length;
  const priceStats = calculateWineGroupPrice(
    count > 0 ? inStockBottles : group.allBottles,
  );
  const sizeBadge = formatBottleSizeBadge(wine.bottleSizeMl);
  const dwStatus = getDrinkingWindowStatus(wine);
  const dwRangeFull = formatDrinkingWindowRange(wine);
  const dwRangeCompact = formatCompactDrinkingWindowRange(wine);
  const dwMeta = dwStatus !== 'unset' ? DRINKING_WINDOW_BADGE_META[dwStatus] : null;
  const colorVar = getWineColorCssVar(wine.color);
  const colorBorderVar = getWineColorBorderCssVar(wine.color);

  // 왼쪽 스와이프로 빠른 소비 버튼 노출 (보유 병이 있을 때만 활성화)
  const [swipeX, setSwipeX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const touchStartRef = useRef<{ x: number; y: number; baseX: number } | null>(null);
  const touchAxisRef = useRef<'none' | 'horizontal' | 'vertical'>('none');
  const suppressNextClickRef = useRef(false);

  // 다른 카드 스와이프 또는 목록 스크롤 시 열려있던 카드 자동 닫힘
  useEffect(() => {
    if (isSwipeOpen === false && swipeX !== 0) {
      setSwipeX(0);
    }
  }, [isSwipeOpen, swipeX]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (count <= 0 || e.touches.length !== 1) return;
    const t = e.touches[0];
    touchStartRef.current = { x: t.clientX, y: t.clientY, baseX: swipeX };
    touchAxisRef.current = 'none';
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (!touchStartRef.current || count <= 0 || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - touchStartRef.current.x;
    const dy = t.clientY - touchStartRef.current.y;

    if (touchAxisRef.current === 'none') {
      if (Math.abs(dy) > 8 && Math.abs(dy) >= Math.abs(dx)) {
        touchAxisRef.current = 'vertical';
        return;
      }
      if (Math.abs(dx) > 8 && Math.abs(dx) > Math.abs(dy)) {
        touchAxisRef.current = 'horizontal';
        setIsDragging(true);
        if (dx < 0) {
          onSwipeOpenChange?.(wine.id);
        }
      } else {
        return;
      }
    }

    if (touchAxisRef.current !== 'horizontal') return;
    const rawNext = touchStartRef.current.baseX + dx;
    const clamped = Math.max(-SWIPE_ACTION_WIDTH - 12, Math.min(0, rawNext));
    setSwipeX(clamped);
  };

  const handleTouchEnd = () => {
    if (!touchStartRef.current) return;
    const wasHorizontal = touchAxisRef.current === 'horizontal';
    touchStartRef.current = null;
    touchAxisRef.current = 'none';
    setIsDragging(false);

    if (wasHorizontal) {
      suppressNextClickRef.current = true;
      setSwipeX((prev) => {
        const opened = prev <= -SWIPE_SNAP_THRESHOLD;
        onSwipeOpenChange?.(opened ? wine.id : null);
        return opened ? -SWIPE_ACTION_WIDTH : 0;
      });
    }
  };

  const handleCardClick = () => {
    if (suppressNextClickRef.current) {
      suppressNextClickRef.current = false;
      return;
    }
    if (swipeX !== 0) {
      setSwipeX(0);
      onSwipeOpenChange?.(null);
      return;
    }
    onOpenDetail(wine.id);
  };

  // 음용 적기 텍스트 색상: 현재 시음 적기만 에메랄드 강조, 마감 임박은 앰버, 그 외 차분한 보조 텍스트
  const dwTextClass =
    dwStatus === 'ready'
      ? 'font-semibold text-status-ok'
      : dwStatus === 'closing_soon'
        ? 'font-semibold text-status-warn'
        : 'text-secondary';

  if (compact) {
    return (
      <div
        onClick={() => onOpenDetail(wine.id)}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenDetail(wine.id);
          }
        }}
        className="group relative flex cursor-pointer items-center gap-3 overflow-hidden rounded-xl border border-subtle bg-surface py-2.5 pl-4 pr-3.5 shadow-card transition-all hover:border-forest/40 hover:shadow-card-hover"
      >
        {/* 좌측 세로 와인 컬러 바 */}
        <span
          aria-hidden="true"
          title={WINE_COLOR_LABELS[wine.color]}
          className="absolute inset-y-0 left-0 w-[3.5px]"
          style={{
            backgroundColor: colorVar,
            boxShadow: colorBorderVar ? `inset -1px 0 0 ${colorBorderVar}` : undefined,
          }}
        />
        <span className="w-11 shrink-0 font-serif text-xs font-bold tabular-nums text-gold">
          {wine.vintage}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <h3 className="truncate text-sm font-bold text-primary group-hover:text-forest">
              {wine.name}
            </h3>
            {sizeBadge && (
              <span className="shrink-0 text-[10px] font-medium text-secondary">· {sizeBadge}</span>
            )}
            <StarRatingBadge
              rating={group.avgRating}
              count={group.ratedCount && group.ratedCount > 1 ? group.ratedCount : undefined}
              size="xs"
              variant="plain"
            />
          </div>
          <div className="flex items-center gap-1.5 truncate text-[11px] text-secondary">
            <span className="truncate">{formatWineOrigin(wine)}</span>
            <span className="opacity-50">·</span>
            <span className="inline-flex shrink-0 items-center gap-0.5">
              <MapPin className="h-2.5 w-2.5" />
              {locationSummary}
            </span>
            {dwMeta && dwRangeCompact && (
              <>
                <span className="opacity-50">·</span>
                <span className={`shrink-0 tabular-nums ${dwTextClass}`}>
                  {dwMeta.shortLabel} {dwRangeCompact}
                </span>
              </>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <PriceText
            value={priceStats.avgPrice}
            prefix={priceStats.isUniform ? '' : '평균 '}
            className="block text-xs font-bold text-primary"
          />
        </div>
        <span
          className={`shrink-0 text-xs font-extrabold tabular-nums ${
            count > 0 ? 'text-forest' : 'text-secondary'
          }`}
        >
          {count > 0 ? `×${count}` : '품절'}
        </span>
        {count > 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onQuickConsume(group);
            }}
            className="hidden shrink-0 rounded-lg bg-burgundy/[0.12] p-1.5 text-burgundy opacity-0 transition-all hover:bg-burgundy hover:text-white group-hover:opacity-100 md:inline-flex"
            title="빠른 소비 / 선물"
            aria-label={`${wine.name} 빠른 소비`}
          >
            <Wine className="h-4 w-4" />
          </button>
        )}
      </div>
    );
  }

  const showSwipeBehind = count > 0 && (swipeX < 0 || isDragging);

  return (
    <div
      className={`relative overflow-hidden rounded-2xl ${count === 0 ? 'opacity-70' : ''}`}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
    >
      {/* 왼쪽 스와이프 시 노출되는 빠른 소비 액션 */}
      {showSwipeBehind && (
        <div className="absolute inset-y-0 right-0 flex w-[76px] items-stretch">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setSwipeX(0);
              onSwipeOpenChange?.(null);
              onQuickConsume(group);
            }}
            className="flex w-full flex-col items-center justify-center gap-1 bg-burgundy text-white transition-opacity active:opacity-85"
            title="빠른 소비 / 선물"
            aria-label={`${wine.name} 빠른 소비`}
          >
            <Wine className="h-4 w-4" />
            <span className="text-[11px] font-bold">소비</span>
          </button>
        </div>
      )}

      {/* 전경 카드 */}
      <div
        onClick={handleCardClick}
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return;
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenDetail(wine.id);
          }
        }}
        style={swipeX !== 0 ? { transform: `translateX(${swipeX}px)` } : undefined}
        className={`group relative flex min-w-0 cursor-pointer gap-3 overflow-hidden rounded-2xl border border-subtle bg-surface py-3 pl-4 pr-3.5 shadow-card hover:border-forest/45 hover:shadow-card-hover ${
          isDragging ? 'transition-none' : 'transition-transform duration-200 ease-out'
        }`}
      >
        {/* 좌측 끝 얇은 세로 컬러 바 (3.5px) — 알약 타입 배지 대체 */}
        <span
          aria-hidden="true"
          title={WINE_COLOR_LABELS[wine.color]}
          className="absolute inset-y-0 left-0 w-[3.5px]"
          style={{
            backgroundColor: colorVar,
            boxShadow: colorBorderVar ? `inset -1px 0 0 ${colorBorderVar}` : undefined,
          }}
        />

        {/* 썸네일 */}
        <WineThumbnail
          color={wine.color}
          vintage={wine.vintage}
          labelImageFileId={wine.labelImageFileId}
          size="md"
        />

        {/* 정보 위계 3행: (1) 빈티지+와인명 / ×N, (2) 산지 / 평점, (3) 위치·적기 / 평균가 */}
        <div className="flex min-w-0 flex-1 flex-col justify-between gap-1">
          <div>
            {/* 1행: 빈티지 + 와인명 / 우측 끝 ×N */}
            <div className="flex items-start justify-between gap-2">
              <div className="flex min-w-0 flex-1 items-baseline gap-1.5">
                <span className="shrink-0 font-serif text-[13px] font-bold tabular-nums text-gold">
                  {wine.vintage}
                </span>
                <h3 className="min-w-0 flex-1 line-clamp-2 text-[14.5px] font-bold leading-snug text-primary transition-colors group-hover:text-forest">
                  {wine.name}
                </h3>
              </div>

              <span
                className={`mt-0.5 shrink-0 rounded-lg px-2 py-0.5 text-xs font-extrabold tabular-nums ${
                  count > 0
                    ? 'bg-forest/[0.12] text-forest'
                    : 'bg-elevated text-secondary'
                }`}
              >
                {count > 0 ? `×${count}` : '품절'}
              </span>
            </div>

            {/* 2행: 국가 · 지역 (· 비표준 용량) / 평점 */}
            <div className="mt-0.5 flex items-center justify-between gap-2">
              <p className="min-w-0 truncate text-xs text-secondary">
                {formatWineOrigin(wine)}
                {sizeBadge ? ` · ${sizeBadge}` : ''}
              </p>
              <StarRatingBadge
                rating={group.avgRating}
                count={group.ratedCount && group.ratedCount > 1 ? group.ratedCount : undefined}
                size="xs"
                variant="plain"
              />
            </div>
          </div>

          {/* 3행: 📍 보관 위치 · 음용 적기 / 우측 끝 평균가 */}
          <div className="flex items-end justify-between gap-2 pt-1 text-[11.5px]">
            <div className="flex min-w-0 items-center gap-1.5 truncate text-secondary">
              <span className="inline-flex min-w-0 items-center gap-0.5 truncate">
                <MapPin className="h-3 w-3 shrink-0 text-secondary/80" />
                <span className="truncate">{locationSummary}</span>
              </span>
              {dwMeta && (
                <>
                  <span aria-hidden="true" className="shrink-0 opacity-45">
                    ·
                  </span>
                  <span
                    className={`shrink-0 tabular-nums ${dwTextClass}`}
                    title={dwRangeFull ? `음용 적기: ${dwRangeFull}` : dwMeta.label}
                  >
                    {dwMeta.shortLabel}
                    {dwRangeCompact ? ` ${dwRangeCompact}` : ''}
                  </span>
                </>
              )}
            </div>

            <div className="shrink-0 text-right">
              <PriceText
                value={priceStats.avgPrice}
                prefix={priceStats.isUniform ? '' : '평균 '}
                className="text-xs font-bold text-primary"
              />
              {/* T3 보강: 데스크톱 카드에만 병별 가격 범위 보조 표기 (프라이버시 모드 시 숨김) */}
              {!priceStats.isUniform && !isPrivacyMode && (
                <div className="hidden text-[10px] text-secondary tabular-nums sm:block">
                  <PriceText value={priceStats.minPrice} compact />~
                  <PriceText value={priceStats.maxPrice} compact />
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
