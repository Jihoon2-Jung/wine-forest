import { ArrowDown, ArrowUp, Check, Layers, MapPin, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { CellarLocation } from '@/types/schema';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { CapacityStepper } from './AddLocationSheet';

interface ShelfConfigModalProps {
  open: boolean;
  onClose: () => void;
}

export function ShelfConfigModal({ open, onClose }: ShelfConfigModalProps) {
  const db = useWineStore((s) => s.db);
  const addLocation = useWineStore((s) => s.addLocation);
  const updateLocation = useWineStore((s) => s.updateLocation);
  const reorderLocations = useWineStore((s) => s.reorderLocations);
  const deleteLocation = useWineStore((s) => s.deleteLocation);

  const [addMode, setAddMode] = useState<'single' | 'shelf'>('single');
  const [zone, setZone] = useState('');
  const [shelf, setShelf] = useState('');
  const [maxCapacity, setMaxCapacity] = useState(12);

  const [capacityDrafts, setCapacityDrafts] = useState<Record<string, number>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editZone, setEditZone] = useState('');
  const [editShelf, setEditShelf] = useState('');
  const [editDisplayName, setEditDisplayName] = useState('');
  const [displayNameEdited, setDisplayNameEdited] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      setEditingId(null);
      setCapacityDrafts({});
    }
  }, [open]);

  const { sortedLocations, inStockCountMap, existingZones } = useMemo(() => {
    if (!db) {
      return {
        sortedLocations: [] as CellarLocation[],
        inStockCountMap: new Map<string, number>(),
        existingZones: [] as string[],
      };
    }
    const map = new Map<string, number>();
    for (const b of db.bottles) {
      if (b.status === 'IN_STOCK' && b.locationId) {
        map.set(b.locationId, (map.get(b.locationId) ?? 0) + 1);
      }
    }
    const sorted = [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder);
    const seen = new Set<string>();
    const zones: string[] = [];
    for (const loc of sorted) {
      if (!seen.has(loc.zone)) {
        seen.add(loc.zone);
        zones.push(loc.zone);
      }
    }
    return {
      sortedLocations: sorted,
      inStockCountMap: map,
      existingZones: zones,
    };
  }, [db]);

  if (!open || !db) return null;

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const z = zone.trim();
    if (!z) return;
    const s = addMode === 'single' ? '기본' : shelf.trim() || '기본';
    const displayName = s === '기본' ? z : `${z} ${s}`;
    const maxOrder = sortedLocations.reduce((m, l) => Math.max(m, l.sortOrder), 0);
    setBusy(true);
    try {
      const created = await addLocation({
        zone: z,
        shelf: s,
        displayName,
        maxCapacity: Math.max(1, maxCapacity),
        sortOrder: maxOrder + 1,
      });
      if (created) {
        if (addMode === 'single') {
          setZone('');
        }
        setShelf('');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleMoveOrder = async (index: number, delta: -1 | 1) => {
    if (busy) return;
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= sortedLocations.length) return;
    const orderedIds = sortedLocations.map((l) => l.id);
    const [moved] = orderedIds.splice(index, 1);
    orderedIds.splice(targetIdx, 0, moved);
    setBusy(true);
    try {
      await reorderLocations(orderedIds);
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCapacity = async (loc: CellarLocation) => {
    if (busy) return;
    const nextCap = Math.max(1, capacityDrafts[loc.id] ?? loc.maxCapacity);
    if (nextCap === loc.maxCapacity) {
      setCapacityDrafts((prev) => {
        const copy = { ...prev };
        delete copy[loc.id];
        return copy;
      });
      return;
    }
    setBusy(true);
    try {
      await updateLocation(loc.id, { maxCapacity: nextCap });
      setCapacityDrafts((prev) => {
        const copy = { ...prev };
        delete copy[loc.id];
        return copy;
      });
    } finally {
      setBusy(false);
    }
  };

  const startRename = (loc: CellarLocation) => {
    setEditingId(loc.id);
    setEditZone(loc.zone);
    setEditShelf(loc.shelf);
    setEditDisplayName(loc.displayName);
    setDisplayNameEdited(false);
  };

  const handleSaveRename = async (locId: string) => {
    if (busy) return;
    const z = editZone.trim();
    const s = editShelf.trim() || '기본';
    if (!z) return;
    const display = editDisplayName.trim() || (s === '기본' ? z : `${z} ${s}`);
    setBusy(true);
    try {
      await updateLocation(locId, {
        zone: z,
        shelf: s,
        displayName: display,
      });
      setEditingId(null);
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (locId: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await deleteLocation(locId);
    } finally {
      setBusy(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="보관 장소 · 선반 관리"
      subtitle="새 보관 장소 추가, 정원 조절(최소 1병), 순서 변경 및 빈 선반 삭제"
      maxWidthClass="md:max-w-2xl"
    >
      <div className="space-y-5">
        {/* 새 보관 장소 / 선반 추가 폼 (2-A 전환형) */}
        <form
          onSubmit={(e) => void handleAdd(e)}
          className="space-y-3 rounded-2xl border border-subtle bg-elevated/60 p-3.5"
        >
          <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-subtle bg-surface p-1">
            <button
              type="button"
              onClick={() => {
                setAddMode('single');
                setMaxCapacity(12);
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-bold transition-colors ${
                addMode === 'single'
                  ? 'bg-forest/15 text-forest'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <MapPin className="h-3.5 w-3.5" />
              <span>단일 보관 장소</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAddMode('shelf');
                setMaxCapacity(8);
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-bold transition-colors ${
                addMode === 'shelf'
                  ? 'bg-forest/15 text-forest'
                  : 'text-secondary hover:text-primary'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              <span>셀러 선반 추가</span>
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
            <input
              type="text"
              value={zone}
              onChange={(e) => setZone(e.target.value)}
              placeholder={
                addMode === 'single'
                  ? '보관 장소 이름 (예: 안방, 팬트리, 창고)'
                  : '셀러 · 보관처 (예: 유로까브, 삼성, LG)'
              }
              className={`rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none ${
                addMode === 'single' ? 'sm:col-span-6' : 'sm:col-span-4'
              }`}
            />
            {addMode === 'shelf' && (
              <input
                type="text"
                value={shelf}
                onChange={(e) => setShelf(e.target.value)}
                placeholder="선반 번호 (예: 3-1)"
                className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none sm:col-span-3"
              />
            )}
            <div
              className={`flex items-center justify-between gap-2 rounded-xl border border-subtle bg-surface px-2.5 py-1 ${
                addMode === 'single' ? 'sm:col-span-6' : 'sm:col-span-5'
              }`}
            >
              <span className="text-[11px] font-semibold text-secondary">정원(병)</span>
              <CapacityStepper
                value={maxCapacity}
                onChange={setMaxCapacity}
                min={1}
                compact
                disabled={busy}
                ariaLabel="신규 보관 장소 정원"
              />
            </div>
          </div>

          {addMode === 'shelf' && existingZones.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              {existingZones.map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZone(z)}
                  className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                    zone.trim() === z
                      ? 'border-forest bg-forest/15 text-forest'
                      : 'border-subtle bg-surface text-secondary hover:border-forest hover:text-forest'
                  }`}
                >
                  {z}
                </button>
              ))}
            </div>
          )}

          <button
            type="submit"
            disabled={busy || !zone.trim() || (addMode === 'shelf' && !shelf.trim())}
            className="inline-flex w-full items-center justify-center gap-1.5 rounded-xl bg-forest px-3 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{addMode === 'single' ? '보관 장소 추가' : '선반 추가'}</span>
          </button>
        </form>

        {/* 기존 선반 목록 */}
        <div className="space-y-2">
          {sortedLocations.map((loc, idx) => {
            const count = inStockCountMap.get(loc.id) ?? 0;
            const isEditing = editingId === loc.id;
            const draftCap = capacityDrafts[loc.id] ?? Math.max(1, loc.maxCapacity);
            const capDirty = draftCap !== loc.maxCapacity;

            return (
              <div
                key={loc.id}
                className="space-y-2 rounded-xl border border-subtle bg-surface px-3 py-2.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <div className="flex flex-col">
                      <button
                        type="button"
                        disabled={busy || idx === 0}
                        onClick={() => void handleMoveOrder(idx, -1)}
                        className="text-secondary hover:text-primary disabled:opacity-30"
                        aria-label="위로 이동"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={busy || idx === sortedLocations.length - 1}
                        onClick={() => void handleMoveOrder(idx, 1)}
                        className="text-secondary hover:text-primary disabled:opacity-30"
                        aria-label="아래로 이동"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div>
                      <div className="font-bold text-primary">{loc.displayName}</div>
                      <div className="text-[11px] text-secondary tabular-nums">
                        보관처: {loc.zone} · 선반: {loc.shelf} · 현재 {count}병
                      </div>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <div className="flex items-center gap-1">
                      <span className="text-[11px] text-secondary">정원</span>
                      <CapacityStepper
                        value={draftCap}
                        onChange={(next) =>
                          setCapacityDrafts((prev) => ({ ...prev, [loc.id]: next }))
                        }
                        min={1}
                        compact
                        disabled={busy}
                        ariaLabel={`${loc.displayName} 정원`}
                      />
                      {capDirty && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSaveCapacity(loc)}
                          className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-forest px-2 text-[11px] font-bold text-white hover:bg-forest-hover disabled:opacity-45"
                          aria-label={`${loc.displayName} 정원 저장`}
                          title="정원 저장"
                        >
                          <Check className="h-3.5 w-3.5" />
                          <span>저장</span>
                        </button>
                      )}
                    </div>

                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => (isEditing ? setEditingId(null) : startRename(loc))}
                      className="rounded-lg border border-subtle p-1.5 text-secondary hover:border-forest hover:text-forest disabled:opacity-35"
                      title="선반 이름 수정"
                      aria-label="선반 이름 수정"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleDelete(loc.id)}
                      disabled={busy || count > 0}
                      className="rounded-lg border border-subtle p-1.5 text-secondary hover:border-status-danger hover:text-status-danger disabled:cursor-not-allowed disabled:opacity-35"
                      title={count > 0 ? '보유 병이 있어 삭제 불가' : '선반 삭제'}
                      aria-label="선반 삭제"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                {isEditing && (
                  <div className="grid grid-cols-1 gap-2 border-t border-subtle pt-2.5 sm:grid-cols-12">
                    <input
                      type="text"
                      value={editZone}
                      onChange={(e) => {
                        const nextZ = e.target.value;
                        setEditZone(nextZ);
                        if (!displayNameEdited) {
                          const s = editShelf.trim() || '기본';
                          setEditDisplayName(s === '기본' ? nextZ.trim() : `${nextZ.trim()} ${s}`);
                        }
                      }}
                      placeholder="보관처 (예: 삼성, LG)"
                      aria-label="보관처 이름"
                      className="rounded-lg border border-subtle bg-elevated px-2.5 py-1.5 text-xs text-primary sm:col-span-3"
                    />
                    <input
                      type="text"
                      value={editShelf}
                      onChange={(e) => {
                        const nextS = e.target.value;
                        setEditShelf(nextS);
                        if (!displayNameEdited) {
                          const s = nextS.trim() || '기본';
                          setEditDisplayName(s === '기본' ? editZone.trim() : `${editZone.trim()} ${s}`);
                        }
                      }}
                      placeholder="선반 (예: 1-1, 기본)"
                      aria-label="선반 번호"
                      className="rounded-lg border border-subtle bg-elevated px-2.5 py-1.5 text-xs text-primary sm:col-span-3"
                    />
                    <input
                      type="text"
                      value={editDisplayName}
                      onChange={(e) => {
                        setEditDisplayName(e.target.value);
                        setDisplayNameEdited(true);
                      }}
                      placeholder="표시명 (예: 삼성 1-1)"
                      aria-label="선반 표시명"
                      className="rounded-lg border border-subtle bg-elevated px-2.5 py-1.5 text-xs font-semibold text-primary sm:col-span-4"
                    />
                    <div className="flex items-center justify-end gap-1 sm:col-span-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg border border-subtle bg-elevated p-1.5 text-secondary hover:text-primary"
                        aria-label="취소"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSaveRename(loc.id)}
                        className="rounded-lg bg-forest p-1.5 text-white hover:bg-forest-hover"
                        aria-label="이름 저장"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </BottomSheet>
  );
}
