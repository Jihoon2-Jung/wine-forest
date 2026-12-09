import { Layers, MapPin, Minus, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { CellarLocation } from '@/types/schema';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';

export interface CapacityStepperProps {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
  disabled?: boolean;
  showStepFive?: boolean;
  compact?: boolean;
  ariaLabel?: string;
}

/**
 * 공용 수량(정원) 스텝퍼 — 최소 1병 기본 보장, +/- 버튼 및 직접 입력 지원
 */
export function CapacityStepper({
  value,
  onChange,
  min = 1,
  max = 999,
  disabled = false,
  showStepFive = false,
  compact = false,
  ariaLabel = '보관 정원',
}: CapacityStepperProps) {
  const clamp = (n: number) => Math.max(min, Math.min(max, Math.round(n)));
  const adjust = (delta: number) => {
    if (disabled) return;
    onChange(clamp(value + delta));
  };

  return (
    <div className="inline-flex items-center gap-1">
      {showStepFive && (
        <button
          type="button"
          disabled={disabled || value <= min}
          onClick={() => adjust(-5)}
          className="rounded-lg border border-subtle bg-surface px-2 py-1.5 text-[11px] font-bold tabular-nums text-secondary transition-colors hover:border-forest hover:text-forest disabled:cursor-not-allowed disabled:opacity-35"
          aria-label={`${ariaLabel} 5 감소`}
        >
          -5
        </button>
      )}
      <button
        type="button"
        disabled={disabled || value <= min}
        onClick={() => adjust(-1)}
        className={`inline-flex items-center justify-center rounded-lg border border-subtle bg-surface text-secondary transition-colors hover:border-forest hover:text-forest disabled:cursor-not-allowed disabled:opacity-35 ${
          compact ? 'h-7 w-7' : 'h-8 w-8'
        }`}
        aria-label={`${ariaLabel} 1 감소`}
      >
        <Minus className="h-3.5 w-3.5" />
      </button>
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        step={1}
        disabled={disabled}
        aria-label={ariaLabel}
        value={value}
        onChange={(e) => {
          const raw = e.target.value;
          if (raw === '') return;
          const parsed = Number(raw);
          if (!Number.isNaN(parsed)) {
            onChange(clamp(parsed));
          }
        }}
        onBlur={(e) => {
          const parsed = Number(e.target.value);
          onChange(Number.isNaN(parsed) || parsed < min ? min : clamp(parsed));
        }}
        className={`rounded-lg border border-subtle bg-elevated text-center font-bold tabular-nums text-primary focus:border-forest focus:outline-none disabled:opacity-50 ${
          compact ? 'h-7 w-12 px-1 text-xs' : 'h-8 w-14 px-1.5 text-xs'
        }`}
      />
      <button
        type="button"
        disabled={disabled || value >= max}
        onClick={() => adjust(1)}
        className={`inline-flex items-center justify-center rounded-lg border border-subtle bg-surface text-secondary transition-colors hover:border-forest hover:text-forest disabled:cursor-not-allowed disabled:opacity-35 ${
          compact ? 'h-7 w-7' : 'h-8 w-8'
        }`}
        aria-label={`${ariaLabel} 1 증가`}
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
      {showStepFive && (
        <button
          type="button"
          disabled={disabled || value >= max}
          onClick={() => adjust(5)}
          className="rounded-lg border border-subtle bg-surface px-2 py-1.5 text-[11px] font-bold tabular-nums text-secondary transition-colors hover:border-forest hover:text-forest disabled:cursor-not-allowed disabled:opacity-35"
          aria-label={`${ariaLabel} 5 증가`}
        >
          +5
        </button>
      )}
    </div>
  );
}

interface AddLocationSheetProps {
  open: boolean;
  onClose: () => void;
  onCreated?: (created: CellarLocation) => void | Promise<void>;
  submitLabel?: string;
  initialMode?: 'single' | 'shelf';
  initialZone?: string;
}

export function AddLocationSheet({
  open,
  onClose,
  onCreated,
  submitLabel,
  initialMode = 'single',
  initialZone = '',
}: AddLocationSheetProps) {
  const db = useWineStore((s) => s.db);
  const addLocation = useWineStore((s) => s.addLocation);
  const addLocationsBatch = useWineStore((s) => s.addLocationsBatch);

  const [mode, setMode] = useState<'single' | 'shelf'>(initialMode);
  const [singleName, setSingleName] = useState('');
  const [singleCapacity, setSingleCapacity] = useState(12);

  const [shelfZone, setShelfZone] = useState(initialZone);
  const [shelfBatchMode, setShelfBatchMode] = useState<'one' | 'multi'>('one');
  const [shelfName, setShelfName] = useState('');
  const [tierNumber, setTierNumber] = useState(1);
  const [shelfCount, setShelfCount] = useState(5);
  const [shelfCapacity, setShelfCapacity] = useState(8);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const existingZones = useMemo(() => {
    if (!db) return [] as string[];
    const seen = new Set<string>();
    const ordered: string[] = [];
    for (const loc of [...db.locations].sort((a, b) => a.sortOrder - b.sortOrder)) {
      if (!seen.has(loc.zone)) {
        seen.add(loc.zone);
        ordered.push(loc.zone);
      }
    }
    return ordered;
  }, [db]);

  useEffect(() => {
    if (!open) return;
    setMode(initialMode);
    setSingleName('');
    setSingleCapacity(12);
    setShelfZone(initialZone);
    setShelfBatchMode('one');
    setShelfName('');
    setTierNumber(1);
    setShelfCount(5);
    setShelfCapacity(8);
    setErrorMsg(null);
    setBusy(false);
  }, [open, initialMode, initialZone]);

  if (!open || !db) return null;

  const maxSortOrder = db.locations.reduce((m, l) => Math.max(m, l.sortOrder), 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setErrorMsg(null);

    if (mode === 'single') {
      const name = singleName.trim();
      if (!name) {
        setErrorMsg('보관 장소 이름을 입력해 주세요.');
        return;
      }
      setBusy(true);
      try {
        const created = await addLocation({
          zone: name,
          shelf: '기본',
          displayName: name,
          maxCapacity: Math.max(1, singleCapacity),
          sortOrder: maxSortOrder + 1,
        });
        if (created) {
          await onCreated?.(created);
          onClose();
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    const z = shelfZone.trim();
    if (!z) {
      setErrorMsg('셀러 또는 보관처 이름을 입력해 주세요.');
      return;
    }

    if (shelfBatchMode === 'one') {
      const s = shelfName.trim();
      if (!s) {
        setErrorMsg('선반 번호를 입력해 주세요. (예: 1-1, 3-2)');
        return;
      }
      setBusy(true);
      try {
        const created = await addLocation({
          zone: z,
          shelf: s,
          displayName: `${z} ${s}`,
          maxCapacity: Math.max(1, shelfCapacity),
          sortOrder: maxSortOrder + 1,
        });
        if (created) {
          await onCreated?.(created);
          onClose();
        }
      } finally {
        setBusy(false);
      }
      return;
    }

    const safeTier = Math.max(1, Math.min(9, Math.round(tierNumber)));
    const safeCount = Math.max(1, Math.min(12, Math.round(shelfCount)));
    const safeCap = Math.max(1, Math.round(shelfCapacity));
    const batchItems: Array<Omit<CellarLocation, 'id'>> = [];
    for (let i = 1; i <= safeCount; i += 1) {
      const code = `${safeTier}-${i}`;
      batchItems.push({
        zone: z,
        shelf: code,
        displayName: `${z} ${code}`,
        maxCapacity: safeCap,
        sortOrder: maxSortOrder + i,
      });
    }

    setBusy(true);
    try {
      const createdList = await addLocationsBatch(batchItems);
      if (createdList.length > 0) {
        await onCreated?.(createdList[0]);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const defaultButtonLabel =
    mode === 'single'
      ? '보관 장소 추가'
      : shelfBatchMode === 'multi'
        ? `선반 ${shelfCount}칸 일괄 추가`
        : '선반 추가';

  return (
    <BottomSheet
      open={open}
      onClose={busy ? () => undefined : onClose}
      dismissible={!busy}
      title="보관 장소 추가"
      subtitle="단일 보관 장소 또는 다단 와인셀러 선반을 등록하고 정원을 설정하세요"
      maxWidthClass="md:max-w-lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-xl border border-subtle bg-elevated px-4 py-2 text-xs font-semibold text-primary hover:bg-surface disabled:opacity-50"
          >
            취소
          </button>
          <button
            type="submit"
            form="add-location-form"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-4 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{busy ? '저장 중...' : submitLabel || defaultButtonLabel}</span>
          </button>
        </div>
      }
    >
      <form id="add-location-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {/* 2-A 모드 전환 탭 */}
        <div className="grid grid-cols-2 gap-1.5 rounded-2xl border border-subtle bg-elevated p-1">
          <button
            type="button"
            onClick={() => {
              setMode('single');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
              mode === 'single'
                ? 'bg-surface text-forest shadow-sm'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <MapPin className="h-3.5 w-3.5" />
            <span>단일 보관 장소</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('shelf');
              setErrorMsg(null);
            }}
            className={`inline-flex items-center justify-center gap-1.5 rounded-xl py-2 text-xs font-bold transition-colors ${
              mode === 'shelf'
                ? 'bg-surface text-forest shadow-sm'
                : 'text-secondary hover:text-primary'
            }`}
          >
            <Layers className="h-3.5 w-3.5" />
            <span>셀러 선반 추가</span>
          </button>
        </div>

        {mode === 'single' ? (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="add-loc-single-name" className="text-xs font-bold text-secondary">
                보관 장소 이름 *
              </label>
              <input
                id="add-loc-single-name"
                type="text"
                value={singleName}
                onChange={(e) => setSingleName(e.target.value)}
                placeholder="예: 안방, 팬트리, 김치냉장고, 창고"
                className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary focus:border-forest focus:outline-none"
              />
            </div>

            <div className="space-y-2 rounded-2xl border border-subtle bg-elevated/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-primary">보관 수량 (정원)</div>
                  <p className="text-[11px] text-secondary">최소 1병 이상 설정합니다.</p>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-forest">
                  {singleCapacity}병
                </span>
              </div>
              <div className="flex justify-center pt-1">
                <CapacityStepper
                  value={singleCapacity}
                  onChange={setSingleCapacity}
                  min={1}
                  showStepFive
                  disabled={busy}
                  ariaLabel="보관 장소 정원"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div className="space-y-1.5">
              <label htmlFor="add-loc-shelf-zone" className="text-xs font-bold text-secondary">
                셀러 · 보관처 이름 *
              </label>
              <input
                id="add-loc-shelf-zone"
                type="text"
                value={shelfZone}
                onChange={(e) => setShelfZone(e.target.value)}
                placeholder="예: 유로까브, 삼성, LG"
                className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary focus:border-forest focus:outline-none"
              />
              {existingZones.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {existingZones.map((z) => (
                    <button
                      key={z}
                      type="button"
                      onClick={() => setShelfZone(z)}
                      className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                        shelfZone.trim() === z
                          ? 'border-forest bg-forest/15 text-forest'
                          : 'border-subtle bg-surface text-secondary hover:border-forest hover:text-forest'
                      }`}
                    >
                      {z}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* 1칸 vs 여러 칸 일괄 전환 */}
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setShelfBatchMode('one')}
                className={`flex-1 rounded-xl border py-2 text-xs font-bold transition-colors ${
                  shelfBatchMode === 'one'
                    ? 'border-forest bg-forest/[0.08] text-forest'
                    : 'border-subtle bg-surface text-secondary hover:text-primary'
                }`}
              >
                선반 1칸 추가
              </button>
              <button
                type="button"
                onClick={() => setShelfBatchMode('multi')}
                className={`flex-1 rounded-xl border py-2 text-xs font-bold transition-colors ${
                  shelfBatchMode === 'multi'
                    ? 'border-forest bg-forest/[0.08] text-forest'
                    : 'border-subtle bg-surface text-secondary hover:text-primary'
                }`}
              >
                여러 칸 일괄 추가
              </button>
            </div>

            {shelfBatchMode === 'one' ? (
              <div className="space-y-1.5">
                <label htmlFor="add-loc-shelf-code" className="text-xs font-bold text-secondary">
                  선반 번호 *
                </label>
                <input
                  id="add-loc-shelf-code"
                  type="text"
                  value={shelfName}
                  onChange={(e) => setShelfName(e.target.value)}
                  placeholder="예: 1-1, 2-4, 상단"
                  className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary focus:border-forest focus:outline-none"
                />
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5 rounded-xl border border-subtle bg-elevated/45 p-3">
                  <div className="text-[11px] font-bold text-secondary">단(섹션) 번호</div>
                  <CapacityStepper
                    value={tierNumber}
                    onChange={setTierNumber}
                    min={1}
                    max={9}
                    compact
                    disabled={busy}
                    ariaLabel="단 번호"
                  />
                </div>
                <div className="space-y-1.5 rounded-xl border border-subtle bg-elevated/45 p-3">
                  <div className="text-[11px] font-bold text-secondary">생성할 칸 수</div>
                  <CapacityStepper
                    value={shelfCount}
                    onChange={setShelfCount}
                    min={1}
                    max={12}
                    compact
                    disabled={busy}
                    ariaLabel="생성할 칸 수"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 rounded-2xl border border-subtle bg-elevated/50 p-3.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-primary">
                    {shelfBatchMode === 'multi' ? '칸당 보관 수량 (정원)' : '보관 수량 (정원)'}
                  </div>
                  <p className="text-[11px] text-secondary">최소 1병 이상 설정합니다.</p>
                </div>
                <span className="text-sm font-extrabold tabular-nums text-forest">
                  {shelfCapacity}병
                </span>
              </div>
              <div className="flex justify-center pt-1">
                <CapacityStepper
                  value={shelfCapacity}
                  onChange={setShelfCapacity}
                  min={1}
                  showStepFive
                  disabled={busy}
                  ariaLabel="선반 정원"
                />
              </div>
              {shelfBatchMode === 'multi' && shelfZone.trim() && (
                <p className="border-t border-subtle pt-2 text-center text-[11px] font-semibold tabular-nums text-forest">
                  미리보기: {shelfZone.trim()} {tierNumber}-1 ~ {tierNumber}-{shelfCount} (총{' '}
                  {shelfCount}칸 · {shelfCount * shelfCapacity}병)
                </p>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <p className="rounded-xl border border-status-danger/35 bg-status-danger/10 px-3 py-2 text-xs font-semibold text-status-danger">
            {errorMsg}
          </p>
        )}
      </form>
    </BottomSheet>
  );
}
