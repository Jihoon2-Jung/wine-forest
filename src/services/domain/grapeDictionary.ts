/**
 * 표준 포도 품종 사전 · 정규화 · 한/영/약어 별칭 검색 유틸리티
 * - 저장 형식: 한국어 표준명 배열 (주품종 우선 순서, 예: ['카베르네 소비뇽', '메를로', '프티 베르도'])
 * - 사전에 없는 희귀/토착 품종도 원문 그대로 보존(passthrough)
 */

export interface GrapeDictionaryEntry {
  /** DB 저장용 한국어 표준 품종명 */
  canonical: string;
  /** 부분 문자열 검색 및 정규화에 포함되는 별칭 (한글 이표기, 영문/원어, 흔한 줄임말) */
  aliases: readonly string[];
  /** 오탐 방지를 위해 완전 일치(exact match)일 때만 매칭하는 초단축 영문 약어 (2~3자) */
  exactCodes?: readonly string[];
}

export const GRAPE_DICTIONARY: readonly GrapeDictionaryEntry[] = [
  // --- 주요 국제 레드 품종 ---
  {
    canonical: '카베르네 소비뇽',
    aliases: [
      '까베르네 소비뇽',
      '카베르네 쇼비뇽',
      '까베르네 쇼비뇽',
      '카베르네소비뇽',
      '까베르네소비뇽',
      '까쇼',
      '카쇼',
      'cabernet sauvignon',
      'cab sauv',
      'cabernet',
    ],
    exactCodes: ['cs', 'cab'],
  },
  {
    canonical: '메를로',
    aliases: ['멜롯', '멜로', '메를롯', 'merlot'],
  },
  {
    canonical: '피노 누아',
    aliases: [
      '피노누아',
      '피노 느와',
      '피노느와',
      '피노 누아르',
      '슈패트부르군더',
      'pinot noir',
      'pinot nero',
      'spatburgunder',
      'spätburgunder',
      'blauburgunder',
    ],
    exactCodes: ['pn'],
  },
  {
    canonical: '시라',
    aliases: ['쉬라', '쉬라즈', '시라즈', 'syrah', 'shiraz'],
  },
  {
    canonical: '그르나슈',
    aliases: [
      '그르나쉬',
      '그르나슈 누아',
      '가르나차',
      '가르나챠',
      '칸노나우',
      'grenache',
      'grenache noir',
      'garnacha',
      'garnacha tinta',
      'cannonau',
    ],
  },
  {
    canonical: '네비올로',
    aliases: ['네비올로', 'nebbiolo', 'spanna', 'chiavennasca'],
  },
  {
    canonical: '산지오베제',
    aliases: ['산지오베세', '산죠베제', 'sangiovese', 'sangiovese grosso', 'prugnolo gentile', 'morellino'],
  },
  {
    canonical: '템프라니요',
    aliases: [
      '템프라닐로',
      '뗌쁘라니요',
      '틴토 피노',
      '틴타 데 토로',
      'tempranillo',
      'tinto fino',
      'tinta del pais',
      'tinta de toro',
      'cencibel',
      'ull de llebre',
      'tinta roriz',
      'aragonez',
    ],
  },
  {
    canonical: '말벡',
    aliases: ['말백', 'malbec'],
    exactCodes: ['cot'],
  },
  {
    canonical: '카베르네 프랑',
    aliases: ['까베르네 프랑', '카베르네프랑', '까베르네프랑', '카프', '까프', 'cabernet franc', 'cab franc'],
    exactCodes: ['cf'],
  },
  {
    canonical: '프티 베르도',
    aliases: ['쁘띠 베르도', '쁘띠베르도', '프티베르도', 'petit verdot'],
    exactCodes: ['pv'],
  },
  {
    canonical: '피노 뫼니에',
    aliases: ['피노뫼니에', '뫼니에', '피노 뮤니에', 'pinot meunier', 'meunier', 'schwarzriesling'],
  },
  {
    canonical: '무르베드르',
    aliases: ['무르베드레', '모나스트렐', '마타로', 'mourvedre', 'mourvèdre', 'monastrell', 'mataro'],
  },
  {
    canonical: '진판델',
    aliases: ['프리미티보', '진판델', 'zinfandel', 'primitivo'],
    exactCodes: ['zin'],
  },
  {
    canonical: '가메',
    aliases: ['가메이', '갸메', 'gamay', 'gamay noir'],
  },
  {
    canonical: '카르메네르',
    aliases: ['까르메네르', '까르미네르', '카르미네르', 'carmenere', 'carménère'],
  },
  {
    canonical: '카리냥',
    aliases: ['까리냥', '카리녜나', '마수엘로', 'carignan', 'carignane', 'cariñena', 'mazuelo', 'carignano'],
  },
  {
    canonical: '생소',
    aliases: ['쌩소', '신소', 'cinsault', 'cinsaut'],
  },
  {
    canonical: '피노타주',
    aliases: ['피노타지', '피노타쥬', 'pinotage'],
  },
  {
    canonical: '타나',
    aliases: ['따나', '타낫', 'tannat'],
  },

  // --- 이탈리아 / 스페인 / 포르투갈 / 중부유럽 레드 ---
  {
    canonical: '바르베라',
    aliases: ['바베라', 'barbera'],
  },
  {
    canonical: '돌체토',
    aliases: ['돌체또', '돌세토', 'dolcetto'],
  },
  {
    canonical: '코르비나',
    aliases: ['꼬르비나', 'corvina', 'corvina veronese'],
  },
  {
    canonical: '코르비노네',
    aliases: ['꼬르비노네', 'corvinone'],
  },
  {
    canonical: '론디넬라',
    aliases: ['론디넬라', 'rondinella'],
  },
  {
    canonical: '몰리나라',
    aliases: ['molinara'],
  },
  {
    canonical: '몬테풀치아노',
    aliases: ['몬떼풀치아노', 'montepulciano'],
  },
  {
    canonical: '알리아니코',
    aliases: ['아글리아니코', 'aglianico'],
  },
  {
    canonical: '네로 다볼라',
    aliases: ['네로다볼라', '네로 다볼라', "nero d'avola", 'nero d avola'],
  },
  {
    canonical: '네렐로 마스칼레제',
    aliases: ['네렐로 마스칼레세', '네렐로마스칼레제', 'nerello mascalese'],
  },
  {
    canonical: '네렐로 카푸치오',
    aliases: ['네렐로 까푸치오', 'nerello cappuccio'],
  },
  {
    canonical: '사그란티노',
    aliases: ['sagrantino'],
  },
  {
    canonical: '멘시아',
    aliases: ['멘씨아', 'mencia', 'mencía'],
  },
  {
    canonical: '그라시아노',
    aliases: ['그라치아노', 'graciano'],
  },
  {
    canonical: '투리가 나시오날',
    aliases: ['투리가 나쇼날', '투리가나시오날', 'touriga nacional'],
  },
  {
    canonical: '투리가 프랑카',
    aliases: ['투리가프랑카', 'touriga franca'],
  },
  {
    canonical: '블라우프랜키쉬',
    aliases: ['블라우프랑키쉬', '블라우프랜키시', '렘베르거', '케크프란코스', 'blaufrankisch', 'blaufränkisch', 'lemberger', 'kekfrankos', 'kékfrankos'],
  },
  {
    canonical: '츠바이겔트',
    aliases: ['즈바이겔트', 'zweigelt'],
  },
  {
    canonical: '풀사르',
    aliases: ['플로사르', 'poulsard', 'ploussard'],
  },
  {
    canonical: '트루소',
    aliases: ['트루쏘', 'trousseau', 'bastardo'],
  },
  {
    canonical: '쁘띠 시라',
    aliases: ['프티 시라', '쁘띠쉬라', 'petite sirah', 'durif'],
  },

  // --- 주요 국제 화이트 품종 ---
  {
    canonical: '샤르도네',
    aliases: ['샤도네이', '샤도네', '샤르도네이', '샤르도내', 'chardonnay', 'chard'],
  },
  {
    canonical: '소비뇽 블랑',
    aliases: ['쇼비뇽 블랑', '쇼비뇽블랑', '소비뇽블랑', '쇼블', '소블', 'sauvignon blanc', 'sauv blanc', 'fume blanc', 'fumé blanc'],
    exactCodes: ['sb'],
  },
  {
    canonical: '리슬링',
    aliases: ['리즐링', 'riesling'],
  },
  {
    canonical: '슈냉 블랑',
    aliases: ['슈냉블랑', '슈낭 블랑', '슈낭블랑', 'chenin blanc', 'chenin', 'steen', 'pineau de la loire'],
  },
  {
    canonical: '세미용',
    aliases: ['세밀용', '쎄미용', 'semillon', 'sémillon'],
  },
  {
    canonical: '비오니에',
    aliases: ['비요니에', 'viognier'],
  },
  {
    canonical: '게뷔르츠트라미너',
    aliases: ['게부르츠트라미너', '게뷔르츠', '게부르츠', 'gewurztraminer', 'gewürztraminer', 'traminer'],
  },
  {
    canonical: '피노 그리',
    aliases: ['피노그리', '피노 그리지오', '피노그리지오', '그라우부르군더', 'pinot gris', 'pinot grigio', 'grauburgunder', 'rulander', 'ruländer'],
    exactCodes: ['pg'],
  },
  {
    canonical: '피노 블랑',
    aliases: ['피노블랑', '피노 비앙코', '바이스부르군더', 'pinot blanc', 'pinot bianco', 'weissburgunder', 'weißburgunder'],
  },
  {
    canonical: '알리고테',
    aliases: ['알리고떼', 'aligote', 'aligoté'],
  },
  {
    canonical: '뮈스카',
    aliases: [
      '머스캣',
      '모스카토',
      '모스까또',
      '뮈스까',
      'muscat',
      'moscato',
      'muscat blanc',
      'muscat blanc a petits grains',
      'muscat blanc à petits grains',
      'muscat de lunel',
      'muscat lunel',
      'muscat of alexandria',
      'sarga muskotály',
      'sárga muskotály',
    ],
  },
  {
    canonical: '뮈스카델',
    aliases: ['무스카델', 'muscadelle'],
  },
  {
    canonical: '마르산',
    aliases: ['마르산느', '마르싼', 'marsanne'],
  },
  {
    canonical: '루산',
    aliases: ['루산느', '루싼', 'roussanne'],
  },
  {
    canonical: '그르나슈 블랑',
    aliases: ['그르나쉬 블랑', '그르나슈블랑', 'grenache blanc', 'garnacha blanca'],
  },
  {
    canonical: '물롱 드 부르고뉴',
    aliases: ['멜롱 드 부르고뉴', '뮈스카데', 'melon de bourgogne', 'muscadet'],
  },
  {
    canonical: '사바냥',
    aliases: ['사바냉', 'savagnin'],
  },
  {
    canonical: '쁘띠 망생',
    aliases: ['프티 망생', '쁘띠망생', 'petit manseng'],
  },
  {
    canonical: '그로 망생',
    aliases: ['그로망생', 'gros manseng'],
  },

  // --- 이탈리아 / 스페인 / 독일 / 오스트리아 / 헝가리 화이트 & 스파클링/주정강화 ---
  {
    canonical: '글레라',
    aliases: ['glera'],
  },
  {
    canonical: '베르멘티노',
    aliases: ['베르멘띠노', 'vermentino', 'rolle'],
  },
  {
    canonical: '코르테제',
    aliases: ['꼬르떼제', 'cortese'],
  },
  {
    canonical: '가르가네가',
    aliases: ['garganega'],
  },
  {
    canonical: '베르디키오',
    aliases: ['베르디끼오', 'verdicchio'],
  },
  {
    canonical: '트레비아노',
    aliases: ['우니 블랑', '트레비아노 토스카노', 'trebbiano', 'ugni blanc'],
  },
  {
    canonical: '피아노',
    aliases: ['fiano'],
  },
  {
    canonical: '그레코',
    aliases: ['그레꼬', 'greco', 'greco di tufo'],
  },
  {
    canonical: '아르네이스',
    aliases: ['아르네이즈', 'arneis'],
  },
  {
    canonical: '알바리뇨',
    aliases: ['알바리노', '알바리뉴', 'albarino', 'albariño', 'alvarinho'],
  },
  {
    canonical: '베르데호',
    aliases: ['베르데호', 'verdejo'],
  },
  {
    canonical: '비우라',
    aliases: ['마카베오', '마카베우', 'viura', 'macabeo', 'macabeu'],
  },
  {
    canonical: '샤렐로',
    aliases: ['자렐로', 'xarel-lo', 'xarello', 'xarel·lo'],
  },
  {
    canonical: '파레야다',
    aliases: ['parellada'],
  },
  {
    canonical: '팔로미노',
    aliases: ['팔로미노 피노', 'palomino', 'palomino fino'],
  },
  {
    canonical: '페드로 히메네스',
    aliases: ['페드로 히메네즈', '페드로히메네스', 'pedro ximenez', 'pedro ximénez'],
    exactCodes: ['px'],
  },
  {
    canonical: '그뤼너 벨트리너',
    aliases: ['그뤼너 펠트리너', '그뤼너벨트리너', '그뤼너', 'gruner veltliner', 'grüner veltliner'],
    exactCodes: ['gv'],
  },
  {
    canonical: '실바너',
    aliases: ['실바네르', 'silvaner', 'sylvaner'],
  },
  {
    canonical: '뮐러 투르가우',
    aliases: ['뮐러투르가우', 'muller-thurgau', 'müller-thurgau', 'muller thurgau'],
  },
  {
    canonical: '푸르민트',
    aliases: ['퍼민트', 'furmint'],
  },
  {
    canonical: '하르슈레벨뤼',
    aliases: ['하르슐레벨루', '하르슈레벨루', 'harslevelu', 'hárslevelű'],
  },
  {
    canonical: '오세루아',
    aliases: ['오세르와', 'auxerrois', 'auxerrois blanc'],
  },
  {
    canonical: '토론테스',
    aliases: ['또론떼스', 'torrontes', 'torrontés'],
  },
  {
    canonical: '콜롱바르',
    aliases: ['colombard'],
  },
  {
    canonical: '코슈',
    aliases: ['고슈', 'koshu'],
  },
] as const;

/** 입력 자동완성용 인기 품종 프리셋 */
export const PRESET_GRAPES: readonly string[] = GRAPE_DICTIONARY.map((e) => e.canonical);

/**
 * 악센트·발음구별부호(é, è, ü, ñ, ä, ô, ű 등) 및 유럽 특수문자(ß, œ, æ, ø, ł, đ)를
 * 일반 알파벳(ASCII)으로 폴딩해 키보드에 악센트가 없어도 검색·매칭되도록 정규화.
 * 한글은 NFC로 재결합해 자모 분리 오탐('가' -> '강')을 차단.
 */
export function foldLatinAccents(raw: string): string {
  const stripped =
    typeof raw.normalize === 'function'
      ? raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC')
      : raw;
  return stripped
    .toLowerCase()
    .replace(/ß/g, 'ss')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'o')
    .replace(/ł/g, 'l')
    .replace(/đ/g, 'd');
}

function foldKey(raw: string): string {
  return foldLatinAccents(raw)
    .replace(/['’`\-_·.,/()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function compactFoldKey(raw: string): string {
  return foldKey(raw).replace(/\s+/g, '');
}

const ALIAS_TO_CANONICAL = new Map<string, string>();
const EXACT_CODE_TO_CANONICAL = new Map<string, string>();
const CANONICAL_TO_ENTRY = new Map<string, GrapeDictionaryEntry>();

for (const entry of GRAPE_DICTIONARY) {
  CANONICAL_TO_ENTRY.set(entry.canonical, entry);
  const keys = [entry.canonical, ...entry.aliases];
  for (const k of keys) {
    const folded = foldKey(k);
    if (folded) ALIAS_TO_CANONICAL.set(folded, entry.canonical);
    const compacted = compactFoldKey(k);
    if (compacted) ALIAS_TO_CANONICAL.set(compacted, entry.canonical);
  }
  for (const code of entry.exactCodes ?? []) {
    const foldedCode = compactFoldKey(code);
    if (foldedCode) {
      EXACT_CODE_TO_CANONICAL.set(foldedCode, entry.canonical);
      ALIAS_TO_CANONICAL.set(foldedCode, entry.canonical);
    }
  }
}

/**
 * 단일 품종명을 한국어 표준 품종명으로 정규화.
 * - 한글 이표기/영문/약어('까쇼', 'Pinot Noir', 'Shiraz', 'cs' 등)를 표준명으로 변환
 * - 사전에 없는 희귀/토착 품종은 공백 정리 후 원문 보존
 */
export function normalizeGrapeName(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const folded = foldKey(cleaned);
  const direct = ALIAS_TO_CANONICAL.get(folded) ?? ALIAS_TO_CANONICAL.get(compactFoldKey(cleaned));
  if (direct) return direct;
  return cleaned.slice(0, 60);
}

/**
 * 품종 배열을 정규화·중복제거(주품종 우선 순서 유지, 최대 12개).
 * - 비어 있으면 undefined 반환 (JSON 크기 및 하위호환 최적화)
 */
export function normalizeGrapeList(
  raw: readonly string[] | undefined | null,
): string[] | undefined {
  if (!raw || raw.length === 0) return undefined;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalized = normalizeGrapeName(item);
    if (!normalized) continue;
    const dedupeKey = compactFoldKey(normalized);
    if (!dedupeKey || seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    out.push(normalized);
    if (out.length >= 12) break;
  }
  return out.length > 0 ? out : undefined;
}

/**
 * 쉼표·슬래시·중점·세미콜론으로 구분된 품종 텍스트를 정규화 배열로 파싱
 * 예: "까쇼, 메를로 / 프티 베르도" -> ['카베르네 소비뇽', '메를로', '프티 베르도']
 */
export function parseGrapesTextInput(text: string): string[] {
  const parts = text
    .split(/[,/·;+]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return normalizeGrapeList(parts) ?? [];
}

/**
 * 통합 검색용 품종 토큰 문자열 생성 (표준명 + 공백제거형 + 한글/영문 별칭)
 * - 2~3자 초단축 코드(cs, pn 등)는 오탐 방지를 위해 여기 넣지 않고 matchesGrapeQuery에서 완전 일치로 처리
 */
export function buildGrapeSearchTokens(grapes: readonly string[] | undefined | null): string {
  if (!grapes || grapes.length === 0) return '';
  const tokens: string[] = [];
  for (const g of grapes) {
    const clean = g.trim();
    if (!clean) continue;
    tokens.push(clean, compactFoldKey(clean));
    const entry = CANONICAL_TO_ENTRY.get(clean);
    if (entry) {
      for (const alias of entry.aliases) {
        tokens.push(alias);
      }
    }
  }
  return tokens.join(' ').toLowerCase();
}

/**
 * 사용자 검색어가 와인의 품종 배열과 일치하는지 판정
 * - 초단축 약어(cs, pn, sb, cf, pv, px, pg, gv, cab, zin) 완전 일치 지원
 * - 일반 한/영/별칭 부분 일치 및 공백 무시 일치 지원 ('피노누아' -> '피노 누아')
 */
export function matchesGrapeQuery(
  grapes: readonly string[] | undefined | null,
  rawQuery: string,
): boolean {
  if (!grapes || grapes.length === 0) return false;
  const trimmed = rawQuery.trim();
  if (!trimmed) return false;

  const compactQ = compactFoldKey(trimmed);
  if (!compactQ) return false;

  // 1) 초단축 영문 약어 완전 일치 (예: 'cs' -> '카베르네 소비뇽')
  const exactCanonical = EXACT_CODE_TO_CANONICAL.get(compactQ);
  if (exactCanonical && grapes.includes(exactCanonical)) {
    return true;
  }

  // 2) 표준명·별칭 부분 일치 (악센트 제거 알파벳 및 공백 유무 모두 허용)
  const lowerQ = trimmed.toLowerCase();
  const foldedQ = foldKey(trimmed);
  for (const g of grapes) {
    if (g.toLowerCase().includes(lowerQ)) return true;
    if (foldKey(g).includes(foldedQ)) return true;
    if (compactFoldKey(g).includes(compactQ)) return true;
    const entry = CANONICAL_TO_ENTRY.get(g);
    if (!entry) continue;
    for (const alias of entry.aliases) {
      if (alias.toLowerCase().includes(lowerQ)) return true;
      if (foldKey(alias).includes(foldedQ)) return true;
      if (compactFoldKey(alias).includes(compactQ)) return true;
    }
  }
  return false;
}

export interface PrimaryGrapeDisplay {
  primary: string;
  secondary: string[];
  extraCount: number;
}

/**
 * 블렌딩 와인 기본 1품종(주품종) 노출용 요약 포매터
 */
export function formatPrimaryGrapeDisplay(
  grapes: readonly string[] | undefined | null,
): PrimaryGrapeDisplay | null {
  if (!grapes || grapes.length === 0) return null;
  const cleaned = grapes.map((g) => g.trim()).filter(Boolean);
  if (cleaned.length === 0) return null;
  return {
    primary: cleaned[0],
    secondary: cleaned.slice(1),
    extraCount: cleaned.length - 1,
  };
}
