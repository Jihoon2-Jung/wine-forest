import { Check, MapPin, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { AddLocationSheet } from './AddLocationSheet';

interface MoveBottlePickerProps {
  open: boolean;
  bottleId: string | null;
  siblingBottleIds?: string[];
  currentLocationId: string | null;
  wineLabel?: string;
  onClose: () => void;
}

export function MoveBottlePicker({
  open,
  bottleId,
  siblingBottleIds,
  currentLocationId,
  wineLabel,
  onClose,
}: MoveBottlePickerProps) {
  const db = useWineStore((s) => s.db);
  const moveBottles = useWineStore((s) => s.moveBottles);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [moveAllSiblings, setMoveAllSiblings] = useState(false);

  const batchIds = useMemo(() => {
    if (!bottleId) return [];
    if (!siblingBottleIds || siblingBottleIds.length <= 1) return [bottleId];
    return siblingBottleIds.includes(bottleId) ? siblingBottleIds : [bottleId, ...siblingBottleIds];
  }, [bottleId, siblingBottleIds]);
  const hasMultipleSiblings = batchIds.length > 1;

  useEffect(() => {
    if (!open) {
      setAddOpen(false);
      setMoveAllSiblings(false);
    }
  }, [open, bottleId]);

  const grouped = useMemo(() => {
    if (!db) return [];
    const counts = new Map<string, number>();
    for (const b of db.bottles) {
      if (b.status === 'IN_STOCK' && b.locationId) {
        counts.set(b.locationId, (counts.get(b.locationId) ?? 0) + 1);
      }
    }

    const sorted = [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder);
    const byZone = new Map<string, Array<(typeof sorted)[number] & { used: number }>>();
    for (const loc of sorted) {
      const list = byZone.get(loc.zone) ?? [];
      list.push({ ...loc, used: counts.get(loc.id) ?? 0 });
      byZone.set(loc.zone, list);
    }
    return [...byZone.entries()];
  }, [db]);

  if (!open || !bottleId) return null;

  const handleSelect = async (locationId: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      const targetIds = hasMultipleSiblings && moveAllSiblings ? batchIds : [bottleId];
      await moveBottles(targetIds, locationId);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <BottomSheet
        open={open}
        onClose={onClose}
        title="보관 위치 이동"
        subtitle={wineLabel ? `${wineLabel} — 이동할 선반을 1탭 선택하세요` : '이동할 선반을 선택하세요'}
      >
        <div className="space-y-4">
          {hasMultipleSiblings && (
            <div
              className="grid grid-cols-2 gap-1.5 rounded-xl border border-subtle bg-elevated p-1"
              role="radiogroup"
              aria-label="이동 수량 범위"
            >
              <button
                type="button"
                role="radio"
                aria-checked={!moveAllSiblings}
                onClick={() => setMoveAllSiblings(false)}
                className={`rounded-lg px-2.5 py-2 text-xs font-bold transition-colors ${
                  !moveAllSiblings
                    ? 'bg-surface text-primary shadow-sm'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                이 병만 이동 (1병)
              </button>
              <button
                type="button"
                role="radio"
                aria-checked={moveAllSiblings}
                onClick={() => setMoveAllSiblings(true)}
                className={`rounded-lg px-2.5 py-2 text-xs font-bold transition-colors ${
                  moveAllSiblings
                    ? 'bg-forest text-white shadow-sm'
                    : 'text-secondary hover:text-primary'
                }`}
              >
                같은 위치 {batchIds.length}병 모두 이동
              </button>
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSelect(null)}
              className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors disabled:opacity-50 ${
                currentLocationId === null
                  ? 'border-forest bg-forest/10 font-bold text-forest'
                  : 'border-subtle bg-elevated text-secondary hover:text-primary'
              }`}
            >
              <span className="flex items-center gap-2">
                <MapPin className="h-4 w-4" />
                미지정
              </span>
              {currentLocationId === null && <Check className="h-4 w-4" />}
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => setAddOpen(true)}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-forest/55 bg-forest/[0.08] px-3 py-2.5 text-xs font-bold text-forest transition-colors hover:bg-forest/15 disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>새 장소 추가</span>
            </button>
          </div>

          {grouped.map(([zone, shelves]) => (
            <div key={zone} className="space-y-2">
              <h3 className="text-xs font-bold uppercase tracking-wider text-secondary">{zone}</h3>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {shelves.map((loc) => {
                  const remain = loc.maxCapacity - loc.used;
                  const isCurrent = loc.id === currentLocationId;
                  const statusColor =
                    remain < 0
                      ? 'text-status-danger'
                      : remain === 0
                        ? 'text-secondary'
                        : 'text-status-ok';

                  return (
                    <button
                      key={loc.id}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSelect(loc.id)}
                      className={`flex flex-col items-start rounded-xl border px-3 py-2 text-left transition-colors disabled:opacity-50 ${
                        isCurrent
                          ? 'border-forest bg-forest/10 ring-1 ring-forest/30'
                          : 'border-subtle bg-surface hover:border-forest/50 hover:bg-elevated'
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="truncate text-sm font-semibold text-primary">
                          {loc.displayName}
                        </span>
                        {isCurrent && <Check className="h-3.5 w-3.5 shrink-0 text-forest" />}
                      </div>
                      <span className={`mt-0.5 text-[11px] font-medium tabular-nums ${statusColor}`}>
                        {loc.used}/{loc.maxCapacity} ({remain >= 0 ? `여유 ${remain}` : `초과 +${Math.abs(remain)}`})
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      </BottomSheet>

      <AddLocationSheet
        open={addOpen}
        onClose={() => setAddOpen(false)}
        submitLabel="장소 추가 후 바로 이동"
        onCreated={async (created) => {
          await handleSelect(created.id);
        }}
      />
    </>
  );
}
