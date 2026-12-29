import {
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  ScanLine,
  Sparkles,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  WINE_COLORS,
  WINE_COLOR_LABELS,
  type WineColor,
  type WineMaster,
} from '@/types/schema';
import {
  buildWineLabelGroupKey,
  findMatchingWineMaster,
  findRepresentativeGroupLabelId,
  formatWineOrigin,
  getTodayIsoDate,
  resolveDefaultIntakeLocationId,
  shouldIncludeInTrackingSince,
} from '@/services/domain/wineHelpers';
import { estimateDrinkingWindow } from '@/services/domain/drinkingWindowEstimator';
import { normalizeGrapeList, PRESET_GRAPES } from '@/services/domain/grapeDictionary';
import {
  hasAnyAiFeatureConfigured,
  hasGeminiConfigured,
  hasImageSearchConfigured,
  loadAiConfig,
} from '@/services/ai/aiConfig';
import {
  analyzeWineLabelWithGemini,
  downloadCandidateImageBlob,
  ImageDownloadCorsError,
  recommendWineWithGemini,
  searchWineLabelImages,
  type WineAiRecommendation,
  type WineImageCandidate,
} from '@/services/ai/wineRecommendationService';
import { pickImageFile } from '@/services/media/photoPicker';
import { useWineStore, type WineLabelScope } from '@/store/useWineStore';
import { BottomSheet } from '@/components/common/BottomSheet';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { AddLocationSheet } from '@/components/cellar/AddLocationSheet';
import { GrapeDisplayBadge, GrapeInputSection } from './GrapeField';
import {
  getWineColorBorderCssVar,
  getWineColorCssVar,
  getWineColorFgCssVar,
} from '@/components/common/WineColorBadge';

const PRESET_COUNTRIES = ['프랑스', '이탈리아', '미국', '독일', '스페인', '호주', '뉴질랜드', '칠레', '아르헨티나', '포르투갈', '헝가리', '오스트리아'];
const PRESET_REGIONS_BY_COUNTRY: Record<string, string[]> = {
  프랑스: ['부르고뉴', '보르도', '상파뉴', '루아르', '론', '알자스', '보졸레', '랑그독', '프로방스', '프랑스'],
  이탈리아: ['토스카나', '피에몬테', '베네토', '풀리아', '시칠리아', '아브루쪼', '라찌오', '이탈리아'],
  미국: ['나파', '소노마', '오레곤', '캘리포니아', '워싱턴'],
  독일: ['모젤', '팔츠', '라인헤센', '라인가우'],
  스페인: ['리오하', '리베라 델 두에로', '프리오랏', '카바', '헤레스', '토로', '후미야'],
};
const PRESET_SUBREGIONS_BY_REGION: Record<string, string[]> = {
  부르고뉴: ['에세죠', '클로 드 부조', '본 로마네', '샹볼 뮈지니', '쥬브레 샹베르탱', '볼네', '뽀마르', '뫼르소', '샤샤뉴 몽라쉐', '샤블리', '마콩', '본', '옥세 뒤레스', '오뜨 꼬뜨 드 뉘'],
  보르도: ['뽀이약', '마고', '생줄리앙', '생테스테프', '페삭 레오냥', '생떼밀리옹', '소떼른', '바르삭', '오 메독'],
  토스카나: ['볼게리', '몬탈치노', '키안티 클라시코', '코르토나'],
  피에몬테: ['바롤로', '바르바레스코', '랑게', '알바', '아스티'],
  나파: ['오크빌', '스택스 립', '칼리스토가'],
  소노마: ['소노마 코스트', '카네로스', '페탈루마 갭'],
  오레곤: ['윌라멧 밸리'],
};

export function QuickAddModal() {
  const isOpen = useWineStore((s) => s.isQuickAddOpen);
  const presetWineId = useWineStore((s) => s.quickAddPresetWineId);
  const closeQuickAdd = useWineStore((s) => s.closeQuickAdd);
  const db = useWineStore((s) => s.db);
  const addBottles = useWineStore((s) => s.addBottles);
  const uploadWineLabelPhoto = useWineStore((s) => s.uploadWineLabelPhoto);
  const showToast = useWineStore((s) => s.showToast);

  const [name, setName] = useState('');
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [vintage, setVintage] = useState(String(new Date().getFullYear() - 3));
  const [vintageHintActive, setVintageHintActive] = useState(false);
  const vintageInputRef = useRef<HTMLInputElement>(null);
  const [color, setColor] = useState<WineColor>('R');
  const [country, setCountry] = useState('프랑스');
  const [region, setRegion] = useState('부르고뉴');
  const [subRegion, setSubRegion] = useState('');
  const [grapes, setGrapes] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [priceStr, setPriceStr] = useState('');
  const [locationId, setLocationId] = useState<string>('');
  const [purchaseDate, setPurchaseDate] = useState(getTodayIsoDate());
  const [purchaseSource, setPurchaseSource] = useState('');

  // Optional accordion
  const [showExtra, setShowExtra] = useState(false);
  const [bottleSizeMl, setBottleSizeMl] = useState(750);
  const [producer, setProducer] = useState('');
  const [fxNote, setFxNote] = useState('');
  const [memo, setMemo] = useState('');
  const [dwStartStr, setDwStartStr] = useState('');
  const [dwEndStr, setDwEndStr] = useState('');
  const [dwManualOverride, setDwManualOverride] = useState(false);
  const dwManualOverrideRef = useRef(false);
  const setDwOverride = (val: boolean) => {
    dwManualOverrideRef.current = val;
    setDwManualOverride(val);
  };
  const blurTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const focusTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // AI 와인 추천 (시음 적기 · 산지 · 색상 · 라벨 사진 후보) & 라벨 Vision OCR 상태
  const [aiLoading, setAiLoading] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [ocrResultMeta, setOcrResultMeta] = useState<{
    confidence: 'high' | 'medium' | 'low';
    existingMatchKind: 'exact' | 'sibling' | null;
    existingMatchName?: string;
    detectedBottleSizeMl?: number;
  } | null>(null);
  const [aiRecommendation, setAiRecommendation] = useState<WineAiRecommendation | null>(null);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiNeedsConfig, setAiNeedsConfig] = useState(false);
  const [aiMetaApplied, setAiMetaApplied] = useState(false);
  const [imageCandidates, setImageCandidates] = useState<WineImageCandidate[]>([]);
  const [imageSearchError, setImageSearchError] = useState<string | null>(null);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [downloadingCandidateId, setDownloadingCandidateId] = useState<string | null>(null);
  const [selectedLabelBlob, setSelectedLabelBlob] = useState<Blob | null>(null);
  const [selectedLabelPreviewUrl, setSelectedLabelPreviewUrl] = useState<string | null>(null);
  const [selectedLabelScope, setSelectedLabelScope] = useState<WineLabelScope>('single');
  const [candidateCorsHintUrl, setCandidateCorsHintUrl] = useState<string | null>(null);
  const [pickingLocalLabel, setPickingLocalLabel] = useState(false);

  const userEditedMetaRef = useRef(false);
  const prevMetaSnapshotRef = useRef<{
    color: WineColor;
    country: string;
    region: string;
    subRegion: string;
    producer: string;
    grapes: string[];
  } | null>(null);
  const aiAbortRef = useRef<AbortController | null>(null);
  const imageDownloadAbortRef = useRef<AbortController | null>(null);
  const previewUrlRef = useRef<string | null>(null);

  const replaceLabelPreview = (blob: Blob | null, candidateId: string | null) => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    if (blob) {
      const nextUrl = URL.createObjectURL(blob);
      previewUrlRef.current = nextUrl;
      setSelectedLabelBlob(blob);
      setSelectedLabelPreviewUrl(nextUrl);
      setSelectedCandidateId(candidateId);
    } else {
      setSelectedLabelBlob(null);
      setSelectedLabelPreviewUrl(null);
      setSelectedCandidateId(null);
    }
  };

  useEffect(() => {
    return () => {
      if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
      if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
      if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
      aiAbortRef.current?.abort();
      imageDownloadAbortRef.current?.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);
  const [includeTracking, setIncludeTracking] = useState(true);
  const [trackingManualOverride, setTrackingManualOverride] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [continuedFromSave, setContinuedFromSave] = useState(false);
  const nameInputRef = useRef<HTMLInputElement>(null);
  const [addLocationOpen, setAddLocationOpen] = useState(false);

  const trackingSinceDate = db?.metadata.trackingSinceDate ?? '2023-02-18';

  // 기존 위치별 사용량 계산
  const locationOptions = useMemo(() => {
    if (!db) return [];
    const usedMap = new Map<string, number>();
    for (const b of db.bottles) {
      if (b.status === 'IN_STOCK' && b.locationId) {
        usedMap.set(b.locationId, (usedMap.get(b.locationId) ?? 0) + 1);
      }
    }
    return [...db.locations]
      .sort((a, b) => a.sortOrder - b.sortOrder)
      .map((loc) => {
        const used = usedMap.get(loc.id) ?? 0;
        return { ...loc, used, remain: loc.maxCapacity - used };
      });
  }, [db]);

  // 자주 사용한 구매처 Top 5
  const topSources = useMemo(() => {
    if (!db) return ['와인앤모어', '이마트', '코스트코', '직구'];
    const counts = new Map<string, number>();
    for (const b of db.bottles) {
      const s = b.purchaseSource.trim();
      if (s) counts.set(s, (counts.get(s) ?? 0) + 1);
    }
    const sorted = [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([k]) => k);
    return sorted.length > 0 ? sorted : ['와인앤모어', '이마트', '코스트코', '직구'];
  }, [db]);

  // 기존 국가 / 세부지역 자동완성 후보
  const countryCandidates = useMemo(() => {
    const set = new Set<string>(PRESET_COUNTRIES);
    db?.wines.forEach((w) => set.add(w.country));
    return [...set];
  }, [db]);

  const regionCandidates = useMemo(() => {
    const set = new Set<string>(PRESET_REGIONS_BY_COUNTRY[country] ?? []);
    db?.wines.forEach((w) => {
      if (w.country === country) set.add(w.region);
    });
    return [...set];
  }, [db, country]);

  const subRegionCandidates = useMemo(() => {
    const set = new Set<string>(PRESET_SUBREGIONS_BY_REGION[region] ?? []);
    db?.wines.forEach((w) => {
      if (w.region === region && w.subRegion) set.add(w.subRegion);
    });
    return [...set];
  }, [db, region]);

  const grapeCandidates = useMemo(() => {
    const set = new Set<string>(PRESET_GRAPES);
    db?.wines.forEach((w) => w.grapes?.forEach((g) => set.add(g)));
    return [...set];
  }, [db]);

  // 와인명 자동완성 제안
  const wineSuggestions = useMemo(() => {
    if (!db || !name.trim()) return [];
    const q = name.trim().toLowerCase();
    return db.wines
      .filter((w) => w.name.toLowerCase().includes(q) || w.producer?.toLowerCase().includes(q))
      .slice(0, 6);
  }, [db, name]);

  // ④ 버그 수정: 모달이 열려 있는 동안 백그라운드 동기화로 db 참조가 갱신되어도
  // 사용자가 작성 중인 입력 폼이 초기화되지 않도록 최신 참조는 ref로만 읽고
  // isOpen 전환(false -> true) 또는 presetWineId 변경 시에만 초기화
  const latestInitRef = useRef({ db, trackingSinceDate, locationOptions });
  latestInitRef.current = { db, trackingSinceDate, locationOptions };

  useEffect(() => {
    if (!isOpen) {
      setAddLocationOpen(false);
      aiAbortRef.current?.abort();
      imageDownloadAbortRef.current?.abort();
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
      setSelectedLabelBlob(null);
      setSelectedLabelPreviewUrl(null);
      setSelectedCandidateId(null);
      return;
    }
    const {
      db: currentDb,
      trackingSinceDate: currentTrackingDate,
      locationOptions: currentLocs,
    } = latestInitRef.current;

    aiAbortRef.current?.abort();
    imageDownloadAbortRef.current?.abort();
    setAiLoading(false);
    setOcrLoading(false);
    setOcrResultMeta(null);
    setAiRecommendation(null);
    setAiError(null);
    setAiNeedsConfig(false);
    setAiMetaApplied(false);
    setImageCandidates([]);
    setImageSearchError(null);
    setDownloadingCandidateId(null);
    setCandidateCorsHintUrl(null);
    setSelectedLabelScope('single');
    prevMetaSnapshotRef.current = null;
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setSelectedLabelBlob(null);
    setSelectedLabelPreviewUrl(null);
    setSelectedCandidateId(null);

    setErrorMsg(null);
    setAddLocationOpen(false);
    setConfirmDiscardOpen(false);
    setContinuedFromSave(false);
    setShowExtra(false);
    setTrackingManualOverride(false);
    const today = getTodayIsoDate();
    setPurchaseDate(today);
    setIncludeTracking(shouldIncludeInTrackingSince(today, currentTrackingDate));
    setQuantity(1);
    setPriceStr('');
    setFxNote('');
    setMemo('');
    setPurchaseSource('');
    setLocationId(
      resolveDefaultIntakeLocationId(currentLocs, currentDb?.metadata.defaultIntakeLocationId),
    );

    if (presetWineId && currentDb) {
      const found = currentDb.wines.find((w) => w.id === presetWineId);
      if (found) {
        setName(found.name);
        setVintage(found.vintage);
        setColor(found.color);
        setCountry(found.country);
        setRegion(found.region);
        setSubRegion(found.subRegion ?? '');
        setGrapes(found.grapes ? [...found.grapes] : []);
        setBottleSizeMl(found.bottleSizeMl);
        setProducer(found.producer ?? '');
        userEditedMetaRef.current = true;
        const hasExistingDw =
          found.drinkingWindowStart != null || found.drinkingWindowEnd != null;
        setDwStartStr(found.drinkingWindowStart ? String(found.drinkingWindowStart) : '');
        setDwEndStr(found.drinkingWindowEnd ? String(found.drinkingWindowEnd) : '');
        setDwOverride(hasExistingDw);
        return;
      }
    }

    setName('');
    setVintage(String(new Date().getFullYear() - 3));
    setColor('R');
    setCountry('프랑스');
    setRegion('부르고뉴');
    setSubRegion('');
    setGrapes([]);
    setBottleSizeMl(750);
    setProducer('');
    userEditedMetaRef.current = false;
    setDwStartStr('');
    setDwEndStr('');
    setDwOverride(false);
  }, [isOpen, presetWineId]);

  const dwReferenceYear = /^\d{4}/.test(purchaseDate)
    ? Number(purchaseDate.slice(0, 4))
    : new Date().getFullYear();

  const dwEstimate = useMemo(
    () =>
      estimateDrinkingWindow({
        name,
        country,
        region,
        subRegion,
        color,
        vintage,
        referenceYear: dwReferenceYear,
      }),
    [name, country, region, subRegion, color, vintage, dwReferenceYear],
  );

  // 신규 입력 시 지역·등급·색상·빈티지 기반 시음적기 자동 입력 (사용자 수동 수정 및 프리셋 커스텀 적기 보호)
  useEffect(() => {
    if (!isOpen || dwManualOverride || dwManualOverrideRef.current) return;
    if (dwEstimate) {
      setDwStartStr(String(dwEstimate.start));
      setDwEndStr(String(dwEstimate.end));
    } else {
      setDwStartStr('');
      setDwEndStr('');
    }
  }, [isOpen, dwManualOverride, dwEstimate]);

  const handlePurchaseDateChange = (val: string) => {
    setPurchaseDate(val);
    if (!trackingManualOverride) {
      setIncludeTracking(shouldIncludeInTrackingSince(val || null, trackingSinceDate));
    }
  };

  const applySuggestion = (w: WineMaster) => {
    setName(w.name);
    setColor(w.color);
    setCountry(w.country);
    setRegion(w.region);
    setSubRegion(w.subRegion ?? '');
    setGrapes(w.grapes ? [...w.grapes] : []);
    setVintage(w.vintage);
    setBottleSizeMl(w.bottleSizeMl);
    setProducer(w.producer ?? '');
    userEditedMetaRef.current = true;
    const hasExistingDw = w.drinkingWindowStart != null || w.drinkingWindowEnd != null;
    setDwStartStr(w.drinkingWindowStart ? String(w.drinkingWindowStart) : '');
    setDwEndStr(w.drinkingWindowEnd ? String(w.drinkingWindowEnd) : '');
    setDwOverride(hasExistingDw);
    setShowSuggestions(false);
    // T4 보강: 자동완성 후 빈티지 오입력 방지를 위해 하이라이트 및 포커스·선택
    setVintageHintActive(true);
    if (focusTimerRef.current) clearTimeout(focusTimerRef.current);
    if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
    focusTimerRef.current = setTimeout(() => {
      vintageInputRef.current?.focus();
      vintageInputRef.current?.select();
    }, 30);
    hintTimerRef.current = setTimeout(() => setVintageHintActive(false), 3500);
  };

  const applyAiMetadata = (rec: WineAiRecommendation) => {
    if (!prevMetaSnapshotRef.current) {
      prevMetaSnapshotRef.current = { color, country, region, subRegion, producer, grapes: [...grapes] };
    }
    if (rec.color) setColor(rec.color);
    if (rec.country) setCountry(rec.country);
    if (rec.region) setRegion(rec.region);
    else if (rec.country) setRegion(rec.country);
    if (rec.subRegion !== undefined) setSubRegion(rec.subRegion ?? '');
    if (rec.producer && !producer.trim()) setProducer(rec.producer);
    if (rec.grapes && rec.grapes.length > 0) setGrapes([...rec.grapes]);
    setAiMetaApplied(true);
  };

  const revertAiMetadata = () => {
    const snap = prevMetaSnapshotRef.current;
    if (!snap) return;
    setColor(snap.color);
    setCountry(snap.country);
    setRegion(snap.region);
    setSubRegion(snap.subRegion);
    setProducer(snap.producer);
    setGrapes(snap.grapes);
    prevMetaSnapshotRef.current = null;
    setAiMetaApplied(false);
  };

  const handleRunAiRecommend = async () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setErrorMsg('AI 추천을 받으려면 와인명을 먼저 입력해 주세요.');
      return;
    }
    setErrorMsg(null);
    const aiConfig = loadAiConfig();
    if (!hasAnyAiFeatureConfigured(aiConfig)) {
      setAiNeedsConfig(true);
      return;
    }

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setAiNeedsConfig(false);
    setAiLoading(true);
    setAiError(null);
    setImageSearchError(null);
    setCandidateCorsHintUrl(null);
    setAiRecommendation(null);
    setAiMetaApplied(false);
    setImageCandidates([]);
    prevMetaSnapshotRef.current = null;

    const cleanVintage = vintage.trim().toUpperCase() || 'NV';
    const metaHints = userEditedMetaRef.current
      ? { color, country, region, subRegion, producer, grapes: grapes.length > 0 ? grapes : undefined }
      : { producer: producer.trim() || undefined };

    const geminiPromise = hasGeminiConfigured(aiConfig)
      ? recommendWineWithGemini(
          { name: trimmedName, vintage: cleanVintage, ...metaHints },
          aiConfig,
          { signal: controller.signal },
        )
      : Promise.resolve(null);

    const imagePromise = hasImageSearchConfigured(aiConfig)
      ? searchWineLabelImages(
          {
            name: trimmedName,
            vintage: cleanVintage,
            color: userEditedMetaRef.current ? color : undefined,
          },
          aiConfig,
          { signal: controller.signal, limit: 6 },
        )
      : Promise.resolve(null);

    try {
      const [geminiRes, imageRes] = await Promise.allSettled([geminiPromise, imagePromise]);
      if (controller.signal.aborted) return;

      if (geminiRes.status === 'fulfilled' && geminiRes.value) {
        const rec = geminiRes.value;
        setAiRecommendation(rec);
        if (rec.drinkingWindowStart !== null || rec.drinkingWindowEnd !== null) {
          setDwOverride(true);
          setDwStartStr(rec.drinkingWindowStart ? String(rec.drinkingWindowStart) : '');
          setDwEndStr(rec.drinkingWindowEnd ? String(rec.drinkingWindowEnd) : '');
        }
        if (!userEditedMetaRef.current) {
          prevMetaSnapshotRef.current = { color, country, region, subRegion, producer, grapes: [...grapes] };
          if (rec.color) setColor(rec.color);
          if (rec.country) setCountry(rec.country);
          if (rec.region) setRegion(rec.region);
          else if (rec.country) setRegion(rec.country);
          setSubRegion(rec.subRegion ?? '');
          if (rec.producer && !producer.trim()) setProducer(rec.producer);
          if (rec.grapes && rec.grapes.length > 0) setGrapes([...rec.grapes]);
          setAiMetaApplied(true);
        }
      } else if (geminiRes.status === 'rejected') {
        const msg =
          geminiRes.reason instanceof Error
            ? geminiRes.reason.message
            : 'Gemini 시음 적기 추천에 실패했습니다.';
        setAiError(msg);
      }

      if (imageRes.status === 'fulfilled' && imageRes.value) {
        setImageCandidates(imageRes.value);
        if (imageRes.value.length === 0) {
          setImageSearchError('검색된 보틀 사진 후보가 없습니다. 직접 촬영하거나 붙여넣기해 주세요.');
        }
      } else if (imageRes.status === 'rejected') {
        const msg =
          imageRes.reason instanceof Error
            ? imageRes.reason.message
            : '라벨 사진 검색에 실패했습니다.';
        setImageSearchError(msg);
      }
    } finally {
      if (!controller.signal.aborted) {
        setAiLoading(false);
      }
    }
  };

  const handleSelectImageCandidate = async (candidate: WineImageCandidate) => {
    if (selectedCandidateId === candidate.id && selectedLabelBlob) {
      replaceLabelPreview(null, null);
      setCandidateCorsHintUrl(null);
      return;
    }
    imageDownloadAbortRef.current?.abort();
    const controller = new AbortController();
    imageDownloadAbortRef.current = controller;

    setDownloadingCandidateId(candidate.id);
    setCandidateCorsHintUrl(null);
    setImageSearchError(null);
    try {
      const blob = await downloadCandidateImageBlob(candidate, { signal: controller.signal });
      if (controller.signal.aborted) return;
      replaceLabelPreview(blob, candidate.id);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof ImageDownloadCorsError) {
        setCandidateCorsHintUrl(candidate.imageUrl);
        setImageSearchError(
          '웹 브라우저 보안(CORS)으로 원본을 직접 저장할 수 없습니다. 새 탭에서 이미지를 복사해 붙여넣기(Ctrl+V)하거나 다른 후보를 선택해 주세요.',
        );
      } else {
        setImageSearchError(
          err instanceof Error ? err.message : '후보 이미지를 불러오지 못했습니다.',
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setDownloadingCandidateId(null);
      }
    }
  };

  const handlePickLocalLabel = async () => {
    if (pickingLocalLabel) return;
    setPickingLocalLabel(true);
    try {
      const blob = await pickImageFile({ preset: 'label' });
      if (!blob) return;
      replaceLabelPreview(blob, 'local_custom');
      setCandidateCorsHintUrl(null);
      setImageSearchError(null);
    } finally {
      setPickingLocalLabel(false);
    }
  };

  const runLabelOcrOnBlob = async (blob: Blob) => {
    const aiConfig = loadAiConfig();
    if (!hasGeminiConfigured(aiConfig)) {
      setAiNeedsConfig(true);
      return;
    }

    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;

    setAiNeedsConfig(false);
    setAiError(null);
    setErrorMsg(null);
    setOcrResultMeta(null);
    setOcrLoading(true);

    try {
      const ocr = await analyzeWineLabelWithGemini(blob, aiConfig, { signal: controller.signal });
      if (controller.signal.aborted) return;

      prevMetaSnapshotRef.current = {
        color,
        country,
        region,
        subRegion,
        producer,
        grapes: [...grapes],
      };

      const nextColor = ocr.color ?? color;
      const nextVintage = ocr.vintage ?? vintage;
      const nextSizeMl = ocr.bottleSizeMl ?? bottleSizeMl;

      setName(ocr.name);
      if (ocr.vintage) {
        setVintage(ocr.vintage);
        setVintageHintActive(false);
      } else {
        setVintageHintActive(true);
        if (hintTimerRef.current) clearTimeout(hintTimerRef.current);
        hintTimerRef.current = setTimeout(() => setVintageHintActive(false), 4500);
      }
      if (ocr.bottleSizeMl) {
        setBottleSizeMl(ocr.bottleSizeMl);
        if (ocr.bottleSizeMl !== 750) {
          setShowExtra(true);
        }
      }
      if (ocr.color) setColor(ocr.color);
      if (ocr.country) setCountry(ocr.country);
      if (ocr.region) setRegion(ocr.region);
      else if (ocr.country) setRegion(ocr.country);
      setSubRegion(ocr.subRegion ?? '');
      if (ocr.producer) setProducer(ocr.producer);
      if (ocr.grapes && ocr.grapes.length > 0) setGrapes([...ocr.grapes]);
      userEditedMetaRef.current = false;

      if (ocr.drinkingWindowStart !== null || ocr.drinkingWindowEnd !== null) {
        setDwOverride(true);
        setDwStartStr(ocr.drinkingWindowStart ? String(ocr.drinkingWindowStart) : '');
        setDwEndStr(ocr.drinkingWindowEnd ? String(ocr.drinkingWindowEnd) : '');
      }

      setAiRecommendation({
        drinkingWindowStart: ocr.drinkingWindowStart,
        drinkingWindowEnd: ocr.drinkingWindowEnd,
        reason: ocr.reason,
        country: ocr.country,
        region: ocr.region,
        subRegion: ocr.subRegion,
        color: ocr.color,
        producer: ocr.producer,
        grapes: ocr.grapes,
        sources: ocr.sources,
      });
      setAiMetaApplied(true);

      let existingMatchKind: 'exact' | 'sibling' | null = null;
      let existingMatchName: string | undefined;
      if (db) {
        const exactMatch = findMatchingWineMaster(db.wines, {
          name: ocr.name,
          vintage: nextVintage,
          bottleSizeMl: nextSizeMl,
          color: nextColor,
        });
        if (exactMatch) {
          existingMatchKind = 'exact';
          existingMatchName = `${exactMatch.name} (${exactMatch.vintage})`;
        } else {
          const gKey = buildWineLabelGroupKey({ name: ocr.name, color: nextColor });
          const sibling = db.wines.find((w) => buildWineLabelGroupKey(w) === gKey);
          if (sibling) {
            existingMatchKind = 'sibling';
            existingMatchName = `${sibling.name} (${sibling.vintage})`;
          }
        }
      }

      setOcrResultMeta({
        confidence: ocr.confidence,
        existingMatchKind,
        existingMatchName,
        detectedBottleSizeMl: ocr.bottleSizeMl,
      });
      showToast('라벨 사진을 판독해 와인 정보를 채웠습니다. 빈티지·가격을 확인해 주세요.', 'success');
    } catch (err) {
      if (controller.signal.aborted) return;
      const msg =
        err instanceof Error ? err.message : '라벨 사진 자동 판독에 실패했습니다.';
      setAiError(msg);
    } finally {
      if (!controller.signal.aborted) {
        setOcrLoading(false);
      }
    }
  };

  const handlePickAndScanLabel = async () => {
    if (pickingLocalLabel || ocrLoading) return;
    setPickingLocalLabel(true);
    let pickedBlob: Blob | null = null;
    try {
      pickedBlob = await pickImageFile({ preset: 'tasting' });
    } finally {
      setPickingLocalLabel(false);
    }
    if (!pickedBlob) return;
    replaceLabelPreview(pickedBlob, 'label_ocr');
    setCandidateCorsHintUrl(null);
    setImageSearchError(null);
    await runLabelOcrOnBlob(pickedBlob);
  };

  const handleFormPaste = (e: React.ClipboardEvent<HTMLFormElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          replaceLabelPreview(file, 'clipboard_paste');
          setCandidateCorsHintUrl(null);
          setImageSearchError(null);
          showToast('클립보드 이미지를 라벨 사진으로 선택했습니다.', 'success');
          return;
        }
      }
    }
  };

  const existingSiblingLabelId = useMemo(() => {
    if (!db || !name.trim()) return null;
    const gKey = buildWineLabelGroupKey({ name: name.trim(), color });
    return findRepresentativeGroupLabelId(db.wines, gKey);
  }, [db, name, color]);

  const addQuickPrice = (delta: number) => {
    const current = Number(priceStr.replace(/[^0-9]/g, '')) || 0;
    setPriceStr(String(current + delta));
  };

  const resetForNextIntake = () => {
    aiAbortRef.current?.abort();
    imageDownloadAbortRef.current?.abort();
    setAiLoading(false);
    setOcrLoading(false);
    setOcrResultMeta(null);
    setAiRecommendation(null);
    setAiError(null);
    setAiNeedsConfig(false);
    setAiMetaApplied(false);
    setImageCandidates([]);
    setImageSearchError(null);
    setDownloadingCandidateId(null);
    setCandidateCorsHintUrl(null);
    setSelectedLabelScope('single');
    prevMetaSnapshotRef.current = null;
    replaceLabelPreview(null, null);
    setErrorMsg(null);
    setName('');
    setVintage(String(new Date().getFullYear() - 3));
    setQuantity(1);
    setPriceStr('');
    setProducer('');
    setFxNote('');
    setMemo('');
    setGrapes([]);
    setDwStartStr('');
    setDwEndStr('');
    setDwOverride(false);
    setContinuedFromSave(true);
    userEditedMetaRef.current = false;
    setTimeout(() => nameInputRef.current?.focus(), 0);
  };

  const effectivePresetWineId = continuedFromSave ? null : presetWineId;

  const presetWineName = useMemo(() => {
    if (!effectivePresetWineId || !db) return '';
    return db.wines.find((w) => w.id === effectivePresetWineId)?.name ?? '';
  }, [effectivePresetWineId, db]);

  const isDirty = Boolean(
    (effectivePresetWineId ? name.trim() !== presetWineName.trim() : name.trim().length > 0) ||
      priceStr.trim() ||
      memo.trim() ||
      fxNote.trim() ||
      selectedLabelBlob ||
      (!effectivePresetWineId && grapes.length > 0),
  );

  const handleRequestClose = () => {
    if (submitting) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    closeQuickAdd();
  };

  const submitIntake = async (keepOpen: boolean) => {
    if (submitting) return;
    setErrorMsg(null);

    const trimmedName = name.trim();
    const cleanVintage = vintage.trim().toUpperCase();
    if (!trimmedName) {
      setErrorMsg('와인명을 입력해 주세요.');
      return;
    }
    if (!/^(\d{4}|NV)$/.test(cleanVintage)) {
      setErrorMsg('빈티지는 4자리 연도(예: 2020) 또는 NV로 입력해 주세요.');
      return;
    }
    if (!country.trim()) {
      setErrorMsg('국가를 입력해 주세요.');
      return;
    }
    const safeBottleSizeMl =
      Number.isInteger(bottleSizeMl) && bottleSizeMl >= 50 && bottleSizeMl <= 18000
        ? bottleSizeMl
        : 750;

    const numericPrice = Number(priceStr.replace(/[^0-9]/g, '')) || 0;
    const parsedDwStart = /^\d{4}$/.test(dwStartStr.trim()) ? Number(dwStartStr.trim()) : null;
    const parsedDwEnd = /^\d{4}$/.test(dwEndStr.trim()) ? Number(dwEndStr.trim()) : null;
    if (parsedDwStart !== null && parsedDwEnd !== null && parsedDwStart > parsedDwEnd) {
      setErrorMsg('음용 적기 시작 연도는 종료 연도보다 클 수 없습니다.');
      return;
    }
    setSubmitting(true);
    try {
      const hadExistingGroupLabel = Boolean(existingSiblingLabelId);
      const commitRes = await addBottles({
        name: trimmedName,
        producer: producer.trim() || undefined,
        country: country.trim(),
        region: region.trim() || country.trim(),
        subRegion: subRegion.trim() || undefined,
        color,
        grapes: normalizeGrapeList(grapes),
        vintage: cleanVintage,
        bottleSizeMl: safeBottleSizeMl,
        quantity,
        purchasePrice: numericPrice,
        locationId: locationId || null,
        purchaseDate: purchaseDate || null,
        purchaseSource,
        fxNote: fxNote.trim() || undefined,
        memo: memo.trim() || undefined,
        includeInTrackingSince: includeTracking,
        drinkingWindowStart: parsedDwStart,
        drinkingWindowEnd: parsedDwEnd,
      });
      if (commitRes !== 'invalid') {
        if (selectedLabelBlob) {
          const latestWines = useWineStore.getState().db?.wines ?? [];
          const matched = findMatchingWineMaster(latestWines, {
            name: trimmedName,
            vintage: cleanVintage,
            bottleSizeMl: safeBottleSizeMl,
            color,
          });
          if (matched) {
            const effectiveScope: WineLabelScope = hadExistingGroupLabel
              ? selectedLabelScope
              : 'group';
            await uploadWineLabelPhoto(matched.id, selectedLabelBlob, effectiveScope);
          }
        }
        if (keepOpen) {
          resetForNextIntake();
        } else {
          closeQuickAdd();
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitIntake(false);
  };

  if (!isOpen || !db) return null;

  const groupedLocs = locationOptions.reduce<Record<string, typeof locationOptions>>((acc, loc) => {
    if (!acc[loc.zone]) acc[loc.zone] = [];
    acc[loc.zone].push(loc);
    return acc;
  }, {});

  return (
    <>
    <BottomSheet
      open={isOpen}
      onClose={handleRequestClose}
      title="와인 입고"
      subtitle="기존 와인은 자동완성으로 5초 만에 재입고할 수 있습니다."
      maxWidthClass="md:max-w-2xl"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        onPaste={handleFormPaste}
        className="space-y-4"
      >
        {errorMsg && (
          <div className="rounded-xl border border-status-danger/40 bg-status-danger/10 px-3.5 py-2.5 text-xs font-semibold text-status-danger">
            {errorMsg}
          </div>
        )}

        {/* 0. 라벨 사진 Vision OCR 원클릭 자동 입력 */}
        <div className="space-y-2 rounded-2xl border border-forest/30 bg-forest/[0.06] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-primary">라벨 사진으로 자동 입력 (Gemini Vision)</p>
              <p className="text-[11px] text-secondary">
                병 라벨을 찍으면 와인명·빈티지·산지·품종·적기를 한 번에 채우고 사진도 자동 첨부합니다.
              </p>
            </div>
            <button
              type="button"
              disabled={pickingLocalLabel || ocrLoading || aiLoading}
              onClick={() => void handlePickAndScanLabel()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-forest px-3.5 py-2 text-xs font-bold text-white shadow-sm transition-colors hover:bg-forest-hover disabled:cursor-not-allowed disabled:opacity-55"
            >
              {ocrLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <ScanLine className="h-3.5 w-3.5" />
              )}
              <span>{ocrLoading ? '라벨 판독 중...' : '라벨 사진으로 자동 입력'}</span>
            </button>
          </div>

          {ocrResultMeta && (
            <div className="flex flex-wrap items-center gap-1.5 border-t border-forest/15 pt-2 text-[11px]">
              <span
                className={`rounded-full px-2 py-0.5 font-bold ${
                  ocrResultMeta.confidence === 'high'
                    ? 'bg-status-ok/15 text-status-ok'
                    : ocrResultMeta.confidence === 'low'
                      ? 'bg-status-warn/20 text-status-warn'
                      : 'bg-forest/15 text-forest'
                }`}
              >
                라벨 인식{' '}
                {ocrResultMeta.confidence === 'high'
                  ? '높음'
                  : ocrResultMeta.confidence === 'low'
                    ? '확인 필요'
                    : '보통'}
              </span>
              {ocrResultMeta.detectedBottleSizeMl && ocrResultMeta.detectedBottleSizeMl !== 750 && (
                <span className="rounded-full bg-elevated px-2 py-0.5 font-semibold text-primary">
                  용량 {ocrResultMeta.detectedBottleSizeMl}ml 감지
                </span>
              )}
              {ocrResultMeta.existingMatchKind === 'exact' && (
                <span className="font-semibold text-forest">
                  · 기존 셀러 동일 와인({ocrResultMeta.existingMatchName})에 자동 합산됩니다
                </span>
              )}
              {ocrResultMeta.existingMatchKind === 'sibling' && (
                <span className="font-semibold text-secondary">
                  · 같은 와인의 다른 빈티지({ocrResultMeta.existingMatchName}) 보유 중
                </span>
              )}
            </div>
          )}
        </div>

        {/* 1. 와인명 + 자동완성 */}
        <div className="relative space-y-1.5">
          <label className="text-xs font-bold text-secondary" htmlFor="add-wine-name">
            와인명 *
          </label>
          <input
            ref={nameInputRef}
            id="add-wine-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setShowSuggestions(true);
            }}
            onFocus={() => {
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              setShowSuggestions(true);
            }}
            onBlur={() => {
              if (blurTimerRef.current) clearTimeout(blurTimerRef.current);
              blurTimerRef.current = setTimeout(() => setShowSuggestions(false), 180);
            }}
            placeholder="예: Domaine Leflaive Bourgogne Blanc"
            autoComplete="off"
            className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm font-medium text-primary focus:border-forest focus:outline-none"
          />
          {showSuggestions && wineSuggestions.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-y-auto rounded-xl border border-subtle bg-surface shadow-card-hover">
              {wineSuggestions.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => applySuggestion(w)}
                  className="flex w-full items-center justify-between gap-2 border-b border-subtle/60 px-3.5 py-2 text-left text-xs last:border-none hover:bg-elevated"
                >
                  <div className="min-w-0">
                    <div className="truncate font-semibold text-primary">
                      <Sparkles className="mr-1 inline h-3 w-3 text-gold" />
                      {w.name}
                    </div>
                    <div className="text-[11px] text-secondary">
                      {formatWineOrigin(w)} · {w.bottleSizeMl}ml
                    </div>
                  </div>
                  <span className="shrink-0 rounded bg-elevated px-1.5 py-0.5 font-bold tabular-nums text-primary">
                    {w.color} {w.vintage}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* 2. 빈티지 + 색상 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="space-y-1.5 sm:col-span-4">
            <label className="flex items-center justify-between text-xs font-bold text-secondary" htmlFor="add-vintage">
              <span>빈티지 *</span>
              {vintageHintActive && (
                <span className="text-[10px] font-bold text-gold">빈티지 확인!</span>
              )}
            </label>
            <div className="flex gap-1.5">
              <input
                ref={vintageInputRef}
                id="add-vintage"
                type="text"
                value={vintage}
                onChange={(e) => {
                  setVintage(e.target.value);
                  setVintageHintActive(false);
                }}
                placeholder="2020"
                maxLength={4}
                className={`w-full rounded-xl border bg-elevated px-3 py-2 text-sm font-bold tabular-nums text-primary transition-all focus:border-forest focus:outline-none ${
                  vintageHintActive
                    ? 'border-gold ring-2 ring-gold/40'
                    : 'border-subtle'
                }`}
              />
              <button
                type="button"
                onClick={() => setVintage('NV')}
                className={`shrink-0 rounded-xl border px-3 text-xs font-bold transition-colors ${
                  vintage.toUpperCase() === 'NV'
                    ? 'border-gold bg-gold text-white'
                    : 'border-subtle bg-surface text-secondary hover:text-primary'
                }`}
              >
                NV
              </button>
            </div>
          </div>

          <div className="space-y-1.5 sm:col-span-8">
            <span className="block text-xs font-bold text-secondary">색상 *</span>
            <div className="grid grid-cols-5 gap-1.5">
              {WINE_COLORS.map((c) => {
                const active = color === c;
                const borderVar = getWineColorBorderCssVar(c);
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => {
                      setColor(c);
                      userEditedMetaRef.current = true;
                    }}
                    className={`rounded-xl border py-2 text-xs font-bold transition-all ${
                      active
                        ? 'shadow-sm'
                        : 'border-subtle bg-elevated text-secondary hover:text-primary'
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
                    title={WINE_COLOR_LABELS[c]}
                  >
                    {c}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* 2b. AI 사진 · 시음 적기 · 산지 추천 바 & 인라인 결과 패널 */}
        <div className="space-y-2.5 rounded-2xl border border-subtle bg-elevated/45 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={aiLoading || ocrLoading || !name.trim()}
              onClick={() => void handleRunAiRecommend()}
              className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-gold/45 bg-gold/[0.12] px-3 py-2 text-xs font-bold text-primary transition-colors hover:bg-gold/20 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {aiLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin text-gold" />
              ) : (
                <Sparkles className="h-3.5 w-3.5 text-gold" />
              )}
              <span>{aiLoading ? 'AI 추천 검색 중...' : 'AI 사진 · 적기 · 산지 추천'}</span>
            </button>

            <button
              type="button"
              disabled={pickingLocalLabel || ocrLoading}
              onClick={() => void handlePickLocalLabel()}
              className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-semibold text-secondary transition-colors hover:border-forest hover:text-forest disabled:opacity-50"
              title="카메라 촬영 또는 앨범에서 라벨 사진 직접 선택"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>사진 선택</span>
            </button>
          </div>

          {aiNeedsConfig && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/35 bg-status-warn/10 px-3 py-2 text-[11px] text-primary">
              <span>
                설정에서 <strong>Gemini API 키</strong> 또는 <strong>Serper.dev API 키</strong>를 먼저
                입력해 주세요.
              </span>
              <a
                href="#/settings?section=ai"
                onClick={() => closeQuickAdd()}
                className="shrink-0 font-bold text-forest underline"
              >
                설정으로 이동 →
              </a>
            </div>
          )}

          {aiError && (
            <p className="rounded-xl border border-status-danger/30 bg-status-danger/[0.08] px-3 py-2 text-[11px] font-medium text-status-danger">
              {aiError}
            </p>
          )}

          {aiRecommendation && (
            <div className="space-y-1.5 rounded-xl border border-forest/25 bg-surface px-3 py-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-bold text-forest">
                  ✨ AI 시음 적기:{' '}
                  {aiRecommendation.drinkingWindowStart || aiRecommendation.drinkingWindowEnd
                    ? `${aiRecommendation.drinkingWindowStart ?? ''}~${aiRecommendation.drinkingWindowEnd ?? ''}`
                    : '정보 없음'}
                </span>
                {dwEstimate && (
                  <button
                    type="button"
                    onClick={() => {
                      setDwOverride(false);
                      setDwStartStr(String(dwEstimate.start));
                      setDwEndStr(String(dwEstimate.end));
                    }}
                    className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-secondary underline hover:text-primary"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span>기본 계산({dwEstimate.start}~{dwEstimate.end})</span>
                  </button>
                )}
              </div>
              <p className="text-[11px] leading-relaxed text-secondary">{aiRecommendation.reason}</p>

              {(aiRecommendation.country ||
                aiRecommendation.region ||
                aiRecommendation.color ||
                (aiRecommendation.grapes && aiRecommendation.grapes.length > 0)) && (
                <div className="space-y-1 border-t border-subtle/70 pt-1.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-secondary">
                      추천 산지·색상:{' '}
                      <strong className="text-primary">
                        {[
                          aiRecommendation.color
                            ? `${WINE_COLOR_LABELS[aiRecommendation.color]}(${aiRecommendation.color})`
                            : null,
                          aiRecommendation.country,
                          aiRecommendation.region &&
                          aiRecommendation.region !== aiRecommendation.country
                            ? aiRecommendation.region
                            : null,
                          aiRecommendation.subRegion,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </strong>
                    </span>
                    {aiMetaApplied ? (
                      <button
                        type="button"
                        onClick={revertAiMetadata}
                        className="shrink-0 font-semibold text-secondary underline hover:text-primary"
                      >
                        산지 되돌리기
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => applyAiMetadata(aiRecommendation)}
                        className="shrink-0 rounded-lg bg-forest/[0.12] px-2 py-0.5 font-bold text-forest hover:bg-forest hover:text-white"
                      >
                        산지·색상 반영
                      </button>
                    )}
                  </div>
                  <GrapeDisplayBadge
                    grapes={aiRecommendation.grapes}
                    resetKey={aiRecommendation.reason}
                    labelPrefix="추천 품종"
                    compact
                  />
                </div>
              )}
            </div>
          )}

          {imageSearchError && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-status-warn/30 bg-status-warn/[0.08] px-3 py-2 text-[11px] text-primary">
              <span className="min-w-0 flex-1 leading-relaxed">{imageSearchError}</span>
              {candidateCorsHintUrl && (
                <a
                  href={candidateCorsHintUrl}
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

          {/* 라벨 사진 후보 가로 스크롤 스트립 */}
          {imageCandidates.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-secondary">
                <span className="font-semibold">추천 라벨 사진 후보 (1탭 선택)</span>
                <span>입고 완료 시 자동 저장</span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                {imageCandidates.map((cand) => {
                  const isSelected = selectedCandidateId === cand.id && Boolean(selectedLabelBlob);
                  const isBusy = downloadingCandidateId === cand.id;
                  return (
                    <button
                      key={cand.id}
                      type="button"
                      disabled={Boolean(downloadingCandidateId)}
                      onClick={() => void handleSelectImageCandidate(cand)}
                      className={`relative flex h-24 w-16 shrink-0 flex-col items-center justify-center overflow-hidden rounded-xl border bg-surface p-1 transition-all ${
                        isSelected
                          ? 'border-forest ring-2 ring-forest/40'
                          : 'border-subtle hover:border-forest/60'
                      }`}
                      title={cand.title || cand.sourceDomain || '라벨 후보 선택'}
                    >
                      <img
                        src={cand.thumbnailUrl || cand.imageUrl}
                        alt={cand.title || '와인 라벨 후보'}
                        className="h-full w-full object-contain"
                        loading="lazy"
                      />
                      {isBusy && (
                        <span className="absolute inset-0 flex items-center justify-center bg-surface/75">
                          <Loader2 className="h-4 w-4 animate-spin text-forest" />
                        </span>
                      )}
                      {isSelected && !isBusy && (
                        <span className="absolute right-1 top-1 flex h-4 w-4 items-center justify-center rounded-full bg-forest text-white shadow-sm">
                          <Check className="h-3 w-3" />
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* 선택된 라벨 사진 미리보기 & 형제 빈티지 범위 옵션 */}
          {selectedLabelPreviewUrl && (
            <div className="flex items-center gap-3 rounded-xl border border-forest/35 bg-surface px-3 py-2">
              <img
                src={selectedLabelPreviewUrl}
                alt="선택된 라벨 미리보기"
                className="h-14 w-10 shrink-0 rounded-lg border border-subtle bg-elevated object-cover"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-xs font-bold text-forest">라벨 사진 선택됨</p>
                {existingSiblingLabelId ? (
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-secondary">
                    <input
                      type="checkbox"
                      checked={selectedLabelScope === 'group'}
                      onChange={(e) =>
                        setSelectedLabelScope(e.target.checked ? 'group' : 'single')
                      }
                      className="h-3.5 w-3.5 rounded accent-forest"
                    />
                    <span>같은 와인의 기존 다른 빈티지 라벨도 함께 교체</span>
                  </label>
                ) : (
                  <p className="text-[11px] text-secondary">
                    입고 완료 시 500px WebP로 압축해 자동 등록됩니다.
                  </p>
                )}
              </div>
              {selectedLabelBlob && (
                <button
                  type="button"
                  disabled={ocrLoading || aiLoading}
                  onClick={() => void runLabelOcrOnBlob(selectedLabelBlob)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-forest/35 bg-forest/10 px-2.5 py-1.5 text-[11px] font-bold text-forest transition-colors hover:bg-forest hover:text-white disabled:opacity-50"
                  title="선택된 라벨 사진에서 와인 정보를 AI로 판독"
                >
                  {ocrLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <ScanLine className="h-3 w-3" />
                  )}
                  <span>{ocrLoading ? '판독 중' : '이 사진 인식'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => replaceLabelPreview(null, null)}
                className="shrink-0 rounded-lg p-1 text-secondary hover:bg-elevated hover:text-primary"
                aria-label="선택된 라벨 사진 해제"
                title="선택 해제"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        {/* 3. 3단계 산지: 국가 → 지역 → 세부지역(선택) */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-secondary" htmlFor="add-country">
              국가 *
            </label>
            <input
              id="add-country"
              list="country-suggestions"
              value={country}
              onChange={(e) => {
                setCountry(e.target.value);
                userEditedMetaRef.current = true;
              }}
              placeholder="프랑스"
              className="w-full rounded-xl border border-subtle bg-elevated px-3 py-2 text-sm text-primary focus:border-forest focus:outline-none"
            />
            <datalist id="country-suggestions">
              {countryCandidates.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-secondary" htmlFor="add-region">
              지역
            </label>
            <input
              id="add-region"
              list="region-suggestions"
              value={region}
              onChange={(e) => {
                setRegion(e.target.value);
                userEditedMetaRef.current = true;
              }}
              placeholder="부르고뉴 (VDF는 프랑스)"
              className="w-full rounded-xl border border-subtle bg-elevated px-3 py-2 text-sm text-primary focus:border-forest focus:outline-none"
            />
            <datalist id="region-suggestions">
              {regionCandidates.map((r) => (
                <option key={r} value={r} />
              ))}
            </datalist>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-secondary" htmlFor="add-subregion">
              세부지역 (마을·밭, 선택)
            </label>
            <input
              id="add-subregion"
              list="subregion-suggestions"
              value={subRegion}
              onChange={(e) => {
                setSubRegion(e.target.value);
                userEditedMetaRef.current = true;
              }}
              placeholder="에세죠, 생줄리앙 (없으면 공란)"
              className="w-full rounded-xl border border-subtle bg-elevated px-3 py-2 text-sm text-primary focus:border-forest focus:outline-none"
            />
            <datalist id="subregion-suggestions">
              {subRegionCandidates.map((sr) => (
                <option key={sr} value={sr} />
              ))}
            </datalist>
          </div>
        </div>

        {/* 3b. 품종 (선택 · 블렌딩은 기본 주품종 1개 노출) */}
        <GrapeInputSection
          grapes={grapes}
          onChange={(next) => {
            setGrapes(next);
            userEditedMetaRef.current = true;
          }}
          suggestions={grapeCandidates}
          inputId="add-grapes"
          datalistId="grape-suggestions"
          resetKey={`${isOpen ? 'open' : 'closed'}-${presetWineId ?? 'new'}`}
        />

        {/* 4. 수량 & 병당 구매가 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-12">
          <div className="space-y-1.5 sm:col-span-4">
            <span className="block text-xs font-bold text-secondary">수량 (일괄 등록) *</span>
            <div className="flex items-center justify-between rounded-xl border border-subtle bg-elevated px-2 py-1">
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                className="rounded-lg p-1.5 text-secondary hover:bg-surface hover:text-primary"
                aria-label="수량 감소"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="text-base font-bold tabular-nums text-primary">{quantity}병</span>
              <button
                type="button"
                onClick={() => setQuantity((q) => Math.min(60, q + 1))}
                className="rounded-lg p-1.5 text-secondary hover:bg-surface hover:text-primary"
                aria-label="수량 증가"
              >
                <Plus className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="space-y-1.5 sm:col-span-8">
            <label className="text-xs font-bold text-secondary" htmlFor="add-price">
              병당 구매가 (원)
            </label>
            <input
              id="add-price"
              type="text"
              inputMode="numeric"
              value={priceStr}
              onChange={(e) => setPriceStr(e.target.value.replace(/[^0-9]/g, ''))}
              placeholder="0"
              className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-sm font-bold tabular-nums text-primary focus:border-forest focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: '+1만', val: 10_000 },
                { label: '+5만', val: 50_000 },
                { label: '+10만', val: 100_000 },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => addQuickPrice(chip.val)}
                  className="rounded-full border border-subtle bg-surface px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-secondary hover:border-forest hover:text-forest"
                >
                  {chip.label}
                </button>
              ))}
              {priceStr && (
                <button
                  type="button"
                  onClick={() => setPriceStr('')}
                  className="rounded-full border border-subtle bg-surface px-2.5 py-0.5 text-[11px] text-secondary hover:text-primary"
                >
                  초기화
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 5. 보관 위치 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label className="text-xs font-bold text-secondary" htmlFor="add-location">
              보관 위치
            </label>
            <button
              type="button"
              onClick={() => setAddLocationOpen(true)}
              className="inline-flex items-center gap-1 rounded-lg border border-forest/40 bg-forest/[0.08] px-2 py-0.5 text-[11px] font-bold text-forest transition-colors hover:bg-forest/15"
            >
              <Plus className="h-3 w-3" />
              <span>새 장소</span>
            </button>
          </div>
          <select
            id="add-location"
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
            className="w-full rounded-xl border border-subtle bg-elevated px-3.5 py-2.5 text-sm text-primary tabular-nums focus:border-forest focus:outline-none"
          >
            <option value="">미지정</option>
            {Object.entries(groupedLocs).map(([zone, locs]) => (
              <optgroup key={zone} label={zone}>
                {locs.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.displayName} ({loc.remain >= 0 ? `여유 ${loc.remain}` : `초과 +${Math.abs(loc.remain)}`})
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </div>

        {/* 6. 구입일 & 구매처 */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-secondary" htmlFor="add-date">
              구입일
            </label>
            <input
              id="add-date"
              type="date"
              value={purchaseDate}
              onChange={(e) => handlePurchaseDateChange(e.target.value)}
              className="block w-full min-w-0 max-w-full appearance-none rounded-xl border border-subtle bg-elevated px-3 py-2 text-left text-sm tabular-nums text-primary focus:border-forest focus:outline-none"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-bold text-secondary" htmlFor="add-source">
              구매처
            </label>
            <input
              id="add-source"
              type="text"
              value={purchaseSource}
              onChange={(e) => setPurchaseSource(e.target.value)}
              placeholder="예: 와인앤모어, 이마트, 직구"
              className="w-full rounded-xl border border-subtle bg-elevated px-3 py-2 text-sm text-primary focus:border-forest focus:outline-none"
            />
            <div className="flex flex-wrap gap-1.5">
              {topSources.map((src) => (
                <button
                  key={src}
                  type="button"
                  onClick={() => setPurchaseSource(src)}
                  className="rounded-full border border-subtle bg-surface px-2.5 py-0.5 text-[11px] font-medium text-secondary hover:border-forest hover:text-forest"
                >
                  {src}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* 7. 추가 정보 아코디언 */}
        <div className="rounded-xl border border-subtle bg-elevated/50">
          <button
            type="button"
            onClick={() => setShowExtra((v) => !v)}
            className="flex w-full items-center justify-between px-3.5 py-2.5 text-xs font-bold text-secondary hover:text-primary"
          >
            <span>
              추가 정보 (용량 · 음용 적기{dwStartStr && dwEndStr ? ` ${dwStartStr}~${dwEndStr}` : ''} · 생산자 · 외화)
            </span>
            {showExtra ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>

          {showExtra && (
            <div className="space-y-3 border-t border-subtle px-3.5 py-3">
              <div className="space-y-1.5">
                <span className="block text-xs font-semibold text-secondary">용량 (ml)</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {[250, 375, 500, 750, 1500].map((ml) => (
                    <button
                      key={ml}
                      type="button"
                      onClick={() => setBottleSizeMl(ml)}
                      className={`rounded-lg border px-2.5 py-1.5 text-xs font-bold tabular-nums ${
                        bottleSizeMl === ml
                          ? 'border-forest bg-forest text-white'
                          : 'border-subtle bg-surface text-secondary'
                      }`}
                    >
                      {ml}ml
                    </button>
                  ))}
                  <div className="flex items-center gap-1">
                    <input
                      type="number"
                      min={50}
                      max={18000}
                      step={5}
                      aria-label="용량 직접 입력 (ml)"
                      value={bottleSizeMl || ''}
                      onChange={(e) => {
                        const parsed = Number(e.target.value);
                        if (!Number.isNaN(parsed)) {
                          setBottleSizeMl(Math.max(0, Math.round(parsed)));
                        }
                      }}
                      onBlur={() => {
                        if (!bottleSizeMl || bottleSizeMl < 50) {
                          setBottleSizeMl(750);
                        }
                      }}
                      className="w-20 rounded-lg border border-subtle bg-surface px-2 py-1.5 text-xs font-bold tabular-nums text-primary focus:border-forest focus:outline-none"
                    />
                    <span className="text-[11px] font-semibold text-secondary">ml</span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <input
                  type="text"
                  value={producer}
                  onChange={(e) => setProducer(e.target.value)}
                  placeholder="생산자 (선택)"
                  className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none"
                />
                <input
                  type="text"
                  value={fxNote}
                  onChange={(e) => setFxNote(e.target.value)}
                  placeholder="외화/직구 메모 (예: 95유로, 9715엔)"
                  className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-1 text-[11px]">
                  <span className="font-semibold text-secondary">
                    음용 적기 (시작 ~ 종료연도)
                  </span>
                  {dwEstimate && (
                    <span className="text-forest">
                      {dwManualOverride ? (
                        <button
                          type="button"
                          onClick={() => {
                            setDwOverride(false);
                            setDwStartStr(String(dwEstimate.start));
                            setDwEndStr(String(dwEstimate.end));
                          }}
                          className="font-bold underline"
                        >
                          자동 추천({dwEstimate.start}~{dwEstimate.end}) 다시 적용
                        </button>
                      ) : (
                        <span>✨ 자동 입력: {dwEstimate.basis}</span>
                      )}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <input
                    type="number"
                    min={1900}
                    max={2150}
                    value={dwStartStr}
                    onChange={(e) => {
                      setDwStartStr(e.target.value);
                      setDwOverride(true);
                    }}
                    placeholder="음용 적기 시작연도 (예: 2026)"
                    className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs tabular-nums text-primary focus:border-forest focus:outline-none"
                  />
                  <input
                    type="number"
                    min={1900}
                    max={2150}
                    value={dwEndStr}
                    onChange={(e) => {
                      setDwEndStr(e.target.value);
                      setDwOverride(true);
                    }}
                    placeholder="음용 적기 종료연도 (예: 2032)"
                    className="rounded-xl border border-subtle bg-surface px-3 py-2 text-xs tabular-nums text-primary focus:border-forest focus:outline-none"
                  />
                </div>
              </div>

              <input
                type="text"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                placeholder="비고 / 메모"
                className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none"
              />

              <label className="flex items-center gap-2 text-xs text-primary">
                <input
                  type="checkbox"
                  checked={includeTracking}
                  onChange={(e) => {
                    setIncludeTracking(e.target.checked);
                    setTrackingManualOverride(true);
                  }}
                  className="h-4 w-4 rounded accent-forest"
                />
                <span>
                  <strong className="tabular-nums">{trackingSinceDate}</strong> 이후 누적 지출 집계에 포함
                </span>
              </label>
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            disabled={submitting}
            onClick={() => void submitIntake(true)}
            className="rounded-xl border border-forest/40 bg-forest/[0.08] px-4 py-3 text-sm font-bold text-forest transition-colors hover:bg-forest/15 disabled:opacity-50 sm:shrink-0"
            title="구입일·구매처·보관 위치를 유지한 채 다음 와인을 계속 입력합니다"
          >
            저장 후 계속
          </button>
          <button
            type="submit"
            disabled={submitting}
            className="flex-1 rounded-xl bg-forest py-3 text-sm font-bold text-white shadow-sm transition-colors hover:bg-forest-hover disabled:opacity-50"
          >
            {submitting ? '저장 중...' : `${quantity}병 셀러에 입고하기`}
          </button>
        </div>
      </form>
    </BottomSheet>

    <AddLocationSheet
      open={addLocationOpen}
      onClose={() => setAddLocationOpen(false)}
      onCreated={(created) => {
        setLocationId(created.id);
      }}
    />

    <ConfirmDialog
      open={confirmDiscardOpen}
      title="작성 중인 입고 내용을 닫을까요?"
      message="입력한 와인 정보와 선택한 라벨 사진이 저장되지 않고 사라집니다."
      confirmLabel="닫기"
      tone="danger"
      onCancel={() => setConfirmDiscardOpen(false)}
      onConfirm={() => {
        setConfirmDiscardOpen(false);
        closeQuickAdd();
      }}
    />
    </>
  );
}
