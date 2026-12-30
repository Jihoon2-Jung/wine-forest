import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FlaskConical,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  clearAiConfig,
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_PRESETS,
  hasAnyAiFeatureConfigured,
  loadAiConfig,
  loadCachedGeminiModels,
  normalizeAiConfig,
  saveAiConfig,
  saveCachedGeminiModels,
  type AiRecommendationConfig,
  type CachedGeminiModelOption,
} from '@/services/ai/aiConfig';
import {
  fetchAvailableGeminiModels,
  testAiConfigConnection,
  type AiConnectionTestResult,
} from '@/services/ai/wineRecommendationService';
import { useWineStore } from '@/store/useWineStore';

const PRESET_MODEL_VALUES = new Set<string>(GEMINI_MODEL_PRESETS.map((p) => p.value));

interface AiRecommendationSettingsCardProps {
  defaultOpen?: boolean;
  defaultOpenAdvanced?: boolean;
  embedded?: boolean;
}

export function AiRecommendationSettingsCard({
  defaultOpen = false,
  defaultOpenAdvanced = false,
  embedded = false,
}: AiRecommendationSettingsCardProps) {
  const showToast = useWineStore((s) => s.showToast);

  const [savedConfig, setSavedConfig] = useState<AiRecommendationConfig>(() => loadAiConfig());
  const [draft, setDraft] = useState<AiRecommendationConfig>(() => loadAiConfig());
  const [expanded, setExpanded] = useState<boolean>(defaultOpen);
  const [advancedExpanded, setAdvancedExpanded] = useState<boolean>(defaultOpenAdvanced);
  const [cachedModelsPayload, setCachedModelsPayload] = useState(() => loadCachedGeminiModels());
  const [fetchingModels, setFetchingModels] = useState(false);
  const [modelsFetchNotice, setModelsFetchNotice] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);
  const [customModelMode, setCustomModelMode] = useState<boolean>(() => {
    const initialModel = loadAiConfig().geminiModel;
    if (PRESET_MODEL_VALUES.has(initialModel)) return false;
    const cached = loadCachedGeminiModels();
    const standardCachedIds = new Set(
      (cached?.models ?? []).filter((m) => m.tier === 'standard').map((m) => m.id),
    );
    return !standardCachedIds.has(initialModel);
  });
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showSerperKey, setShowSerperKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(null);

  const anyReady = hasAnyAiFeatureConfigured(savedConfig);

  // 기본 프리셋 + API에서 불러온 표준(가성비) 모델을 중복 없이 결합 (고비용 상위 모델은 과금 방지를 위해 기본 목록 제외)
  const fetchedStandardModels = useMemo<CachedGeminiModelOption[]>(() => {
    const raw = cachedModelsPayload?.models ?? [];
    return raw.filter((m) => m.tier === 'standard' && !PRESET_MODEL_VALUES.has(m.id));
  }, [cachedModelsPayload]);

  const knownSelectModelIds = useMemo(() => {
    const ids = new Set<string>(PRESET_MODEL_VALUES);
    for (const m of fetchedStandardModels) {
      ids.add(m.id);
    }
    return ids;
  }, [fetchedStandardModels]);

  const currentModelLabel = useMemo(() => {
    const preset = GEMINI_MODEL_PRESETS.find((p) => p.value === draft.geminiModel);
    if (preset) return preset.label.replace(/\s*\(추천\)$/, '');
    const fetched = fetchedStandardModels.find((m) => m.id === draft.geminiModel);
    return fetched?.displayName || draft.geminiModel;
  }, [draft.geminiModel, fetchedStandardModels]);

  const handleFetchModels = async () => {
    const key = draft.geminiApiKey.trim();
    if (!key) {
      setModelsFetchNotice({
        tone: 'error',
        text: '모델 목록을 불러오려면 Gemini API 키를 먼저 입력해 주세요.',
      });
      return;
    }
    setFetchingModels(true);
    setModelsFetchNotice(null);
    try {
      const models = await fetchAvailableGeminiModels(key);
      if (models.length === 0) {
        setModelsFetchNotice({
          tone: 'error',
          text: '사용 가능한 모델을 찾지 못했습니다.',
        });
        return;
      }
      const saved = saveCachedGeminiModels(models);
      setCachedModelsPayload(saved);
      const standardCount = models.filter((m) => m.tier === 'standard').length;
      setModelsFetchNotice({
        tone: 'ok',
        text: `모델 ${standardCount}종을 불러왔습니다.`,
      });
      if (
        customModelMode &&
        models.some((m) => m.tier === 'standard' && m.id === draft.geminiModel.trim())
      ) {
        setCustomModelMode(false);
      }
    } catch (err) {
      setModelsFetchNotice({
        tone: 'error',
        text: err instanceof Error ? err.message : '모델 목록 조회에 실패했습니다.',
      });
    } finally {
      setFetchingModels(false);
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const next = saveAiConfig(draft);
    setSavedConfig(next);
    setDraft(next);
    setTestResult(null);
    showToast('소믈리에 설정을 저장했습니다.', 'success');
  };

  const handleTest = async () => {
    const normalized = normalizeAiConfig(draft);
    if (!hasAnyAiFeatureConfigured(normalized)) {
      showToast('확인할 API 키를 먼저 입력해 주세요.', 'warning');
      return;
    }
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAiConfigConnection(normalized);
      setTestResult(res);
    } finally {
      setTesting(false);
    }
  };

  const handleClear = () => {
    clearAiConfig();
    const empty = loadAiConfig();
    setSavedConfig(empty);
    setDraft(empty);
    setCachedModelsPayload(null);
    setModelsFetchNotice(null);
    setCustomModelMode(false);
    setTestResult(null);
    showToast('저장된 키를 삭제했습니다.', 'info');
  };

  return (
    <section
      id="ai-settings"
      className={
        embedded
          ? 'px-4 py-3.5 sm:px-5'
          : 'rounded-2xl border border-subtle bg-surface p-5 shadow-card'
      }
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 text-sm font-bold text-primary">
              <Sparkles className="h-4 w-4 text-gold" />
              <span>소믈리에</span>
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                anyReady
                  ? 'bg-status-ok/15 text-status-ok'
                  : 'bg-elevated text-secondary'
              }`}
            >
              {anyReady ? '연결됨' : '미설정'}
            </span>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
        )}
      </button>

      {expanded && (
        <form onSubmit={handleSave} className="mt-4 space-y-3.5 border-t border-subtle pt-4">
          <p className="text-xs leading-relaxed text-secondary">
            라벨 자동 인식과 와인 추천에 사용됩니다. 입력한 키는 이 기기에만 안전하게 저장됩니다.
          </p>

          {/* 1. 기본 설정: Gemini API 키 */}
          <div className="space-y-2.5 rounded-xl border border-subtle bg-elevated/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-xs font-bold text-primary">Gemini</span>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-forest underline"
              >
                키 발급 →
              </a>
            </div>

            <div className="space-y-1">
              <label htmlFor="ai-gemini-key" className="block text-[11px] font-semibold text-secondary">
                Gemini API 키
              </label>
              <div className="relative">
                <input
                  id="ai-gemini-key"
                  type={showGeminiKey ? 'text' : 'password'}
                  autoComplete="off"
                  spellCheck={false}
                  value={draft.geminiApiKey}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, geminiApiKey: e.target.value }));
                    setTestResult(null);
                    setModelsFetchNotice(null);
                  }}
                  placeholder="AIza..."
                  className="w-full rounded-xl border border-subtle bg-surface py-2 pl-3 pr-9 text-xs text-primary focus:border-forest focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowGeminiKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary hover:text-primary"
                  aria-label={showGeminiKey ? 'Gemini API 키 숨기기' : 'Gemini API 키 보기'}
                >
                  {showGeminiKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
          </div>

          {/* 2. 고급 설정 (접힘): 모델 선택 · 라벨 사진 검색 */}
          <div className="rounded-xl border border-subtle bg-elevated/30">
            <button
              type="button"
              onClick={() => setAdvancedExpanded((v) => !v)}
              aria-expanded={advancedExpanded}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            >
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-secondary" />
                <span className="text-xs font-semibold text-primary">고급 설정</span>
                <span className="truncate text-[11px] text-secondary">
                  {currentModelLabel}
                  {draft.serperApiKey.trim() ? ' · 사진 검색 연결됨' : ' · 모델 · 사진 검색'}
                </span>
              </div>
              {advancedExpanded ? (
                <ChevronUp className="h-3.5 w-3.5 shrink-0 text-secondary" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-secondary" />
              )}
            </button>

            {advancedExpanded && (
              <div className="space-y-4 border-t border-subtle px-3.5 py-3.5">
                {/* 모델 선택 */}
                <div className="space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <label
                      htmlFor="ai-gemini-model"
                      className="block text-[11px] font-semibold text-secondary"
                    >
                      모델
                    </label>
                    <button
                      type="button"
                      disabled={fetchingModels || !draft.geminiApiKey.trim()}
                      onClick={() => void handleFetchModels()}
                      className="inline-flex items-center gap-1 rounded-lg border border-subtle bg-surface px-2 py-1 text-[11px] font-semibold text-primary transition-colors hover:border-forest hover:text-forest disabled:cursor-not-allowed disabled:opacity-50"
                      title="사용 가능한 모델 목록 불러오기"
                    >
                      <RefreshCw className={`h-3 w-3 ${fetchingModels ? 'animate-spin' : ''}`} />
                      <span>{fetchingModels ? '불러오는 중...' : '목록 새로고침'}</span>
                    </button>
                  </div>

                  <select
                    id="ai-gemini-model"
                    aria-label="Gemini 모델 선택"
                    value={
                      customModelMode || !knownSelectModelIds.has(draft.geminiModel)
                        ? '__custom__'
                        : draft.geminiModel
                    }
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val === '__custom__') {
                        setCustomModelMode(true);
                      } else {
                        setCustomModelMode(false);
                        setDraft((p) => ({ ...p, geminiModel: val }));
                      }
                      setTestResult(null);
                    }}
                    className="w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-xs font-semibold text-primary focus:border-forest focus:outline-none"
                  >
                    <optgroup label="추천 모델">
                      {GEMINI_MODEL_PRESETS.map((preset) => (
                        <option key={preset.value} value={preset.value}>
                          {preset.label}
                        </option>
                      ))}
                    </optgroup>
                    {fetchedStandardModels.length > 0 && (
                      <optgroup label="불러온 모델">
                        {fetchedStandardModels.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <option value="__custom__">직접 입력...</option>
                  </select>

                  {(customModelMode || !knownSelectModelIds.has(draft.geminiModel)) && (
                    <input
                      type="text"
                      aria-label="커스텀 Gemini 모델 ID"
                      value={draft.geminiModel}
                      onChange={(e) => {
                        setDraft((p) => ({ ...p, geminiModel: e.target.value }));
                        setTestResult(null);
                      }}
                      placeholder={DEFAULT_GEMINI_MODEL}
                      className="mt-1.5 w-full rounded-xl border border-subtle bg-surface px-3 py-2 text-xs text-primary focus:border-forest focus:outline-none"
                    />
                  )}

                  {modelsFetchNotice && (
                    <p
                      className={`text-[11px] font-medium ${
                        modelsFetchNotice.tone === 'ok' ? 'text-status-ok' : 'text-status-danger'
                      }`}
                    >
                      {modelsFetchNotice.text}
                    </p>
                  )}
                  {!modelsFetchNotice && cachedModelsPayload && (
                    <p className="text-[11px] text-secondary">
                      마지막 확인: {new Date(cachedModelsPayload.fetchedAt).toLocaleString('ko-KR')}
                    </p>
                  )}
                </div>

                {/* 라벨 사진 검색 (선택) */}
                <div className="space-y-2 border-t border-subtle pt-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-xs font-bold text-primary">라벨 사진 검색 (선택)</span>
                    <a
                      href="https://serper.dev/"
                      target="_blank"
                      rel="noreferrer"
                      className="text-[11px] font-semibold text-forest underline"
                    >
                      키 발급 →
                    </a>
                  </div>

                  <div className="space-y-1">
                    <label
                      htmlFor="ai-serper-key"
                      className="block text-[11px] font-semibold text-secondary"
                    >
                      Serper API 키
                    </label>
                    <div className="relative">
                      <input
                        id="ai-serper-key"
                        type={showSerperKey ? 'text' : 'password'}
                        autoComplete="off"
                        spellCheck={false}
                        value={draft.serperApiKey}
                        onChange={(e) => {
                          setDraft((p) => ({ ...p, serperApiKey: e.target.value }));
                          setTestResult(null);
                        }}
                        placeholder="API 키 입력"
                        className="w-full rounded-xl border border-subtle bg-surface py-2 pl-3 pr-9 text-xs text-primary focus:border-forest focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSerperKey((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary hover:text-primary"
                        aria-label={showSerperKey ? 'Serper API 키 숨기기' : 'Serper API 키 보기'}
                      >
                        {showSerperKey ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <p className="text-[11px] text-secondary">
                    미입력 시 사진은 직접 촬영하거나 앨범에서 등록할 수 있습니다.
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* 연결 확인 결과 */}
          {testResult && (
            <div className="space-y-1.5 rounded-xl border border-subtle bg-elevated/60 p-3 text-xs">
              {testResult.gemini && (
                <div
                  className={`flex items-start gap-1.5 font-semibold ${
                    testResult.gemini.ok ? 'text-status-ok' : 'text-status-danger'
                  }`}
                >
                  {testResult.gemini.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{testResult.gemini.message}</span>
                </div>
              )}
              {testResult.imageSearch && (
                <div
                  className={`flex items-start gap-1.5 font-semibold ${
                    testResult.imageSearch.ok ? 'text-status-ok' : 'text-status-danger'
                  }`}
                >
                  {testResult.imageSearch.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  )}
                  <span>{testResult.imageSearch.message}</span>
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-xl bg-forest px-4 py-2 text-xs font-bold text-white transition-colors hover:bg-forest-hover"
            >
              <Save className="h-3.5 w-3.5" />
              <span>저장</span>
            </button>
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-semibold text-primary transition-colors hover:border-forest hover:text-forest disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{testing ? '확인 중...' : '연결 확인'}</span>
            </button>
            {anyReady && (
              <button
                type="button"
                onClick={handleClear}
                className="ml-auto inline-flex items-center gap-1 rounded-xl border border-status-danger/35 bg-surface px-3 py-2 text-xs font-semibold text-status-danger hover:bg-status-danger hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>삭제</span>
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
