import {
  Clock,
  Loader2,
  MapPin,
  Sparkles,
  Thermometer,
  Wine,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  WINE_COLORS,
  WINE_COLOR_LABELS,
  type WineColor,
} from '@/types/schema';
import {
  DRINKING_WINDOW_BADGE_META,
  type DrinkingWindowStatus,
} from '@/services/domain/wineHelpers';
import { hasGeminiConfigured, loadAiConfig } from '@/services/ai/aiConfig';
import {
  buildSommelierCandidates,
  MAX_SOMMELIER_CANDIDATES,
  recommendCellarPairingWithGemini,
  type SommelierRecommendationResult,
  type SommelierSlot,
} from '@/services/ai/wineSommelierService';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { PriceText } from '@/components/common/PriceText';
import {
  getWineColorBorderCssVar,
  getWineColorCssVar,
  getWineColorFgCssVar,
  WineColorBadge,
} from '@/components/common/WineColorBadge';
import { WineThumbnail } from '@/components/common/WineThumbnail';

const FOOD_PRESET_CHIPS = [
  '스테이크 · 양갈비',
  '삼겹살 · 한식 구이',
  '회 · 해산물',
  '파스타 · 리조또',
  '치즈 · 샤퀴테리',
  '매콤한 한식 · 중식',
  '디저트 · 과일',
  '음식 없이 단독 시음',
] as const;

const PRICE_CAP_OPTIONS: ReadonlyArray<{ label: string; value: number | null }> = [
  { label: '예산 무관', value: null },
  { label: '5만 이하', value: 50_000 },
  { label: '10만 이하', value: 100_000 },
  { label: '20만 이하', value: 200_000 },
];

const SLOT_BADGE_STYLE: Record<SommelierSlot, string> = {
  best_pairing: 'bg-gold/15 text-gold border-gold/35',
  drink_now: 'bg-status-ok/15 text-status-ok border-status-ok/35',
  value_or_twist: 'bg-forest/12 text-forest border-forest/30',
};

const DW_TONE_CLASS: Record<DrinkingWindowStatus, string> = {
  past_peak: 'bg-status-danger/15 text-status-danger',
  closing_soon: 'bg-status-warn/20 text-status-warn',
  ready: 'bg-status-ok/15 text-status-ok',
  too_young: 'bg-elevated text-secondary',
  unset: 'bg-elevated text-secondary',
};

export interface WineSommelierSheetProps {
  open: boolean;
  onClose: () => void;
  onOpenDetail: (wineId: string) => void;
  onQuickConsume: (wineId: string) => void;
  onOpenCellarShelf: (locationId: string) => void;
}

export function WineSommelierSheet({
  open,
  onClose,
  onOpenDetail,
  onQuickConsume,
  onOpenCellarShelf,
}: WineSommelierSheetProps) {
  const db = useWineStore((s) => s.db);
  const isPrivacyMode = useWineStore((s) => s.isPrivacyMode);

  const [foodInput, setFoodInput] = useState('');
  const [selectedColors, setSelectedColors] = useState<WineColor[]>([]);
  const [maxPriceKrw, setMaxPriceKrw] = useState<number | null>(null);
  const [prioritizeReady, setPrioritizeReady] = useState(true);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsConfig, setNeedsConfig] = useState(false);
  const [result, setResult] = useState<SommelierRecommendationResult | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      setLoading(false);
    }
    return () => {
      abortRef.current?.abort();
    };
  }, [open]);

  const { candidates, totalInStockWines, readyOrUrgentCount } = useMemo(() => {
    if (!db) {
      return { candidates: [], totalInStockWines: 0, readyOrUrgentCount: 0 };
    }
    return buildSommelierCandidates(db, {
      colors: selectedColors,
      maxPriceKrw,
      prioritizeReadyToDrink: prioritizeReady,
    });
  }, [db, selectedColors, maxPriceKrw, prioritizeReady]);

  const toggleColor = (c: WineColor) => {
    setSelectedColors((prev) =>
      prev.includes(c) ? prev.filter((item) => item !== c) : [...prev, c],
    );
  };

  const handleRecommend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const aiConfig = loadAiConfig();
    if (!hasGeminiConfigured(aiConfig)) {
      setNeedsConfig(true);
      setErrorMsg(null);
      return;
    }
    if (candidates.length === 0) {
      setErrorMsg('현재 조건에 맞는 보유 와인이 없습니다. 색상이나 예산 필터를 완화해 주세요.');
      return;
    }

    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setNeedsConfig(false);
    setErrorMsg(null);
    setLoading(true);
    try {
      const res = await recommendCellarPairingWithGemini(
        candidates,
        totalInStockWines,
        {
          foodOrMood: foodInput.trim() || '오늘 열기 가장 좋은 보유 와인',
          prioritizeReadyToDrink: prioritizeReady,
          maxPriceKrw,
          includePriceInPrompt: !isPrivacyMode,
        },
        aiConfig,
        { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setResult(res);
    } catch (err) {
      if (controller.signal.aborted) return;
      setErrorMsg(
        err instanceof Error ? err.message : 'AI 소믈리에 추천을 가져오지 못했습니다.',
      );
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
      }
    }
  };

  if (!db) return null;

  const consideredLimitCount = Math.min(candidates.length, MAX_SOMMELIER_CANDIDATES);

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="오늘 뭐 마실까? AI 소믈리에"
      subtitle="보유 중인 셀러 와인과 시음 적기를 기준으로 지금 열기 좋은 와인을 추천합니다."
      maxWidthClass="md:max-w-2xl"
    >
      <div className="space-y-4">
        <form onSubmit={(e) => void handleRecommend(e)} className="space-y-3.5">
          {/* 1. 음식 / 분위기 입력 + 빠른 칩 */}
          <div className="space-y-2">
            <label htmlFor="sommelier-food-input" className="block text-xs font-bold text-secondary">
              오늘의 음식 또는 분위기
            </label>
            <input
              id="sommelier-food-input"
              type="text"
              value={foodInput}
              onChange={(e) => setFoodInput(e.target.value)}
              placeholder="예: 한우 안심 스테이크, 기념일 저녁, 가볍게 혼술"
              className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary focus:border-forest focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {FOOD_PRESET_CHIPS.map((chip) => {
                const active = foodInput.trim() === chip;
                return (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => setFoodInput(active ? '' : chip)}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-forest bg-forest text-white'
                        : 'border-subtle bg-surface text-secondary hover:border-forest/60 hover:text-primary'
                    }`}
                  >
                    {chip}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 2. 필터 옵션 (적기 우선 · 색상 · 예산) */}
          <div className="space-y-2.5 rounded-2xl border border-subtle bg-elevated/45 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-xs font-bold text-primary">
                <input
                  type="checkbox"
                  checked={prioritizeReady}
                  onChange={(e) => setPrioritizeReady(e.target.checked)}
                  className="h-4 w-4 rounded accent-forest"
                />
                <span>지금 마셔야 할 적기 와인 우선</span>
              </label>
              <span className="rounded-full bg-forest/12 px-2 py-0.5 text-[11px] font-bold text-forest tabular-nums">
                적기·임박 {readyOrUrgentCount}종 / 전체 {totalInStockWines}종
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-semibold text-secondary">색상</span>
              <button
                type="button"
                onClick={() => setSelectedColors([])}
                className={`rounded-lg border px-2 py-1 text-[11px] font-bold transition-colors ${
                  selectedColors.length === 0
                    ? 'border-forest bg-forest text-white'
                    : 'border-subtle bg-surface text-secondary hover:text-primary'
                }`}
              >
                전체
              </button>
              {WINE_COLORS.map((c) => {
                const active = selectedColors.includes(c);
                const borderVar = getWineColorBorderCssVar(c);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => toggleColor(c)}
                    title={WINE_COLOR_LABELS[c]}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold transition-colors ${
                      active ? 'shadow-sm' : 'border-subtle bg-surface text-secondary hover:text-primary'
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
                    {c}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[11px] font-semibold text-secondary">예산</span>
              {PRICE_CAP_OPTIONS.map((opt) => {
                const active = maxPriceKrw === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => setMaxPriceKrw(opt.value)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-forest bg-forest/15 text-forest'
                        : 'border-subtle bg-surface text-secondary hover:text-primary'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          </div>

          <button
            type="submit"
            disabled={loading || candidates.length === 0}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-forest px-4 py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-50"
          >
            {loading ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Sparkles className="h-4 w-4 text-gold" />
            )}
            <span>
              {loading
                ? `보유 와인 ${consideredLimitCount}종 분석 중...`
                : candidates.length > 0
                  ? `보유 와인 ${candidates.length}종에서 추천받기`
                  : '조건에 맞는 보유 와인이 없습니다'}
            </span>
          </button>
        </form>

        {needsConfig && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/35 bg-status-warn/10 px-3.5 py-2.5 text-xs text-primary">
            <span>
              AI 소믈리에를 사용하려면 설정에서 <strong>Gemini API 키</strong>를 먼저 등록해 주세요.
            </span>
            <a
              href="#/settings?section=ai"
              onClick={onClose}
              className="shrink-0 font-bold text-forest underline"
            >
              설정으로 이동 →
            </a>
          </div>
        )}

        {errorMsg && (
          <div className="rounded-xl border border-status-danger/35 bg-status-danger/10 px-3.5 py-2.5 text-xs font-medium text-status-danger">
            {errorMsg}
          </div>
        )}

        {/* 추천 결과 */}
        {result && (
          <div className="space-y-3 border-t border-subtle pt-3">
            <div className="rounded-xl border border-forest/25 bg-forest/[0.06] px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-forest">소믈리에 총평</span>
                <span className="text-[11px] text-secondary tabular-nums">
                  {result.consideredCount}종 검토 · Top {result.picks.length}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-primary">{result.sommelierNote}</p>
            </div>

            <div className="space-y-2.5">
              {result.picks.map((pick) => {
                const { wine, inStockCount, origin, drinkingWindowStatus, drinkingWindowRange, avgPrice, primaryLocation } =
                  pick.candidate;
                const dwLabel =
                  drinkingWindowStatus === 'unset'
                    ? '적기 미설정'
                    : DRINKING_WINDOW_BADGE_META[drinkingWindowStatus].label;

                return (
                  <article
                    key={pick.wineId}
                    className="space-y-2.5 rounded-2xl border border-subtle bg-surface p-3.5 shadow-card"
                  >
                    <div className="flex items-start gap-3">
                      <WineThumbnail
                        color={wine.color}
                        vintage={wine.vintage}
                        labelImageFileId={wine.labelImageFileId}
                        size="sm"
                        onClick={() => {
                          onClose();
                          onOpenDetail(wine.id);
                        }}
                      />

                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold ${SLOT_BADGE_STYLE[pick.slot]}`}
                          >
                            {pick.badgeLabel}
                          </span>
                          <WineColorBadge color={wine.color} />
                          <span className="rounded bg-elevated px-1.5 py-0.5 text-[11px] font-bold tabular-nums text-primary">
                            {wine.vintage}
                          </span>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${DW_TONE_CLASS[drinkingWindowStatus]}`}
                          >
                            {dwLabel}
                            {drinkingWindowRange ? ` ${drinkingWindowRange}` : ''}
                          </span>
                        </div>

                        <h4 className="text-sm font-bold leading-snug text-primary">{wine.name}</h4>

                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-secondary">
                          <span>{origin}</span>
                          <span>·</span>
                          <span className="font-semibold text-primary tabular-nums">
                            {inStockCount}병 보유
                          </span>
                          <span>·</span>
                          <span className="inline-flex items-center gap-0.5 font-semibold text-forest">
                            <MapPin className="h-3 w-3" />
                            <span>{primaryLocation.displayName}</span>
                          </span>
                          {avgPrice > 0 && (
                            <>
                              <span>·</span>
                              <PriceText value={avgPrice} className="font-semibold text-primary" />
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <p className="rounded-xl bg-elevated/60 px-3 py-2 text-xs leading-relaxed text-primary">
                      {pick.pairingReason}
                    </p>

                    {(pick.servingTemp || pick.decantingTip) && (
                      <div className="flex flex-wrap gap-1.5 text-[11px]">
                        {pick.servingTemp && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-elevated px-2 py-1 font-semibold text-secondary">
                            <Thermometer className="h-3 w-3 text-forest" />
                            <span>{pick.servingTemp}</span>
                          </span>
                        )}
                        {pick.decantingTip && (
                          <span className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-elevated px-2 py-1 font-semibold text-secondary">
                            <Clock className="h-3 w-3 text-gold" />
                            <span>{pick.decantingTip}</span>
                          </span>
                        )}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-1.5 border-t border-subtle/70 pt-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onOpenDetail(wine.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-forest hover:text-forest"
                      >
                        <Wine className="h-3.5 w-3.5" />
                        <span>상세 보기</span>
                      </button>

                      {primaryLocation.locationId && (
                        <button
                          type="button"
                          onClick={() => {
                            onClose();
                            onOpenCellarShelf(primaryLocation.locationId!);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-primary transition-colors hover:border-forest hover:text-forest"
                        >
                          <MapPin className="h-3.5 w-3.5" />
                          <span>셀러에서 보기</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          onClose();
                          onQuickConsume(wine.id);
                        }}
                        className="ml-auto inline-flex items-center gap-1 rounded-lg bg-burgundy px-3 py-1.5 text-xs font-bold text-white transition-opacity hover:opacity-90"
                      >
                        <span>바로 소비 기록</span>
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </BottomSheet>
  );
}
