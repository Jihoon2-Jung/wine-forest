import {
  ArrowLeft,
  Camera,
  Check,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Search,
  Sparkles,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { WineMaster } from '@/types/schema';
import { hasImageSearchConfigured, loadAiConfig } from '@/services/ai/aiConfig';
import {
  buildEditableWineImageQuery,
  downloadCandidateImageBlob,
  ImageDownloadCorsError,
  searchWineLabelImages,
  type WineImageCandidate,
} from '@/services/ai/wineRecommendationService';
import { pickImageFile } from '@/services/media/photoPicker';
import { useWineStore, type WineLabelScope } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';

export interface WineLabelGroupInfo {
  siblingsCount: number;
  otherDifferentLabelCount: number;
  preserveScopeCount: number;
  otherGroupLabelId: string | null;
}

interface WineLabelReplaceSheetProps {
  open: boolean;
  wine: WineMaster;
  singleTargetLabel: string;
  labelGroupInfo: WineLabelGroupInfo;
  onClose: () => void;
  onCloseParentSheet: () => void;
}

export function WineLabelReplaceSheet({
  open,
  wine,
  singleTargetLabel,
  labelGroupInfo,
  onClose,
  onCloseParentSheet,
}: WineLabelReplaceSheetProps) {
  const uploadWineLabelPhoto = useWineStore((s) => s.uploadWineLabelPhoto);
  const adoptGroupLabelPhoto = useWineStore((s) => s.adoptGroupLabelPhoto);
  const showToast = useWineStore((s) => s.showToast);

  const isReplace = Boolean(wine.labelImageFileId);
  const hasMultipleVintages = labelGroupInfo.siblingsCount > 1;
  const hasFourDigitVintage = /^\d{4}$/.test(wine.vintage.trim());

  const [view, setView] = useState<'menu' | 'ai'>('menu');
  const [selectedScope, setSelectedScope] = useState<WineLabelScope>('single');
  const [pickingLocal, setPickingLocal] = useState(false);
  const [adoptingGroup, setAdoptingGroup] = useState(false);
  const [uploading, setUploading] = useState(false);

  // AI 이미지 검색 상태
  const [queryInput, setQueryInput] = useState('');
  const [includeVintage, setIncludeVintage] = useState(true);
  const [searching, setSearching] = useState(false);
  const [candidates, setCandidates] = useState<WineImageCandidate[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [needsSerperConfig, setNeedsSerperConfig] = useState(false);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [downloadingCandidateId, setDownloadingCandidateId] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [corsHintUrl, setCorsHintUrl] = useState<string | null>(null);

  const searchAbortRef = useRef<AbortController | null>(null);
  const downloadAbortRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const replacePreview = (blob: Blob | null, candidateId: string | null) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (blob) {
      const nextUrl = URL.createObjectURL(blob);
      previewUrlRef.current = nextUrl;
      setPreviewBlob(blob);
      setPreviewUrl(nextUrl);
      setSelectedCandidateId(candidateId);
    } else {
      setPreviewBlob(null);
      setPreviewUrl(null);
      setSelectedCandidateId(null);
    }
  };

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      downloadAbortRef.current?.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    searchAbortRef.current?.abort();
    downloadAbortRef.current?.abort();
    replacePreview(null, null);
    setView('menu');
    setSelectedScope('single');
    setIncludeVintage(true);
    setQueryInput(
      buildEditableWineImageQuery({
        name: wine.name,
        producer: wine.producer,
        vintage: wine.vintage,
        color: wine.color,
        includeVintage: true,
      }),
    );
    setSearching(false);
    setCandidates([]);
    setSearchError(null);
    setNeedsSerperConfig(false);
    setDownloadingCandidateId(null);
    setCorsHintUrl(null);
    setPickingLocal(false);
    setAdoptingGroup(false);
    setUploading(false);
  }, [open, wine.id, wine.name, wine.producer, wine.vintage, wine.color]);

  const effectiveScope: WineLabelScope = hasMultipleVintages ? selectedScope : 'single';
  const isBusy = pickingLocal || adoptingGroup || uploading;

  const activeScopeLabel =
    effectiveScope === 'single'
      ? `${singleTargetLabel}만`
      : effectiveScope === 'preserve_other_labels'
        ? `개별 라벨 제외 ${labelGroupInfo.preserveScopeCount}개`
        : `전체 ${labelGroupInfo.siblingsCount}개 빈티지`;

  const runAiImageSearch = async (queryText: string) => {
    const trimmed = queryText.trim();
    if (!trimmed) {
      setSearchError('검색어를 입력해 주세요.');
      return;
    }

    const aiConfig = loadAiConfig();
    if (!hasImageSearchConfigured(aiConfig)) {
      setNeedsSerperConfig(true);
      setCandidates([]);
      setSearchError(null);
      return;
    }

    searchAbortRef.current?.abort();
    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setNeedsSerperConfig(false);
    setSearching(true);
    setSearchError(null);
    setCorsHintUrl(null);
    setDownloadingCandidateId(null);
    replacePreview(null, null);

    try {
      const results = await searchWineLabelImages(
        { name: wine.name, vintage: wine.vintage, color: wine.color },
        aiConfig,
        { signal: controller.signal, limit: 6, queryOverride: trimmed },
      );
      if (controller.signal.aborted) return;
      setCandidates(results);
      if (results.length === 0) {
        setSearchError(
          '검색된 보틀 사진 후보가 없습니다. 검색어를 영문명으로 수정하거나 빈티지를 제외해 다시 검색해 보세요.',
        );
      }
    } catch (err) {
      if (controller.signal.aborted) return;
      setCandidates([]);
      setSearchError(err instanceof Error ? err.message : '라벨 사진 검색에 실패했습니다.');
    } finally {
      if (!controller.signal.aborted) {
        setSearching(false);
      }
    }
  };

  const handleOpenAiView = () => {
    if (isBusy) return;
    setView('ai');
    const aiConfig = loadAiConfig();
    if (!hasImageSearchConfigured(aiConfig)) {
      setNeedsSerperConfig(true);
      setCandidates([]);
      setSearchError(null);
      return;
    }
    setNeedsSerperConfig(false);
    const initialQuery =
      queryInput.trim() ||
      buildEditableWineImageQuery({
        name: wine.name,
        producer: wine.producer,
        vintage: wine.vintage,
        color: wine.color,
        includeVintage,
      });
    setQueryInput(initialQuery);
    void runAiImageSearch(initialQuery);
  };

  const handleToggleIncludeVintage = () => {
    if (searching || uploading) return;
    const nextInclude = !includeVintage;
    setIncludeVintage(nextInclude);
    const rebuilt = buildEditableWineImageQuery({
      name: wine.name,
      producer: wine.producer,
      vintage: wine.vintage,
      color: wine.color,
      includeVintage: nextInclude,
    });
    setQueryInput(rebuilt);
    void runAiImageSearch(rebuilt);
  };

  const handleSelectCandidate = async (candidate: WineImageCandidate) => {
    if (uploading) return;
    if (selectedCandidateId === candidate.id && previewBlob) {
      replacePreview(null, null);
      setCorsHintUrl(null);
      return;
    }

    downloadAbortRef.current?.abort();
    const controller = new AbortController();
    downloadAbortRef.current = controller;

    setDownloadingCandidateId(candidate.id);
    setCorsHintUrl(null);
    setSearchError(null);
    try {
      const blob = await downloadCandidateImageBlob(candidate, { signal: controller.signal });
      if (controller.signal.aborted) return;
      replacePreview(blob, candidate.id);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ImageDownloadCorsError) {
        setCorsHintUrl(candidate.imageUrl);
        setSearchError(
          '웹 브라우저 보안(CORS)으로 원본을 직접 가져올 수 없습니다. 새 탭에서 이미지를 복사해 붙여넣기(Ctrl+V)하거나 다른 후보를 선택해 주세요.',
        );
      } else {
        setSearchError(
          err instanceof Error ? err.message : '후보 이미지를 불러오지 못했습니다.',
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setDownloadingCandidateId(null);
      }
    }
  };

  const handlePasteImage = (e: React.ClipboardEvent<HTMLDivElement>) => {
    if (view !== 'ai' || uploading) return;
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          replacePreview(file, 'clipboard_paste');
          setCorsHintUrl(null);
          setSearchError(null);
          showToast('클립보드 이미지를 라벨 미리보기로 불러왔습니다.', 'success');
          return;
        }
      }
    }
  };

  const handleConfirmAiPhoto = async () => {
    if (!previewBlob || uploading || downloadingCandidateId) return;
    setUploading(true);
    try {
      const ok = await uploadWineLabelPhoto(wine.id, previewBlob, effectiveScope);
      if (ok) {
        onClose();
      }
    } finally {
      setUploading(false);
    }
  };

  const handlePickFromDevice = async (source: 'photos' | 'camera') => {
    if (isBusy) return;
    setPickingLocal(true);
    try {
      const blob = await pickImageFile({ source, preset: 'label' });
      if (!blob) return;
      setUploading(true);
      const ok = await uploadWineLabelPhoto(wine.id, blob, effectiveScope);
      if (ok) {
        onClose();
      }
    } finally {
      setUploading(false);
      setPickingLocal(false);
    }
  };

  const handleAdoptGroupLabel = async () => {
    if (isBusy || !labelGroupInfo.otherGroupLabelId) return;
    setAdoptingGroup(true);
    try {
      await adoptGroupLabelPhoto(wine.id, labelGroupInfo.otherGroupLabelId);
      onClose();
    } finally {
      setAdoptingGroup(false);
    }
  };

  return (
    <BottomSheet
      open={open}
      onClose={isBusy ? () => undefined : onClose}
      dismissible={!isBusy}
      title={
        view === 'ai'
          ? 'AI 라벨 사진 추천'
          : isReplace
            ? '라벨 사진 교체'
            : '라벨 사진 등록'
      }
      subtitle={
        hasMultipleVintages
          ? `${wine.name} · 동일 와인 ${labelGroupInfo.siblingsCount}개 빈티지`
          : `${wine.name} (${wine.vintage})`
      }
      maxWidthClass="md:max-w-md"
      footer={
        view === 'ai' ? (
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={uploading}
              onClick={() => {
                searchAbortRef.current?.abort();
                downloadAbortRef.current?.abort();
                setView('menu');
              }}
              className="inline-flex items-center gap-1 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-semibold text-primary hover:bg-surface disabled:opacity-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>이전</span>
            </button>
            <button
              type="button"
              disabled={!previewBlob || uploading || Boolean(downloadingCandidateId)}
              onClick={() => void handleConfirmAiPhoto()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-forest px-4 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uploading ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>적용 중...</span>
                </>
              ) : (
                <span>{isReplace ? '이 사진으로 교체' : '이 사진으로 등록'}</span>
              )}
            </button>
          </div>
        ) : (
          <div className="flex justify-end">
            <button
              type="button"
              disabled={isBusy}
              onClick={onClose}
              className="rounded-xl border border-subtle bg-elevated px-4 py-2 text-xs font-semibold text-primary hover:bg-surface disabled:opacity-50"
            >
              취소
            </button>
          </div>
        )
      }
    >
      {view === 'menu' ? (
        <div className="space-y-4">
          {hasMultipleVintages && (
            <div className="space-y-2">
              <div className="text-[11px] font-bold text-secondary">
                {isReplace ? '교체 적용 범위' : '라벨 적용 범위'}
              </div>
              <div className="space-y-1.5" role="radiogroup" aria-label="라벨 사진 적용 범위">
                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedScope === 'single'}
                  disabled={isBusy}
                  onClick={() => setSelectedScope('single')}
                  className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                    selectedScope === 'single'
                      ? 'border-forest/50 bg-forest/[0.08]'
                      : 'border-subtle bg-elevated hover:border-forest/40'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selectedScope === 'single'
                        ? 'border-forest bg-forest text-white'
                        : 'border-subtle bg-surface'
                    }`}
                  >
                    {selectedScope === 'single' && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs font-bold ${
                        selectedScope === 'single' ? 'text-forest' : 'text-primary'
                      }`}
                    >
                      {singleTargetLabel}만 {isReplace ? '교체' : '적용'}
                    </div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-secondary">
                      다른 빈티지 라벨은 그대로 두고 {singleTargetLabel} 사진만 따로 설정합니다.
                    </p>
                  </div>
                </button>

                {labelGroupInfo.otherDifferentLabelCount > 0 &&
                  labelGroupInfo.preserveScopeCount > 1 &&
                  labelGroupInfo.preserveScopeCount < labelGroupInfo.siblingsCount && (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={selectedScope === 'preserve_other_labels'}
                      disabled={isBusy}
                      onClick={() => setSelectedScope('preserve_other_labels')}
                      className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                        selectedScope === 'preserve_other_labels'
                          ? 'border-forest/50 bg-forest/[0.08]'
                          : 'border-subtle bg-elevated hover:border-forest/40'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          selectedScope === 'preserve_other_labels'
                            ? 'border-forest bg-forest text-white'
                            : 'border-subtle bg-surface'
                        }`}
                      >
                        {selectedScope === 'preserve_other_labels' && (
                          <Check className="h-2.5 w-2.5" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-xs font-bold ${
                            selectedScope === 'preserve_other_labels'
                              ? 'text-forest'
                              : 'text-primary'
                          }`}
                        >
                          개별 라벨 제외하고 적용 ({labelGroupInfo.preserveScopeCount}개)
                        </div>
                        <p className="mt-0.5 text-[11px] leading-relaxed text-secondary">
                          다른 라벨이 설정된 {labelGroupInfo.otherDifferentLabelCount}개 빈티지는
                          유지하고 나머지 {labelGroupInfo.preserveScopeCount}개에 적용합니다.
                        </p>
                      </div>
                    </button>
                  )}

                <button
                  type="button"
                  role="radio"
                  aria-checked={selectedScope === 'group'}
                  disabled={isBusy}
                  onClick={() => setSelectedScope('group')}
                  className={`flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors disabled:opacity-50 ${
                    selectedScope === 'group'
                      ? 'border-forest/50 bg-forest/[0.08]'
                      : 'border-subtle bg-elevated hover:border-forest/40'
                  }`}
                >
                  <span
                    className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selectedScope === 'group'
                        ? 'border-forest bg-forest text-white'
                        : 'border-subtle bg-surface'
                    }`}
                  >
                    {selectedScope === 'group' && <Check className="h-2.5 w-2.5" />}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs font-bold ${
                        selectedScope === 'group' ? 'text-forest' : 'text-primary'
                      }`}
                    >
                      같은 와인 전체 빈티지 {isReplace ? '덮어쓰기' : '적용'} (
                      {labelGroupInfo.siblingsCount}개)
                    </div>
                    <p
                      className={`mt-0.5 text-[11px] leading-relaxed ${
                        labelGroupInfo.otherDifferentLabelCount > 0
                          ? 'text-status-warn'
                          : 'text-secondary'
                      }`}
                    >
                      {labelGroupInfo.otherDifferentLabelCount > 0
                        ? `이미 다른 라벨이 설정된 ${labelGroupInfo.otherDifferentLabelCount}개 빈티지까지 모두 새 사진으로 덮어씁니다.`
                        : '동일한 와인명·색상의 모든 빈티지에 같은 라벨 사진을 공통 적용합니다.'}
                    </p>
                  </div>
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2">
            {hasMultipleVintages && (
              <div className="text-[11px] font-bold text-secondary">사진 선택 방법</div>
            )}

            <button
              type="button"
              disabled={isBusy}
              onClick={handleOpenAiView}
              className="flex w-full items-center gap-3 rounded-xl border border-gold/45 bg-gold/[0.12] px-3.5 py-3 text-left transition-colors hover:bg-gold/20 disabled:opacity-50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-gold shadow-sm">
                <Sparkles className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-primary">AI 사진 추천</div>
                <p className="mt-0.5 text-[11px] leading-snug text-secondary">
                  웹에서 이 와인의 보틀·라벨 사진 후보를 찾아 선택합니다.
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handlePickFromDevice('photos')}
              className="flex w-full items-center gap-3 rounded-xl border border-subtle bg-elevated px-3.5 py-3 text-left transition-colors hover:border-forest hover:bg-surface disabled:opacity-50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-forest">
                {pickingLocal || uploading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <ImageIcon className="h-4 w-4" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-primary">앨범에서 선택</div>
                <p className="mt-0.5 text-[11px] leading-snug text-secondary">
                  기기 앨범이나 파일에서 라벨 사진을 불러옵니다.
                </p>
              </div>
            </button>

            <button
              type="button"
              disabled={isBusy}
              onClick={() => void handlePickFromDevice('camera')}
              className="flex w-full items-center gap-3 rounded-xl border border-subtle bg-elevated px-3.5 py-3 text-left transition-colors hover:border-forest hover:bg-surface disabled:opacity-50"
            >
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-forest">
                <Camera className="h-4 w-4" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-bold text-primary">카메라로 촬영</div>
                <p className="mt-0.5 text-[11px] leading-snug text-secondary">
                  보틀이나 라벨을 직접 촬영해 등록합니다.
                </p>
              </div>
            </button>

            {labelGroupInfo.otherGroupLabelId && (
              <button
                type="button"
                disabled={isBusy}
                onClick={() => void handleAdoptGroupLabel()}
                className="w-full rounded-xl border border-dashed border-subtle bg-surface px-3.5 py-2.5 text-left transition-colors hover:border-forest disabled:opacity-50"
              >
                <div className="text-xs font-bold text-primary">
                  {adoptingGroup ? '적용 중...' : '다른 빈티지 기존 라벨 그대로 쓰기'}
                </div>
                <p className="mt-0.5 text-[11px] leading-relaxed text-secondary">
                  사진을 다시 올리지 않고 다른 빈티지에 등록된 기존 라벨을 {singleTargetLabel}에도
                  적용합니다.
                </p>
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-3" onPaste={handlePasteImage}>
          {hasMultipleVintages && (
            <div className="flex items-center justify-between rounded-xl border border-forest/25 bg-forest/[0.08] px-3 py-1.5 text-[11px]">
              <span className="font-semibold text-secondary">적용 범위</span>
              <span className="font-bold text-forest">{activeScopeLabel}</span>
            </div>
          )}

          {needsSerperConfig ? (
            <div className="space-y-2.5 rounded-xl border border-status-warn/35 bg-status-warn/10 p-3.5 text-xs text-primary">
              <p className="leading-relaxed">
                라벨 사진 추천에는 설정의 <strong>Serper.dev API 키</strong>가 필요합니다.
              </p>
              <a
                href="#/settings?section=ai"
                onClick={() => {
                  onClose();
                  onCloseParentSheet();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-forest px-3 py-1.5 text-xs font-bold text-white hover:bg-forest-hover"
              >
                <span>설정으로 이동 →</span>
              </a>
            </div>
          ) : (
            <>
              {/* 수정 가능한 검색어 폼 */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void runAiImageSearch(queryInput);
                }}
                className="space-y-2"
              >
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={queryInput}
                    onChange={(e) => setQueryInput(e.target.value)}
                    placeholder="영문 와인명 또는 검색어 입력"
                    disabled={uploading}
                    className="min-w-0 flex-1 rounded-xl border border-subtle bg-elevated px-3 py-2 text-base text-primary placeholder:text-secondary/70 focus:border-forest focus:outline-none sm:text-xs"
                  />
                  <button
                    type="submit"
                    disabled={searching || uploading || !queryInput.trim()}
                    className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-forest px-3 py-2 text-xs font-bold text-white hover:bg-forest-hover disabled:opacity-50"
                  >
                    {searching ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Search className="h-3.5 w-3.5" />
                    )}
                    <span>검색</span>
                  </button>
                </div>

                {hasFourDigitVintage && (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-secondary">
                    <span>검색 결과가 적으면 영문명으로 수정하거나 빈티지를 빼보세요.</span>
                    <button
                      type="button"
                      disabled={searching || uploading}
                      onClick={handleToggleIncludeVintage}
                      className={`shrink-0 rounded-full border px-2.5 py-0.5 font-semibold transition-colors disabled:opacity-50 ${
                        includeVintage
                          ? 'border-forest/40 bg-forest/[0.08] text-forest'
                          : 'border-subtle bg-elevated text-secondary hover:text-primary'
                      }`}
                    >
                      {includeVintage ? `${wine.vintage} 포함` : `${wine.vintage} 제외`}
                    </button>
                  </div>
                )}
              </form>

              {searching && (
                <div className="flex items-center justify-center gap-2 rounded-xl border border-subtle bg-elevated/50 py-8 text-xs text-secondary">
                  <Loader2 className="h-4 w-4 animate-spin text-gold" />
                  <span>보틀·라벨 사진 후보를 검색하고 있습니다...</span>
                </div>
              )}

              {!searching && searchError && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/35 bg-status-warn/[0.08] px-3 py-2.5 text-[11px] text-primary">
                  <span className="min-w-0 flex-1 leading-relaxed">{searchError}</span>
                  {corsHintUrl && (
                    <a
                      href={corsHintUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 font-bold text-forest underline"
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span>새 탭에서 열기</span>
                    </a>
                  )}
                </div>
              )}

              {!searching && candidates.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] text-secondary">
                    <span className="font-semibold">추천 사진 후보 ({candidates.length}건)</span>
                    <span>선택 후 아래에서 미리보기 확인</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    {candidates.map((cand) => {
                      const isSelected = selectedCandidateId === cand.id && Boolean(previewBlob);
                      const isDownloading = downloadingCandidateId === cand.id;
                      return (
                        <button
                          key={cand.id}
                          type="button"
                          disabled={Boolean(downloadingCandidateId) || uploading}
                          onClick={() => void handleSelectCandidate(cand)}
                          title={cand.title || cand.sourceDomain || '라벨 후보 선택'}
                          className={`relative flex flex-col items-center overflow-hidden rounded-xl border bg-surface p-1.5 transition-all disabled:opacity-60 ${
                            isSelected
                              ? 'border-forest ring-2 ring-forest/40'
                              : 'border-subtle hover:border-forest/60'
                          }`}
                        >
                          <div className="flex h-28 w-full items-center justify-center overflow-hidden rounded-lg bg-elevated/40">
                            <img
                              src={cand.thumbnailUrl || cand.imageUrl}
                              alt={cand.title || '와인 라벨 후보'}
                              className="h-full w-full object-contain"
                              loading="lazy"
                            />
                          </div>
                          <span className="mt-1 w-full truncate text-center text-[10px] text-secondary">
                            {cand.sourceDomain || '이미지 후보'}
                          </span>
                          {isDownloading && (
                            <span className="absolute inset-0 flex items-center justify-center bg-surface/75">
                              <Loader2 className="h-4 w-4 animate-spin text-forest" />
                            </span>
                          )}
                          {isSelected && !isDownloading && (
                            <span className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-forest text-white shadow-sm">
                              <Check className="h-3 w-3" />
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {previewUrl && previewBlob && (
                <div className="flex items-center gap-3 rounded-xl border border-forest/40 bg-forest/[0.08] p-2.5">
                  <img
                    src={previewUrl}
                    alt="선택된 라벨 미리보기"
                    className="h-20 w-14 shrink-0 rounded-lg border border-subtle bg-surface object-contain p-0.5"
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-xs font-bold text-forest">미리보기 준비 완료</div>
                    <p className="text-[11px] leading-relaxed text-secondary">
                      아래 버튼을 누르면 500px WebP로 압축해 {activeScopeLabel}에 바로 적용합니다.
                    </p>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </BottomSheet>
  );
}
