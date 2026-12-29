/**
 * 기기 로컬 전용 BYOK AI 추천 설정 저장소
 * - API 키는 localStorage에만 보관하며 wine_db.json(Google Drive) / Git / 공유 링크에는 절대 저장하지 않음
 */

export const AI_CONFIG_STORAGE_KEY = 'jh-wine-forest-ai-config';
export const GEMINI_MODELS_CACHE_KEY = 'jh-wine-forest-gemini-models-cache';
export const GEMINI_MODELS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

export const GEMINI_MODEL_PRESETS = [
  { value: 'gemini-helium', label: 'Gemini Helium (기본 · 권장 · 최신 가성비)' },
  { value: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen (범용 · 안정)' },
  { value: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (초경량 · 최저가)' },
  { value: 'gemini-flash-latest', label: 'Gemini Flash Latest (최신 자동 별칭)' },
] as const;

export type GeminiModelTier = 'standard' | 'premium';

export interface CachedGeminiModelOption {
  id: string;
  displayName: string;
  description?: string;
  tier: GeminiModelTier;
}

export interface CachedGeminiModelsPayload {
  fetchedAt: string;
  models: CachedGeminiModelOption[];
}

export interface AiRecommendationConfig {
  geminiApiKey: string;
  geminiModel: string;
  serperApiKey: string;
}

export const DEFAULT_AI_CONFIG: AiRecommendationConfig = {
  geminiApiKey: '',
  geminiModel: DEFAULT_GEMINI_MODEL,
  serperApiKey: '',
};

export function isPremiumGeminiModel(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (!id) return false;
  if (id.includes('flash')) return false;
  return /(carbon|neon|argon|-pro\b|ultra)/i.test(id);
}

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

export function normalizeAiConfig(raw: Partial<AiRecommendationConfig> | null | undefined): AiRecommendationConfig {
  const model = typeof raw?.geminiModel === 'string' && raw.geminiModel.trim()
    ? raw.geminiModel.trim()
    : DEFAULT_GEMINI_MODEL;
  return {
    geminiApiKey: typeof raw?.geminiApiKey === 'string' ? raw.geminiApiKey.trim() : '',
    geminiModel: model,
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

export function clearCachedGeminiModels(): void {
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.removeItem(GEMINI_MODELS_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function loadCachedGeminiModels(nowMs: number = Date.now()): CachedGeminiModelsPayload | null {
  if (!canUseLocalStorage()) return null;
  try {
    const raw = window.localStorage.getItem(GEMINI_MODELS_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedGeminiModelsPayload>;
    if (!parsed || typeof parsed.fetchedAt !== 'string' || !Array.isArray(parsed.models)) {
      return null;
    }
    const fetchedMs = Date.parse(parsed.fetchedAt);
    if (Number.isNaN(fetchedMs) || nowMs - fetchedMs > GEMINI_MODELS_CACHE_TTL_MS) {
      return null;
    }
    const models: CachedGeminiModelOption[] = parsed.models
      .filter(
        (m): m is CachedGeminiModelOption =>
          Boolean(m) &&
          typeof m.id === 'string' &&
          m.id.trim().length > 0 &&
          typeof m.displayName === 'string' &&
          m.displayName.trim().length > 0,
      )
      .map((m) => ({
        id: m.id.trim(),
        displayName: m.displayName.trim(),
        description: typeof m.description === 'string' ? m.description.trim() : undefined,
        tier: m.tier === 'premium' || isPremiumGeminiModel(m.id) ? 'premium' : 'standard',
      }));
    if (models.length === 0) return null;
    return { fetchedAt: parsed.fetchedAt, models };
  } catch {
    return null;
  }
}

export function saveCachedGeminiModels(
  models: CachedGeminiModelOption[],
  nowIso: string = new Date().toISOString(),
): CachedGeminiModelsPayload {
  const payload: CachedGeminiModelsPayload = {
    fetchedAt: nowIso,
    models: models.map((m) => ({
      id: m.id.trim(),
      displayName: m.displayName.trim(),
      description: m.description?.trim() || undefined,
      tier: m.tier,
    })),
  };
  if (canUseLocalStorage()) {
    try {
      window.localStorage.setItem(GEMINI_MODELS_CACHE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  }
  return payload;
}

export function clearAiConfig(): void {
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.removeItem(AI_CONFIG_STORAGE_KEY);
    window.localStorage.removeItem(GEMINI_MODELS_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function hasGeminiConfigured(config: AiRecommendationConfig): boolean {
  return config.geminiApiKey.trim().length > 0;
}

export function hasImageSearchConfigured(config: AiRecommendationConfig): boolean {
  return config.serperApiKey.trim().length > 0;
}

export function hasAnyAiFeatureConfigured(config: AiRecommendationConfig): boolean {
  return hasGeminiConfigured(config) || hasImageSearchConfigured(config);
}
