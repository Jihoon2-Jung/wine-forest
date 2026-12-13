import { ArrowUp, ChevronDown, ChevronUp, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import {
  formatPrimaryGrapeDisplay,
  normalizeGrapeList,
  parseGrapesTextInput,
} from '@/services/domain/grapeDictionary';

interface GrapeDisplayBadgeProps {
  grapes?: readonly string[] | null;
  /** 와인 전환 시 펼침 상태를 자동으로 접기 위한 키 */
  resetKey?: string | null;
  labelPrefix?: string;
  compact?: boolean;
}

/**
 * 읽기 전용 품종 표시 컴포넌트
 * - 블렌딩 와인은 기본적으로 주품종 1개만 깔끔하게 노출 (복잡도 최소화)
 * - [외 N종] 버튼 탭 시 나머지 블렌드 품종 전체를 인라인 펼침
 */
export function GrapeDisplayBadge({
  grapes,
  resetKey,
  labelPrefix = '품종',
  compact = false,
}: GrapeDisplayBadgeProps) {
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    setExpanded(false);
  }, [resetKey]);

  const info = formatPrimaryGrapeDisplay(grapes);
  if (!info) return null;

  const isBlend = info.extraCount > 0;

  return (
    <div
      className={`flex flex-wrap items-center gap-1.5 ${
        compact ? 'text-[11px]' : 'text-xs'
      } text-secondary`}
    >
      <span>{labelPrefix}:</span>
      {!isBlend || !expanded ? (
        <span className="font-semibold text-primary">{info.primary}</span>
      ) : (
        <span className="font-semibold text-primary">
          {[info.primary, ...info.secondary].join(' · ')}
        </span>
      )}
      {isBlend && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={
            expanded
              ? '블렌딩 품종 접기'
              : `블렌딩 보조 품종 ${info.extraCount}종 더 보기`
          }
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-0.5 rounded-full border border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-bold text-secondary transition-colors hover:border-forest hover:text-forest"
        >
          <span>{expanded ? '접기' : `외 ${info.extraCount}종`}</span>
          {expanded ? <ChevronUp className="h-2.5 w-2.5" /> : <ChevronDown className="h-2.5 w-2.5" />}
        </button>
      )}
    </div>
  );
}

interface GrapeInputSectionProps {
  grapes: string[];
  onChange: (next: string[]) => void;
  suggestions: readonly string[];
  inputId: string;
  datalistId: string;
  compact?: boolean;
  /** 와인 전환/모달 재오픈 시 보조 품종 펼침 상태 초기화 키 */
  resetKey?: string | null;
}

/**
 * 품종 입력·편집 섹션 (입고 모달 & 와인 상세 수정 공용)
 * - 블렌딩 와인은 기본으로 주품종 1개 칩만 표시하고, [보조 품종 N종 보기]로 펼쳐 편집·주품종 변경 가능
 * - 한/영/약어 및 쉼표 구분('까쇼, 메를로') 입력 시 자동 표준화
 */
export function GrapeInputSection({
  grapes,
  onChange,
  suggestions,
  inputId,
  datalistId,
  compact = false,
  resetKey,
}: GrapeInputSectionProps) {
  const [draft, setDraft] = useState('');
  const [showSecondary, setShowSecondary] = useState(false);

  useEffect(() => {
    setDraft('');
    setShowSecondary(false);
  }, [resetKey]);

  const commitDraft = (expandIfBlend = true) => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const parsed = parseGrapesTextInput(trimmed);
    if (parsed.length === 0) {
      setDraft('');
      return;
    }
    const merged = normalizeGrapeList([...grapes, ...parsed]) ?? [];
    onChange(merged);
    setDraft('');
    if (expandIfBlend && merged.length > 1) {
      setShowSecondary(true);
    }
  };

  const removeAt = (index: number) => {
    const next = grapes.filter((_, i) => i !== index);
    onChange(next);
    if (next.length <= 1) {
      setShowSecondary(false);
    }
  };

  const promoteToPrimary = (index: number) => {
    if (index <= 0 || index >= grapes.length) return;
    const target = grapes[index];
    const next = [target, ...grapes.filter((_, i) => i !== index)];
    onChange(next);
  };

  const primary = grapes[0] ?? null;
  const secondary = grapes.slice(1);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className={`${compact ? 'text-[11px] font-semibold' : 'text-xs font-bold'} text-secondary`}
        >
          품종 (선택 · 첫 번째가 주품종)
        </label>
        {secondary.length > 0 && (
          <button
            type="button"
            aria-expanded={showSecondary}
            onClick={() => setShowSecondary((v) => !v)}
            className="inline-flex items-center gap-0.5 text-[11px] font-bold text-forest hover:underline"
          >
            <span>{showSecondary ? '보조 품종 접기' : `외 ${secondary.length}종 보기`}</span>
            {showSecondary ? (
              <ChevronUp className="h-3 w-3" />
            ) : (
              <ChevronDown className="h-3 w-3" />
            )}
          </button>
        )}
      </div>

      {/* 현재 등록된 품종 칩 (기본: 주품종 1개만 노출, 블렌드는 토글 시 펼침) */}
      {primary && (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 rounded-full border border-forest/35 bg-forest/10 px-2.5 py-0.5 text-[11px] font-bold text-forest">
            <span className="rounded bg-forest/15 px-1 text-[9px] font-extrabold">주</span>
            <span>{primary}</span>
            <button
              type="button"
              onClick={() => removeAt(0)}
              className="ml-0.5 rounded-full p-0.5 hover:bg-forest/20"
              aria-label={`${primary} 제거`}
              title="품종 제거"
            >
              <X className="h-3 w-3" />
            </button>
          </span>

          {secondary.length > 0 && !showSecondary && (
            <button
              type="button"
              onClick={() => setShowSecondary(true)}
              className="rounded-full border border-subtle bg-surface px-2 py-0.5 text-[11px] font-semibold text-secondary hover:border-forest hover:text-forest"
            >
              +{secondary.length}종
            </button>
          )}

          {showSecondary &&
            secondary.map((grape, idx) => {
              const realIdx = idx + 1;
              return (
                <span
                  key={`${grape}-${realIdx}`}
                  className="inline-flex items-center gap-1 rounded-full border border-subtle bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-primary"
                >
                  <span>{grape}</span>
                  <button
                    type="button"
                    onClick={() => promoteToPrimary(realIdx)}
                    className="rounded-full p-0.5 text-secondary hover:bg-forest/10 hover:text-forest"
                    aria-label={`${grape}을 주품종으로 지정`}
                    title="주품종으로 올리기"
                  >
                    <ArrowUp className="h-3 w-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeAt(realIdx)}
                    className="rounded-full p-0.5 text-secondary hover:bg-status-danger/15 hover:text-status-danger"
                    aria-label={`${grape} 제거`}
                    title="품종 제거"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              );
            })}
        </div>
      )}

      {/* 품종 입력 + 추가 버튼 */}
      <div className="flex items-center gap-1.5">
        <input
          id={inputId}
          type="text"
          list={datalistId}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              commitDraft(true);
            }
          }}
          onBlur={() => commitDraft(false)}
          placeholder={
            primary
              ? '보조 품종 추가 (예: 메를로, 프티 베르도)'
              : '예: 피노 누아, 까쇼, Chardonnay (쉼표로 복수 입력)'
          }
          className={`min-w-0 flex-1 rounded-xl border border-subtle ${
            compact ? 'bg-surface px-3 py-2 text-xs' : 'bg-elevated px-3 py-2 text-sm'
          } text-primary focus:border-forest focus:outline-none`}
        />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => commitDraft(true)}
          disabled={!draft.trim()}
          className={`inline-flex shrink-0 items-center gap-1 rounded-xl border border-forest/40 bg-forest/[0.08] ${
            compact ? 'px-2.5 py-2 text-xs' : 'px-3 py-2 text-xs'
          } font-bold text-forest transition-colors hover:bg-forest hover:text-white disabled:cursor-not-allowed disabled:opacity-45`}
        >
          <Plus className="h-3.5 w-3.5" />
          <span>추가</span>
        </button>
      </div>

      <datalist id={datalistId}>
        {suggestions.map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
    </div>
  );
}
