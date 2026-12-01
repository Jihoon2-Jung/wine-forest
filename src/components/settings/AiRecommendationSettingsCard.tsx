import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FlaskConical,
  Save,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useState } from 'react';
import {
  clearAiConfig,
  DEFAULT_GEMINI_MODEL,
  GEMINI_MODEL_PRESETS,
  hasAnyAiFeatureConfigured,
  hasGeminiConfigured,
  hasImageSearchConfigured,
  loadAiConfig,
  normalizeAiConfig,
  saveAiConfig,
  type AiRecommendationConfig,
} from '@/services/ai/aiConfig';
import {
  testAiConfigConnection,
  type AiConnectionTestResult,
} from '@/services/ai/wineRecommendationService';
import { useWineStore } from '@/store/useWineStore';

const PRESET_MODEL_VALUES = new Set<string>(GEMINI_MODEL_PRESETS.map((p) => p.value));

interface AiRecommendationSettingsCardProps {
  defaultOpen?: boolean;
}

export function AiRecommendationSettingsCard({
  defaultOpen = false,
}: AiRecommendationSettingsCardProps) {
  const showToast = useWineStore((s) => s.showToast);

  const [savedConfig, setSavedConfig] = useState<AiRecommendationConfig>(() => loadAiConfig());
  const [draft, setDraft] = useState<AiRecommendationConfig>(() => loadAiConfig());
  const [expanded, setExpanded] = useState<boolean>(defaultOpen);
  const [customModelMode, setCustomModelMode] = useState<boolean>(
    () => !PRESET_MODEL_VALUES.has(loadAiConfig().geminiModel),
  );
  const [showGeminiKey, setShowGeminiKey] = useState(false);
  const [showSerperKey, setShowSerperKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<AiConnectionTestResult | null>(null);

  const geminiReady = hasGeminiConfigured(savedConfig);
  const imageSearchReady = hasImageSearchConfigured(savedConfig);
  const anyReady = hasAnyAiFeatureConfigured(savedConfig);

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const next = saveAiConfig(draft);
    setSavedConfig(next);
    setDraft(next);
    setTestResult(null);
    showToast('AI 추천 API 설정을 이 기기에 저장했습니다.', 'success');
  };

  const handleTest = async () => {
    const normalized = normalizeAiConfig(draft);
    if (!hasAnyAiFeatureConfigured(normalized)) {
      showToast('테스트할 Gemini API 키 또는 Serper.dev API 키를 먼저 입력해 주세요.', 'warning');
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
    setCustomModelMode(false);
    setTestResult(null);
    showToast('이 기기에 저장된 AI API 키를 모두 삭제했습니다.', 'info');
  };

  return (
    <section
      id="ai-settings"
      className="rounded-2xl border border-subtle bg-surface p-5 shadow-card"
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-bold text-primary">
              <Sparkles className="h-4 w-4 text-gold" />
              <span>AI 와인 추천 설정 (사진 · 시음 적기 · 산지)</span>
            </h3>
            <span
              className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                anyReady
                  ? 'bg-status-ok/15 text-status-ok'
                  : 'bg-elevated text-secondary'
              }`}
            >
              {anyReady
                ? [
                    geminiReady ? savedConfig.geminiModel : null,
                    imageSearchReady ? 'Serper.dev' : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : '미설정'}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            와인 입고 시 이름으로 시음 적기·산지·색상·라벨 사진을 자동 추천받습니다. (완전 무서버 · 기기 로컬 보관)
          </p>
        </div>
        {expanded ? (
          <ChevronUp className="h-4 w-4 shrink-0 text-secondary" />
        ) : (
          <ChevronDown className="h-4 w-4 shrink-0 text-secondary" />
        )}
      </button>

      {expanded && (
        <form onSubmit={handleSave} className="mt-4 space-y-4 border-t border-subtle pt-4">
          <div className="rounded-xl border border-forest/25 bg-forest/[0.08] px-3.5 py-2.5 text-[11px] leading-relaxed text-secondary">
            <strong className="text-primary">보안 안내:</strong> 입력한 API 키는{' '}
            <strong className="text-primary">이 기기의 로컬 저장소에만 보관</strong>되며 Google
            Drive(<code>wine_db.json</code>), Git 저장소, 공유 링크에는 절대 저장되지 않습니다.
          </div>

          {/* 1. Google Gemini API (시음 적기 · 산지 · 색상) */}
          <div className="space-y-2.5 rounded-xl border border-subtle bg-elevated/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-xs font-bold text-primary">
                1. Google Gemini API (시음 적기 · 국가 · 지역 · 세부지역 · 색상)
              </span>
              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-forest underline"
              >
                API 키 발급 →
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

            <div className="space-y-1">
              <label htmlFor="ai-gemini-model" className="block text-[11px] font-semibold text-secondary">
                Gemini 모델 (기본: {DEFAULT_GEMINI_MODEL})
              </label>
              <select
                id="ai-gemini-model"
                aria-label="Gemini 모델 선택"
                value={customModelMode ? '__custom__' : draft.geminiModel}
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
                {GEMINI_MODEL_PRESETS.map((preset) => (
                  <option key={preset.value} value={preset.value}>
                    {preset.label}
                  </option>
                ))}
                <option value="__custom__">직접 모델 ID 입력...</option>
              </select>

              {customModelMode && (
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
            </div>
          </div>

          {/* 2. 라벨 사진 검색 API (Serper.dev) */}
          <div className="space-y-2 rounded-xl border border-subtle bg-elevated/45 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-xs font-bold text-primary">
                2. 라벨 사진 검색 API (Serper.dev · 선택)
              </span>
              <a
                href="https://serper.dev/"
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-semibold text-forest underline"
              >
                API 키 발급 →
              </a>
            </div>

            <div className="space-y-1">
              <label htmlFor="ai-serper-key" className="block text-[11px] font-semibold text-secondary">
                Serper.dev API 키 (Google 이미지 검색 · 2,500회 무료)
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
                  placeholder="Serper X-API-KEY"
                  className="w-full rounded-xl border border-subtle bg-surface py-2 pl-3 pr-9 text-xs text-primary focus:border-forest focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowSerperKey((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-secondary hover:text-primary"
                  aria-label={showSerperKey ? 'Serper API 키 숨기기' : 'Serper API 키 보기'}
                >
                  {showSerperKey ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <p className="text-[11px] text-secondary">
              비워 두면 시음 적기·산지·색상만 Gemini로 추천받고, 라벨 사진은 직접 촬영·붙여넣기로 등록할 수 있습니다.
            </p>
          </div>

          {/* 연결 테스트 결과 */}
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
              <span>설정 저장</span>
            </button>
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTest()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-subtle bg-elevated px-3.5 py-2 text-xs font-semibold text-primary transition-colors hover:border-forest hover:text-forest disabled:opacity-50"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              <span>{testing ? '테스트 중...' : '연결 테스트'}</span>
            </button>
            {anyReady && (
              <button
                type="button"
                onClick={handleClear}
                className="ml-auto inline-flex items-center gap-1 rounded-xl border border-status-danger/35 bg-surface px-3 py-2 text-xs font-semibold text-status-danger hover:bg-status-danger hover:text-white"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>키 삭제</span>
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
