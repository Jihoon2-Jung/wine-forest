/**
 * 기기 로컬 전용 BYOK AI 추천 설정 저장소
 * - API 키는 localStorage에만 보관하며 wine_db.json(Google Drive) / Git / 공유 링크에는 절대 저장하지 않음
 */

export const AI_CONFIG_STORAGE_KEY = 'jh-wine-forest-ai-config';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';

export const GEMINI_MODEL_PRESETS = [
  { value: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash (기본 · 권장)' },
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (초경량)' },
  { value: 'gemini-flash-latest', label: 'Gemini Flash Latest (최신 자동)' },
  { value: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash (호환)' },
] as const;

export type ImageSearchProvider = 'none' | 'google_cse' | 'serper';

export interface AiRecommendationConfig {
  geminiApiKey: string;
  geminiModel: string;
  imageSearchProvider: ImageSearchProvider;
  googleCseApiKey: string;
  googleCseCx: string;
  serperApiKey: string;
}

export const DEFAULT_AI_CONFIG: AiRecommendationConfig = {
  geminiApiKey: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  imageSearchProvider: 'none',
  googleCseApiKey: '',
  googleCseCx: '',
  serperApiKey: '',
};

function canUseLocalStorage(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      typeof window.localStorage?.getItem === 'function' &&
      typeof window.localStorage?.setItem === 'function'
    );
  } catch {
    return false;
  }
}

function normalizeProvider(val: unknown): ImageSearchProvider {
  if (val === 'google_cse' || val === 'serper' || val === 'none') {
    return val;
  }
  return 'none';
}

export function normalizeAiConfig(raw: Partial<AiRecommendationConfig> | null | undefined): AiRecommendationConfig {
  const model = typeof raw?.geminiModel === 'string' && raw.geminiModel.trim()
    ? raw.geminiModel.trim()
    : DEFAULT_GEMINI_MODEL;
  return {
    geminiApiKey: typeof raw?.geminiApiKey === 'string' ? raw.geminiApiKey.trim() : '',
    geminiModel: model,
    imageSearchProvider: normalizeProvider(raw?.imageSearchProvider),
    googleCseApiKey: typeof raw?.googleCseApiKey === 'string' ? raw.googleCseApiKey.trim() : '',
    googleCseCx: typeof raw?.googleCseCx === 'string' ? raw.googleCseCx.trim() : '',
    serperApiKey: typeof raw?.serperApiKey === 'string' ? raw.serperApiKey.trim() : '',
  };
}

export function loadAiConfig(): AiRecommendationConfig {
  if (!canUseLocalStorage()) return { ...DEFAULT_AI_CONFIG };
  try {
    const raw = window.localStorage.getItem(AI_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_CONFIG };
    const parsed = JSON.parse(raw) as Partial<AiRecommendationConfig>;
    return normalizeAiConfig(parsed);
  } catch {
    return { ...DEFAULT_AI_CONFIG };
  }
}

export function saveAiConfig(patch: Partial<AiRecommendationConfig>): AiRecommendationConfig {
  const current = loadAiConfig();
  const next = normalizeAiConfig({ ...current, ...patch });
  if (canUseLocalStorage()) {
    try {
      window.localStorage.setItem(AI_CONFIG_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota/private mode errors
    }
  }
  return next;
}

export function clearAiConfig(): void {
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.removeItem(AI_CONFIG_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function hasGeminiConfigured(config: AiRecommendationConfig): boolean {
  return config.geminiApiKey.trim().length > 0;
}

export function hasImageSearchConfigured(config: AiRecommendationConfig): boolean {
  if (config.imageSearchProvider === 'google_cse') {
    return config.googleCseApiKey.trim().length > 0 && config.googleCseCx.trim().length > 0;
  }
  if (config.imageSearchProvider === 'serper') {
    return config.serperApiKey.trim().length > 0;
  }
  return false;
}

export function hasAnyAiFeatureConfigured(config: AiRecommendationConfig): boolean {
  return hasGeminiConfigured(config) || hasImageSearchConfigured(config);
}
