#!/usr/bin/env python3
"""
JH Wine Forest — 인스타그램 와인 후기 오프라인 파서 · 외부 채팅 AI 프롬프트 빌더 · 로컬 검수 서버

기능:
1. Meta/Instagram 내보내기 폴더(단일 계정 또는 복수 계정을 담은 상위 폴더)에서 posts_1.json / archived_posts.json 로드
   및 UTF-8 Latin-1 깨짐(Mojibake) 자동 복구
2. 연극/공연 후기 자동 제외 및 캡션 메타데이터(실제 음용일 YYYYMMDD, w/ 동반자, @ 장소, 구매가격 줄) 분리
3. 무료 오프라인 규칙 모드로 다병 포스트 분리 + 한국어 평가 기반 5.0(0.5단위) 1차 추천 별점 산출
   + wine_db.json 기존 소비(CONSUMED) 기록 매칭 (외부/보유 병은 자동 변경하지 않음)
4. 외부 채팅 AI(ChatGPT/Gemini/Claude 웹)에 바로 붙여넣을 수 있는 배치 질문 파일(ai_prompt_batch_XX.txt) 생성
   및 AI가 반환한 JSON 답변을 검증·자동 반영(--apply-ai-json 또는 웹 UI 모달)
5. 127.0.0.1 로컬 검수 UI에서 수정·확정 후 wine_db.json 비파괴 병합본(wine_db_with_reviews.json) 내보내기

보안:
- 인스타 내보내기 폴더, wine_db*.json, insta_review_work/, ai_prompt_batch_*.txt 등 개인 데이터는
  반드시 프로젝트 밖(예: ~/Documents/)에 보관하며 Public 저장소에 커밋하지 마세요.
"""

from __future__ import annotations

import argparse
import copy
import datetime as dt
from difflib import SequenceMatcher
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import mimetypes
import os
import re
import sys
import unicodedata
import urllib.parse
import uuid
import webbrowser
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple


KST_TZ = dt.timezone(dt.timedelta(hours=9))
VALID_WINE_COLORS = {"R", "W", "SP", "SW", "RO"}
SUPPORTED_IMG_EXTS = {".jpg", ".jpeg", ".png", ".webp"}

STOPWORDS = {
    "wine", "vin", "vino", "wein", "the", "and", "of", "de", "du", "des",
    "la", "le", "les", "et", "d", "l", "a", "en", "au", "aux", "appellation",
    "controlee", "controles", "protegee", "mis", "bouteille", "par", "product",
    "france", "italy", "italia", "usa", "chile", "spain", "alc", "vol", "ml",
    "750ml", "contains", "sulfites", "와인", "시음", "테이스팅",
}

GENERIC_WINE_TERMS = {
    "chardonnay", "pinot", "noir", "cabernet", "sauvignon", "merlot", "syrah",
    "shiraz", "riesling", "malbec", "grenache", "nebbiolo", "sangiovese",
    "tempranillo", "blanc", "rouge", "brut", "rose", "reserve", "cuvee",
    "grand", "premier", "cru", "chateau", "domaine", "clos", "saint", "mont",
    "cote", "bordeaux", "bourgogne", "champagne", "napa", "valley", "toscana",
    "rioja", "mosel", "single", "block", "vineyard", "estate", "old", "vine",
    "vines", "dry", "extra", "selection", "vintage", "nature", "millesime",
    "villages", "gran", "riserva", "reserva", "crianza",
}

TOKEN_ALIAS_GROUPS: List[Tuple[str, ...]] = [
    ("chateau", "ch", "샤또", "샤토"),
    ("domaine", "dom", "도멘"),
    ("clos", "끌로", "클로"),
    ("saint", "st", "ste", "생", "생트"),
    ("mont", "몽"),
    ("cote", "cotes", "꼬뜨", "코트"),
    ("premier", "1er", "프리미에"),
    ("grand", "grands", "그랑"),
    ("cru", "크뤼"),
    ("reserve", "riserva", "reserva", "리저브", "레제르바"),
    ("cuvee", "퀴베"),
    ("blanc", "blanche", "블랑", "bdb"),
    ("rouge", "루즈"),
    ("brut", "브륏"),
    ("bordeaux", "보르도"),
    ("bourgogne", "burgundy", "부르고뉴"),
    ("champagne", "샴페인"),
    ("margaux", "마고"),
    ("pauillac", "뽀이약"),
    ("julien", "줄리앙"),
    ("estephe", "에스테프", "테스테프"),
    ("pomerol", "포므롤", "뽀므롤"),
    ("emilion", "에밀리옹"),
    ("sauternes", "소테른", "소떼른"),
    ("chablis", "샤블리"),
    ("gevrey", "쥬브레", "제브레"),
    ("chambertin", "샹베르탱"),
    ("vosne", "본"),
    ("romanee", "로마네"),
    ("echezeaux", "에세죠", "에셰조"),
    ("meursault", "뫼르소"),
    ("puligny", "륄리니", "퓔리니"),
    ("chassagne", "샤샤뉴", "샤사뉴"),
    ("montrachet", "몽라쉐", "몽라셰"),
    ("corton", "꼬르똥", "코르통"),
    ("barolo", "바롤로"),
    ("barbaresco", "바르바레스코"),
    ("brunello", "브루넬로", "비디엠", "bdm"),
    ("montalcino", "몬탈치노"),
    ("chianti", "끼안티", "키안티", "끼클"),
    ("bolgheri", "볼게리"),
    ("toscana", "tuscany", "토스카나"),
    ("napa", "나파"),
    ("valley", "밸리"),
    ("cabernet", "까베르네", "카베르네", "까쇼", "cs"),
    ("sauvignon", "소비뇽", "쇼블"),
    ("pinot", "피노"),
    ("noir", "누아", "누아르"),
    ("chardonnay", "샤도네이", "샤르도네"),
    ("merlot", "메를로", "멀롯"),
    ("syrah", "shiraz", "시라", "쉬라즈"),
    ("riesling", "리슬링", "리즐링"),
    ("mosel", "모젤"),
    ("rioja", "리오하"),
    ("krug", "크룩"),
    ("latour", "라뚜르", "라투르"),
    ("lafite", "라피트"),
    ("mouton", "무통"),
    ("haut", "오"),
    ("brion", "브리옹", "오브리옹"),
    ("talbot", "탈보"),
    ("lynch", "린치"),
    ("bages", "바쥬", "바주"),
    ("opus", "오퍼스"),
    ("almaviva", "알마비바"),
    ("sassicaia", "사시까이아", "사시카이아"),
    ("tignanello", "티냐넬로"),
    ("tokaji", "토카이"),
    ("fontodi", "폰토디"),
    ("bouchard", "부샤르"),
    ("yquem", "디켐", "샤또디켐"),
    ("rieussec", "리외섹"),
    ("volnay", "볼네"),
    ("pouilly", "푸이", "뿌이"),
    ("fume", "퓌메"),
]

ALIAS_TO_CANONICAL: Dict[str, str] = {}
for _group in TOKEN_ALIAS_GROUPS:
    _canon = _group[0]
    for _alias in _group:
        ALIAS_TO_CANONICAL[_alias] = _canon


# ---------------------------------------------------------------------------
# Normalization, Encoding Recovery & Filtering
# ---------------------------------------------------------------------------


def fix_instagram_mojibake(text: str) -> str:
    """Meta/Instagram Export JSON 특유의 Latin-1 인코딩 UTF-8 깨짐을 안전하게 복구합니다."""
    if not isinstance(text, str) or not text:
        return ""
    try:
        decoded = text.encode("latin1").decode("utf-8")
        return decoded
    except (UnicodeEncodeError, UnicodeDecodeError):
        pass

    # 혼합 문자열(일부 정상 유니코드 + 일부 깨진 UTF-8 바이트) 복구
    out: List[str] = []
    buf = bytearray()
    for ch in text:
        cp = ord(ch)
        if cp <= 0xFF and (cp >= 0x80 or buf):
            buf.append(cp)
            continue
        if buf:
            try:
                out.append(bytes(buf).decode("utf-8"))
            except UnicodeDecodeError:
                out.append(bytes(buf).decode("latin1"))
            buf.clear()
        out.append(ch)
    if buf:
        try:
            out.append(bytes(buf).decode("utf-8"))
        except UnicodeDecodeError:
            out.append(bytes(buf).decode("latin1"))
    return "".join(out)


def _is_hangul_char(ch: str) -> bool:
    cp = ord(ch)
    return (0xAC00 <= cp <= 0xD7A3) or (0x1100 <= cp <= 0x11FF) or (0x3130 <= cp <= 0x318F)


def strip_non_hangul_accents(text: str) -> str:
    """한글 음절은 보존하고 라틴 악센트(é, ü, ô 등)만 제거."""
    out: List[str] = []
    for ch in unicodedata.normalize("NFC", text):
        if _is_hangul_char(ch):
            out.append(ch)
        else:
            for dc in unicodedata.normalize("NFD", ch):
                if unicodedata.category(dc) != "Mn":
                    out.append(dc)
    return unicodedata.normalize("NFC", "".join(out))


def tokenize_wine_text(text: str, expand_aliases: bool = True) -> List[str]:
    cleaned = strip_non_hangul_accents(text).lower()
    cleaned = re.sub(r"[^a-z0-9가-힣]+", " ", cleaned)
    raw_tokens = [tok for tok in cleaned.split() if tok and tok not in STOPWORDS]
    if not expand_aliases:
        return raw_tokens
    out: List[str] = []
    for tok in raw_tokens:
        if len(tok) == 1 and not tok.isdigit():
            continue
        out.append(ALIAS_TO_CANONICAL.get(tok, tok))
    return out


def is_valid_iso_date(date_str: str) -> bool:
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}", date_str):
        return False
    y, m, d = [int(p) for p in date_str.split("-")]
    try:
        dt.date(y, m, d)
        return True
    except ValueError:
        return False


def format_timestamp_kst(ts: Optional[int]) -> Optional[str]:
    if not ts:
        return None
    try:
        return dt.datetime.fromtimestamp(int(ts), tz=KST_TZ).strftime("%Y-%m-%d")
    except (OSError, OverflowError, ValueError):
        return None


def classify_instagram_post(caption: str, account: str = "") -> Tuple[str, str]:
    """
    인스타 포스트를 'wine' | 'theater' | 'other' 로 분류합니다.
    연극 후기 포맷(YYYYMMDD-N HH:MM, 극장/국립극단/연출 등)은 본문에 와인 비유가 있어도 안전 제외합니다.
    """
    txt = caption.strip()
    if not txt:
        return "other", "empty_caption"

    has_theater_schedule = bool(
        re.search(r"\b20\d{6}-\d+\s+\d{1,2}:\d{2}\b|\b20\d{6}\s+\d{1,2}:\d{2}-\d+\b", txt)
    )
    has_theater_kw = bool(
        re.search(
            r"연극|뮤지컬|국립극단|서울시극단|아트센터|소극장|극장|커튼콜|공연\s*기간|관극|젠더\s*프리|\b배우\b|\b연출\b|극공작소",
            txt,
        )
    )
    has_explicit_wine_tag = bool(
        re.search(r"#(?:와인|wine|와인스타그램|시음노트)\b|시음노트|테이스팅\s*노트", txt, re.I)
    )

    if (has_theater_schedule or has_theater_kw) and not has_explicit_wine_tag:
        return "theater", "theater_post"

    acct_low = account.lower()
    is_wine_acct = "wine" in acct_low

    # 와인 계정 내 비시음 소식(예: WSET 합격 소식 등) 제외 판단
    is_non_tasting_notice = bool(
        re.search(r"#wset\b|합격|결과\s*받는데|#lastpost", txt, re.I)
    ) and not re.search(
        r"19[7-9]\d|20[0-2]\d|\bNV\b|산도|탄닌|타닌|피니쉬|피니시|향|체리|레몬|브리오슈", txt, re.I
    )

    has_wine_kw = bool(
        re.search(
            r"와인|샴페인|부르고뉴|보르도|피노|샤르도네|까베르네|까쇼|리슬링|리즐링|네비올로|바롤로|브루넬로|끼안티|비디엠|토카이|샤블리|뫼르소|그랑\s*크뤼|"
            r"chateau|domaine|champagne|brut|cremant|grand\s*cru|1er\s*cru|pinot|chardonnay|cabernet|riesling|nebbiolo|tokaji|vi[nñ]a|bodega|"
            r"#와인|#wine|산도|탄닌|타닌|피니쉬|피니시|브리딩|비비노",
            txt,
            re.I,
        )
    )
    has_wine_title_line = bool(
        re.search(r"(?m)^[A-Za-z][A-Za-z0-9'&.,\-\s]{5,}\b(?:19[6-9]\d|20[0-2]\d|NV)\b", txt)
    )

    if is_wine_acct:
        if is_non_tasting_notice and not has_wine_title_line:
            return "other", "non_tasting_wine_acct"
        return "wine", "wine_account"

    if has_wine_kw or has_wine_title_line:
        if re.search(r"에세이|일기", txt) and not has_wine_title_line:
            return "other", "wine_essay"
        return "wine", "wine_keyword"

    return "other", "non_wine"


# ---------------------------------------------------------------------------
# Caption Parser (Header, Price Memos, Multi-Bottle Split, Rating Draft)
# ---------------------------------------------------------------------------


def extract_post_header_meta(caption: str, posted_date: Optional[str]) -> Dict[str, Any]:
    """첫 줄 날짜(YYYYMMDD), 동반자(w/ ...), 장소(@...) 및 본문 시작 인덱스를 추출합니다."""
    lines = caption.splitlines()
    event_date: Optional[str] = None
    companions_parts: List[str] = []
    occasion_parts: List[str] = []

    consumed_header_indices: set[int] = set()
    scan_limit = min(len(lines), 8)
    for idx in range(scan_limit):
        s = lines[idx].strip()
        if not s:
            if idx < 4:
                consumed_header_indices.add(idx)
            continue

        # 1) YYYYMMDD / YYYY.MM.DD / YYYY-MM-DD 날짜
        m_dt = re.match(r"^(20\d{2})[.\-]?(\d{2})[.\-]?(\d{2})(?:\s|$)", s)
        if m_dt and not event_date:
            cand = f"{m_dt.group(1)}-{m_dt.group(2)}-{m_dt.group(3)}"
            if is_valid_iso_date(cand):
                event_date = cand
                rest = s[m_dt.end() :].strip()
                consumed_header_indices.add(idx)
                if rest:
                    # 같은 줄 뒷부분에 동반자/장소가 있을 경우 재파싱
                    s = rest
                else:
                    continue

        # 2) /w 또는 w/ 동반자 라인
        m_comp = re.match(r"^(?:/\s*w|w\s*/)\s*(.+)$", s, re.I)
        if m_comp:
            comp = m_comp.group(1).strip().rstrip("-").strip()
            if comp:
                companions_parts.append(comp)
            consumed_header_indices.add(idx)
            continue

        # 3) @장소 멘션 라인
        if s.startswith("@"):
            venue = s.lstrip("@").strip()
            if venue:
                occasion_parts.append(venue)
            consumed_header_indices.add(idx)
            continue

        # 4) 장소명이 한글 단독 짧은 줄로 날짜/동반자 바로 아래 오는 경우 (예: "투어클락 수원")
        if (
            idx in (1, 2, 3)
            and companions_parts
            and not occasion_parts
            and len(s) <= 24
            and not re.search(r"[0-9]{4}|\bNV\b|[.!?]", s)
            and not re.search(r"[A-Za-z]{4,}", s)
            and not re.search(r"맛|향|산도|탄닌|와인|블라인드", s)
        ):
            occasion_parts.append(s)
            consumed_header_indices.add(idx)
            continue

        # 영문 와인명/번호가 시작되면 헤더 스캔 종료
        if re.search(r"^[+*\-\d]|\b(?:19[6-9]\d|20[0-2]\d|NV)\b", s) or len(s) > 35:
            break

    # 본문 전체에서 @장소 보완 추출 (와인명 + @장소 형태 대응)
    if not occasion_parts:
        inline_at = re.findall(r"@([A-Za-z0-9가-힣._-]+)", caption)
        for tag in inline_at[:2]:
            if tag not in occasion_parts:
                occasion_parts.append(tag)

    return {
        "eventDate": event_date or posted_date,
        "eventDateSource": "caption" if event_date else "posted_timestamp",
        "companions": ", ".join(companions_parts),
        "occasion": ", ".join(occasion_parts),
        "consumedHeaderIndices": consumed_header_indices,
    }


def is_price_memo_line(line: str) -> bool:
    """평점이 아닌 구매처/가격 메모 줄(B 12후반, 면세 7.7, GS 2.5 등) 여부를 판별합니다."""
    s = line.strip()
    if not s or len(s) > 65:
        return False
    if re.search(r"점수|평점|별점|비비노|vivino", s, re.I):
        return False
    # 명시적 가격/구매처 단서
    if re.match(
        r"^(?:[A-Za-z가-힣]{1,5}\s+\d+(?:\.\d+)?(?:\s*(?:초반|중반|후반|초중반|중후반|정도|만원대?|만)?).*)$",
        s,
    ):
        # 단, "1. ..." 번호나 "2019 ..." 빈티지 시작 줄 제외
        if not re.match(r"^(?:\d+[.)]|19\d\d|20\d\d)\b", s):
            return True
    if re.search(
        r"(?:면세점?|라빈|아짓|업장\s*주문|소매가|와인창고|데일리샷|직구|이마트|롯데|신세계|현대|와인앤모어)\s*.*\d",
        s,
        re.I,
    ) or re.search(r"\d+(?:\.\d+)?\s*(?:만\s*원대?|만원\s*정도|초반|중반|후반|초중반|중후반)\b", s):
        if len(s) <= 45 and not re.search(r"향|산도|탄닌|타닌|피니쉬|피니시|마셨|좋다|아쉽", s):
            return True
    return False


def is_hashtag_only_line(line: str) -> bool:
    s = line.strip()
    if not s:
        return False
    tokens = s.split()
    return all(tok.startswith("#") for tok in tokens)


def _extract_wine_title_and_vintage(line: str) -> Optional[Tuple[str, str]]:
    """와인 제목 줄에서 (wineName, vintage) 추출. 아니면 None 반환."""
    s = line.strip()
    if not s or len(s) > 130:
        return None
    if s.startswith("#") or is_price_memo_line(s):
        return None
    # 앞쪽 번호 / '+' / '@' 멘션 정리
    cleaned = re.sub(r"^(?:\d+[.)]\s*|[①-⑩]\s*|\+\s*)", "", s).strip()
    cleaned = re.sub(r"\s*@[A-Za-z0-9가-힣._-]+", "", cleaned).strip()
    # 블라인드 결과 패턴: 결과: “Unanime Malbec 2021”
    m_res = re.match(r"^결과\s*[:：]\s*[\"“']?(.+?)[\"”']?\s*$", cleaned)
    if m_res:
        cleaned = m_res.group(1).strip()

    # 반드시 빈티지(YYYY|NV)를 포함하거나, 명확한 영문 와인명(단어 2개 이상 + 와인키워드/대문자 시작)이어야 헤더 인정
    m_v = re.search(r"\b(19[5-9]\d|20[0-2]\d|NV)\b\s*$", cleaned)
    if m_v:
        vintage = m_v.group(1)
        name_part = cleaned[: m_v.start()].strip(" -–:,")
        # 문장형 서술 줄 제외 ("... 마셨다 2022" 같은 오탐 방지)
        if (
            len(name_part) >= 4
            and not re.search(r"[.!?]|했다|한다|이다|었다|였다|같은|느낌|지만|는데|해서|정도|때문", name_part)
            and re.search(r"[A-Za-z가-힣]{3,}", name_part)
        ):
            return name_part, vintage

    # 빈티지가 중간에 있는 경우 (예: Fontodi 2017 등 제외하고 이름 끝 빈티지 변형)
    m_mid = re.match(r"^([A-Za-z][A-Za-z0-9'&.,\-\s]{4,}?)\s+(19[5-9]\d|20[0-2]\d|NV)\b(?:\s*\([^)]+\))?$", cleaned)
    if m_mid:
        name_part = m_mid.group(1).strip()
        if not re.search(r"했다|한다|이다|었다|였다|느낌", name_part):
            return name_part, m_mid.group(2)

    return None


def estimate_offline_rating(note: str) -> Tuple[Optional[float], str]:
    """
    한국어 시음 후기 본문의 평가 표현을 바탕으로 5.0점(0.5단위) 1차 추천 별점 초안을 산출합니다.
    객관적 향/산도 묘사만 있거나 노트가 비어 있으면 None을 반환합니다.
    """
    txt = note.strip()
    if not txt or re.search(r"리뷰가?\s*많으니\s*생략|기억이\s*안|기억나지\s*않", txt):
        return None, "평가 생략/기억 부족"

    # 1) 명시적 비비노/점수 숫자는 참고용(가격 제외)
    m_exp = re.search(r"(?:내\s*점수|개인\s*점수|평점|별점)\s*[:：]?\s*([1-5](?:\.[05])?)", txt)
    if m_exp:
        val = round(float(m_exp.group(1)) * 2) / 2.0
        return max(0.5, min(5.0, val)), "본문 명시 점수 추출"

    strong_pos = [
        "인생 와인", "최고다", "최고였", "훌륭했다", "훌륭하다", "엄청난", "압도적", "완벽", "감동",
        "재구매", "추가주문", "바로 추가", "가장 좋았다", "제일 좋", "매우 좋", "정말 좋", "진짜 맛있", "미쳤",
    ]
    mid_pos = [
        "좋은 와인", "밸런스가 좋", "굿밸런스", "괜찮은 와인", "마시기 괜찮", "맛있다", "맛있었", "맛있게",
        "만족스럽", "인상적", "좋았다", "좋다", "가성비 좋", "가성비는 좋", "매력적", "추천", "좋아하는 와인",
    ]
    mild_neg = [
        "아쉽", "아쉬웠", "복합미는 다소 부족", "복합적인 느낌은.*부족", "단순한 느낌", "튀는",
        "살짝 아쉬", "애매한", "별로 없", "사서 마시진 않을", "다시 구매하진", "내취향은 아님", "내 취향은 아님",
        "호불호", "제대로.*확인하지 못", "다 피우지 못",
    ]
    strong_neg = [
        "별로다", "엉망이다", "실망", "낙제점", "산화된", "시큼한", "좋은 점수를 받긴 어렵", "못먹",
    ]

    score = 3.5
    hits: List[str] = []
    pos_hit = 0
    neg_hit = 0

    for pat in strong_pos:
        if re.search(pat, txt):
            score += 0.5
            pos_hit += 2
            hits.append(f"+{pat}")
    for pat in mid_pos:
        if re.search(pat, txt):
            score += 0.25
            pos_hit += 1
            hits.append(f"+{pat}")
    for pat in mild_neg:
        if re.search(pat, txt):
            score -= 0.35
            neg_hit += 1
            hits.append(f"-{pat}")
    for pat in strong_neg:
        if re.search(pat, txt):
            score -= 0.75
            neg_hit += 2
            hits.append(f"--{pat}")

    if pos_hit == 0 and neg_hit == 0:
        return None, "평가 표현 없음(객관 묘사 중심)"

    snapped = round(max(1.5, min(5.0, score)) * 2) / 2.0
    reason = "오프라인 키워드: " + ", ".join(hits[:4])
    return snapped, reason


def parse_wine_entries_from_post(
    post: Dict[str, Any],
) -> Tuple[List[Dict[str, Any]], bool]:
    """
    인스타 와인 게시물 1건을 와인별 시음 항목(단병 1건 or 다병 N건)으로 분할합니다.
    다병 모임 글·복잡한 번호 매김 글은 needs_ai=True를 함께 반환합니다.
    """
    caption = str(post.get("caption") or "")
    header = extract_post_header_meta(caption, post.get("postedDate"))
    lines = caption.splitlines()
    consumed_hdr = header["consumedHeaderIndices"]

    # 1) 헤더 스캔 이후 본문 정리
    body_lines: List[str] = []
    for idx, ln in enumerate(lines):
        if idx in consumed_hdr:
            continue
        if is_hashtag_only_line(ln):
            continue
        body_lines.append(ln)

    # 2) 모든 와인 헤더 후보 탐색
    header_positions: List[Tuple[int, str, str, bool]] = []  # (line_idx, wineName, vintage, is_numbered)
    for idx, ln in enumerate(body_lines):
        parsed = _extract_wine_title_and_vintage(ln)
        if parsed:
            is_num = bool(re.match(r"^\s*(?:\d+[.)]|[①-⑩])\s+", ln))
            header_positions.append((idx, parsed[0], parsed[1], is_num))

    # 번호가 분리된 형태 체크 (예: 헤더 1., 2. 선언 후 뒤에서 1. 노트 / 2. 노트 나열)
    numbered_headers = [hp for hp in header_positions if hp[3]]
    separated_numbered_notes = False
    if len(numbered_headers) >= 2:
        # 첫 번째와 두 번째 번호 헤더 사이 본문 줄이 거의 없고 뒤쪽에 `1.` 로 다시 시작하면 분리형
        between = [
            l.strip()
            for l in body_lines[numbered_headers[0][0] + 1 : numbered_headers[1][0]]
            if l.strip() and not is_price_memo_line(l) and not l.strip().startswith("+")
        ]
        later_notes = any(
            re.match(r"^\s*1\.\s+\S", body_lines[k])
            for k in range(numbered_headers[-1][0] + 1, len(body_lines))
        )
        if len(between) == 0 and later_notes:
            separated_numbered_notes = True

    entries: List[Dict[str, Any]] = []
    needs_ai = False

    def _clean_note_lines(raw_lines: List[str]) -> Tuple[str, str]:
        prices: List[str] = []
        notes: List[str] = []
        for rl in raw_lines:
            s = rl.strip()
            if not s or is_hashtag_only_line(s):
                continue
            if is_price_memo_line(s):
                prices.append(s)
                continue
            # 문장 중간 인라인 #해시태그만 있는 끝부분 정리
            s = re.sub(r"(?:\s+#[A-Za-z0-9가-힣_]+)+\s*$", "", s).strip()
            if s:
                notes.append(s)
        return "\n".join(notes).strip(), " / ".join(prices)

    if len(header_positions) == 0:
        note_text, price_memo = _clean_note_lines(body_lines)
        rating, reason = estimate_offline_rating(note_text)
        entries.append(
            {
                "entryIndex": 1,
                "wineName": "",
                "vintage": "",
                "eventDate": header["eventDate"],
                "companions": header["companions"],
                "occasion": header["occasion"],
                "priceMemo": price_memo,
                "tastingNote": note_text,
                "rating": rating,
                "ratingReason": reason,
            }
        )
        needs_ai = True
        return entries, needs_ai

    if len(header_positions) == 1:
        h_idx, w_name, vintage, _ = header_positions[0]
        # 헤더 앞/뒤 텍스트 모두 합쳐 노트로 사용
        pre_lines = [l for l in body_lines[:h_idx] if l.strip()]
        post_lines = body_lines[h_idx + 1 :]
        note_text, price_memo = _clean_note_lines(pre_lines + post_lines)
        rating, reason = estimate_offline_rating(note_text)
        entries.append(
            {
                "entryIndex": 1,
                "wineName": w_name,
                "vintage": vintage,
                "eventDate": header["eventDate"],
                "companions": header["companions"],
                "occasion": header["occasion"],
                "priceMemo": price_memo,
                "tastingNote": note_text,
                "rating": rating,
                "ratingReason": reason,
            }
        )
        return entries, False

    # 다병(2병 이상) 분할
    needs_ai = True
    if separated_numbered_notes:
        # 번호 목록 헤더와 뒤쪽 번호 노트를 매핑 시도 + AI 검수 권장 플래그 유지
        # 뒤쪽 번호별 텍스트 수집
        notes_by_num: Dict[int, List[str]] = {}
        cur_num: Optional[int] = None
        scan_start = header_positions[0][0]
        for idx in range(scan_start, len(body_lines)):
            if any(hp[0] == idx for hp in header_positions):
                continue
            s = body_lines[idx].strip()
            if not s or is_price_memo_line(s):
                continue
            m_n = re.match(r"^(\d+)[.)]\s+(.+)$", s)
            if m_n and not _extract_wine_title_and_vintage(s):
                cur_num = int(m_n.group(1))
                notes_by_num.setdefault(cur_num, []).append(m_n.group(2).strip())
                continue
            if re.match(r"^[A-Za-z가-힣]{1,4}\s*$", s):
                # 동반자 이니셜('H', 'S') 구분자
                cur_num = None
                notes_by_num.setdefault(-1, []).append(f"[{s}]")
                continue
            if cur_num is not None:
                notes_by_num.setdefault(cur_num, []).append(s)

        for seq, (h_idx, w_name, vintage, _) in enumerate(header_positions, start=1):
            m_hn = re.match(r"^\s*(\d+)[.)]", body_lines[h_idx])
            num_key = int(m_hn.group(1)) if m_hn else seq
            next_idx = header_positions[seq][0] if seq < len(header_positions) else len(body_lines)
            hdr_sublines = body_lines[h_idx + 1 : min(next_idx, h_idx + 4)]
            raw_block = list(notes_by_num.get(num_key, []))
            note_text, _ = _clean_note_lines(raw_block)
            _, price_memo = _clean_note_lines(hdr_sublines)
            rating, reason = estimate_offline_rating(note_text)
            entries.append(
                {
                    "entryIndex": seq,
                    "wineName": w_name,
                    "vintage": vintage,
                    "eventDate": header["eventDate"],
                    "companions": header["companions"],
                    "occasion": header["occasion"],
                    "priceMemo": price_memo,
                    "tastingNote": note_text,
                    "rating": rating,
                    "ratingReason": reason,
                }
            )
        return entries, True

    for seq, (h_idx, w_name, vintage, _) in enumerate(header_positions, start=1):
        end_idx = header_positions[seq][0] if seq < len(header_positions) else len(body_lines)
        block = body_lines[h_idx + 1 : end_idx]
        note_text, price_memo = _clean_note_lines(block)
        rating, reason = estimate_offline_rating(note_text)
        entries.append(
            {
                "entryIndex": seq,
                "wineName": w_name,
                "vintage": vintage,
                "eventDate": header["eventDate"],
                "companions": header["companions"],
                "occasion": header["occasion"],
                "priceMemo": price_memo,
                "tastingNote": note_text,
                "rating": rating,
                "ratingReason": reason,
            }
        )
    return entries, needs_ai


# ---------------------------------------------------------------------------
# Instagram Export Loader
# ---------------------------------------------------------------------------


def discover_instagram_accounts(insta_dirs: Sequence[Path]) -> List[Dict[str, Any]]:
    """
    인스타 Export 폴더(단일 계정 또는 여러 계정을 담은 상위 폴더)를 자동 탐색해
    posts_1.json / archived_posts.json 포스트를 로드합니다.
    """
    activity_roots: List[Tuple[Path, Path]] = []  # (account_root, media_json_dir)
    seen_roots: set[Path] = set()

    for raw_dir in insta_dirs:
        base = raw_dir.expanduser().resolve()
        if not base.exists():
            raise FileNotFoundError(f"인스타 폴더를 찾을 수 없습니다: {base}")
        direct = base / "your_instagram_activity" / "media"
        if direct.is_dir():
            if base not in seen_roots:
                seen_roots.add(base)
                activity_roots.append((base, direct))
        else:
            for sub in sorted(base.iterdir()):
                if not sub.is_dir():
                    continue
                cand = sub / "your_instagram_activity" / "media"
                if cand.is_dir() and sub not in seen_roots:
                    seen_roots.add(sub)
                    activity_roots.append((sub, cand))

    if not activity_roots:
        raise FileNotFoundError(
            "your_instagram_activity/media/ 폴더를 찾지 못했습니다."
        )

    posts: List[Dict[str, Any]] = []
    seen_dedup: set[Tuple[str, int, str]] = set()

    for acct_root, media_dir in activity_roots:
        acct_name = acct_root.name
        m_acct = re.match(r"^instagram-(.+?)-\d{4}-\d{2}-\d{2}", acct_name)
        short_acct = m_acct.group(1) if m_acct else acct_name

        sources: List[Tuple[str, List[Dict[str, Any]]]] = []
        p1 = media_dir / "posts_1.json"
        if p1.exists():
            parsed = json.loads(p1.read_text(encoding="utf-8"))
            if isinstance(parsed, list):
                sources.append(("posts_1.json", parsed))
        arch = media_dir / "archived_posts.json"
        if arch.exists():
            parsed_arch = json.loads(arch.read_text(encoding="utf-8"))
            if isinstance(parsed_arch, dict) and isinstance(parsed_arch.get("ig_archived_post_media"), list):
                sources.append(("archived_posts.json", parsed_arch["ig_archived_post_media"]))
            elif isinstance(parsed_arch, list):
                sources.append(("archived_posts.json", parsed_arch))

        for src_name, items in sources:
            for idx, raw_item in enumerate(items):
                if not isinstance(raw_item, dict):
                    continue
                media_list = raw_item.get("media") or []
                raw_title = str(raw_item.get("title") or "")
                ts = raw_item.get("creation_timestamp")
                if not raw_title and media_list and isinstance(media_list[0], dict):
                    raw_title = str(media_list[0].get("title") or "")
                if not ts and media_list and isinstance(media_list[0], dict):
                    ts = media_list[0].get("creation_timestamp")

                caption = fix_instagram_mojibake(raw_title)
                first_uri = ""
                media_paths: List[str] = []
                for m in media_list:
                    if not isinstance(m, dict):
                        continue
                    uri = str(m.get("uri") or "").strip()
                    if not uri:
                        continue
                    if not first_uri:
                        first_uri = uri
                    resolved_media = (acct_root / uri).resolve()
                    if resolved_media.exists() and resolved_media.suffix.lower() in SUPPORTED_IMG_EXTS:
                        media_paths.append(str(resolved_media))

                dedup_sig = (short_acct, int(ts or 0), first_uri or caption[:40])
                if dedup_sig in seen_dedup:
                    continue
                seen_dedup.add(dedup_sig)

                posted_date = format_timestamp_kst(ts)
                digest = hashlib.sha1(
                    f"{short_acct}|{src_name}|{idx}|{ts}|{first_uri}".encode("utf-8")
                ).hexdigest()[:10]
                post_key = f"{short_acct}_{posted_date or 'nodate'}_{digest}"
                cat, cat_reason = classify_instagram_post(caption, account=short_acct)
                posts.append(
                    {
                        "postKey": post_key,
                        "account": short_acct,
                        "sourceFile": src_name,
                        "creationTimestamp": int(ts or 0),
                        "postedDate": posted_date,
                        "caption": caption,
                        "mediaPaths": media_paths,
                        "category": cat,
                        "categoryReason": cat_reason,
                    }
                )

    posts.sort(key=lambda p: (-(p.get("creationTimestamp") or 0), p["postKey"]))
    return posts


# ---------------------------------------------------------------------------
# wine_db.json CONSUMED Index & Matcher
# ---------------------------------------------------------------------------


def build_consumed_tasting_index(db: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    wine_db.json에서 bottle.status == 'CONSUMED' && tasting.type == 'CONSUMED' 레코드만 인덱싱합니다.
    (보유 IN_STOCK 및 선물 GIFTED 제외)
    """
    wines_by_id = {str(w.get("id")): w for w in db.get("wines", []) if w.get("id")}
    bottles_by_id = {str(b.get("id")): b for b in db.get("bottles", []) if b.get("id")}
    records: List[Dict[str, Any]] = []

    for t in db.get("tastings", []):
        if t.get("type") != "CONSUMED":
            continue
        bid = str(t.get("bottleId") or "")
        bottle = bottles_by_id.get(bid)
        if not bottle or bottle.get("status") != "CONSUMED":
            continue
        wine = wines_by_id.get(str(bottle.get("wineId") or ""))
        if not wine:
            continue

        name = str(wine.get("name") or "")
        producer = str(wine.get("producer") or "")
        origin = " ".join(
            [str(wine.get(k) or "") for k in ("country", "region", "subRegion")]
        )
        t_tokens = set(tokenize_wine_text(f"{name} {producer}"))
        m_tokens = set(tokenize_wine_text(f"{name} {producer} {origin}"))
        canon_str = " ".join(tokenize_wine_text(f"{name} {producer}"))

        records.append(
            {
                "tastingId": str(t.get("id")),
                "bottleId": bid,
                "wineId": str(wine.get("id")),
                "wineName": name,
                "producer": producer,
                "color": str(wine.get("color") or "R"),
                "vintage": str(wine.get("vintage") or "NV"),
                "eventDate": t.get("eventDate"),
                "occasion": str(t.get("occasion") or ""),
                "memo": str(t.get("memo") or ""),
                "existingRating": t.get("rating"),
                "existingTastingNote": str(t.get("tastingNote") or ""),
                "existingCompanions": str(t.get("companions") or ""),
                "_tokens": t_tokens,
                "_metaTokens": m_tokens,
                "_canonStr": canon_str,
            }
        )

    records.sort(key=lambda r: ((r.get("eventDate") or "0000-00-00"), r["wineName"]), reverse=True)
    return records

def build_history_tasting_index(db: Dict[str, Any]) -> List[Dict[str, Any]]:
    """소비(CONSUMED) 및 선물(GIFTED) 전체 이력 인덱스를 생성합니다(IN_STOCK 제외)."""
    wines_by_id = {str(w.get("id")): w for w in db.get("wines", []) if w.get("id")}
    bottles_by_id = {str(b.get("id")): b for b in db.get("bottles", []) if b.get("id")}
    records: List[Dict[str, Any]] = []

    for t in db.get("tastings", []):
        bid = str(t.get("bottleId") or "")
        bottle = bottles_by_id.get(bid)
        if not bottle or bottle.get("status") == "IN_STOCK":
            continue
        wine = wines_by_id.get(str(bottle.get("wineId") or ""))
        if not wine:
            continue

        t_type = str(t.get("type") or bottle.get("status") or "CONSUMED")
        records.append(
            {
                "tastingId": str(t.get("id")),
                "bottleId": bid,
                "wineId": str(wine.get("id")),
                "wineName": str(wine.get("name") or ""),
                "producer": str(wine.get("producer") or ""),
                "color": str(wine.get("color") or "R"),
                "vintage": str(wine.get("vintage") or "NV"),
                "type": t_type,
                "eventDate": t.get("eventDate"),
                "occasion": str(t.get("occasion") or ""),
                "memo": str(t.get("memo") or ""),
                "existingRating": t.get("rating"),
                "existingTastingNote": str(t.get("tastingNote") or ""),
            }
        )

    records.sort(key=lambda r: ((r.get("eventDate") or "0000-00-00"), r["wineName"]), reverse=True)
    return records


def _entry_matches_strict_vintage(db_vintage: str, entry: Dict[str, Any], post_caption: str = "") -> bool:
    """엄격한 동일 빈티지 일치 판별 (다른 빈티지는 후보에서 제외)."""
    db_v = str(db_vintage or "NV").strip().upper()
    e_v = str(entry.get("vintage") or "").strip().upper()
    if re.fullmatch(r"(?:19|20)\d{2}", db_v):
        if e_v:
            return e_v == db_v
        text = f"{entry.get('wineName') or ''} {entry.get('tastingNote') or ''}"
        return bool(re.search(rf"(?<!\d){re.escape(db_v)}(?!\d)", text))
    return e_v in ("", "NV")


def _pretokenize_insta_entries(posts: Sequence[Dict[str, Any]]) -> List[Dict[str, Any]]:
    pre: List[Dict[str, Any]] = []
    for post in posts:
        if post.get("category") != "wine":
            continue
        cap = post.get("caption") or ""
        media_cnt = len(post.get("mediaPaths") or [])
        for entry in post.get("entries", []):
            if entry.get("decision") == "excluded":
                continue
            query = str(entry.get("wineName") or cap[:220]).strip()
            q_tokens = tokenize_wine_text(query)
            if not q_tokens:
                continue
            q_set = set(q_tokens)
            q_distinct = {tok for tok in q_set if tok not in GENERIC_WINE_TERMS and not tok.isdigit()}
            pre.append(
                {
                    "post": post,
                    "entry": entry,
                    "query": query,
                    "q_tokens": q_tokens,
                    "q_set": q_set,
                    "q_str": " ".join(q_tokens),
                    "q_distinct": q_distinct,
                    "mediaCount": media_cnt,
                }
            )
    return pre


def match_instagram_candidates_for_wine(
    wine_rec: Dict[str, Any],
    posts: Sequence[Dict[str, Any]],
    top_k: int = 5,
    _pretokenized: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """와인 리스트 기준(엄격 동일 빈티지)으로 매칭되는 인스타 후기 후보를 점수순으로 반환합니다."""
    name = str(wine_rec.get("wineName") or "")
    producer = str(wine_rec.get("producer") or "")
    origin = " ".join(
        [str(wine_rec.get(k) or "") for k in ("country", "region", "subRegion")]
    )
    t_tokens = set(tokenize_wine_text(f"{name} {producer}"))
    if not t_tokens:
        return []
    m_tokens = set(tokenize_wine_text(f"{name} {producer} {origin}"))
    canon_str = " ".join(tokenize_wine_text(f"{name} {producer}"))
    t_distinct = {tok for tok in t_tokens if tok not in GENERIC_WINE_TERMS and not tok.isdigit()}
    db_vintage = str(wine_rec.get("vintage") or "NV")

    history_dates: List[Optional[str]] = [
        t.get("eventDate")
        for t in (wine_rec.get("consumedTastings", []) + wine_rec.get("giftedTastings", []))
        if t.get("eventDate")
    ]
    if not history_dates:
        history_dates = [None]

    pool = _pretokenized if _pretokenized is not None else _pretokenize_insta_entries(posts)
    best_by_entry: Dict[str, Tuple[float, Dict[str, Any]]] = {}

    for item in pool:
        post = item["post"]
        entry = item["entry"]
        if not _entry_matches_strict_vintage(db_vintage, entry, post.get("caption") or ""):
            continue

        q_distinct = item["q_distinct"]
        has_distinct = bool(q_distinct & t_distinct)
        if not has_distinct and t_distinct:
            for qt in q_distinct:
                if len(qt) < 4:
                    continue
                for tt in t_distinct:
                    if len(tt) >= 4 and SequenceMatcher(None, qt, tt).ratio() >= 0.80:
                        has_distinct = True
                        break
                if has_distinct:
                    break
        if t_distinct and not has_distinct:
            continue

        q_set = item["q_set"]
        q_str = item["q_str"]
        inter_name = q_set & t_tokens
        inter_meta = q_set & m_tokens
        union_name = q_set | t_tokens
        recall = len(inter_name) / max(1, len(t_tokens))
        precision_like = len(inter_meta) / max(1, len(q_set))
        jaccard = len(inter_name) / max(1, len(union_name))
        seq_full = SequenceMatcher(None, q_str, canon_str).ratio()
        shared_sorted = " ".join(sorted(inter_name))
        seq_shared = SequenceMatcher(None, shared_sorted, canon_str).ratio() if shared_sorted else 0.0
        text_ratio = max(
            0.55 * recall + 0.25 * precision_like + 0.20 * jaccard,
            0.65 * seq_shared + 0.35 * seq_full,
            0.50 * recall + 0.50 * seq_full,
        )
        base_score = 70.0 * min(1.0, text_ratio)

        ev_v = str(entry.get("vintage") or "").strip().upper()
        if ev_v and db_vintage:
            if ev_v == str(db_vintage).strip().upper():
                base_score += 15.0

        best_sc = base_score
        e_date = entry.get("eventDate")
        if e_date:
            best_bonus = 0.0
            for hd in history_dates:
                diff = _days_between(e_date, hd)
                if diff is None:
                    continue
                if diff == 0:
                    best_bonus = max(best_bonus, 25.0)
                elif diff <= 3:
                    best_bonus = max(best_bonus, 20.0)
                elif diff <= 14:
                    best_bonus = max(best_bonus, 12.0)
                elif diff <= 35:
                    best_bonus = max(best_bonus, 5.0)
            best_sc += best_bonus

        sc = round(max(0.0, min(100.0, best_sc)), 2)
        if sc < 42.0:
            continue

        eid = str(entry.get("entryId") or f"{post.get('postKey')}__e{entry.get('entryIndex', 1)}")
        prev = best_by_entry.get(eid)
        if prev is None or sc > prev[0]:
            best_by_entry[eid] = (
                sc,
                {
                    "postKey": post["postKey"],
                    "entryId": eid,
                    "account": post.get("account") or "",
                    "postedDate": post.get("postedDate"),
                    "eventDate": e_date,
                    "wineName": entry.get("wineName") or "",
                    "vintage": entry.get("vintage") or "",
                    "rating": entry.get("rating"),
                    "tastingNote": entry.get("tastingNote") or "",
                    "companions": entry.get("companions") or "",
                    "occasion": entry.get("occasion") or "",
                    "score": sc,
                    "mediaCount": item["mediaCount"],
                },
            )

    ranked = sorted(
        best_by_entry.values(),
        key=lambda x: (-x[0], str(x[1].get("postedDate") or "")),
    )
    return [item for _, item in ranked[:top_k]]


def _load_ai_match_postkey_map(work_dir: Optional[Path]) -> Dict[str, str]:
    """work_dir 내 AI 응답 JSON(matches[])에서 tastingId -> postKey 매핑을 복원합니다."""
    mapping: Dict[str, str] = {}
    if not work_dir or not work_dir.exists():
        return mapping
    for jf in sorted(work_dir.glob("*.json")):
        if jf.name == "session.json" or jf.name.endswith(".part"):
            continue
        try:
            data = json.loads(jf.read_text(encoding="utf-8"))
        except Exception:
            continue
        matches = data.get("matches") if isinstance(data, dict) else None
        if not isinstance(matches, list):
            continue
        for m in matches:
            if not isinstance(m, dict):
                continue
            tid = str(m.get("tastingId") or m.get("matchedTastingId") or "").strip()
            pk = str(m.get("postKey") or "").strip()
            if tid and pk and tid not in mapping:
                mapping[tid] = pk
    return mapping


def build_wine_list_index(
    orig_db: Dict[str, Any],
    session: Dict[str, Any],
    work_dir: Optional[Path] = None,
    wine_id_filter: Optional[str] = None,
    _ai_tid_to_post: Optional[Dict[str, str]] = None,
    _pretokenized: Optional[List[Dict[str, Any]]] = None,
) -> List[Dict[str, Any]]:
    """wine_db.json의 WineMaster를 중심으로 보유/소비/선물 요약, 기존 후기, 인스타 후보를 결합합니다."""
    bottles_by_wine: Dict[str, List[Dict[str, Any]]] = {}
    for b in orig_db.get("bottles", []):
        wid = str(b.get("wineId") or "")
        if wid:
            bottles_by_wine.setdefault(wid, []).append(b)

    tasting_by_bottle: Dict[str, Dict[str, Any]] = {
        str(t.get("bottleId")): t for t in orig_db.get("tastings", []) if t.get("bottleId")
    }
    ai_map = _ai_tid_to_post if _ai_tid_to_post is not None else _load_ai_match_postkey_map(work_dir)
    session_tid_to_post: Dict[str, Tuple[str, str]] = {}
    session_approved_by_tid: Dict[str, Tuple[str, Dict[str, Any]]] = {}
    for p in session.get("posts", []):
        for e in p.get("entries", []):
            if e.get("decision") == "approved" and e.get("selectedTastingId"):
                tid_key = str(e["selectedTastingId"])
                pkey_str = str(p["postKey"])
                session_tid_to_post[tid_key] = (pkey_str, str(e["entryId"]))
                session_approved_by_tid[tid_key] = (pkey_str, e)

    wine_reviews = session.get("wineReviews") or {}
    posts = session.get("posts") or []
    pre = _pretokenized if _pretokenized is not None else _pretokenize_insta_entries(posts)

    out: List[Dict[str, Any]] = []
    for w in orig_db.get("wines", []):
        wid = str(w.get("id") or "")
        if not wid or (wine_id_filter and wid != wine_id_filter):
            continue
        wbottles = bottles_by_wine.get(wid, [])
        in_stock_cnt = 0
        consumed_list: List[Dict[str, Any]] = []
        gifted_list: List[Dict[str, Any]] = []

        for b in wbottles:
            st = b.get("status")
            if st == "IN_STOCK":
                in_stock_cnt += 1
            t = tasting_by_bottle.get(str(b.get("id") or ""))
            if not t:
                continue
            t_type = str(t.get("type") or st or "CONSUMED")
            t_summary = {
                "tastingId": str(t.get("id")),
                "type": t_type,
                "eventDate": t.get("eventDate"),
                "memo": str(t.get("memo") or ""),
                "rating": t.get("rating"),
                "tastingNote": str(t.get("tastingNote") or ""),
                "companions": str(t.get("companions") or ""),
                "occasion": str(t.get("occasion") or ""),
            }
            if t_type == "GIFTED":
                gifted_list.append(t_summary)
            elif t_type == "CONSUMED":
                consumed_list.append(t_summary)

        consumed_list.sort(key=lambda x: str(x.get("eventDate") or ""), reverse=True)
        gifted_list.sort(key=lambda x: str(x.get("eventDate") or ""), reverse=True)
        all_history = consumed_list + gifted_list

        reviewed_hist = [t for t in all_history if t["tastingNote"].strip()]
        existing_review: Optional[Dict[str, Any]] = None
        if reviewed_hist:
            best_t = sorted(
                reviewed_hist,
                key=lambda x: (
                    0 if x["rating"] is not None else 1,
                    -len(x["tastingNote"]),
                    str(x.get("eventDate") or ""),
                ),
            )[0]
            best_tid = best_t["tastingId"]
            sess_pair = session_tid_to_post.get(best_tid)
            existing_review = {
                "tastingId": best_tid,
                "type": best_t["type"],
                "eventDate": best_t.get("eventDate"),
                "rating": best_t.get("rating"),
                "tastingNote": best_t["tastingNote"],
                "companions": best_t["companions"],
                "occasion": best_t["occasion"],
                "matchedPostKey": ai_map.get(best_tid) or (sess_pair[0] if sess_pair else None),
                "matchedEntryId": sess_pair[1] if sess_pair else None,
            }

        session_approved_review: Optional[Dict[str, Any]] = None
        if not isinstance(wine_reviews.get(wid), dict) and existing_review is None:
            approved_pairs: List[Tuple[str, Dict[str, Any]]] = []
            for hist_item in all_history:
                pair = session_approved_by_tid.get(hist_item["tastingId"])
                if pair is not None:
                    approved_pairs.append(pair)
            if approved_pairs:
                approved_pairs.sort(
                    key=lambda pair: (
                        0 if pair[1].get("rating") is not None else 1,
                        -len(str(pair[1].get("tastingNote") or "")),
                        str(pair[1].get("eventDate") or ""),
                    )
                )
                best_pk, best_ent = approved_pairs[0]
                session_approved_review = {
                    "status": "approved",
                    "matchedPostKey": best_pk,
                    "matchedEntryId": str(best_ent.get("entryId") or "") or None,
                    "tastingNote": str(best_ent.get("tastingNote") or ""),
                    "rating": best_ent.get("rating"),
                    "companions": str(best_ent.get("companions") or ""),
                    "occasion": str(best_ent.get("occasion") or ""),
                    "eventDate": best_ent.get("eventDate"),
                    "source": str(best_ent.get("source") or "ai_chat"),
                }

        saved_wr = wine_reviews.get(wid)
        if isinstance(saved_wr, dict):
            matched_pk = saved_wr.get("matchedPostKey") or (existing_review.get("matchedPostKey") if existing_review else None)
            review_state = {
                "status": saved_wr.get("status") or "pending",
                "matchedPostKey": matched_pk,
                "matchedEntryId": saved_wr.get("matchedEntryId"),
                "tastingNote": str(saved_wr.get("tastingNote") or ""),
                "rating": saved_wr.get("rating"),
                "companions": str(saved_wr.get("companions") or ""),
                "occasion": str(saved_wr.get("occasion") or ""),
                "eventDate": saved_wr.get("eventDate"),
                "source": saved_wr.get("source") or "manual",
            }
        elif existing_review is not None:
            review_state = {
                "status": "approved",
                "matchedPostKey": existing_review.get("matchedPostKey"),
                "matchedEntryId": existing_review.get("matchedEntryId"),
                "tastingNote": existing_review["tastingNote"],
                "rating": existing_review.get("rating"),
                "companions": existing_review.get("companions") or "",
                "occasion": existing_review.get("occasion") or "",
                "eventDate": existing_review.get("eventDate"),
                "source": "db_existing",
            }
        elif session_approved_review is not None:
            review_state = session_approved_review
        else:
            review_state = {
                "status": "pending",
                "matchedPostKey": None,
                "matchedEntryId": None,
                "tastingNote": "",
                "rating": None,
                "companions": "",
                "occasion": "",
                "eventDate": None,
                "source": None,
            }

        wine_obj: Dict[str, Any] = {
            "wineId": wid,
            "wineName": str(w.get("name") or ""),
            "producer": str(w.get("producer") or ""),
            "color": str(w.get("color") or "R"),
            "vintage": str(w.get("vintage") or "NV"),
            "country": str(w.get("country") or ""),
            "region": str(w.get("region") or ""),
            "subRegion": str(w.get("subRegion") or ""),
            "bottleSizeMl": int(w.get("bottleSizeMl") or 750),
            "inStockCount": in_stock_cnt,
            "consumedCount": len(consumed_list),
            "giftedCount": len(gifted_list),
            "hasInStock": in_stock_cnt > 0,
            "hasConsumed": len(consumed_list) > 0,
            "hasGifted": len(gifted_list) > 0,
            "canMergeToDb": (len(consumed_list) + len(gifted_list)) > 0,
            "consumedTastings": consumed_list,
            "giftedTastings": gifted_list,
            "existingReview": existing_review,
            "reviewState": review_state,
        }
        wine_obj["instaCandidates"] = match_instagram_candidates_for_wine(
            wine_obj,
            posts,
            top_k=5,
            _pretokenized=pre,
        )
        out.append(wine_obj)

    out.sort(
        key=lambda x: (
            0 if x["instaCandidates"] else 1,
            -len(x["instaCandidates"]),
            x["wineName"].lower(),
            x["vintage"],
        )
    )
    return out


def _days_between(iso_a: Optional[str], iso_b: Optional[str]) -> Optional[int]:
    if not iso_a or not iso_b:
        return None
    if not (is_valid_iso_date(iso_a) and is_valid_iso_date(iso_b)):
        return None
    da = dt.date.fromisoformat(iso_a)
    db = dt.date.fromisoformat(iso_b)
    return abs((da - db).days)


def score_tasting_match(
    wine_query_text: str,
    entry_vintage: Optional[str],
    entry_event_date: Optional[str],
    consumed_rec: Dict[str, Any],
) -> float:
    """인스타 와인 후기와 DB CONSUMED 기록 간 0~100 매칭 점수를 계산합니다."""
    q_tokens = tokenize_wine_text(wine_query_text)
    if not q_tokens:
        return 0.0
    q_set = set(q_tokens)
    q_str = " ".join(q_tokens)

    t_set: set[str] = consumed_rec["_tokens"]
    m_set: set[str] = consumed_rec["_metaTokens"]
    t_str: str = consumed_rec["_canonStr"]
    if not t_set:
        return 0.0

    inter_name = q_set & t_set
    inter_meta = q_set & m_set
    union_name = q_set | t_set
    recall = len(inter_name) / max(1, len(t_set))
    precision_like = len(inter_meta) / max(1, len(q_set))
    jaccard = len(inter_name) / max(1, len(union_name))

    seq_full = SequenceMatcher(None, q_str, t_str).ratio()
    shared_sorted = " ".join(sorted(inter_name))
    seq_shared = SequenceMatcher(None, shared_sorted, t_str).ratio() if shared_sorted else 0.0

    text_ratio = max(
        0.55 * recall + 0.25 * precision_like + 0.20 * jaccard,
        0.65 * seq_shared + 0.35 * seq_full,
        0.50 * recall + 0.50 * seq_full,
    )
    score = 70.0 * min(1.0, text_ratio)

    t_distinct = {tok for tok in t_set if tok not in GENERIC_WINE_TERMS and not tok.isdigit()}
    q_distinct = {tok for tok in q_set if tok not in GENERIC_WINE_TERMS and not tok.isdigit()}
    distinct_match = bool(q_distinct & t_distinct)
    if not distinct_match and t_distinct:
        for qt in q_distinct:
            if len(qt) < 4:
                continue
            for tt in t_distinct:
                if len(tt) >= 4 and SequenceMatcher(None, qt, tt).ratio() >= 0.80:
                    distinct_match = True
                    break
            if distinct_match:
                break

    if t_distinct and not distinct_match:
        score = min(score, 22.0)

    # 빈티지 일치 보너스
    rec_v = str(consumed_rec.get("vintage") or "")
    if entry_vintage and rec_v:
        if entry_vintage == rec_v:
            score += 15.0
        elif entry_vintage != "NV" and rec_v != "NV":
            score -= 10.0

    # 음용일 근접 보너스 (인스타 날짜 vs CONSUMED eventDate)
    diff_days = _days_between(entry_event_date, consumed_rec.get("eventDate"))
    if diff_days is not None:
        if diff_days == 0:
            score += 25.0
        elif diff_days <= 3:
            score += 20.0
        elif diff_days <= 14:
            score += 12.0
        elif diff_days <= 35:
            score += 5.0
        elif diff_days > 180 and not distinct_match:
            score -= 10.0

    return round(max(0.0, min(100.0, score)), 2)


def match_consumed_candidates_for_entry(
    entry: Dict[str, Any],
    post_caption: str,
    consumed_index: List[Dict[str, Any]],
    top_k: int = 3,
) -> List[Dict[str, Any]]:
    query = entry.get("wineName") or post_caption[:220]
    scored: List[Tuple[float, Dict[str, Any]]] = []
    for rec in consumed_index:
        sc = score_tasting_match(
            query,
            entry_vintage=entry.get("vintage") or None,
            entry_event_date=entry.get("eventDate"),
            consumed_rec=rec,
        )
        if sc >= 20.0:
            scored.append((sc, rec))
    scored.sort(key=lambda x: (-x[0], (x[1].get("eventDate") or "")), reverse=False)
    out: List[Dict[str, Any]] = []
    for sc, rec in scored[:top_k]:
        out.append(
            {
                "tastingId": rec["tastingId"],
                "bottleId": rec["bottleId"],
                "wineId": rec["wineId"],
                "wineName": rec["wineName"],
                "color": rec["color"],
                "vintage": rec["vintage"],
                "eventDate": rec.get("eventDate"),
                "memo": rec.get("memo") or "",
                "score": sc,
            }
        )
    return out


# ---------------------------------------------------------------------------
# External Chat AI Prompt Exporter & Response JSON Applier
# ---------------------------------------------------------------------------


AI_SINGLE_PROMPT_TEMPLATE = """당신은 와인 셀러 시음 기록 데이터 정제 및 매칭 전문가입니다.
아래 <INPUT_JSON>에는:
1. `consumedTastings`: 내 와인 앱에 이미 기록된 **소비(CONSUMED) 완료 와인 목록({tasting_count}건)**
2. `posts`: 인스타그램에 올린 **와인 시음 게시물({post_count}건)**
이 들어 있습니다.

[작업 규칙]
1. 각 게시물(`posts`)의 `caption`을 읽고 시음한 와인을 파악한 뒤, **`consumedTastings` 목록에 실제로 일치하는 와인만** 찾아 `matches` 배열로 연결하세요.
   - 영문/불어/이태리어/한글 별칭(예: `오브리옹 세컨 -> La Chapelle/Le Clarence`, `끼클 -> Chianti Classico`, `비디엠 -> Brunello di Montalcino`), 빈티지, 음용 날짜(`date`)를 종합해 매칭하세요.
   - `consumedTastings`에 **없는 외부/지인 와인**은 억지로 연결하지 말고 출력(`matches`)에서 **완전히 생략**하세요.
   - 하나의 `tastingId`는 가장 잘 맞는 1개의 게시물 후기에만 연결(중복 금지)하세요.
2. **시음 후기(`tastingNote`) 정제:**
   - 다병 모임 글이면 해당 와인에 해당하는 시음평만 정확히 분리하세요.
   - `B 12후반`, `NGO 30중후반`, `W 13정도`, `면세 7.7`, `라빈 6초반`, `GS 2.5`, `업장 주문 6정도` 등 **구매처/가격 줄과 `#해시태그` 목록은 반드시 제거**하세요.
   - 향·맛·산도·탄닌·감상·동반자 코멘트는 자연스러운 한국어로 빠짐없이 정리하세요.
3. **별점(`rating`) 채점 — 5.0점 만점, 반드시 0.5 단위:**
   - `5.0`: 인생 와인 / 압도적 극찬
   - `4.5`: 매우 뛰어남 / 복합미·밸런스·피니시 극찬 / 재구매 확고
   - `4.0`: 확실히 맛있고 좋음 / 밸런스 양호 / 모임 베스트급
   - `3.5`: 무난함 / 가성비 양호 / 맛은 괜찮으나 약간의 아쉬움 공존
   - `3.0`: 평범함 / 인상·개성 부족 / 애매함
   - `2.5`: 실망 / 밸런스 부족 / 재구매 의사 없음
   - `2.0 이하`: 불량 / 산화·결점
   - 본문에 평가 없이 `"생략"`, `"기억 안 남"` 뿐이거나 객관적 사실만 있으면 `null`로 두세요.

[출력 형식 — 반드시 아래 JSON 스키마로 된 JSON 1개만 출력(또는 .json 파일로 생성)하세요. 다른 설명은 쓰지 마세요]
```json
{{
  "schemaVersion": 1,
  "matches": [
    {{
      "tastingId": "consumedTastings의 tastingId 그대로",
      "postKey": "posts의 postKey 그대로",
      "wineName": "인식된 와인명",
      "vintage": "2019 또는 NV",
      "eventDate": "YYYY-MM-DD",
      "companions": "동반자 (없으면 빈 문자열)",
      "occasion": "장소/모임 (없으면 빈 문자열)",
      "rating": 4.0,
      "ratingReason": "점수 근거 1줄",
      "tastingNote": "가격 메모·해시태그 제외한 정제 시음 후기"
    }}
  ]
}}
```

<INPUT_JSON>
{input_json}
</INPUT_JSON>
"""


def _compact_consumed_row(rec: Dict[str, Any]) -> Dict[str, Any]:
    row: Dict[str, Any] = {
        "tastingId": rec["tastingId"],
        "wine": rec["wineName"],
        "color": rec["color"],
        "vintage": rec["vintage"],
        "date": rec.get("eventDate"),
    }
    if rec.get("memo"):
        row["memo"] = rec["memo"]
    return row


def export_ai_prompt_batches(
    session: Dict[str, Any],
    consumed_index: List[Dict[str, Any]],
    out_dir: Path,
    batch_size: int = 0,
    scope: str = "relevant",
) -> Dict[str, Any]:
    """
    기존 질문 파일들을 모두 삭제한 뒤,
    외부 채팅 AI(ChatGPT/Gemini/Claude 웹)에 1번만 주고 1개 JSON으로 돌려받는
    단일 질문 파일(ai_prompt_all.txt)을 생성합니다. (batch_size > 0 지정 시에만 분할)
    """
    out_dir.mkdir(parents=True, exist_ok=True)
    for old in list(out_dir.glob("ai_prompt_*.txt")) + list(out_dir.glob("AI_USAGE_GUIDE*")):
        old.unlink(missing_ok=True)

    target_posts: List[Dict[str, Any]] = []
    for post in session.get("posts", []):
        if post.get("category") != "wine":
            continue
        entries = post.get("entries", [])
        if not entries:
            continue
        has_candidate = any(bool(e.get("candidates")) for e in entries)
        post_date = post.get("headerEventDate") or post.get("postedDate")
        has_near_date = any(
            (diff is not None and diff <= 21)
            for diff in (_days_between(post_date, rec.get("eventDate")) for rec in consumed_index)
        )
        if scope == "relevant" and not (
            has_candidate or has_near_date or bool(post.get("needsAiReview")) or len(entries) >= 2
        ):
            continue
        compact_post: Dict[str, Any] = {
            "postKey": post["postKey"],
            "date": post_date,
            "caption": post.get("caption") or "",
        }
        if post.get("headerCompanions"):
            compact_post["companions"] = post["headerCompanions"]
        if post.get("headerOccasion"):
            compact_post["occasion"] = post["headerOccasion"]
        target_posts.append(compact_post)

    consumed_compact = [_compact_consumed_row(r) for r in consumed_index]
    bsize = int(batch_size or 0)
    created_files: List[str] = []

    if bsize <= 0:
        input_payload = {
            "schemaVersion": 1,
            "consumedTastings": consumed_compact,
            "posts": target_posts,
        }
        prompt_text = AI_SINGLE_PROMPT_TEMPLATE.format(
            tasting_count=len(consumed_compact),
            post_count=len(target_posts),
            input_json=json.dumps(input_payload, ensure_ascii=False, separators=(",", ":")),
        )
        fpath = out_dir / "ai_prompt_all.txt"
        fpath.write_text(prompt_text, encoding="utf-8")
        created_files.append(str(fpath))
    else:
        for idx in range(0, len(target_posts), bsize):
            batch_num = (idx // bsize) + 1
            slice_posts = target_posts[idx : idx + bsize]
            input_payload = {
                "schemaVersion": 1,
                "consumedTastings": consumed_compact,
                "posts": slice_posts,
            }
            prompt_text = AI_SINGLE_PROMPT_TEMPLATE.format(
                tasting_count=len(consumed_compact),
                post_count=len(slice_posts),
                input_json=json.dumps(input_payload, ensure_ascii=False, separators=(",", ":")),
            )
            fpath = out_dir / f"ai_prompt_batch_{batch_num:02d}.txt"
            fpath.write_text(prompt_text, encoding="utf-8")
            created_files.append(str(fpath))

    return {
        "promptCount": len(created_files),
        "postCount": len(target_posts),
        "consumedCount": len(consumed_compact),
        "outDir": str(out_dir),
        "files": created_files,
    }


def _extract_json_payloads_from_text(raw_text: str) -> List[Dict[str, Any]]:
    """순수 JSON, ```json ... ``` 코드블록, 또는 채팅 답변 혼합 텍스트에서 JSON 객체 목록을 추출합니다."""
    text = raw_text.strip()
    if not text:
        raise ValueError("AI 응답 텍스트가 비어 있습니다.")

    blocks = re.findall(r"```(?:json)?\s*([\s\S]*?)```", text, flags=re.IGNORECASE)
    candidates = blocks if blocks else [text]

    parsed_objs: List[Dict[str, Any]] = []
    for chunk in candidates:
        chunk_s = chunk.strip()
        if not chunk_s:
            continue
        try:
            obj = json.loads(chunk_s)
            if isinstance(obj, dict):
                parsed_objs.append(obj)
            elif isinstance(obj, list):
                parsed_objs.append({"matches": obj})
            continue
        except json.JSONDecodeError:
            pass
        first_brace = chunk_s.find("{")
        last_brace = chunk_s.rfind("}")
        if first_brace >= 0 and last_brace > first_brace:
            try:
                obj = json.loads(chunk_s[first_brace : last_brace + 1])
                if isinstance(obj, dict):
                    parsed_objs.append(obj)
            except json.JSONDecodeError:
                continue

    if not parsed_objs:
        raise ValueError("유효한 JSON 구조를 찾을 수 없습니다. AI가 출력한 ```json ... ``` 전체 또는 .json 파일을 넣어주세요.")
    return parsed_objs


def normalize_half_star_rating(val: Any) -> Optional[float]:
    if val is None or val == "":
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    if num <= 0:
        return None
    if num > 5.0 and num <= 100.0:
        num = num / 20.0
    snapped = round(max(0.5, min(5.0, num)) * 2.0) / 2.0
    return snapped


def _make_consumed_candidate(rec: Dict[str, Any], score: float = 99.0) -> Dict[str, Any]:
    return {
        "tastingId": rec["tastingId"],
        "bottleId": rec["bottleId"],
        "wineId": rec["wineId"],
        "wineName": rec["wineName"],
        "color": rec["color"],
        "vintage": rec["vintage"],
        "eventDate": rec.get("eventDate"),
        "memo": rec.get("memo") or "",
        "score": score,
    }


def resolve_duplicate_tasting_assignments(
    session: Dict[str, Any],
    consumed_index: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    여러 AI 배치(또는 오프라인 규칙) 사이에서 동일한 tastingId가 중복 배정된 경우:
    1) ai_chat 출처 및 DB eventDate와 가장 가까운 게시물 1건만 원래 tastingId를 유지하고,
    2) 다병 와인(같은 wineId)에 미사용 형제 CONSUMED tastingId가 있으면 가장 가까운 날짜의 형제 병으로 자동 재배정하며,
    3) 단병 충돌 등 미사용 형제가 없으면 중복 항목의 selectedTastingId를 비우고 pending 상태로 안전 보류합니다.
    """
    consumed_by_id = {rec["tastingId"]: rec for rec in consumed_index}
    by_wine_id: Dict[str, List[Dict[str, Any]]] = {}
    for rec in consumed_index:
        by_wine_id.setdefault(str(rec.get("wineId") or ""), []).append(rec)

    refs_by_tid: Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]] = {}
    for post in session.get("posts", []):
        if post.get("category") != "wine":
            continue
        for entry in post.get("entries", []):
            if entry.get("decision") != "approved":
                continue
            tid = str(entry.get("selectedTastingId") or "").strip()
            if not tid or tid not in consumed_by_id:
                continue
            refs_by_tid.setdefault(tid, []).append((post, entry))

    used_tids = set(refs_by_tid.keys())
    reassigned_count = 0
    collision_pending_count = 0
    demoted_offline_count = 0
    collisions: List[Dict[str, Any]] = []

    def _entry_rank(pair: Tuple[Dict[str, Any], Dict[str, Any]], db_date: Optional[str]) -> Tuple[int, int, int, int, str]:
        p, e = pair
        src_rank = 0 if e.get("source") == "ai_chat" else 1
        diff = _days_between(e.get("eventDate"), db_date)
        diff_rank = diff if diff is not None else 99999
        rating_rank = 0 if e.get("rating") is not None else 1
        note_rank = -len(str(e.get("tastingNote") or ""))
        return (src_rank, diff_rank, rating_rank, note_rank, str(p.get("postKey") or ""))

    for tid in sorted(refs_by_tid.keys()):
        refs = refs_by_tid[tid]
        if len(refs) <= 1:
            continue
        db_rec = consumed_by_id[tid]
        db_date = db_rec.get("eventDate")
        ranked = sorted(refs, key=lambda pair: _entry_rank(pair, db_date))

        for post, entry in ranked[1:]:
            if entry.get("source") != "ai_chat":
                entry["selectedTastingId"] = None
                entry["decision"] = "pending"
                demoted_offline_count += 1
                continue

            siblings = [
                s for s in by_wine_id.get(str(db_rec.get("wineId") or ""), [])
                if s["tastingId"] not in used_tids
            ]
            siblings.sort(
                key=lambda s: (
                    (lambda d: d if d is not None else 99999)(_days_between(entry.get("eventDate"), s.get("eventDate"))),
                    s["tastingId"],
                )
            )
            if siblings:
                sib = siblings[0]
                entry["selectedTastingId"] = sib["tastingId"]
                entry["candidates"] = [_make_consumed_candidate(sib, score=99.0)]
                used_tids.add(sib["tastingId"])
                reassigned_count += 1
            else:
                entry["selectedTastingId"] = None
                entry["decision"] = "pending"
                reason = str(entry.get("ratingReason") or "").strip()
                prefix = "[중복 충돌: 동일 병이 더 가까운 날짜 게시물에 배정됨] "
                if not reason.startswith("[중복 충돌:"):
                    entry["ratingReason"] = (prefix + reason).strip()
                collision_pending_count += 1
                collisions.append(
                    {
                        "tastingId": tid,
                        "wineName": db_rec["wineName"],
                        "vintage": db_rec["vintage"],
                        "postKey": post.get("postKey"),
                        "eventDate": entry.get("eventDate"),
                    }
                )

    return {
        "reassignedDuplicates": reassigned_count,
        "collisionPending": collision_pending_count,
        "demotedOffline": demoted_offline_count,
        "collisions": collisions,
    }


def apply_ai_response_json(
    session: Dict[str, Any],
    raw_ai_text: str,
    consumed_index: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """
    외부 채팅 AI가 반환한 단일 JSON 응답(matches[] 또는 하위호환 results[])을 검증해
    session.json 항목(별점·시음노트·tastingId)에 반영합니다. 환각 tastingId는 자동 차단합니다.
    """
    payloads = _extract_json_payloads_from_text(raw_ai_text)
    post_by_key = {str(p.get("postKey")): p for p in session.get("posts", [])}
    valid_consumed_by_id = {rec["tastingId"]: rec for rec in consumed_index}

    updated_posts = 0
    updated_entries = 0
    matched_entries = 0
    rejected_tasting_ids: List[str] = []
    unknown_post_keys: List[str] = []
    seen_tids_in_payload: set[str] = set()

    _make_cand = _make_consumed_candidate

    # 1) 단일 matches[] 스키마 처리 (postKey별로 그룹핑해 다병도 안전 지원)
    grouped_matches_by_post: Dict[str, List[Tuple[Dict[str, Any], Dict[str, Any]]]] = {}
    for payload in payloads:
        matches = payload.get("matches")
        if not isinstance(matches, list):
            continue
        for m in matches:
            if not isinstance(m, dict):
                continue
            tid = str(m.get("tastingId") or m.get("matchedTastingId") or "").strip()
            if not tid:
                continue
            matched_rec = valid_consumed_by_id.get(tid)
            if matched_rec is None:
                rejected_tasting_ids.append(tid)
                continue
            if tid in seen_tids_in_payload:
                continue
            seen_tids_in_payload.add(tid)

            pkey = str(m.get("postKey") or "").strip()
            if pkey not in post_by_key:
                if pkey:
                    unknown_post_keys.append(pkey)
                continue
            grouped_matches_by_post.setdefault(pkey, []).append((m, matched_rec))

    for pkey, pair_list in grouped_matches_by_post.items():
        post = post_by_key[pkey]
        new_entries: List[Dict[str, Any]] = []
        for idx, (m, matched_rec) in enumerate(pair_list, start=1):
            ev_date = str(m.get("eventDate") or post.get("headerEventDate") or post.get("postedDate") or "").strip()
            if not is_valid_iso_date(ev_date):
                ev_date = str(post.get("headerEventDate") or post.get("postedDate") or "")
            rating = normalize_half_star_rating(m.get("rating"))
            note = str(m.get("tastingNote") or "").strip()
            tid = matched_rec["tastingId"]
            new_entries.append(
                {
                    "entryId": f"{pkey}__e{idx}",
                    "entryIndex": idx,
                    "wineName": str(m.get("wineName") or matched_rec["wineName"]).strip(),
                    "vintage": str(m.get("vintage") or matched_rec["vintage"]).strip(),
                    "eventDate": ev_date or None,
                    "companions": str(m.get("companions") or post.get("headerCompanions") or "").strip(),
                    "occasion": str(m.get("occasion") or post.get("headerOccasion") or "").strip(),
                    "priceMemo": "",
                    "tastingNote": note,
                    "rating": rating,
                    "ratingReason": str(m.get("ratingReason") or "외부 AI 분석").strip(),
                    "candidates": [_make_cand(matched_rec)],
                    "selectedTastingId": tid,
                    "decision": "approved" if note else "pending",
                    "source": "ai_chat",
                    "aiApplied": True,
                }
            )
            updated_entries += 1
            matched_entries += 1

        if new_entries:
            post["entries"] = new_entries
            post["aiApplied"] = True
            updated_posts += 1

    # 2) 하위호환 results[] 스키마 처리
    for payload in payloads:
        results = payload.get("results")
        if not isinstance(results, list):
            continue
        for res in results:
            if not isinstance(res, dict):
                continue
            pkey = str(res.get("postKey") or "").strip()
            post = post_by_key.get(pkey)
            if post is None:
                if pkey:
                    unknown_post_keys.append(pkey)
                continue

            ai_entries = res.get("entries")
            if not isinstance(ai_entries, list) or not ai_entries:
                continue

            new_entries = []
            for idx, ae in enumerate(ai_entries, start=1):
                if not isinstance(ae, dict):
                    continue
                tid_raw = ae.get("matchedTastingId")
                tid = str(tid_raw).strip() if tid_raw else ""
                matched_rec = valid_consumed_by_id.get(tid) if tid else None
                if tid and matched_rec is None:
                    rejected_tasting_ids.append(tid)
                    tid = ""

                ev_date = str(ae.get("eventDate") or post.get("headerEventDate") or post.get("postedDate") or "").strip()
                if not is_valid_iso_date(ev_date):
                    ev_date = str(post.get("headerEventDate") or post.get("postedDate") or "")

                rating = normalize_half_star_rating(ae.get("rating"))
                cands = []
                if matched_rec is not None:
                    cands.append(_make_cand(matched_rec))
                    matched_entries += 1

                entry_id = f"{pkey}__e{idx}"
                new_entries.append(
                    {
                        "entryId": entry_id,
                        "entryIndex": idx,
                        "wineName": str(ae.get("wineName") or "").strip(),
                        "vintage": str(ae.get("vintage") or "").strip(),
                        "eventDate": ev_date or None,
                        "companions": str(ae.get("companions") or post.get("headerCompanions") or "").strip(),
                        "occasion": str(ae.get("occasion") or post.get("headerOccasion") or "").strip(),
                        "priceMemo": "",
                        "tastingNote": str(ae.get("tastingNote") or "").strip(),
                        "rating": rating,
                        "ratingReason": str(ae.get("ratingReason") or "외부 AI 분석").strip(),
                        "candidates": cands,
                        "selectedTastingId": tid or None,
                        "decision": "approved" if (tid and str(ae.get("tastingNote") or "").strip()) else "pending",
                        "source": "ai_chat",
                        "aiApplied": True,
                    }
                )
                updated_entries += 1

            if new_entries:
                post["entries"] = new_entries
                post["aiApplied"] = True
                updated_posts += 1

    dup_res = resolve_duplicate_tasting_assignments(session, consumed_index)

    # AI 적용으로 확정된 posts[*].entries를 신규 와인리스트 UI(wineReviews)와 자동 동기화
    wine_reviews = session.setdefault("wineReviews", {})
    for post in session.get("posts", []):
        pkey_str = str(post.get("postKey") or "")
        for entry in post.get("entries", []):
            if not entry.get("aiApplied") or entry.get("decision") != "approved":
                continue
            tid = str(entry.get("selectedTastingId") or "").strip()
            matched_rec = valid_consumed_by_id.get(tid) if tid else None
            if not matched_rec:
                continue
            wid = str(matched_rec.get("wineId") or "")
            if not wid:
                continue
            existing_wr = wine_reviews.get(wid)
            # 사용자가 와인리스트 UI에서 직접 수동 수정·보류·확정한 항목은 덮어쓰지 않음
            if isinstance(existing_wr, dict) and existing_wr.get("source") == "manual":
                continue
            wine_reviews[wid] = {
                "status": "approved",
                "matchedPostKey": pkey_str or None,
                "matchedEntryId": str(entry.get("entryId") or "") or None,
                "tastingNote": str(entry.get("tastingNote") or ""),
                "rating": entry.get("rating"),
                "companions": str(entry.get("companions") or ""),
                "occasion": str(entry.get("occasion") or ""),
                "eventDate": entry.get("eventDate"),
                "source": "ai_chat",
            }

    return {
        "updatedPosts": updated_posts,
        "updatedEntries": updated_entries,
        "matchedEntries": matched_entries,
        "rejectedTastingIds": rejected_tasting_ids,
        "unknownPostKeys": unknown_post_keys,
        "reassignedDuplicates": dup_res["reassignedDuplicates"],
        "collisionPending": dup_res["collisionPending"],
        "demotedOffline": dup_res["demotedOffline"],
        "collisions": dup_res["collisions"],
    }


# ---------------------------------------------------------------------------
# Non-destructive wine_db.json Merger & Validator
# ---------------------------------------------------------------------------


def validate_merged_wine_db(db: Dict[str, Any], orig_db: Dict[str, Any]) -> None:
    """
    병합된 DB가 src/types/validation.ts (wineDatabaseSchema) 핵심 불변식을 모두 만족하는지 검증합니다.
    (기존 wines, labels, bottles, locations, GIFTED, memo 무변조 보장)
    """
    if db.get("wines") != orig_db.get("wines"):
        raise ValueError("병합 중 wines 테이블(라벨 포함)이 예상치 못하게 변경되었습니다.")
    if db.get("bottles") != orig_db.get("bottles"):
        raise ValueError("병합 중 bottles 테이블이 예상치 못하게 변경되었습니다.")
    if db.get("locations") != orig_db.get("locations"):
        raise ValueError("병합 중 locations 테이블이 예상치 못하게 변경되었습니다.")

    bottle_ids = {str(b.get("id")) for b in db.get("bottles", [])}
    seen_tids: set[str] = set()
    seen_bids: set[str] = set()

    for t in db.get("tastings", []):
        tid = str(t.get("id") or "")
        bid = str(t.get("bottleId") or "")
        if not tid or tid in seen_tids:
            raise ValueError(f"유효하지 않거나 중복된 tasting.id: {tid}")
        seen_tids.add(tid)
        if not bid or bid not in bottle_ids:
            raise ValueError(f"존재하지 않는 bottleId 참조: {bid}")
        if bid in seen_bids:
            raise ValueError(f"bottleId 1:1 유일성 위반: {bid}")
        seen_bids.add(bid)

        ev = t.get("eventDate")
        if ev is not None and not is_valid_iso_date(str(ev)):
            raise ValueError(f"유효하지 않은 eventDate: {ev}")
        rt = t.get("rating")
        if rt is not None and (not isinstance(rt, (int, float)) or rt < 0 or rt > 100):
            raise ValueError(f"유효하지 않은 rating 범위: {rt}")


def build_merged_wine_db(
    orig_db: Dict[str, Any],
    session: Dict[str, Any],
    propagate_same_wine: bool = True,
) -> Tuple[Dict[str, Any], Dict[str, int]]:
    """
    승인(approved)되어 CONSUMED tastingId가 선택된 항목만 orig_db.tastings에 비파괴 병합합니다.
    propagate_same_wine=True이면 같은 wineId(동일 와인+동일 빈티지)의 미작성 CONSUMED 형제 병에도
    가장 충실한/가까운 날짜의 후기·별점을 자동 전파합니다.
    """
    merged = copy.deepcopy(orig_db)
    tasting_by_id = {str(t.get("id")): t for t in merged.get("tastings", [])}

    updated_tids: set[str] = set()
    note_tids: set[str] = set()
    rating_tids: set[str] = set()
    skipped_unmatched = 0
    propagated_count = 0

    bottle_to_wine = {str(b.get("id")): str(b.get("wineId") or "") for b in merged.get("bottles", [])}
    wine_reviews = session.get("wineReviews") or {}
    wine_reviews_dict: Dict[str, Dict[str, Any]] = wine_reviews if isinstance(wine_reviews, dict) else {}

    for post in session.get("posts", []):
        if post.get("category") != "wine":
            continue
        for entry in post.get("entries", []):
            if entry.get("decision") != "approved":
                continue
            tid = str(entry.get("selectedTastingId") or "").strip()
            if not tid or tid not in tasting_by_id:
                skipped_unmatched += 1
                continue
            t_rec = tasting_by_id[tid]
            if t_rec.get("type") != "CONSUMED":
                continue

            # 와인리스트 UI(wineReviews)에서 명시적으로 보류/미결 처리하거나 수동 덮어쓰기한 와인은
            # 과거 posts[*].entries 승인분이 유출되지 않도록 wineReviews를 권위 소스로 존중
            wid_for_t = bottle_to_wine.get(str(t_rec.get("bottleId") or ""))
            wr_override = wine_reviews_dict.get(wid_for_t) if wid_for_t else None
            if isinstance(wr_override, dict):
                if wr_override.get("status") != "approved" or wr_override.get("source") == "manual":
                    continue

            changed = False
            note = str(entry.get("tastingNote") or "").strip()
            if note:
                t_rec["tastingNote"] = note
                note_tids.add(tid)
                changed = True

            rt = entry.get("rating")
            if rt is not None:
                t_rec["rating"] = float(rt)
                rating_tids.add(tid)
                changed = True

            comp = str(entry.get("companions") or "").strip()
            if comp and not str(t_rec.get("companions") or "").strip():
                t_rec["companions"] = comp
                changed = True

            occ = str(entry.get("occasion") or "").strip()
            if occ and not str(t_rec.get("occasion") or "").strip():
                t_rec["occasion"] = occ
                changed = True

            ev = entry.get("eventDate")
            if ev and not t_rec.get("eventDate") and is_valid_iso_date(str(ev)):
                t_rec["eventDate"] = str(ev)
                changed = True

            if changed:
                updated_tids.add(tid)

    if wine_reviews_dict:
        tastings_by_wine: Dict[str, List[Dict[str, Any]]] = {}
        for t_rec in merged.get("tastings", []):
            wid = bottle_to_wine.get(str(t_rec.get("bottleId") or ""))
            if wid:
                tastings_by_wine.setdefault(wid, []).append(t_rec)

        for wid, wr in wine_reviews_dict.items():
            if not isinstance(wr, dict) or wr.get("status") != "approved":
                continue
            # AI 자동 미러(source == "ai_chat")는 상단 posts[*].entries 루프에서 개별 tastingId 기준으로
            # 이미 정확히 반영되었으므로(propagate_same_wine 설정 존중) 여기서 중복 덮어쓰기하지 않음
            if wr.get("source") == "ai_chat":
                continue
            target_tastings = tastings_by_wine.get(str(wid), [])
            if not target_tastings:
                # IN_STOCK 전용 와인은 DB 소비/선물 기록이 없으므로 검수 서버 참고 전용(무변경)
                continue
            note = str(wr.get("tastingNote") or "").strip()
            rt = wr.get("rating")
            comp = str(wr.get("companions") or "").strip()
            occ = str(wr.get("occasion") or "").strip()
            ev = wr.get("eventDate")

            for t_rec in target_tastings:
                if t_rec.get("type") not in ("CONSUMED", "GIFTED"):
                    continue
                tid = str(t_rec.get("id") or "")
                changed = False
                if note:
                    t_rec["tastingNote"] = note
                    note_tids.add(tid)
                    changed = True
                if rt is not None:
                    t_rec["rating"] = float(rt)
                    rating_tids.add(tid)
                    changed = True
                if comp and not str(t_rec.get("companions") or "").strip():
                    t_rec["companions"] = comp
                    changed = True
                if occ and not str(t_rec.get("occasion") or "").strip():
                    t_rec["occasion"] = occ
                    changed = True
                if ev and not t_rec.get("eventDate") and is_valid_iso_date(str(ev)):
                    t_rec["eventDate"] = str(ev)
                    changed = True
                if changed:
                    updated_tids.add(tid)

    if propagate_same_wine:
        by_wine_consumed: Dict[str, List[Dict[str, Any]]] = {}
        for t in merged.get("tastings", []):
            if t.get("type") != "CONSUMED":
                continue
            wid = bottle_to_wine.get(str(t.get("bottleId") or ""))
            if wid:
                by_wine_consumed.setdefault(wid, []).append(t)

        for wid, group in by_wine_consumed.items():
            donors = [t for t in group if str(t.get("tastingNote") or "").strip()]
            if not donors:
                continue
            for target in group:
                if str(target.get("tastingNote") or "").strip():
                    continue
                t_date = target.get("eventDate")

                def _donor_rank(d: Dict[str, Any]) -> Tuple[int, int, int, str]:
                    has_rt = 0 if d.get("rating") is not None else 1
                    diff = _days_between(t_date, d.get("eventDate"))
                    diff_rank = diff if diff is not None else 99999
                    return (has_rt, diff_rank, -len(str(d.get("tastingNote") or "")), str(d.get("id") or ""))

                best_donor = sorted(donors, key=_donor_rank)[0]
                target_tid = str(target.get("id") or "")
                target["tastingNote"] = best_donor["tastingNote"]
                note_tids.add(target_tid)
                if target.get("rating") is None and best_donor.get("rating") is not None:
                    target["rating"] = float(best_donor["rating"])
                    rating_tids.add(target_tid)
                updated_tids.add(target_tid)
                propagated_count += 1

    if not updated_tids:
        raise ValueError("승인(approved)되고 CONSUMED 소비 기록과 연결된 항목이 1개 이상 있어야 내보낼 수 있습니다.")

    meta = merged.setdefault("metadata", {})
    meta["lastModifiedAt"] = dt.datetime.now(dt.timezone.utc).isoformat().replace("+00:00", "Z")
    validate_merged_wine_db(merged, orig_db)

    summary = {
        "updatedTastings": len(updated_tids),
        "notesAdded": len(note_tids),
        "ratingsAdded": len(rating_tids),
        "propagatedSiblings": propagated_count,
        "skippedUnmatched": skipped_unmatched,
    }
    return merged, summary


# ---------------------------------------------------------------------------
# Pipeline Controller
# ---------------------------------------------------------------------------


class InstagramReviewPipeline:
    """인스타 후기 파싱 · CONSUMED 매칭 · AI 프롬프트/응답 · 검수 세션 파이프라인."""

    def __init__(
        self,
        insta_dirs: Sequence[Path],
        db_path: Path,
        work_dir: Path,
        ai_batch_size: int = 0,
        ai_scope: str = "relevant",
    ) -> None:
        self.insta_dirs = [Path(p) for p in insta_dirs]
        self.db_path = Path(db_path)
        self.work_dir = Path(work_dir)
        self.session_path = self.work_dir / "session.json"
        self.ai_prompts_dir = self.work_dir / "ai_prompts"
        self.ai_batch_size = max(0, int(ai_batch_size))
        self.ai_scope = ai_scope

        self.orig_db: Dict[str, Any] = json.loads(self.db_path.read_text(encoding="utf-8"))
        self.consumed_index = build_consumed_tasting_index(self.orig_db)
        self.history_index = build_history_tasting_index(self.orig_db)
        self._ai_tid_to_post = _load_ai_match_postkey_map(self.work_dir)
        self._wine_ids = {str(w.get("id")) for w in self.orig_db.get("wines", []) if w.get("id")}
        self.session: Dict[str, Any] = {
            "schemaVersion": 1,
            "instaDirs": [str(p) for p in self.insta_dirs],
            "dbPath": str(self.db_path),
            "summary": {},
            "posts": [],
        }
        self._post_map: Dict[str, Dict[str, Any]] = {}
        self._entry_map: Dict[str, Tuple[Dict[str, Any], Dict[str, Any]]] = {}

    def _rebuild_indexes(self) -> None:
        self._post_map = {}
        self._entry_map = {}
        for p in self.session.get("posts", []):
            self._post_map[p["postKey"]] = p
            for e in p.get("entries", []):
                self._entry_map[e["entryId"]] = (p, e)

    def save_session(self) -> Path:
        self.work_dir.mkdir(parents=True, exist_ok=True)
        tmp = self.session_path.with_suffix(".json.part")
        tmp.write_text(json.dumps(self.session, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, self.session_path)
        return self.session_path

    def load_session(self, resume_file: Path) -> None:
        loaded = json.loads(resume_file.read_text(encoding="utf-8"))
        self.session = loaded
        self._rebuild_indexes()

    def run_parse_and_match(self) -> Dict[str, Any]:
        raw_posts = discover_instagram_accounts(self.insta_dirs)
        existing_posts = {p.get("postKey"): p for p in self.session.get("posts", [])}
        consumed_by_id = {r["tastingId"]: r for r in self.consumed_index}

        built_posts: List[Dict[str, Any]] = []
        counts = {"total": len(raw_posts), "wine": 0, "theater": 0, "other": 0, "entries": 0, "autoMatched": 0}

        for rp in raw_posts:
            pkey = rp["postKey"]
            if pkey in existing_posts:
                built_posts.append(existing_posts[pkey])
                cat = existing_posts[pkey].get("category", "other")
                counts[cat] = counts.get(cat, 0) + 1
                counts["entries"] += len(existing_posts[pkey].get("entries", []))
                continue

            cat = rp["category"]
            counts[cat] = counts.get(cat, 0) + 1

            entries_out: List[Dict[str, Any]] = []
            needs_ai = False
            header = extract_post_header_meta(rp["caption"], rp.get("postedDate"))

            if cat == "wine":
                parsed_entries, needs_ai = parse_wine_entries_from_post(rp)
                for e in parsed_entries:
                    cands = match_consumed_candidates_for_entry(e, rp["caption"], self.consumed_index, top_k=3)
                    top_tid = cands[0]["tastingId"] if cands else None
                    top_score = cands[0]["score"] if cands else 0.0
                    already_reviewed = bool(
                        top_tid and str(consumed_by_id.get(top_tid, {}).get("existingTastingNote") or "").strip()
                    )
                    decision = "pending"
                    selected_tid: Optional[str] = top_tid
                    if already_reviewed:
                        # 이미 후기가 기록된 병은 오프라인 휴리스틱으로 미리 선택/자동확정해 덮어쓰지 않도록 보호
                        selected_tid = None
                    elif top_score >= 78.0 and e.get("rating") is not None and not needs_ai:
                        decision = "approved"
                    if selected_tid:
                        counts["autoMatched"] += 1
                    entries_out.append(
                        {
                            "entryId": f"{pkey}__e{e['entryIndex']}",
                            "entryIndex": e["entryIndex"],
                            "wineName": e["wineName"],
                            "vintage": e["vintage"],
                            "eventDate": e["eventDate"],
                            "companions": e["companions"],
                            "occasion": e["occasion"],
                            "priceMemo": e["priceMemo"],
                            "tastingNote": e["tastingNote"],
                            "rating": e["rating"],
                            "ratingReason": e["ratingReason"],
                            "candidates": cands,
                            "selectedTastingId": selected_tid,
                            "decision": decision,
                            "source": "offline_rule",
                            "aiApplied": False,
                        }
                    )
                counts["entries"] += len(entries_out)

            built_posts.append(
                {
                    "postKey": pkey,
                    "account": rp["account"],
                    "sourceFile": rp["sourceFile"],
                    "creationTimestamp": rp["creationTimestamp"],
                    "postedDate": rp["postedDate"],
                    "headerEventDate": header["eventDate"],
                    "headerCompanions": header["companions"],
                    "headerOccasion": header["occasion"],
                    "caption": rp["caption"],
                    "mediaPaths": rp["mediaPaths"],
                    "category": cat,
                    "categoryReason": rp["categoryReason"],
                    "needsAiReview": needs_ai,
                    "aiApplied": False,
                    "entries": entries_out,
                }
            )

        self.session["posts"] = built_posts
        self.session["summary"] = counts
        self._rebuild_indexes()
        self.save_session()
        return self.session

    def generate_ai_prompts(self) -> Dict[str, Any]:
        return export_ai_prompt_batches(
            self.session,
            self.consumed_index,
            out_dir=self.ai_prompts_dir,
            batch_size=self.ai_batch_size,
            scope=self.ai_scope,
        )

    def apply_ai_text(self, raw_ai_text: str) -> Dict[str, Any]:
        res = apply_ai_response_json(self.session, raw_ai_text, self.consumed_index)
        self._rebuild_indexes()
        self.save_session()
        return res

    def update_entry(self, entry_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        pair = self._entry_map.get(entry_id)
        if not pair:
            raise KeyError(f"항목을 찾을 수 없습니다: {entry_id}")
        _, entry = pair
        for key in ("wineName", "vintage", "companions", "occasion", "tastingNote"):
            if key in patch:
                entry[key] = str(patch[key] or "")
        if "eventDate" in patch:
            ev = str(patch["eventDate"] or "").strip()
            entry["eventDate"] = ev if is_valid_iso_date(ev) else None
        if "rating" in patch:
            entry["rating"] = normalize_half_star_rating(patch["rating"])
        if "selectedTastingId" in patch:
            tid = str(patch["selectedTastingId"] or "").strip()
            entry["selectedTastingId"] = tid or None
        if "decision" in patch:
            dec = str(patch["decision"] or "pending")
            if dec not in {"pending", "approved", "hold", "excluded"}:
                raise ValueError(f"유효하지 않은 decision: {dec}")
            entry["decision"] = dec
        self.save_session()
        return entry

    def update_wine_review(self, wine_id: str, patch: Dict[str, Any]) -> Dict[str, Any]:
        if wine_id not in self._wine_ids:
            raise KeyError(f"와인을 찾을 수 없습니다: {wine_id}")
        wine_reviews = self.session.setdefault("wineReviews", {})
        cur = dict(wine_reviews.get(wine_id) or {})
        if not cur:
            items = build_wine_list_index(
                self.orig_db,
                self.session,
                work_dir=self.work_dir,
                wine_id_filter=wine_id,
                _ai_tid_to_post=self._ai_tid_to_post,
            )
            if items:
                cur = dict(items[0]["reviewState"])

        if "status" in patch:
            st = str(patch["status"] or "pending")
            if st not in {"pending", "hold", "approved"}:
                raise ValueError(f"유효하지 않은 status: {st}")
            cur["status"] = st
        for key in ("matchedPostKey", "matchedEntryId"):
            if key in patch:
                val = str(patch[key] or "").strip()
                cur[key] = val or None
        for key in ("companions", "occasion", "tastingNote"):
            if key in patch:
                cur[key] = str(patch[key] or "")
        if "eventDate" in patch:
            ev = str(patch["eventDate"] or "").strip()
            cur["eventDate"] = ev if is_valid_iso_date(ev) else None
        if "rating" in patch:
            cur["rating"] = normalize_half_star_rating(patch["rating"])
        cur["source"] = str(patch.get("source") or "manual")

        wine_reviews[wine_id] = cur

        # posts[*].entries 상태 이원화 방지: 해당 와인의 기존 approved 엔트리도 UI 상태(hold/pending)와 동기화
        wine_tids = {
            str(r.get("tastingId"))
            for r in self.consumed_index
            if str(r.get("wineId") or "") == wine_id
        }
        if wine_tids:
            new_status = cur.get("status") or "pending"
            for post in self.session.get("posts", []):
                for entry in post.get("entries", []):
                    if str(entry.get("selectedTastingId") or "") not in wine_tids:
                        continue
                    if new_status in ("pending", "hold") and entry.get("decision") == "approved":
                        entry["decision"] = new_status
                    elif (
                        new_status == "approved"
                        and cur.get("matchedEntryId")
                        and entry.get("entryId") == cur.get("matchedEntryId")
                    ):
                        entry["decision"] = "approved"
                        entry["tastingNote"] = cur.get("tastingNote") or ""
                        entry["rating"] = cur.get("rating")

        self.save_session()
        updated_items = build_wine_list_index(
            self.orig_db,
            self.session,
            work_dir=self.work_dir,
            wine_id_filter=wine_id,
            _ai_tid_to_post=self._ai_tid_to_post,
        )
        return updated_items[0]

    def add_entry_to_post(self, post_key: str) -> Dict[str, Any]:
        post = self._post_map.get(post_key)
        if not post:
            raise KeyError(f"포스트를 찾을 수 없습니다: {post_key}")
        entries = post.setdefault("entries", [])
        next_idx = max([int(e.get("entryIndex") or 0) for e in entries], default=0) + 1
        new_entry = {
            "entryId": f"{post_key}__e{next_idx}",
            "entryIndex": next_idx,
            "wineName": "",
            "vintage": "",
            "eventDate": post.get("headerEventDate") or post.get("postedDate"),
            "companions": post.get("headerCompanions") or "",
            "occasion": post.get("headerOccasion") or "",
            "priceMemo": "",
            "tastingNote": "",
            "rating": None,
            "ratingReason": "수동 추가",
            "candidates": [],
            "selectedTastingId": None,
            "decision": "pending",
            "source": "manual",
            "aiApplied": False,
        }
        entries.append(new_entry)
        self._rebuild_indexes()
        self.save_session()
        return post

    def delete_entry(self, entry_id: str) -> Dict[str, Any]:
        pair = self._entry_map.get(entry_id)
        if not pair:
            raise KeyError(f"항목을 찾을 수 없습니다: {entry_id}")
        post, _ = pair
        post["entries"] = [e for e in post.get("entries", []) if e.get("entryId") != entry_id]
        self._rebuild_indexes()
        self.save_session()
        return post

    def export_merged_db(self, out_path: Path) -> Tuple[Path, Dict[str, int]]:
        merged, summary = build_merged_wine_db(self.orig_db, self.session)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        tmp = out_path.with_suffix(".json.part")
        tmp.write_text(json.dumps(merged, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, out_path)
        return out_path, summary

    def get_public_state(self) -> Dict[str, Any]:
        consumed_public = [
            {
                "tastingId": r["tastingId"],
                "wineId": r["wineId"],
                "wineName": r["wineName"],
                "color": r["color"],
                "vintage": r["vintage"],
                "eventDate": r.get("eventDate"),
                "memo": r.get("memo") or "",
            }
            for r in self.consumed_index
        ]
        posts_public = []
        for p in self.session.get("posts", []):
            posts_public.append(
                {
                    "postKey": p["postKey"],
                    "account": p["account"],
                    "postedDate": p.get("postedDate"),
                    "headerEventDate": p.get("headerEventDate"),
                    "caption": p.get("caption") or "",
                    "mediaCount": len(p.get("mediaPaths") or []),
                    "category": p.get("category"),
                    "categoryReason": p.get("categoryReason"),
                    "needsAiReview": bool(p.get("needsAiReview", False)),
                    "aiApplied": bool(p.get("aiApplied", False)),
                    "entries": p.get("entries", []),
                }
            )
        wines_index = build_wine_list_index(
            self.orig_db,
            self.session,
            work_dir=self.work_dir,
            _ai_tid_to_post=self._ai_tid_to_post,
        )
        return {
            "wines": wines_index,
            "posts": posts_public,
            "consumedRecords": consumed_public,
            "historyRecords": self.history_index,
            "aiPromptsDir": str(self.ai_prompts_dir),
        }


# ---------------------------------------------------------------------------
# 127.0.0.1 Local Review Web UI
# ---------------------------------------------------------------------------


REVIEW_HTML_TEMPLATE = """<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>JH Wine Forest — 와인 리스트 기준 인스타 후기 검수</title>
<style>
  :root {
    --bg: #0f1612;
    --panel: #17211c;
    --panel-2: #1f2d26;
    --panel-3: #24352c;
    --border: #2e4037;
    --text: #eef3ef;
    --muted: #9eb0a5;
    --accent: #3f9164;
    --warn: #d4a338;
    --danger: #c95252;
    --gold: #eab308;
    --blue: #38bdf8;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Pretendard", sans-serif; background: var(--bg); color: var(--text); }
  header {
    position: sticky; top: 0; z-index: 20;
    display: flex; flex-wrap: wrap; gap: 10px; align-items: center; justify-content: space-between;
    padding: 12px 18px; background: rgba(15,22,18,0.95); border-bottom: 1px solid var(--border); backdrop-filter: blur(8px);
  }
  .brand { font-weight: 700; font-size: 15px; }
  .toolbar, .row-flex { display: flex; gap: 8px; flex-wrap: wrap; align-items: center; }
  button, select, input, textarea {
    font: inherit; border-radius: 8px; border: 1px solid var(--border); background: var(--panel-2); color: var(--text); padding: 7px 10px;
  }
  button { cursor: pointer; font-weight: 600; font-size: 13px; }
  button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.warn { background: #6b531c; border-color: var(--warn); color: #fde68a; }
  button.danger { background: #5a2323; border-color: var(--danger); color: #fecaca; }
  button.link-btn { background: #1e3347; border-color: #38bdf8; color: #bae6fd; }
  button.tab-active { background: var(--accent); border-color: var(--accent); color: #fff; }
  button.sub-active { outline: 2px solid var(--gold); background: #3b3519; color: #fef08a; }
  button.active { outline: 2px solid var(--gold); background: #3b3519; color: #fef08a; }
  main { padding: 16px 18px 48px; max-width: 1280px; margin: 0 auto; }
  .hidden { display: none !important; }
  .status-banner {
    margin-bottom: 12px; padding: 10px 14px; border-radius: 10px; background: var(--panel); border: 1px solid var(--border);
    font-size: 13px; color: var(--muted);
  }
  .filter-panel {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 12px 14px;
    display: flex; flex-direction: column; gap: 10px; margin-bottom: 14px;
  }
  .wine-list { display: flex; flex-direction: column; gap: 12px; }
  .wine-card {
    background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 14px;
    display: flex; flex-direction: column; gap: 10px;
  }
  .wine-card.approved { border-color: var(--accent); }
  .wine-card.hold { border-color: var(--warn); }
  .wine-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .wine-title { font-size: 16px; font-weight: 700; }
  .small { font-size: 12px; color: var(--muted); }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #263930; color: #b7ebd0; }
  .badge.consumed { background: #4a212b; color: #fecdd3; }
  .badge.gifted { background: #4a3520; color: #fcd38d; }
  .badge.instock { background: #1e3a3a; color: #99f6e4; }
  .badge.ref { background: #2d3240; color: #cbd5e1; }
  .badge.ai { background: #1e3347; color: #bae6fd; }
  .badge.warn { background: #5a3c12; color: #fde68a; }
  .review-box {
    background: var(--panel-2); border: 1px solid var(--border); border-radius: 10px; padding: 12px;
    display: flex; flex-direction: column; gap: 8px;
  }
  .candidates-box {
    background: #131c17; border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px;
    display: flex; flex-direction: column; gap: 8px;
  }
  .cand-card {
    background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px;
    display: flex; flex-direction: column; gap: 6px;
  }
  .rating-bar { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; }
  .rating-btn { padding: 4px 8px; font-size: 12px; }
  .thumb-strip { display: flex; gap: 6px; overflow-x: auto; }
  .thumb-strip img { width: 64px; height: 80px; object-fit: cover; border-radius: 6px; border: 1px solid var(--border); cursor: zoom-in; }
  .caption-box {
    background: var(--bg); border: 1px solid var(--border); border-radius: 8px; padding: 10px;
    font-size: 13px; line-height: 1.55; white-space: pre-wrap; max-height: 360px; overflow-y: auto; color: var(--text);
  }
  .modal-backdrop {
    position: fixed; inset: 0; z-index: 100; background: rgba(6,10,8,0.84);
    display: flex; align-items: center; justify-content: center; padding: 20px; backdrop-filter: blur(4px);
  }
  .modal-dialog {
    background: var(--panel); border: 1px solid var(--border); border-radius: 14px;
    max-width: 860px; width: 100%; max-height: 90vh; overflow-y: auto; padding: 16px;
    display: flex; flex-direction: column; gap: 10px;
  }
</style>
</head>
<body>
<header>
  <div class="brand">JH Wine Forest — 와인 리스트 기준 인스타 후기 · 별점 검수</div>
  <div class="toolbar">
    <span id="summaryPill" class="small">로딩 중...</span>
    <button id="btnOpenAiModal" class="warn" type="button">🤖 AI 답변 JSON 적용</button>
    <button id="btnSave" type="button">중간 저장</button>
    <button id="btnExportDb" class="primary" type="button">병합된 wine_db.json 내보내기</button>
  </div>
</header>
<main>
  <div id="statusBanner" class="status-banner">준비 중...</div>
  <div class="filter-panel">
    <div id="statusTabsBar" class="row-flex"></div>
    <div id="bottleSubBar" class="row-flex"></div>
    <div class="row-flex">
      <input id="searchInput" type="text" placeholder="와인명 / 생산자 / 산지 / 빈티지 / 후기 검색..." style="min-width:280px;flex:1;" />
      <label class="small" style="display:flex;align-items:center;gap:6px;cursor:pointer;">
        <input id="chkOnlyCand" type="checkbox" />
        <span>인스타 동일 빈티지 추천 후보 있음만 보기</span>
      </label>
      <span id="visibleCountSpan" class="small"></span>
    </div>
  </div>
  <div id="wineList" class="wine-list"></div>
</main>

<div id="postViewerModal" class="modal-backdrop hidden" role="dialog" aria-modal="true">
  <div class="modal-dialog">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <strong id="postViewerTitle">인스타 후기 원문</strong>
      <button id="btnClosePostViewer" type="button">닫기</button>
    </div>
    <div id="postViewerMeta" class="small"></div>
    <div id="postViewerThumbs" class="thumb-strip"></div>
    <div id="postViewerCaption" class="caption-box"></div>
  </div>
</div>

<div id="instaSearchModal" class="modal-backdrop hidden" role="dialog" aria-modal="true">
  <div class="modal-dialog">
    <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;">
      <strong id="instaSearchTitle">인스타 전체 글에서 직접 연결</strong>
      <button id="btnCloseInstaSearch" type="button">닫기</button>
    </div>
    <div id="instaSearchSub" class="small"></div>
    <input id="instaModalSearchInput" type="text" placeholder="인스타 캡션 / 와인명 / 날짜(YYYY-MM) 검색..." style="width:100%;" />
    <div id="instaSearchResults" class="wine-list"></div>
  </div>
</div>

<div id="aiModal" class="modal-backdrop hidden" role="dialog" aria-modal="true">
  <div class="modal-dialog">
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong>🤖 외부 채팅 AI 답변 JSON 붙여넣기 또는 파일 선택</strong>
      <button id="btnCloseAiModal" type="button">닫기</button>
    </div>
    <div class="small">ChatGPT / Gemini / Claude 가 출력한 <code>```json ... ```</code> 전체를 붙여넣거나 저장된 <code>.json</code> 파일을 불러오세요.</div>
    <div>
      <input id="aiJsonFileInput" type="file" accept=".json,.txt,application/json,text/plain" />
    </div>
    <textarea id="aiJsonTextarea" rows="12" style="width:100%;font-family:monospace;font-size:12px;" placeholder='{"schemaVersion":1,"matches":[{"tastingId":"...","postKey":"...","rating":4.5,"tastingNote":"..."}]}'></textarea>
    <div style="display:flex;justify-content:flex-end;gap:8px;">
      <button id="btnApplyAiJson" class="primary" type="button">검증 후 세션에 즉시 반영</button>
    </div>
  </div>
</div>

<div id="imgLightbox" class="modal-backdrop hidden" role="dialog" aria-modal="true">
  <div class="modal-dialog" style="max-width:640px;">
    <div style="display:flex;justify-content:space-between;align-items:center;">
      <strong id="imgLightboxTitle">사진 보기</strong>
      <button id="btnCloseImgLightbox" type="button">닫기</button>
    </div>
    <img id="imgLightboxEl" alt="인스타 사진" style="max-width:100%;max-height:72vh;object-fit:contain;border-radius:8px;" />
  </div>
</div>

<script>
(() => {
  const state = {
    wines: [],
    posts: [],
    postByKey: new Map(),
    statusTab: 'unresolved', // 'unresolved' | 'approved' | 'all'
    bottleFilter: 'ALL',     // 'ALL' | 'CONSUMED' | 'GIFTED' | 'IN_STOCK'
    searchQuery: '',
    onlyWithCandidates: false,
    visibleLimit: 80,
    instaSearchTargetWine: null,
  };

  const statusBanner = document.getElementById('statusBanner');
  const summaryPill = document.getElementById('summaryPill');
  const statusTabsBar = document.getElementById('statusTabsBar');
  const bottleSubBar = document.getElementById('bottleSubBar');
  const visibleCountSpan = document.getElementById('visibleCountSpan');
  const wineList = document.getElementById('wineList');

  const postViewerModal = document.getElementById('postViewerModal');
  const postViewerTitle = document.getElementById('postViewerTitle');
  const postViewerMeta = document.getElementById('postViewerMeta');
  const postViewerThumbs = document.getElementById('postViewerThumbs');
  const postViewerCaption = document.getElementById('postViewerCaption');

  const instaSearchModal = document.getElementById('instaSearchModal');
  const instaSearchTitle = document.getElementById('instaSearchTitle');
  const instaSearchSub = document.getElementById('instaSearchSub');
  const instaModalSearchInput = document.getElementById('instaModalSearchInput');
  const instaSearchResults = document.getElementById('instaSearchResults');

  const aiModal = document.getElementById('aiModal');
  const aiJsonTextarea = document.getElementById('aiJsonTextarea');
  const imgLightbox = document.getElementById('imgLightbox');
  const imgLightboxEl = document.getElementById('imgLightboxEl');
  const imgLightboxTitle = document.getElementById('imgLightboxTitle');

  function setStatus(msg) { statusBanner.textContent = msg; }

  async function apiJson(url, options) {
    const res = await fetch(url, options);
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '요청 실패');
    return data;
  }

  function wineReviewStatus(w) {
    return (w.reviewState && w.reviewState.status) || 'pending';
  }

  function matchesStatusTab(w, tab) {
    const st = wineReviewStatus(w);
    if (tab === 'unresolved') return st !== 'approved';
    if (tab === 'approved') return st === 'approved';
    return true;
  }

  function matchesBottleFilter(w, bf) {
    if (bf === 'CONSUMED') return Boolean(w.hasConsumed);
    if (bf === 'GIFTED') return Boolean(w.hasGifted);
    if (bf === 'IN_STOCK') return Boolean(w.hasInStock);
    return true;
  }

  function matchesSearch(w) {
    if (state.onlyWithCandidates && (!w.instaCandidates || w.instaCandidates.length === 0)) return false;
    const q = state.searchQuery.trim().toLowerCase();
    if (!q) return true;
    const rs = w.reviewState || {};
    const histText = [...(w.consumedTastings || []), ...(w.giftedTastings || [])]
      .map((t) => `${t.eventDate || ''} ${t.memo || ''} ${t.occasion || ''}`)
      .join(' ');
    const candText = (w.instaCandidates || [])
      .map((c) => `${c.wineName || ''} ${c.tastingNote || ''} ${c.postedDate || ''}`)
      .join(' ');
    const hay = `${w.wineName} ${w.producer} ${w.country} ${w.region} ${w.subRegion} ${w.vintage} ${rs.tastingNote || ''} ${histText} ${candText}`.toLowerCase();
    return hay.includes(q);
  }

  function updateSummary() {
    const total = state.wines.length;
    const approved = state.wines.filter((w) => wineReviewStatus(w) === 'approved').length;
    const unresolved = total - approved;
    const inStockWines = state.wines.filter((w) => w.hasInStock);
    const inStockApproved = inStockWines.filter((w) => wineReviewStatus(w) === 'approved').length;
    summaryPill.textContent = `와인 ${total}종 · 확정 ${approved} · 미결/보류 ${unresolved} · IN_STOCK 보유 ${inStockWines.length}종(후기 ${inStockApproved}종)`;
  }

  function renderFilterBars() {
    statusTabsBar.replaceChildren();
    bottleSubBar.replaceChildren();

    const tabs = [
      ['unresolved', '1. 미결/보류 전체'],
      ['approved', '2. 확정 전체'],
      ['all', '3. 모든 리스트의 와인 전체'],
    ];
    for (const [key, label] of tabs) {
      const cnt = state.wines.filter((w) => matchesStatusTab(w, key)).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      if (state.statusTab === key) btn.className = 'tab-active';
      btn.textContent = `${label} (${cnt})`;
      btn.addEventListener('click', () => {
        state.statusTab = key;
        state.visibleLimit = 80;
        renderAll();
      });
      statusTabsBar.appendChild(btn);
    }

    const baseList = state.wines.filter((w) => matchesStatusTab(w, state.statusTab));
    const subLbl = document.createElement('span');
    subLbl.className = 'small';
    subLbl.textContent = '보유/이력 필터:';
    bottleSubBar.appendChild(subLbl);

    const subs = [
      ['ALL', '전체'],
      ['CONSUMED', '🍷 소비'],
      ['GIFTED', '🎁 양도'],
      ['IN_STOCK', '📦 IN_STOCK'],
    ];
    for (const [key, label] of subs) {
      const cnt = baseList.filter((w) => matchesBottleFilter(w, key)).length;
      const btn = document.createElement('button');
      btn.type = 'button';
      if (state.bottleFilter === key) btn.className = 'sub-active';
      btn.textContent = `${label} (${cnt})`;
      btn.addEventListener('click', () => {
        state.bottleFilter = key;
        state.visibleLimit = 80;
        renderAll();
      });
      bottleSubBar.appendChild(btn);
    }
  }

  function openPostViewer(postKey) {
    const p = state.postByKey.get(postKey);
    if (!p) {
      postViewerTitle.textContent = '인스타 원문 없음';
      postViewerMeta.textContent = `postKey=${postKey} 게시물을 찾지 못했습니다.`;
      postViewerThumbs.replaceChildren();
      postViewerCaption.textContent = '';
      postViewerModal.classList.remove('hidden');
      return;
    }
    postViewerTitle.textContent = `@${p.account} · ${p.postedDate || '-'}`;
    postViewerMeta.textContent = `게시일: ${p.postedDate || '-'} · 음용추정일: ${p.headerEventDate || '-'} · postKey: ${p.postKey}`;
    postViewerThumbs.replaceChildren();
    for (let i = 0; i < Math.min(8, p.mediaCount || 0); i += 1) {
      const im = document.createElement('img');
      im.src = `/api/insta-photo/${encodeURIComponent(p.postKey)}/${i}`;
      im.alt = `photo-${i}`;
      im.addEventListener('click', () => {
        imgLightboxTitle.textContent = `${p.postedDate || ''} (@${p.account}) #${i + 1}`;
        imgLightboxEl.src = im.src;
        imgLightbox.classList.remove('hidden');
      });
      postViewerThumbs.appendChild(im);
    }
    postViewerCaption.textContent = p.caption || '(내용 없음)';
    postViewerModal.classList.remove('hidden');
  }

  async function saveWineReview(wine, patch) {
    const updatedWine = await apiJson('/api/wine-review', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wineId: wine.wineId, patch }),
    });
    Object.assign(wine, updatedWine);
    renderAll();
  }

  function renderInstaSearchModalResults() {
    const targetWine = state.instaSearchTargetWine;
    if (!targetWine) return;
    instaSearchResults.replaceChildren();
    const q = instaModalSearchInput.value.trim().toLowerCase();
    const matchedPosts = state.posts.filter((p) => {
      if (p.category !== 'wine') return false;
      if (!q) return true;
      const hay = `${p.postedDate || ''} ${p.headerEventDate || ''} ${p.caption || ''} ${(p.entries || []).map((e) => `${e.wineName} ${e.vintage}`).join(' ')}`.toLowerCase();
      return hay.includes(q);
    });

    if (matchedPosts.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'status-banner';
      empty.textContent = '검색 결과가 없습니다.';
      instaSearchResults.appendChild(empty);
      return;
    }

    for (const p of matchedPosts.slice(0, 40)) {
      const card = document.createElement('div');
      card.className = 'cand-card';

      const head = document.createElement('div');
      head.className = 'row-flex';
      head.style.justifyContent = 'space-between';
      const meta = document.createElement('span');
      meta.className = 'small';
      meta.textContent = `@${p.account} · 게시 ${p.postedDate || '-'} · 음용추정 ${p.headerEventDate || '-'}`;
      head.appendChild(meta);

      const viewBtn = document.createElement('button');
      viewBtn.type = 'button';
      viewBtn.className = 'link-btn';
      viewBtn.textContent = '📖 원문·사진 보기';
      viewBtn.addEventListener('click', () => openPostViewer(p.postKey));
      head.appendChild(viewBtn);
      card.appendChild(head);

      const capPreview = document.createElement('div');
      capPreview.className = 'small';
      capPreview.style.color = 'var(--text)';
      capPreview.style.whiteSpace = 'pre-wrap';
      capPreview.textContent = String(p.caption || '').slice(0, 260) + (String(p.caption || '').length > 260 ? '…' : '');
      card.appendChild(capPreview);

      const entries = p.entries || [];
      if (entries.length > 0) {
        for (const e of entries) {
          const eRow = document.createElement('div');
          eRow.className = 'row-flex';
          eRow.style.justifyContent = 'space-between';
          eRow.style.paddingTop = '4px';
          eRow.style.borderTop = '1px solid var(--border)';

          const leftInfo = document.createElement('div');
          leftInfo.className = 'row-flex';
          const eTitle = document.createElement('span');
          eTitle.style.fontWeight = '600';
          eTitle.style.fontSize = '13px';
          eTitle.textContent = `${e.wineName || '(와인명 미추출)'} (${e.vintage || '빈티지미상'})`;
          leftInfo.appendChild(eTitle);

          if (String(e.vintage || '').toUpperCase() !== String(targetWine.vintage || '').toUpperCase()) {
            const wBadge = document.createElement('span');
            wBadge.className = 'badge warn';
            wBadge.textContent = `⚠️ 빈티지 다름 (${e.vintage || '미상'} ≠ ${targetWine.vintage})`;
            leftInfo.appendChild(wBadge);
          }
          if (e.rating !== null && e.rating !== undefined) {
            const rBadge = document.createElement('span');
            rBadge.className = 'badge ai';
            rBadge.textContent = `★ ${e.rating}`;
            leftInfo.appendChild(rBadge);
          }
          eRow.appendChild(leftInfo);

          const pickBtn = document.createElement('button');
          pickBtn.type = 'button';
          pickBtn.className = 'primary';
          pickBtn.textContent = '✅ 이 후기로 확정';
          pickBtn.addEventListener('click', async () => {
            await saveWineReview(targetWine, {
              status: 'approved',
              matchedPostKey: p.postKey,
              matchedEntryId: e.entryId,
              rating: e.rating,
              tastingNote: e.tastingNote || p.caption || '',
              companions: e.companions || '',
              occasion: e.occasion || '',
              eventDate: e.eventDate || p.headerEventDate || p.postedDate || null,
            });
            instaSearchModal.classList.add('hidden');
            setStatus(`연결 완료: ${targetWine.wineName} (${targetWine.vintage}) ← ${p.postedDate || ''}`);
          });
          eRow.appendChild(pickBtn);
          card.appendChild(eRow);
        }
      } else {
        const pickPostBtn = document.createElement('button');
        pickPostBtn.type = 'button';
        pickPostBtn.className = 'primary';
        pickPostBtn.textContent = '✅ 이 글 전체로 확정';
        pickPostBtn.addEventListener('click', async () => {
          await saveWineReview(targetWine, {
            status: 'approved',
            matchedPostKey: p.postKey,
            matchedEntryId: null,
            tastingNote: p.caption || '',
            eventDate: p.headerEventDate || p.postedDate || null,
          });
          instaSearchModal.classList.add('hidden');
          setStatus(`연결 완료: ${targetWine.wineName} (${targetWine.vintage}) ← ${p.postedDate || ''}`);
        });
        card.appendChild(pickPostBtn);
      }

      instaSearchResults.appendChild(card);
    }
  }

  function openInstaSearchModal(wine) {
    state.instaSearchTargetWine = wine;
    instaSearchTitle.textContent = `인스타 전체에서 연결: ${wine.wineName} (${wine.vintage})`;
    instaSearchSub.textContent = wine.canMergeToDb
      ? '원하는 인스타 후기를 선택해 확정하면 DB(소비/양도)에 반영할 수 있습니다.'
      : '📦 IN_STOCK 전용 와인입니다. 검수 화면 참고용으로만 연결되며 wine_db.json에는 기록되지 않습니다.';
    const words = String(wine.wineName || '').trim().split(/\\s+/).filter((x) => x.length >= 2);
    instaModalSearchInput.value = words.slice(0, 2).join(' ') || wine.wineName || '';
    renderInstaSearchModalResults();
    instaSearchModal.classList.remove('hidden');
  }

  function renderWineList() {
    wineList.replaceChildren();
    const visible = state.wines.filter(
      (w) => matchesStatusTab(w, state.statusTab) && matchesBottleFilter(w, state.bottleFilter) && matchesSearch(w)
    );
    visibleCountSpan.textContent = `표시 ${visible.length}종`;

    if (visible.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'status-banner';
      empty.textContent = '현재 필터 조건에 해당하는 와인이 없습니다.';
      wineList.appendChild(empty);
      return;
    }

    for (const w of visible.slice(0, state.visibleLimit)) {
      const rs = w.reviewState || {};
      const st = rs.status || 'pending';
      const card = document.createElement('div');
      card.className = `wine-card ${st}`;

      // Header
      const head = document.createElement('div');
      head.className = 'wine-head';
      const titleWrap = document.createElement('div');

      const title = document.createElement('div');
      title.className = 'wine-title';
      title.textContent = `[${w.color}] ${w.wineName} (${w.vintage})`;
      titleWrap.appendChild(title);

      const sub = document.createElement('div');
      sub.className = 'small';
      sub.textContent = [w.producer, w.country, w.region, w.subRegion].filter(Boolean).join(' · ');
      titleWrap.appendChild(sub);
      head.appendChild(titleWrap);

      const badgeRow = document.createElement('div');
      badgeRow.className = 'row-flex';
      if (w.consumedCount > 0) {
        const b = document.createElement('span');
        b.className = 'badge consumed';
        b.textContent = `🍷 소비 ${w.consumedCount}병`;
        badgeRow.appendChild(b);
      }
      if (w.giftedCount > 0) {
        const b = document.createElement('span');
        b.className = 'badge gifted';
        b.textContent = `🎁 양도 ${w.giftedCount}병`;
        badgeRow.appendChild(b);
      }
      if (w.inStockCount > 0) {
        const b = document.createElement('span');
        b.className = 'badge instock';
        b.textContent = `📦 IN_STOCK ${w.inStockCount}병`;
        badgeRow.appendChild(b);
      }
      if (!w.canMergeToDb) {
        const b = document.createElement('span');
        b.className = 'badge ref';
        b.textContent = '참고 전용 (DB 내보내기 제외)';
        badgeRow.appendChild(b);
      }
      const stBadge = document.createElement('span');
      stBadge.className = st === 'approved' ? 'badge' : (st === 'hold' ? 'badge warn' : 'badge ref');
      stBadge.textContent = st === 'approved' ? '✅ 확정됨' : (st === 'hold' ? '⏸️ 보류' : '⬜ 미결');
      badgeRow.appendChild(stBadge);
      head.appendChild(badgeRow);
      card.appendChild(head);

      // DB history memos strip
      const allHist = [...(w.consumedTastings || []), ...(w.giftedTastings || [])];
      if (allHist.length > 0) {
        const histLine = document.createElement('div');
        histLine.className = 'small';
        histLine.textContent = 'DB 이력: ' + allHist.slice(0, 4).map((t) => {
          const kind = t.type === 'GIFTED' ? '양도' : '소비';
          return `[${kind} ${t.eventDate || '날짜미상'}${t.memo ? ' · ' + t.memo.slice(0, 22) : ''}]`;
        }).join(', ') + (allHist.length > 4 ? ` 외 ${allHist.length - 4}건` : '');
        card.appendChild(histLine);
      }

      // Matched / Editable review box
      const revBox = document.createElement('div');
      revBox.className = 'review-box';

      const revTop = document.createElement('div');
      revTop.className = 'row-flex';
      revTop.style.justifyContent = 'space-between';

      const revLbl = document.createElement('span');
      revLbl.className = 'small';
      if (rs.matchedPostKey) {
        const mp = state.postByKey.get(rs.matchedPostKey);
        revLbl.textContent = `🔗 매칭된 인스타 후기: @${mp ? mp.account : '-'} (${mp && mp.postedDate ? mp.postedDate : rs.matchedPostKey})`;
      } else if (st === 'approved') {
        revLbl.textContent = '📝 DB에 저장된 후기 (연결된 인스타 포스트 정보 없음)';
      } else {
        revLbl.textContent = '✏️ 직접 입력하거나 아래 추천 후보에서 선택해 확정하세요.';
      }
      revTop.appendChild(revLbl);

      if (rs.matchedPostKey) {
        const viewMatchedBtn = document.createElement('button');
        viewMatchedBtn.type = 'button';
        viewMatchedBtn.className = 'link-btn';
        viewMatchedBtn.textContent = '📖 매칭된 인스타 후기 원문·사진 보기';
        viewMatchedBtn.addEventListener('click', () => openPostViewer(rs.matchedPostKey));
        revTop.appendChild(viewMatchedBtn);
      }
      revBox.appendChild(revTop);

      // Rating bar
      const rBar = document.createElement('div');
      rBar.className = 'rating-bar';
      const rTitle = document.createElement('span');
      rTitle.className = 'small';
      rTitle.textContent = '별점:';
      rBar.appendChild(rTitle);
      let draftRating = rs.rating ?? null;
      const ratingButtons = [];
      for (const val of [2.0, 2.5, 3.0, 3.5, 4.0, 4.5, 5.0]) {
        const rb = document.createElement('button');
        rb.type = 'button';
        rb.className = 'rating-btn' + (draftRating === val ? ' active' : '');
        rb.textContent = val.toFixed(1);
        rb.addEventListener('click', () => {
          draftRating = (draftRating === val ? null : val);
          saveWineReview(w, { rating: draftRating });
        });
        ratingButtons.push(rb);
        rBar.appendChild(rb);
      }
      const clearRb = document.createElement('button');
      clearRb.type = 'button';
      clearRb.className = 'rating-btn';
      clearRb.textContent = '미평가';
      clearRb.addEventListener('click', () => saveWineReview(w, { rating: null }));
      rBar.appendChild(clearRb);
      revBox.appendChild(rBar);

      const noteTa = document.createElement('textarea');
      noteTa.rows = 2;
      noteTa.placeholder = '시음 후기 (수정 후 확정 저장 또는 보류 클릭)';
      noteTa.value = rs.tastingNote || '';
      revBox.appendChild(noteTa);

      const actRow = document.createElement('div');
      actRow.className = 'row-flex';

      const btnApprove = document.createElement('button');
      btnApprove.type = 'button';
      btnApprove.className = st === 'approved' ? 'primary' : '';
      btnApprove.textContent = w.canMergeToDb ? '✅ 확정 저장' : '✅ 참고용 확정';
      btnApprove.addEventListener('click', () => {
        saveWineReview(w, {
          status: 'approved',
          tastingNote: noteTa.value,
          rating: draftRating,
        });
      });
      actRow.appendChild(btnApprove);

      const btnHold = document.createElement('button');
      btnHold.type = 'button';
      btnHold.className = st === 'hold' ? 'warn' : '';
      btnHold.textContent = '⏸️ 보류';
      btnHold.addEventListener('click', () => {
        saveWineReview(w, {
          status: 'hold',
          tastingNote: noteTa.value,
          rating: draftRating,
        });
      });
      actRow.appendChild(btnHold);

      if (st !== 'pending') {
        const btnReset = document.createElement('button');
        btnReset.type = 'button';
        btnReset.textContent = '↩️ 미결로 되돌리기';
        btnReset.addEventListener('click', () => {
          saveWineReview(w, { status: 'pending', matchedPostKey: null, matchedEntryId: null });
        });
        actRow.appendChild(btnReset);
      }

      const btnManualSearch = document.createElement('button');
      btnManualSearch.type = 'button';
      btnManualSearch.textContent = '🔎 인스타 전체에서 직접 검색해 연결';
      btnManualSearch.addEventListener('click', () => openInstaSearchModal(w));
      actRow.appendChild(btnManualSearch);

      revBox.appendChild(actRow);
      card.appendChild(revBox);

      // Strict same-vintage candidates
      const cands = w.instaCandidates || [];
      if (cands.length > 0) {
        const candSection = document.createElement('div');
        candSection.className = 'candidates-box';
        const candTitle = document.createElement('div');
        candTitle.className = 'small';
        candTitle.textContent = `동일 빈티지(${w.vintage}) 인스타 추천 후기 ${cands.length}건`;
        candSection.appendChild(candTitle);

        for (const c of cands) {
          const cc = document.createElement('div');
          cc.className = 'cand-card';

          const ch = document.createElement('div');
          ch.className = 'row-flex';
          ch.style.justifyContent = 'space-between';

          const cLeft = document.createElement('div');
          cLeft.className = 'row-flex';
          const scBadge = document.createElement('span');
          scBadge.className = 'badge ai';
          scBadge.textContent = `추천 ${c.score}점`;
          cLeft.appendChild(scBadge);

          const cInfo = document.createElement('span');
          cInfo.style.fontWeight = '600';
          cInfo.style.fontSize = '13px';
          cInfo.textContent = `${c.postedDate || '-'} (@${c.account}) · ${c.wineName || '-'} (${c.vintage || '-'})` + (c.rating !== null && c.rating !== undefined ? ` · ★ ${c.rating}` : '');
          cLeft.appendChild(cInfo);
          ch.appendChild(cLeft);

          const cBtns = document.createElement('div');
          cBtns.className = 'row-flex';
          const viewCBtn = document.createElement('button');
          viewCBtn.type = 'button';
          viewCBtn.className = 'link-btn';
          viewCBtn.textContent = '📖 원문 보기';
          viewCBtn.addEventListener('click', () => openPostViewer(c.postKey));
          cBtns.appendChild(viewCBtn);

          const useCBtn = document.createElement('button');
          useCBtn.type = 'button';
          useCBtn.className = 'primary';
          useCBtn.textContent = '✅ 이 후기로 확정';
          useCBtn.addEventListener('click', async () => {
            await saveWineReview(w, {
              status: 'approved',
              matchedPostKey: c.postKey,
              matchedEntryId: c.entryId,
              rating: c.rating,
              tastingNote: c.tastingNote || '',
              companions: c.companions || '',
              occasion: c.occasion || '',
              eventDate: c.eventDate || c.postedDate || null,
            });
            setStatus(`연결 확정: ${w.wineName} (${w.vintage}) ← ${c.postedDate || ''}`);
          });
          cBtns.appendChild(useCBtn);
          ch.appendChild(cBtns);
          cc.appendChild(ch);

          if (c.tastingNote) {
            const cn = document.createElement('div');
            cn.className = 'small';
            cn.style.color = 'var(--text)';
            cn.textContent = c.tastingNote;
            cc.appendChild(cn);
          }

          if ((c.mediaCount || 0) > 0) {
            const strip = document.createElement('div');
            strip.className = 'thumb-strip';
            for (let i = 0; i < Math.min(4, c.mediaCount); i += 1) {
              const im = document.createElement('img');
              im.loading = 'lazy';
              im.src = `/api/insta-photo/${encodeURIComponent(c.postKey)}/${i}`;
              im.alt = `${c.postKey} #${i + 1}`;
              im.addEventListener('click', () => {
                imgLightboxTitle.textContent = `${c.postedDate || ''} (@${c.account}) #${i + 1}`;
                imgLightboxEl.src = im.src;
                imgLightbox.classList.remove('hidden');
              });
              strip.appendChild(im);
            }
            cc.appendChild(strip);
          }
          candSection.appendChild(cc);
        }
        card.appendChild(candSection);
      }

      wineList.appendChild(card);
    }

    if (visible.length > state.visibleLimit) {
      const moreBtn = document.createElement('button');
      moreBtn.type = 'button';
      moreBtn.textContent = `더 보기 (${state.visibleLimit} / ${visible.length}종 표시 중)`;
      moreBtn.addEventListener('click', () => {
        state.visibleLimit += 80;
        renderWineList();
      });
      wineList.appendChild(moreBtn);
    }
  }

  function renderAll() {
    updateSummary();
    renderFilterBars();
    renderWineList();
  }

  document.getElementById('searchInput').addEventListener('input', (e) => {
    state.searchQuery = e.target.value;
    state.visibleLimit = 80;
    renderWineList();
  });
  document.getElementById('chkOnlyCand').addEventListener('change', (e) => {
    state.onlyWithCandidates = e.target.checked;
    state.visibleLimit = 80;
    renderWineList();
  });
  instaModalSearchInput.addEventListener('input', renderInstaSearchModalResults);
  document.getElementById('btnClosePostViewer').addEventListener('click', () => postViewerModal.classList.add('hidden'));
  document.getElementById('btnCloseInstaSearch').addEventListener('click', () => instaSearchModal.classList.add('hidden'));
  document.getElementById('btnCloseAiModal').addEventListener('click', () => aiModal.classList.add('hidden'));
  document.getElementById('btnCloseImgLightbox').addEventListener('click', () => imgLightbox.classList.add('hidden'));

  document.getElementById('btnOpenAiModal').addEventListener('click', () => {
    aiJsonTextarea.value = '';
    const fi = document.getElementById('aiJsonFileInput');
    if (fi) fi.value = '';
    aiModal.classList.remove('hidden');
  });
  document.getElementById('aiJsonFileInput').addEventListener('change', (evt) => {
    const file = evt.target.files && evt.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => { aiJsonTextarea.value = String(reader.result || ''); };
    reader.readAsText(file, 'utf-8');
  });
  document.getElementById('btnApplyAiJson').addEventListener('click', async () => {
    try {
      const res = await apiJson('/api/apply-ai-json', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rawText: aiJsonTextarea.value }),
      });
      aiModal.classList.add('hidden');
      await loadState();
      setStatus(`AI 응답 반영 완료: 포스트 ${res.updatedPosts}건 · 항목 ${res.updatedEntries}건`);
    } catch (err) {
      setStatus('AI JSON 적용 오류: ' + err.message);
    }
  });

  document.getElementById('btnSave').addEventListener('click', async () => {
    const res = await apiJson('/api/save', { method: 'POST', body: '{}' });
    setStatus(`중간 저장 완료: ${res.path}`);
  });

  document.getElementById('btnExportDb').addEventListener('click', async () => {
    try {
      const res = await apiJson('/api/export', { method: 'POST', body: '{}' });
      const prop = res.summary.propagatedSiblings ? ` · 동일와인 전파 ${res.summary.propagatedSiblings}건` : '';
      setStatus(`병합된 wine_db.json 내보내기 완료 (${res.summary.updatedTastings}건 반영${prop}): ${res.outPath}`);
    } catch (err) {
      setStatus('내보내기 오류: ' + err.message);
    }
  });

  async function loadState() {
    const data = await apiJson('/api/state');
    state.wines = data.wines || [];
    state.posts = data.posts || [];
    state.postByKey = new Map(state.posts.map((p) => [p.postKey, p]));
    renderAll();
    setStatus(`로드 완료 · 와인 ${state.wines.length}종 · 인스타 게시물 ${state.posts.length}건`);
  }

  loadState().catch((err) => setStatus('로드 실패: ' + err.message));
})();
</script>
</body>
</html>"""


def create_review_server(
    pipeline: InstagramReviewPipeline,
    out_path: Path,
    port: int = 8766,
) -> ThreadingHTTPServer:
    """127.0.0.1 루프백 전용 인스타 후기 검수 HTTP 서버 생성."""

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:  # noqa: A002
            return

        def _send_json(self, status: int, payload: Dict[str, Any]) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(raw)

        def _send_bytes(self, status: int, ctype: str, data: bytes) -> None:
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

        def _read_json(self) -> Dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or 0)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            parsed = json.loads(raw.decode("utf-8") or "{}")
            return parsed if isinstance(parsed, dict) else {}

        def do_GET(self) -> None:  # noqa: N802
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path

            if path == "/" or path == "/index.html":
                self._send_bytes(200, "text/html; charset=utf-8", REVIEW_HTML_TEMPLATE.encode("utf-8"))
                return

            if path == "/api/state":
                self._send_json(200, pipeline.get_public_state())
                return

            if path.startswith("/api/insta-photo/"):
                parts = path[len("/api/insta-photo/") :].split("/", 1)
                if len(parts) != 2:
                    self._send_json(404, {"error": "invalid photo path"})
                    return
                pkey = urllib.parse.unquote(parts[0])
                try:
                    idx = int(parts[1])
                except ValueError:
                    self._send_json(400, {"error": "invalid index"})
                    return
                post = pipeline._post_map.get(pkey)
                mpaths = (post or {}).get("mediaPaths") or []
                if not post or idx < 0 or idx >= len(mpaths):
                    self._send_json(404, {"error": "photo not found"})
                    return
                fp = Path(mpaths[idx])
                if not fp.exists():
                    self._send_json(404, {"error": "photo file missing"})
                    return
                mime = mimetypes.guess_type(str(fp))[0] or "image/jpeg"
                self._send_bytes(200, mime, fp.read_bytes())
                return

            self._send_json(404, {"error": "not found"})

        def do_POST(self) -> None:  # noqa: N802
            path = urllib.parse.urlparse(self.path).path
            try:
                body = self._read_json()
                if path == "/api/wine-review":
                    res = pipeline.update_wine_review(str(body.get("wineId") or ""), body.get("patch") or {})
                    self._send_json(200, res)
                    return
                if path == "/api/entry":
                    res = pipeline.update_entry(str(body.get("entryId") or ""), body.get("patch") or {})
                    self._send_json(200, res)
                    return
                if path == "/api/post-add-entry":
                    res = pipeline.add_entry_to_post(str(body.get("postKey") or ""))
                    self._send_json(200, res)
                    return
                if path == "/api/post-delete-entry":
                    res = pipeline.delete_entry(str(body.get("entryId") or ""))
                    self._send_json(200, res)
                    return
                if path == "/api/apply-ai-json":
                    res = pipeline.apply_ai_text(str(body.get("rawText") or ""))
                    self._send_json(200, res)
                    return
                if path == "/api/generate-prompts":
                    res = pipeline.generate_ai_prompts()
                    self._send_json(200, res)
                    return
                if path == "/api/save":
                    saved = pipeline.save_session()
                    self._send_json(200, {"path": str(saved)})
                    return
                if path == "/api/export":
                    actual, summary = pipeline.export_merged_db(out_path)
                    self._send_json(200, {"outPath": str(actual), "summary": summary})
                    return
                self._send_json(404, {"error": "not found"})
            except KeyError as exc:
                self._send_json(404, {"error": str(exc)})
            except ValueError as exc:
                self._send_json(400, {"error": str(exc)})
            except Exception as exc:
                self._send_json(500, {"error": str(exc)})

    return ThreadingHTTPServer(("127.0.0.1", port), Handler)


# ---------------------------------------------------------------------------
# CLI Entrypoint
# ---------------------------------------------------------------------------


def parse_args(argv: Optional[List[str]] = None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="JH Wine Forest — 인스타그램 와인 후기 오프라인 임포터 & 외부 채팅 AI 프롬프트 생성기"
    )
    parser.add_argument(
        "--insta-dirs",
        nargs="+",
        default=[],
        help="인스타그램 내보내기 폴더 경로 (상위 폴더 또는 개별 계정 폴더, 복수 지정 가능)",
    )
    parser.add_argument("--db", required=True, help="최신 wine_db.json 경로")
    parser.add_argument(
        "--work-dir",
        default="./insta_review_work",
        help="중간 session.json 및 ai_prompts/ 작업 디렉터리 (프로젝트 밖 ~/Documents/... 권장)",
    )
    parser.add_argument(
        "--out",
        default="./wine_db_with_reviews.json",
        help="병합 후 내보낼 wine_db JSON 경로",
    )
    parser.add_argument(
        "--ai-batch-size",
        type=int,
        default=0,
        help="외부 채팅 AI 질문 파일당 포스트 수 (0=단일 파일 ai_prompt_all.txt 1개만 생성, 기본: 0)",
    )
    parser.add_argument(
        "--ai-scope",
        choices=["relevant", "all"],
        default="relevant",
        help="AI 질문 대상 범위: relevant(후보 매칭/다병 글 우선) 또는 all(와인글 전체)",
    )
    parser.add_argument(
        "--apply-ai-json",
        nargs="+",
        default=[],
        help="외부 AI 응답 JSON 텍스트 파일 경로(들) — 세션에 즉시 반영",
    )
    parser.add_argument(
        "--resume",
        default=None,
        help="기존 session.json 경로",
    )
    parser.add_argument(
        "--serve-only",
        action="store_true",
        help="재파싱 없이 기존 session.json만 열어 검수 서버 실행",
    )
    parser.add_argument(
        "--export",
        action="store_true",
        help="반영된 session.json 기준으로 --out 경로에 병합 DB를 즉시 내보내기",
    )
    parser.add_argument("--port", type=int, default=8766, help="로컬 리뷰 서버 포트 (기본: 8766)")
    parser.add_argument("--no-server", action="store_true", help="로컬 서버 실행 생략")
    parser.add_argument("--no-browser", action="store_true", help="브라우저 자동 열기 생략")
    args = parser.parse_args(argv)
    if not args.serve_only and not args.insta_dirs:
        parser.error("--insta-dirs 인자는 필수입니다 (--serve-only 시에만 생략 가능).")
    return args


def main(argv: Optional[List[str]] = None) -> None:
    args = parse_args(argv)
    work_dir = Path(args.work_dir).expanduser()
    resume_path = Path(args.resume).expanduser() if args.resume else (work_dir / "session.json")

    pipeline = InstagramReviewPipeline(
        insta_dirs=[Path(p) for p in args.insta_dirs],
        db_path=Path(args.db).expanduser(),
        work_dir=work_dir,
        ai_batch_size=args.ai_batch_size,
        ai_scope=args.ai_scope,
    )

    if args.serve_only:
        if not resume_path.exists():
            print(f"[오류] --serve-only 대상 session.json을 찾을 수 없습니다: {resume_path}", file=sys.stderr)
            sys.exit(1)
        pipeline.load_session(resume_path)
    else:
        if args.resume and resume_path.exists():
            pipeline.load_session(resume_path)
        pipeline.run_parse_and_match()
        prompt_res = pipeline.generate_ai_prompts()
        s = pipeline.session["summary"]
        print(
            f"[파싱 완료] 전체 {s.get('total', 0)}건 → 와인 {s.get('wine', 0)}건 / "
            f"연극 제외 {s.get('theater', 0)}건 / 기타 {s.get('other', 0)}건 "
            f"(분리 와인 {s.get('entries', 0)}건 · 초기 CONSUMED 매칭 {s.get('autoMatched', 0)}건)",
            flush=True,
        )
        print(
            f"[AI 질문 생성] {prompt_res['promptCount']}개 배치 파일 (대상 {prompt_res['postCount']}건) → {prompt_res['outDir']}",
            flush=True,
        )

    for reply_file in args.apply_ai_json:
        rf = Path(reply_file).expanduser()
        if not rf.exists():
            print(f"[경고] AI 응답 파일 없음: {rf}", file=sys.stderr)
            continue
        res = pipeline.apply_ai_text(rf.read_text(encoding="utf-8"))
        extra_parts: List[str] = []
        if res["rejectedTastingIds"]:
            extra_parts.append(f"차단 ID {len(res['rejectedTastingIds'])}건")
        if res.get("reassignedDuplicates"):
            extra_parts.append(f"형제병 재배정 {res['reassignedDuplicates']}건")
        if res.get("collisionPending"):
            extra_parts.append(f"단병 충돌 보류 {res['collisionPending']}건")
        if res.get("demotedOffline"):
            extra_parts.append(f"오프라인 규칙 양보 {res['demotedOffline']}건")
        extra_str = (" · " + " · ".join(extra_parts)) if extra_parts else ""
        print(
            f"[AI 반영: {rf.name}] 포스트 {res['updatedPosts']}건 · 항목 {res['updatedEntries']}건 · DB매칭 {res['matchedEntries']}건"
            + extra_str,
            flush=True,
        )

    out_path = Path(args.out).expanduser()
    if args.export:
        exported_path, exp_summary = pipeline.export_merged_db(out_path)
        prop = exp_summary.get("propagatedSiblings", 0)
        prop_str = f" · 동일와인·빈티지 전파 {prop}건" if prop else ""
        print(
            f"[병합 내보내기 완료] {exported_path} "
            f"(테이스팅 {exp_summary['updatedTastings']}건 · 노트 {exp_summary['notesAdded']}건 · 별점 {exp_summary['ratingsAdded']}건{prop_str})",
            flush=True,
        )

    if args.no_server:
        return

    server = create_review_server(pipeline, out_path=out_path, port=args.port)
    url = f"http://127.0.0.1:{server.server_address[1]}/"
    print(f"[검수 서버] {url} (종료: Ctrl+C)", flush=True)
    if not args.no_browser:
        webbrowser.open(url)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[종료] 검수 서버를 닫습니다.", flush=True)
    finally:
        pipeline.save_session()
        server.server_close()


if __name__ == "__main__":
    main()
