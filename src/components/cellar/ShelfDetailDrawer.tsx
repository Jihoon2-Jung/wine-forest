import { Check, MapPin, Wine } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { BottleInstance, CellarLocation, WineMaster } from '@/types/schema';
import { formatWineOrigin } from '@/services/domain/wineHelpers';
import { foldLatinAccents, matchesGrapeQuery } from '@/services/domain/grapeDictionary';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { PriceText } from '@/components/common/PriceText';
import { WineColorBadge } from '@/components/common/WineColorBadge';
import { QuickConsumeModal } from '@/components/wines/QuickConsumeModal';
import { WineDetailSheet } from '@/components/wines/WineDetailSheet';
import { CapacityStepper } from './AddLocationSheet';
import { MoveBottlePicker } from './MoveBottlePicker';

interface ShelfDetailDrawerProps {
  location: CellarLocation | null;
  unassignedMode?: boolean;
  highlightQuery?: string;
  onClose: () => void;
}

export function ShelfDetailDrawer({
  location,
  unassignedMode = false,
  highlightQuery = '',
  onClose,
}: ShelfDetailDrawerProps) {
  const db = useWineStore((s) => s.db);
  const updateLocation = useWineStore((s) => s.updateLocation);

  const [capacityDraft, setCapacityDraft] = useState(1);
  const [savingCapacity, setSavingCapacity] = useState(false);
  const [detailWineId, setDetailWineId] = useState<string | null>(null);

  const [consumeTarget, setConsumeTarget] = useState<{
    wine: WineMaster;
    bottle: BottleInstance;
  } | null>(null);
  const [moveTarget, setMoveTarget] = useState<{
    bottle: BottleInstance;
    wineLabel: string;
  } | null>(null);

  const items = useMemo(() => {
    if (!db || (!location && !unassignedMode)) return [];
    const wineMap = new Map(db.wines.map((w) => [w.id, w]));
    return db.bottles
      .filter((b) => {
        if (b.status !== 'IN_STOCK') return false;
        return unassignedMode ? b.locationId === null : b.locationId === location?.id;
      })
      .map((bottle) => ({ bottle, wine: wineMap.get(bottle.wineId) }))
      .filter((x): x is { bottle: BottleInstance; wine: WineMaster } => Boolean(x.wine))
      .sort((a, b) => a.wine.name.localeCompare(b.wine.name, 'ko'));
  }, [db, location, unassignedMode]);

  const open = Boolean(location || unassignedMode);

  useEffect(() => {
    setConsumeTarget(null);
    setMoveTarget(null);
    setCapacityDraft(Math.max(1, location?.maxCapacity ?? 1));
    setSavingCapacity(false);
  }, [open, location?.id, location?.maxCapacity, unassignedMode]);

  if (!open) return null;

  const currentCapacity = Math.max(1, location?.maxCapacity ?? 1);
  const capacityDirty = Boolean(location && !unassignedMode && capacityDraft !== location.maxCapacity);

  const handleSaveCapacity = async () => {
    if (!location || savingCapacity || capacityDraft === location.maxCapacity) return;
    setSavingCapacity(true);
    try {
      await updateLocation(location.id, { maxCapacity: Math.max(1, capacityDraft) });
    } finally {
      setSavingCapacity(false);
    }
  };

  const title = unassignedMode ? '미지정 보관 와인' : location!.displayName;
  const subtitle = unassignedMode
    ? `${items.length}병 · 선반을 지정해 정리해 보세요`
    : `${items.length} / ${location!.maxCapacity}병 보관 중`;

  return (
    <>
      <BottomSheet open={open} onClose={onClose} title={title} subtitle={subtitle}>
        <div className="space-y-3.5">
          {!unassignedMode && location && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-subtle bg-elevated/55 px-3.5 py-2.5">
              <div>
                <div className="text-[11px] font-bold text-secondary">보관 수량 (정원)</div>
                <div className="text-xs font-semibold tabular-nums text-primary">
                  보유 <strong className="text-forest">{items.length}병</strong> / 정원{' '}
                  <strong>{currentCapacity}병</strong>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <CapacityStepper
                  value={capacityDraft}
                  onChange={setCapacityDraft}
                  min={1}
                  compact
                  disabled={savingCapacity}
                  ariaLabel="장소 보관 정원"
                />
                <button
                  type="button"
                  disabled={!capacityDirty || savingCapacity}
                  onClick={() => void handleSaveCapacity()}
                  className="inline-flex items-center gap-1 rounded-lg bg-forest px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>{savingCapacity ? '저장...' : '정원 저장'}</span>
                </button>
              </div>
            </div>
          )}

          {items.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-subtle py-12 text-center text-xs text-secondary">
              이 선반에는 현재 보관 중인 와인이 없습니다.
            </div>
          ) : (
            <div className="space-y-2.5">
              {items.map(({ bottle, wine }) => {
                const q = highlightQuery.trim().toLowerCase();
                const isSearchMatch =
                  Boolean(q) &&
                  (matchesGrapeQuery(wine.grapes, q) ||
                    foldLatinAccents(
                      `${wine.name} ${wine.producer ?? ''} ${wine.country} ${wine.region} ${wine.subRegion ?? ''} ${wine.vintage} ${bottle.purchaseSource} ${bottle.memo ?? ''}`,
                    ).includes(foldLatinAccents(q)));

                return (
                  <div
                    key={bottle.id}
                    className={`flex items-start justify-between gap-3 rounded-xl border p-3 ${
                      isSearchMatch
                        ? 'border-gold/70 bg-gold/[0.1]'
                        : 'border-subtle bg-elevated/45'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setDetailWineId(wine.id)}
                      title="와인 상세 보기"
                      className="group min-w-0 flex-1 space-y-1 text-left"
                    >
                      <div className="flex items-start gap-1.5">
                        <span className="mt-0.5 shrink-0">
                          <WineColorBadge color={wine.color} />
                        </span>
                        <span className="mt-0.5 shrink-0 font-serif text-xs font-bold tabular-nums text-gold">
                          {wine.vintage}
                        </span>
                        <span className="min-w-0 flex-1 line-clamp-2 break-words text-sm font-bold leading-snug text-primary transition-colors group-hover:text-forest">
                          {wine.name}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-secondary">
                        <span>{formatWineOrigin(wine)}</span>
                        <span>·</span>
                        <span className="tabular-nums">{bottle.purchaseDate ?? '구입일 미상'}</span>
                        <span>·</span>
                        <PriceText value={bottle.purchasePrice} className="font-semibold text-primary" />
                      </div>
                    </button>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setConsumeTarget({ wine, bottle })}
                        className="inline-flex items-center gap-1 rounded-lg bg-burgundy/[0.12] px-2.5 py-1.5 text-xs font-bold text-burgundy hover:bg-burgundy hover:text-white"
                      >
                        <Wine className="h-3.5 w-3.5" />
                        <span>소비</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setMoveTarget({
                            bottle,
                            wineLabel: `${wine.name} (${wine.vintage})`,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-secondary hover:border-forest hover:text-forest"
                      >
                        <MapPin className="h-3.5 w-3.5" />
                        <span>이동</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </BottomSheet>

      <WineDetailSheet wineId={detailWineId} onClose={() => setDetailWineId(null)} />

      <QuickConsumeModal
        open={Boolean(consumeTarget)}
        wine={consumeTarget?.wine ?? null}
        bottles={consumeTarget ? [consumeTarget.bottle] : []}
        initialBottleId={consumeTarget?.bottle.id ?? null}
        onClose={() => setConsumeTarget(null)}
      />

      <MoveBottlePicker
        open={Boolean(moveTarget)}
        bottleId={moveTarget?.bottle.id ?? null}
        siblingBottleIds={
          moveTarget
            ? items
                .filter(
                  (i) =>
                    i.wine.id === moveTarget.bottle.wineId &&
                    i.bottle.locationId === moveTarget.bottle.locationId,
                )
                .map((i) => i.bottle.id)
            : undefined
        }
        currentLocationId={moveTarget?.bottle.locationId ?? null}
        wineLabel={moveTarget?.wineLabel}
        onClose={() => setMoveTarget(null)}
      />
    </>
  );
}
