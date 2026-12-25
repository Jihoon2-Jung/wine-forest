import { Camera, ChevronDown, ChevronUp, Gift, Wine } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { BottleInstance, WineMaster } from '@/types/schema';
import { getTodayIsoDate, sortBottlesFifo } from '@/services/domain/wineHelpers';
import { pickImageFile } from '@/services/media/photoPicker';
import { useWineStore } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { TastingPhotoThumb } from '@/components/common/PhotoLightbox';
import { PriceText } from '@/components/common/PriceText';
import { StarRatingInput } from '@/components/common/StarRating';

interface QuickConsumeModalProps {
  open: boolean;
  wine: WineMaster | null;
  bottles: BottleInstance[];
  initialBottleId?: string | null;
  onClose: () => void;
}

const QUICK_OCCASIONS = ['홈파티', '와인모임', '가족식사', '지인 선물', '기념일'];

export function QuickConsumeModal({
  open,
  wine,
  bottles,
  initialBottleId = null,
  onClose,
}: QuickConsumeModalProps) {
  const db = useWineStore((s) => s.db);
  const consumeOrGiftBottle = useWineStore((s) => s.consumeOrGiftBottle);
  const uploadTastingPhoto = useWineStore((s) => s.uploadTastingPhoto);
  const deleteTastingPhotoFile = useWineStore((s) => s.deleteTastingPhotoFile);

  const fifoBottles = useMemo(() => sortBottlesFifo(bottles), [bottles]);
  const [selectedBottleId, setSelectedBottleId] = useState<string>('');
  const [eventType, setEventType] = useState<'CONSUMED' | 'GIFTED'>('CONSUMED');
  const [eventDate, setEventDate] = useState<string>(getTodayIsoDate());
  const [occasion, setOccasion] = useState('');
  const [memo, setMemo] = useState('');
  const [showTastingDetails, setShowTastingDetails] = useState(false);
  const [rating, setRating] = useState<number | null>(null);
  const [companions, setCompanions] = useState('');
  const [tastingNote, setTastingNote] = useState('');
  const [photoFileIds, setPhotoFileIds] = useState<string[]>([]);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  // 작성 중 동기화 등으로 db/bottles 참조가 바뀌어도 입력 폼이 초기화되지 않도록
  // 최신 fifoBottles는 ref로 읽고, 모달 오픈/대상 와인·병 전환 시에만 초기화
  const latestFifoRef = useRef(fifoBottles);
  latestFifoRef.current = fifoBottles;
  const wineId = wine?.id ?? null;

  // 언마운트·닫힘·와인 전환 시 저장되지 않은 업로드 사진 고아 정리 (M18)
  const uncommittedPhotosRef = useRef<string[]>([]);
  const sessionTokenRef = useRef(0);
  const deletePhotoRef = useRef(deleteTastingPhotoFile);
  deletePhotoRef.current = deleteTastingPhotoFile;

  const cleanupUncommittedPhotos = () => {
    if (uncommittedPhotosRef.current.length === 0) return;
    const toDelete = uncommittedPhotosRef.current;
    uncommittedPhotosRef.current = [];
    for (const pid of toDelete) {
      void deletePhotoRef.current(pid);
    }
  };

  useEffect(() => {
    sessionTokenRef.current += 1;
    if (!open) {
      cleanupUncommittedPhotos();
      setPhotoFileIds([]);
      return;
    }
    cleanupUncommittedPhotos();
    setSelectedBottleId(initialBottleId ?? latestFifoRef.current[0]?.id ?? '');
    setEventType('CONSUMED');
    setEventDate(getTodayIsoDate());
    setOccasion('');
    setMemo('');
    setShowTastingDetails(false);
    setRating(null);
    setCompanions('');
    setTastingNote('');
    setPhotoFileIds([]);
  }, [open, wineId, initialBottleId]);

  useEffect(() => {
    return () => {
      sessionTokenRef.current += 1;
      cleanupUncommittedPhotos();
    };
  }, []);

  // 모달이 열린 상태에서 외부 동기화로 현재 선택된 병만 사라진 경우, 입력 내용은 유지하고 병 ID만 보정
  useEffect(() => {
    if (!open || fifoBottles.length === 0) return;
    if (selectedBottleId && !fifoBottles.some((b) => b.id === selectedBottleId)) {
      setSelectedBottleId(fifoBottles[0].id);
    }
  }, [open, fifoBottles, selectedBottleId]);

  const locationMap = useMemo(
    () => new Map(db?.locations.map((l) => [l.id, l.displayName]) ?? []),
    [db],
  );

  // 과거 소비/선물 이력에서 자주 쓴 모임/장소 & 동반자 Top 5 동적 추천
  const { occasionChips, companionChips } = useMemo(() => {
    const occCounts = new Map<string, number>();
    const compCounts = new Map<string, number>();
    if (db) {
      for (const t of db.tastings) {
        const occ = t.occasion?.trim();
        if (occ) occCounts.set(occ, (occCounts.get(occ) ?? 0) + 1);
        const comp = t.companions?.trim();
        if (comp) compCounts.set(comp, (compCounts.get(comp) ?? 0) + 1);
      }
    }
    const topOcc = [...occCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([k]) => k)
      .slice(0, 5);
    const mergedOcc = [...topOcc];
    for (const preset of QUICK_OCCASIONS) {
      if (mergedOcc.length >= 5) break;
      if (!mergedOcc.includes(preset)) mergedOcc.push(preset);
    }

    const topComp = [...compCounts.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'ko'))
      .map(([k]) => k)
      .slice(0, 5);

    return { occasionChips: mergedOcc, companionChips: topComp };
  }, [db]);

  if (!open || !wine || fifoBottles.length === 0) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedBottleId || submitting) return;
    setSubmitting(true);
    try {
      const commitRes = await consumeOrGiftBottle({
        bottleId: selectedBottleId,
        type: eventType,
        eventDate: eventDate || getTodayIsoDate(),
        occasion,
        memo,
        rating,
        companions,
        tastingNote,
        photoFileIds,
      });
      if (commitRes === 'invalid') {
        return;
      }
      uncommittedPhotosRef.current = [];
      onClose();
    } finally {
      setSubmitting(false);
    }
  };

  const handleClose = () => {
    // 저장하지 않고 닫을 때 미리 업로드해 둔 시음 사진 고아 파일 정리
    cleanupUncommittedPhotos();
    setPhotoFileIds([]);
    onClose();
  };

  return (
    <BottomSheet
      open={open}
      onClose={handleClose}
      title={eventType === 'CONSUMED' ? '와인 소비 완료' : '선물 · 양도 기록'}
      subtitle={`${wine.name} (${wine.vintage})`}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {/* 출고 유형 토글 */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setEventType('CONSUMED')}
            className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-bold transition-colors ${
              eventType === 'CONSUMED'
                ? 'border-burgundy bg-burgundy text-white'
                : 'border-subtle bg-elevated text-secondary hover:text-primary'
            }`}
          >
            <Wine className="h-4 w-4" />
            <span>소비완료</span>
          </button>
          <button
            type="button"
            onClick={() => setEventType('GIFTED')}
            className={`flex items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-bold transition-colors ${
              eventType === 'GIFTED'
                ? 'border-gold bg-gold text-white'
                : 'border-subtle bg-elevated text-secondary hover:text-primary'
            }`}
          >
            <Gift className="h-4 w-4" />
            <span>선물 · 양도</span>
          </button>
        </div>

        {/* 다수량일 때 개별 병 선택 (FIFO 기본 선택) */}
        {fifoBottles.length > 1 && (
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-secondary">
              꺼낼 병 선택 (기본: 가장 오래된 구입일 순)
            </label>
            <div className="max-h-40 space-y-1.5 overflow-y-auto pr-1">
              {fifoBottles.map((b) => {
                const shelf = b.locationId ? locationMap.get(b.locationId) ?? '미지정' : '미지정';
                const checked = selectedBottleId === b.id;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setSelectedBottleId(b.id)}
                    className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left text-xs transition-colors ${
                      checked
                        ? 'border-forest bg-forest/10 font-semibold text-primary'
                        : 'border-subtle bg-elevated/60 text-secondary hover:bg-elevated'
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="rounded bg-surface px-1.5 py-0.5 font-semibold text-primary">
                        {shelf}
                      </span>
                      <span className="tabular-nums">{b.purchaseDate ?? '구입일 미상'}</span>
                      {b.purchaseSource && <span>· {b.purchaseSource}</span>}
                    </div>
                    <PriceText value={b.purchasePrice} className="font-bold text-primary" />
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* 날짜 */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-secondary" htmlFor="consume-date">
            {eventType === 'CONSUMED' ? '소비일' : '선물 · 양도일'}
          </label>
          <input
            id="consume-date"
            type="date"
            value={eventDate}
            onChange={(e) => setEventDate(e.target.value)}
            className="block w-full min-w-0 max-w-full appearance-none rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-left text-sm text-primary tabular-nums focus:border-forest focus:outline-none"
          />
        </div>

        {/* 모임 / 대상 */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-secondary" htmlFor="consume-occasion">
            {eventType === 'CONSUMED' ? '모임 / 장소' : '선물 대상'}
          </label>
          <input
            id="consume-occasion"
            type="text"
            value={occasion}
            onChange={(e) => setOccasion(e.target.value)}
            placeholder={eventType === 'CONSUMED' ? '예: 와인모임, 집들이, 저녁 식사' : '예: 지인 생일 선물'}
            className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary focus:border-forest focus:outline-none"
          />
          <div className="flex flex-wrap gap-1.5 pt-0.5">
            {occasionChips.map((chip) => (
              <button
                key={chip}
                type="button"
                onClick={() => setOccasion(chip)}
                className="rounded-full border border-subtle bg-surface px-2.5 py-1 text-[11px] font-medium text-secondary hover:border-forest hover:text-forest"
              >
                {chip}
              </button>
            ))}
          </div>
        </div>

        {/* 평점 (5.0 만점 — 아코디언 밖 상시 노출로 1탭 별점 입력) */}
        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-secondary">평점 (5.0 만점 · 선택)</span>
          <StarRatingInput value={rating} onChange={setRating} />
        </div>

        {/* 간단 메모 */}
        <div className="space-y-1.5">
          <label className="text-xs font-bold text-secondary" htmlFor="consume-memo">
            간단 메모 (선택)
          </label>
          <input
            id="consume-memo"
            type="text"
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder="간단한 한 줄 인상"
            className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary focus:border-forest focus:outline-none"
          />
        </div>

        {/* Phase 2-2: 상세 시음 기록 (접이식 아코디언) */}
        <div className="rounded-xl border border-subtle bg-elevated/50">
          <button
            type="button"
            onClick={() => setShowTastingDetails((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-bold text-secondary hover:text-primary"
          >
            <span>상세 시음 기록 (동반자 · 시음노트 · 사진)</span>
            {showTastingDetails ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showTastingDetails && (
            <div className="space-y-3 border-t border-subtle px-3.5 py-3">
              <div className="space-y-1.5">
                <label className="text-xs font-semibold text-secondary" htmlFor="consume-companions">
                  함께한 사람 (동반자)
                </label>
                <input
                  id="consume-companions"
                  type="text"
                  value={companions}
                  onChange={(e) => setCompanions(e.target.value)}
                  placeholder="예: 가족, 대학 동기들"
                  className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none"
                />
                {companionChips.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {companionChips.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => setCompanions(chip)}
                        className="rounded-full border border-subtle bg-surface px-2.5 py-0.5 text-[11px] font-medium text-secondary hover:border-forest hover:text-forest"
                      >
                        {chip}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="space-y-1">
                <label className="text-xs font-semibold text-secondary" htmlFor="consume-tasting-note">
                  상세 시음노트
                </label>
                <textarea
                  id="consume-tasting-note"
                  rows={3}
                  value={tastingNote}
                  onChange={(e) => setTastingNote(e.target.value)}
                  placeholder="향(아로마), 산미/타닌 밸런스, 페어링 음식, 브리딩 시간 등..."
                  className="w-full resize-y rounded-xl border border-subtle bg-surface px-3 py-2 text-xs leading-relaxed text-primary focus:border-forest focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-secondary">
                    시음 사진 ({photoFileIds.length}/3)
                  </span>
                  {photoFileIds.length < 3 && (
                    <button
                      type="button"
                      disabled={uploadingPhoto}
                      onClick={async () => {
                        if (photoFileIds.length >= 3 || uploadingPhoto) return;
                        const tokenAtStart = sessionTokenRef.current;
                        setUploadingPhoto(true);
                        try {
                          const blob = await pickImageFile({ preset: 'tasting' });
                          if (!blob) return;
                          const uploadedId = await uploadTastingPhoto(blob);
                          if (uploadedId) {
                            if (sessionTokenRef.current !== tokenAtStart) {
                              void deletePhotoRef.current(uploadedId);
                              return;
                            }
                            uncommittedPhotosRef.current = [
                              ...uncommittedPhotosRef.current,
                              uploadedId,
                            ];
                            setPhotoFileIds((prev) => [...prev, uploadedId]);
                          }
                        } finally {
                          setUploadingPhoto(false);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2.5 py-1 text-[11px] font-bold text-primary hover:border-forest hover:text-forest disabled:opacity-50"
                    >
                      <Camera className="h-3.5 w-3.5" />
                      <span>{uploadingPhoto ? '업로드 중...' : '사진 추가'}</span>
                    </button>
                  )}
                </div>
                {photoFileIds.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {photoFileIds.map((pid) => (
                      <TastingPhotoThumb
                        key={pid}
                        fileId={pid}
                        onRemove={() => {
                          uncommittedPhotosRef.current = uncommittedPhotosRef.current.filter(
                            (id) => id !== pid,
                          );
                          setPhotoFileIds((prev) => prev.filter((id) => id !== pid));
                          void deleteTastingPhotoFile(pid);
                        }}
                      />
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        <button
          type="submit"
          disabled={submitting}
          className={`w-full rounded-xl py-3 text-sm font-bold text-white shadow-sm transition-colors disabled:opacity-50 ${
            eventType === 'CONSUMED'
              ? 'bg-burgundy hover:opacity-90'
              : 'bg-gold hover:opacity-90'
          }`}
        >
          {submitting
            ? '기록 중...'
            : eventType === 'CONSUMED'
              ? '🍷 소비 완료 저장'
              : '🎁 선물 · 양도 저장'}
        </button>
      </form>
    </BottomSheet>
  );
}
