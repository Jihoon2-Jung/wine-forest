#!/usr/bin/env python3
"""
wine_db.json의 모든 와인(wines 배열)에 대해 포도 품종 배열(grapes: string[], 주품종 우선 순서)만
산출·정규화해 새 JSON으로 저장하는 스크립트.

2가지 실행 모드 지원:
1) Gemini 웹 채팅창 복붙 배치 모드 (완전 무료 · API 키/패키지 불필요):
   - 분할 프롬프트 생성: python scripts/update_grapes.py --export-chat-prompts --batch-size 35
   - 답변 JSON 반영:     python scripts/update_grapes.py --apply-chat-json ../wine_db/grapes_chat_responses
2) Gemini API 자동 호출 모드 (google-genai 필요):
   - python scripts/update_grapes.py --model gemini-3.8-flash

원칙:
- wines[*].grapes 외의 모든 필드/구조는 절대 수정하지 않음(엄격 무결성 검증 포함).
- 동일 와인의 여러 빈티지는 기본으로 (와인명, 색상) 단위로 묶어 1회 조회·일괄 적용(--per-vintage로 해제 가능).
- 산출 근거(reason, confidence)와 중간 진행 상태는 별도 파일(grapes_checkpoint.json, grapes_review_report.csv)에만 기록.
- 429 / 5xx 발생 시 전역 쿨다운 + 지수 백오프(Jitter 포함)로 자동 재시도.
- Public 저장소 보안을 위해 개인 와인 JSON/CSV 기본 경로는 프로젝트 외부(../wine_db)로 격리.
"""

from __future__ import annotations

import argparse
import copy
import csv
import json
import os
import random
import re
import threading
import time
import unicodedata
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple


DEFAULT_MODEL = "gemini-4-hydrogen"
EXTERNAL_DATA_DIR = Path(__file__).resolve().parents[2] / "wine_db"
MAX_GRAPES_PER_WINE = 5

# src/services/domain/grapeDictionary.ts와 1:1 동기화된 표준 품종 사전
GRAPE_DICTIONARY: List[Tuple[str, Tuple[str, ...]]] = [
    ("카베르네 소비뇽", ("까베르네 소비뇽", "카베르네 쇼비뇽", "까베르네 쇼비뇽", "카베르네소비뇽", "까베르네소비뇽", "까쇼", "카쇼", "cabernet sauvignon", "cab sauv", "cabernet", "cs", "cab")),
    ("메를로", ("멜롯", "멜로", "메를롯", "merlot")),
    ("피노 누아", ("피노누아", "피노 느와", "피노느와", "피노 누아르", "슈패트부르군더", "pinot noir", "pinot nero", "spatburgunder", "spätburgunder", "blauburgunder", "pn")),
    ("시라", ("쉬라", "쉬라즈", "시라즈", "syrah", "shiraz")),
    ("그르나슈", ("그르나쉬", "그르나슈 누아", "가르나차", "가르나챠", "칸노나우", "grenache", "grenache noir", "garnacha", "garnacha tinta", "cannonau")),
    ("네비올로", ("nebbiolo", "spanna", "chiavennasca")),
    ("산지오베제", ("산지오베세", "산죠베제", "sangiovese", "sangiovese grosso", "prugnolo gentile", "morellino")),
    ("템프라니요", ("템프라닐로", "뗌쁘라니요", "틴토 피노", "틴타 데 토로", "tempranillo", "tinto fino", "tinta del pais", "tinta de toro", "cencibel", "ull de llebre", "tinta roriz", "aragonez")),
    ("말벡", ("말백", "malbec", "côt")),
    ("카베르네 프랑", ("까베르네 프랑", "카베르네프랑", "까베르네프랑", "카프", "까프", "cabernet franc", "cab franc", "cf")),
    ("프티 베르도", ("쁘띠 베르도", "쁘띠베르도", "프티베르도", "petit verdot", "pv")),
    ("피노 뫼니에", ("피노뫼니에", "뫼니에", "피노 뮤니에", "pinot meunier", "meunier", "schwarzriesling")),
    ("무르베드르", ("무르베드레", "모나스트렐", "마타로", "mourvedre", "mourvèdre", "monastrell", "mataro")),
    ("진판델", ("프리미티보", "zinfandel", "primitivo", "zin")),
    ("가메", ("가메이", "갸메", "gamay", "gamay noir")),
    ("카르메네르", ("까르메네르", "까르미네르", "카르미네르", "carmenere", "carménère")),
    ("카리냥", ("까리냥", "카리녜나", "마수엘로", "carignan", "carignane", "cariñena", "mazuelo", "carignano")),
    ("생소", ("쌩소", "신소", "cinsault", "cinsaut")),
    ("피노타주", ("피노타지", "피노타쥬", "pinotage")),
    ("타나", ("따나", "타낫", "tannat")),
    ("바르베라", ("바베라", "barbera")),
    ("돌체토", ("돌체또", "돌세토", "dolcetto")),
    ("코르비나", ("꼬르비나", "corvina", "corvina veronese")),
    ("코르비노네", ("꼬르비노네", "corvinone")),
    ("론디넬라", ("rondinella",)),
    ("몰리나라", ("molinara",)),
    ("몬테풀치아노", ("몬떼풀치아노", "montepulciano")),
    ("알리아니코", ("아글리아니코", "aglianico")),
    ("네로 다볼라", ("네로다볼라", "nero d'avola", "nero d avola")),
    ("네렐로 마스칼레제", ("네렐로 마스칼레세", "네렐로마스칼레제", "nerello mascalese")),
    ("네렐로 카푸치오", ("네렐로 까푸치오", "nerello cappuccio")),
    ("사그란티노", ("sagrantino",)),
    ("멘시아", ("멘씨아", "mencia", "mencía")),
    ("그라시아노", ("그라치아노", "graciano")),
    ("투리가 나시오날", ("투리가 나쇼날", "투리가나시오날", "touriga nacional")),
    ("투리가 프랑카", ("투리가프랑카", "touriga franca")),
    ("블라우프랜키쉬", ("블라우프랑키쉬", "블라우프랜키시", "렘베르거", "케크프란코스", "blaufrankisch", "blaufränkisch", "lemberger", "kekfrankos", "kékfrankos")),
    ("츠바이겔트", ("즈바이겔트", "zweigelt")),
    ("풀사르", ("플로사르", "poulsard", "ploussard")),
    ("트루소", ("트루쏘", "trousseau", "bastardo")),
    ("쁘띠 시라", ("프티 시라", "쁘띠쉬라", "petite sirah", "durif")),
    ("샤르도네", ("샤도네이", "샤도네", "샤르도네이", "샤르도내", "chardonnay", "chard")),
    ("소비뇽 블랑", ("쇼비뇽 블랑", "쇼비뇽블랑", "소비뇽블랑", "쇼블", "소블", "sauvignon blanc", "sauv blanc", "fume blanc", "fumé blanc", "sb")),
    ("리슬링", ("리즐링", "riesling")),
    ("슈냉 블랑", ("슈냉블랑", "슈낭 블랑", "슈낭블랑", "chenin blanc", "chenin", "steen", "pineau de la loire")),
    ("세미용", ("세밀용", "쎄미용", "semillon", "sémillon")),
    ("비오니에", ("비요니에", "viognier")),
    ("게뷔르츠트라미너", ("게부르츠트라미너", "게뷔르츠", "게부르츠", "gewurztraminer", "gewürztraminer", "traminer")),
    ("피노 그리", ("피노그리", "피노 그리지오", "피노그리지오", "그라우부르군더", "pinot gris", "pinot grigio", "grauburgunder", "rulander", "ruländer", "pg")),
    ("피노 블랑", ("피노블랑", "피노 비앙코", "바이스부르군더", "pinot blanc", "pinot bianco", "weissburgunder", "weißburgunder")),
    ("알리고테", ("알리고떼", "aligote", "aligoté")),
    ("뮈스카", ("머스캣", "모스카토", "모스까또", "뮈스까", "muscat", "moscato", "muscat blanc", "muscat blanc a petits grains", "muscat blanc à petits grains", "muscat de lunel", "muscat lunel", "muscat of alexandria", "sarga muskotály", "sárga muskotály")),
    ("뮈스카델", ("무스카델", "muscadelle")),
    ("마르산", ("마르산느", "마르싼", "marsanne")),
    ("루산", ("루산느", "루싼", "roussanne")),
    ("그르나슈 블랑", ("그르나쉬 블랑", "그르나슈블랑", "grenache blanc", "garnacha blanca")),
    ("물롱 드 부르고뉴", ("멜롱 드 부르고뉴", "뮈스카데", "melon de bourgogne", "muscadet")),
    ("사바냥", ("사바냉", "savagnin")),
    ("쁘띠 망생", ("프티 망생", "쁘띠망생", "petit manseng")),
    ("그로 망생", ("그로망생", "gros manseng")),
    ("글레라", ("glera",)),
    ("베르멘티노", ("베르멘띠노", "롤", "vermentino", "rolle")),
    ("코르테제", ("꼬르떼제", "cortese")),
    ("가르가네가", ("garganega",)),
    ("베르디키오", ("베르디끼오", "verdicchio")),
    ("트레비아노", ("우니 블랑", "트레비아노 토스카노", "trebbiano", "ugni blanc")),
    ("피아노", ("fiano",)),
    ("그레코", ("그레꼬", "greco", "greco di tufo")),
    ("아르네이스", ("아르네이즈", "arneis")),
    ("알바리뇨", ("알바리노", "알바리뉴", "albarino", "albariño", "alvarinho")),
    ("베르데호", ("verdejo",)),
    ("비우라", ("마카베오", "마카베우", "viura", "macabeo", "macabeu")),
    ("샤렐로", ("자렐로", "xarel-lo", "xarello", "xarel·lo")),
    ("파레야다", ("parellada",)),
    ("팔로미노", ("팔로미노 피노", "palomino", "palomino fino")),
    ("페드로 히메네스", ("페드로 히메네즈", "페드로히메네스", "pedro ximenez", "pedro ximénez", "px")),
    ("그뤼너 벨트리너", ("그뤼너 펠트리너", "그뤼너벨트리너", "그뤼너", "gruner veltliner", "grüner veltliner", "gv")),
    ("실바너", ("실바네르", "silvaner", "sylvaner")),
    ("뮐러 투르가우", ("뮐러투르가우", "muller-thurgau", "müller-thurgau", "muller thurgau")),
    ("푸르민트", ("퍼민트", "furmint")),
    ("하르슈레벨뤼", ("하르슐레벨루", "하르슈레벨루", "harslevelu", "hárslevelű")),
    ("오세루아", ("오세르와", "auxerrois", "auxerrois blanc")),
    ("토론테스", ("또론떼스", "torrontes", "torrontés")),
    ("콜롱바르", ("colombard",)),
    ("코슈", ("고슈", "koshu")),
]


def fold_key(raw: str) -> str:
    nfd = unicodedata.normalize("NFD", raw)
    stripped = "".join(ch for ch in nfd if not (0x0300 <= ord(ch) <= 0x036F))
    nfc = unicodedata.normalize("NFC", stripped).lower()
    nfc = (
        nfc.replace("ß", "ss")
        .replace("œ", "oe")
        .replace("æ", "ae")
        .replace("ø", "o")
        .replace("ł", "l")
        .replace("đ", "d")
    )
    nfc = re.sub(r"['’`\-_·.,/()]", " ", nfc)
    return re.sub(r"\s+", " ", nfc).strip()


def compact_fold_key(raw: str) -> str:
    return fold_key(raw).replace(" ", "")


ALIAS_TO_CANONICAL: Dict[str, str] = {}
for _canonical, _aliases in GRAPE_DICTIONARY:
    for _k in (_canonical, *_aliases):
        _f = fold_key(_k)
        if _f:
            ALIAS_TO_CANONICAL[_f] = _canonical
        _c = compact_fold_key(_k)
        if _c:
            ALIAS_TO_CANONICAL[_c] = _canonical


def normalize_grape_name(raw: str) -> str:
    cleaned = re.sub(r"\s+", " ", raw.strip())
    if not cleaned:
        return ""
    # "카베르네 소비뇽 (70%)" 또는 "70% Cabernet Sauvignon" 같은 비율 표기 제거
    cleaned = re.sub(r"\([^)]*%[^)]*\)", "", cleaned)
    cleaned = re.sub(r"\b\d+(?:\.\d+)?\s*%", "", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -·,/")
    if not cleaned or cleaned.lower() in {"null", "none", "unknown", "미상", "기타"}:
        return ""
    canonical = ALIAS_TO_CANONICAL.get(fold_key(cleaned)) or ALIAS_TO_CANONICAL.get(compact_fold_key(cleaned))
    if canonical:
        return canonical
    return cleaned[:60]


def normalize_grape_list(raw_list: Any, limit: int = MAX_GRAPES_PER_WINE) -> List[str]:
    if isinstance(raw_list, str):
        items: Sequence[Any] = re.split(r"[,/·;+]", raw_list)
    elif isinstance(raw_list, list):
        items = raw_list
    else:
        return []

    seen: set[str] = set()
    out: List[str] = []
    for item in items:
        if not isinstance(item, str):
            continue
        norm = normalize_grape_name(item)
        if not norm:
            continue
        key = compact_fold_key(norm)
        if not key or key in seen:
            continue
        seen.add(key)
        out.append(norm)
        if len(out) >= limit:
            break
    return out


def build_group_key(wine: Dict[str, Any], per_vintage: bool) -> str:
    if per_vintage:
        return str(wine["id"])
    name_norm = re.sub(r"\s+", " ", unicodedata.normalize("NFC", str(wine.get("name", ""))).strip()).lower()
    color = str(wine.get("color", "")).strip().upper()
    return f"{name_norm}|{color}"


class GlobalCooldown:
    """여러 워커 중 하나가 429를 만나면 전체 스레드가 함께 잠시 쉬도록 제어."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._until = 0.0

    def trigger(self, seconds: float) -> None:
        with self._lock:
            target = time.monotonic() + seconds
            if target > self._until:
                self._until = target

    def wait(self, stop_event: threading.Event) -> bool:
        while not stop_event.is_set():
            with self._lock:
                remaining = self._until - time.monotonic()
            if remaining <= 0:
                return True
            stop_event.wait(min(remaining, 0.5))
        return False


def format_duration(seconds: float) -> str:
    sec = max(0, int(seconds))
    mins, rem = divmod(sec, 60)
    hrs, mins = divmod(mins, 60)
    if hrs > 0:
        return f"{hrs:02d}:{mins:02d}:{rem:02d}"
    return f"{mins:02d}:{rem:02d}"


def build_prompt(wine: Dict[str, Any], vintages: Sequence[str]) -> str:
    name = wine.get("name", "")
    producer = wine.get("producer", "")
    country = wine.get("country", "")
    region = wine.get("region", "")
    sub_region = wine.get("subRegion", "")
    color = wine.get("color", "")
    vintage_str = ", ".join(vintages[:5]) if vintages else str(wine.get("vintage", ""))

    return f"""당신은 파인 와인 전문 소믈리에이자 와인 데이터 애널리스트입니다.
Google 검색을 활용해 아래 와인의 실제 포도 품종 구성(단일 품종 또는 블렌드)을 정확하게 산출하세요.

[와인 정보]
- 와인명: {name}
- 생산자: {producer or "미기입"}
- 국가/지역/세부지역: {country} / {region} / {sub_region or "미기입"}
- 색상 코드: {color} (R=레드, W=화이트, SP=스파클링, SW=스위트/주정강화, RO=로제)
- 참고 빈티지: {vintage_str}

[판단 규칙 — 반드시 준수]
1. 실제 공식 와인 정체성 우선: 입력된 와인명에 철자 오타가 있거나 지역이 축약되어 있어도, 검색으로 확인한 실제 와인(생산자·퀴베·아펠라시옹)의 공식 품종 구성을 기준으로 작성하세요.
2. 주품종 1순위(비중 내림차순): 배열의 첫 번째 요소(index 0)는 반드시 가장 비중이 높은 대표 주품종이어야 합니다.
3. 블렌드 정리: 블렌드 와인은 주요 품종 비중순으로 최대 {MAX_GRAPES_PER_WINE}개까지 기재하되, 1% 미만의 미미한 흔적 품종이나 "기타"는 제외하세요. 비율(%) 숫자는 적지 말고 품종명만 적으세요.
4. 한국어 표준 품종명 통일:
   - 레드: 카베르네 소비뇽, 메를로, 피노 누아, 시라, 그르나슈, 네비올로, 산지오베제, 템프라니요, 말벡, 카베르네 프랑, 프티 베르도, 피노 뫼니에, 무르베드르, 진판델, 가메, 카르메네르, 카리냥, 생소, 바르베라, 돌체토, 코르비나, 몬테풀치아노, 알리아니코, 네로 다볼라, 네렐로 마스칼레제, 투리가 나시오날 등
   - 화이트: 샤르도네, 소비뇽 블랑, 리슬링, 슈냉 블랑, 세미용, 비오니에, 게뷔르츠트라미너, 피노 그리, 피노 블랑, 알리고테, 뮈스카, 뮈스카델, 마르산, 루산, 그르나슈 블랑, 글레라, 베르멘티노, 가르가네가, 알바리뇨, 비우라, 팔로미노, 페드로 히메네스, 그뤼너 벨트리너, 푸르민트, 하르슈레벨뤼 등
5. 스타일·아펠라시옹 구분 주의:
   - 샴페인: Blanc de Blancs는 ["샤르도네"], Blanc de Noirs는 실제 품종(["피노 누아"] 또는 ["피노 누아", "피노 뫼니에"]), 일반 브륏/로제는 해당 퀴베의 실제 주품종 우선 블렌드.
   - 보르도: 좌안(메독/그라브)은 대체로 카베르네 소비뇽 주품종, 우안(생떼밀리옹/포므롤)은 메를로 또는 카베르네 프랑 주품종, 소테른/바르삭은 세미용 주품종.
   - 토스카나: 키안티/브루넬로는 산지오베제, 볼게리·슈퍼 투스칸은 해당 와인의 실제 블렌드(카베르네 소비뇽/메를로/산지오베제 등) 확인 필수.
   - 부르고뉴: 레드=피노 누아, 화이트=샤르도네(알리고테 표기 시 알리고테).

[출력 형식]
반드시 아래 JSON 형식만 출력하세요. 다른 설명 문구는 붙이지 마세요.
{{
  "grapes": ["카베르네 소비뇽", "메를로", "프티 베르도"],
  "confidence": "high",
  "reason": "공식 테크니컬 시트 기준 블렌드 근거를 한국어 1문장으로 요약"
}}
"""


def extract_json_object(text: str) -> Dict[str, Any]:
    cleaned = re.sub(r"```(?:json)?", "", text, flags=re.IGNORECASE).replace("```", "").strip()
    start_idx = cleaned.find("{")
    end_idx = cleaned.rfind("}")
    if start_idx == -1 or end_idx == -1 or end_idx <= start_idx:
        raise ValueError(f"JSON 객체를 찾을 수 없습니다: {cleaned[:200]}")
    return json.loads(cleaned[start_idx : end_idx + 1])


def classify_error(exc: Exception) -> str:
    code = getattr(exc, "code", None)
    msg = str(exc).lower()
    if code == 429 or any(k in msg for k in ("429", "resource_exhausted", "too many requests", "rate limit", "quota")):
        return "rate_limit"
    if code in {500, 502, 503, 504} or any(
        k in msg for k in ("500", "502", "503", "504", "unavailable", "internal", "deadline", "timed out", "connection")
    ):
        return "transient"
    return "other"


def query_grapes(
    client: Any,
    genai_types: Any,
    model_name: str,
    wine: Dict[str, Any],
    vintages: Sequence[str],
    cooldown: GlobalCooldown,
    stop_event: threading.Event,
    max_retries: int = 5,
    base_delay: float = 0.0,
    thinking_level: str = "",
) -> Dict[str, Any]:
    prompt = build_prompt(wine, vintages)
    last_err: Optional[Exception] = None

    config_kwargs: Dict[str, Any] = {
        "tools": [genai_types.Tool(google_search=genai_types.GoogleSearch())],
        "temperature": 0.1,
    }
    if thinking_level:
        config_kwargs["thinking_config"] = genai_types.ThinkingConfig(
            thinking_level=thinking_level.upper()
        )
    gen_config = genai_types.GenerateContentConfig(**config_kwargs)

    for attempt in range(1, max_retries + 1):
        if not cooldown.wait(stop_event):
            raise InterruptedError("사용자 중단 요청")

        if base_delay > 0 and stop_event.wait(base_delay):
            raise InterruptedError("사용자 중단 요청")

        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=gen_config,
            )
            raw_text = (response.text or "").strip()
            if not raw_text:
                raise ValueError("빈 응답 반환")

            parsed = extract_json_object(raw_text)
            grapes = normalize_grape_list(parsed.get("grapes"))
            if not grapes:
                raise ValueError("유효한 품종 목록을 추출하지 못했습니다.")

            confidence = str(parsed.get("confidence", "medium")).lower()
            if confidence not in {"high", "medium", "low"}:
                confidence = "medium"
            reason = str(parsed.get("reason", "")).strip()

            return {
                "grapes": grapes,
                "confidence": confidence,
                "reason": reason,
            }
        except InterruptedError:
            raise
        except Exception as exc:
            last_err = exc
            if attempt >= max_retries:
                break

            err_type = classify_error(exc)
            if err_type == "rate_limit":
                wait_sec = min(60.0, 4.0 * (2 ** (attempt - 1))) + random.uniform(0.5, 2.5)
                cooldown.trigger(wait_sec)
                print(
                    f"  [429 백오프] {wine.get('name')} ({wine.get('color')}) "
                    f"- {wait_sec:.1f}초 대기 후 재시도 ({attempt}/{max_retries})"
                )
            elif err_type == "transient":
                wait_sec = min(30.0, 2.5 * (2 ** (attempt - 1))) + random.uniform(0.3, 1.5)
                print(
                    f"  [일시 오류] {wine.get('name')} ({wine.get('color')}) "
                    f"- {wait_sec:.1f}초 대기 후 재시도 ({attempt}/{max_retries})"
                )
            else:
                if attempt >= 3:
                    break
                wait_sec = 1.5 * attempt

            if stop_event.wait(wait_sec):
                raise InterruptedError("사용자 중단 요청")

    raise RuntimeError(f"조회 실패 ({wine.get('name')} {wine.get('color')}): {last_err}")


def verify_only_grapes_changed(original: Dict[str, Any], updated: Dict[str, Any]) -> None:
    """wines[*].grapes 외에 단 하나의 값도 변경되지 않았는지 엄격 검증."""
    orig_copy = copy.deepcopy(original)
    upd_copy = copy.deepcopy(updated)

    for w in orig_copy.get("wines", []):
        w.pop("grapes", None)
    for w in upd_copy.get("wines", []):
        w.pop("grapes", None)

    if orig_copy != upd_copy:
        raise RuntimeError("무결성 검증 실패: wines[*].grapes 외의 데이터가 변경되었습니다!")


def load_checkpoint(path: Path) -> Dict[str, Dict[str, Any]]:
    if path.exists():
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_checkpoint(path: Path, data: Dict[str, Dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    tmp.replace(path)


def export_review_csv(
    csv_path: Path,
    original_wines: List[Dict[str, Any]],
    checkpoint: Dict[str, Dict[str, Any]],
    per_vintage: bool,
) -> None:
    """엑셀에서 한글 깨짐 없이 변경 전/후 품종 검수할 수 있도록 UTF-8-SIG CSV 생성."""
    csv_path.parent.mkdir(parents=True, exist_ok=True)
    fieldnames = [
        "id",
        "group_key",
        "name",
        "vintage",
        "country",
        "region",
        "subRegion",
        "color",
        "old_grapes",
        "primary_grape",
        "blend_grapes",
        "all_grapes",
        "confidence",
        "reason",
        "status",
    ]
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for w in original_wines:
            gkey = build_group_key(w, per_vintage)
            old_grapes = w.get("grapes") or []
            res = checkpoint.get(gkey) or checkpoint.get(w["id"])

            if res and res.get("status") == "ok":
                new_grapes = res.get("grapes") or []
                primary = new_grapes[0] if new_grapes else ""
                secondary = new_grapes[1:] if len(new_grapes) > 1 else []
                writer.writerow({
                    "id": w["id"],
                    "group_key": gkey,
                    "name": w.get("name", ""),
                    "vintage": w.get("vintage", ""),
                    "country": w.get("country", ""),
                    "region": w.get("region", ""),
                    "subRegion": w.get("subRegion", ""),
                    "color": w.get("color", ""),
                    "old_grapes": " · ".join(old_grapes),
                    "primary_grape": primary,
                    "blend_grapes": " · ".join(secondary),
                    "all_grapes": " · ".join(new_grapes),
                    "confidence": res.get("confidence", ""),
                    "reason": res.get("reason", ""),
                    "status": "ok",
                })
            else:
                writer.writerow({
                    "id": w["id"],
                    "group_key": gkey,
                    "name": w.get("name", ""),
                    "vintage": w.get("vintage", ""),
                    "country": w.get("country", ""),
                    "region": w.get("region", ""),
                    "subRegion": w.get("subRegion", ""),
                    "color": w.get("color", ""),
                    "old_grapes": " · ".join(old_grapes),
                    "primary_grape": "",
                    "blend_grapes": "",
                    "all_grapes": "",
                    "confidence": "",
                    "reason": res.get("error", "미처리") if res else "미처리",
                    "status": res.get("status", "pending") if res else "pending",
                })


def build_chat_batch_prompt(
    batch_index: int,
    total_batches: int,
    entries: Sequence[Tuple[str, Dict[str, Any], Sequence[str]]],
) -> str:
    """Gemini 웹/앱 채팅창에 바로 붙여넣을 수 있는 분할 배치 질문 텍스트 생성."""
    lines = [
        f"[배치 {batch_index}/{total_batches} — 총 {len(entries)}개 와인]",
        "당신은 파인 와인 전문 소믈리에입니다. 아래 와인 목록의 실제 공식 포도 품종 구성을 확인해 JSON 배열로만 답변하세요.",
        "",
        "[규칙 — 반드시 준수]",
        "1. 배열의 각 항목은 입력된 key(g001 등)를 그대로 유지하고 누락 없이 모두 반환하세요.",
        f"2. grapes 배열의 첫 번째 요소(index 0)는 반드시 가장 비중이 높은 대표 주품종이어야 합니다 (블렌드는 비중순 최대 {MAX_GRAPES_PER_WINE}개, 1% 미만 흔적·비율(%) 숫자·'기타' 제외).",
        "3. 품종명은 아래 한국어 표준명으로 통일하세요:",
        "   - 레드: 카베르네 소비뇽, 메를로, 피노 누아, 시라, 그르나슈, 네비올로, 산지오베제, 템프라니요, 말벡, 카베르네 프랑, 프티 베르도, 피노 뫼니에, 무르베드르, 진판델, 가메, 카르메네르, 카리냥, 생소, 바르베라, 돌체토, 코르비나, 몬테풀치아노, 알리아니코, 네로 다볼라, 네렐로 마스칼레제, 투리가 나시오날 등",
        "   - 화이트: 샤르도네, 소비뇽 블랑, 리슬링, 슈냉 블랑, 세미용, 비오니에, 게뷔르츠트라미너, 피노 그리, 피노 블랑, 알리고테, 뮈스카, 뮈스카델, 마르산, 루산, 그르나슈 블랑, 글레라, 베르멘티노, 가르가네가, 알바리뇨, 비우라, 팔로미노, 페드로 히메네스, 그뤼너 벨트리너, 푸르민트, 하르슈레벨뤼 등",
        "4. 샴페인(Blanc de Blancs/Blanc de Noirs/Brut/Rosé), 보르도 좌안/우안/소테른, 슈퍼 투스칸, 부르고뉴 레드/화이트는 실제 공식 퀴베 품종 기준으로 구분하세요.",
        "5. 설명 문구 없이 아래 형식의 JSON 코드 블록 1개만 출력하세요:",
        "```json",
        '[',
        '  {"key": "g001", "grapes": ["카베르네 소비뇽", "메를로", "프티 베르도"], "confidence": "high", "reason": "보르도 좌안 블렌드"}',
        ']',
        "```",
        "",
        "[대상 와인 목록]",
    ]
    for short_key, wine, vintages in entries:
        origin = " / ".join(
            p for p in [wine.get("country", ""), wine.get("region", ""), wine.get("subRegion", "")] if p
        )
        producer = wine.get("producer") or ""
        v_text = ",".join(vintages[:4]) if vintages else str(wine.get("vintage", ""))
        prod_part = f" | 생산자: {producer}" if producer else ""
        lines.append(
            f"- {short_key} | {wine.get('name', '')}{prod_part} | {origin} | 색상:{wine.get('color', '')} | 빈티지:{v_text}"
        )
    return "\n".join(lines) + "\n"


def extract_json_items_from_text(text: str) -> List[Dict[str, Any]]:
    """마크다운 코드펜스나 여러 JSON 블록이 섞인 채팅 답변 텍스트에서 모든 항목 dict를 추출."""
    decoder = json.JSONDecoder()
    items: List[Dict[str, Any]] = []
    idx = 0
    length = len(text)

    while idx < length:
        next_arr = text.find("[", idx)
        next_obj = text.find("{", idx)
        candidates = [p for p in (next_arr, next_obj) if p != -1]
        if not candidates:
            break
        start = min(candidates)
        try:
            parsed, end = decoder.raw_decode(text, start)
        except json.JSONDecodeError:
            idx = start + 1
            continue

        if isinstance(parsed, list):
            for elem in parsed:
                if isinstance(elem, dict) and ("key" in elem or "id" in elem or "group_key" in elem):
                    items.append(elem)
        elif isinstance(parsed, dict):
            if isinstance(parsed.get("items"), list):
                for elem in parsed["items"]:
                    if isinstance(elem, dict):
                        items.append(elem)
            elif "key" in parsed or "id" in parsed or "group_key" in parsed:
                items.append(parsed)
        idx = max(end, start + 1)

    return items


def parse_confidence_filter(raw: str) -> set[str]:
    if not raw.strip():
        return set()
    valid = {"high", "medium", "low"}
    out = {tok.strip().lower() for tok in raw.split(",") if tok.strip()}
    invalid = out - valid
    if invalid:
        raise SystemExit(f"--retry-confidence 값이 올바르지 않습니다: {sorted(invalid)} (가능: high, medium, low)")
    return out


def should_include_group(
    prev: Optional[Dict[str, Any]],
    retry_failed: bool,
    retry_confidences: set[str],
) -> bool:
    if retry_confidences:
        if prev and prev.get("status") == "ok":
            return str(prev.get("confidence", "")).lower() in retry_confidences
        return retry_failed and bool(prev and prev.get("status") == "error")
    if retry_failed:
        return bool(prev and prev.get("status") == "error")
    return not (prev and prev.get("status") == "ok")


def export_chat_prompt_batches(
    prompt_dir: Path,
    grouped: Dict[str, List[Dict[str, Any]]],
    checkpoint: Dict[str, Dict[str, Any]],
    batch_size: int,
    retry_failed: bool,
    retry_confidences: Optional[set[str]] = None,
) -> None:
    """Gemini 웹 채팅창에 붙여넣을 분할 프롬프트 파일(grapes_prompt_batch_XX.txt) 및 인덱스 생성."""
    prompt_dir.mkdir(parents=True, exist_ok=True)
    # 이전 배치 프롬프트 잔존 파일 정리
    for old_file in prompt_dir.glob("grapes_prompt_batch_*.txt"):
        old_file.unlink(missing_ok=True)

    conf_filter = retry_confidences or set()
    pending_entries: List[Tuple[str, str, Dict[str, Any], List[str]]] = []
    index_map: Dict[str, Dict[str, Any]] = {}
    seq = 1
    for gkey, members in grouped.items():
        prev = checkpoint.get(gkey)
        if not should_include_group(prev, retry_failed, conf_filter):
            continue
        short_key = f"g{seq:03d}"
        seq += 1
        vintages = sorted({str(m.get("vintage", "")) for m in members if m.get("vintage")})
        pending_entries.append((short_key, gkey, members[0], vintages))
        index_map[short_key] = {
            "group_key": gkey,
            "name": members[0].get("name", ""),
            "color": members[0].get("color", ""),
            "wine_ids": [m["id"] for m in members],
        }

    index_path = prompt_dir / "batch_index.json"
    with index_path.open("w", encoding="utf-8") as f:
        json.dump(index_map, f, ensure_ascii=False, indent=2)

    if not pending_entries:
        print("모든 와인 그룹이 이미 완료 상태입니다. 생성할 채팅 프롬프트가 없습니다.")
        return

    safe_size = max(1, batch_size)
    chunks = [pending_entries[i : i + safe_size] for i in range(0, len(pending_entries), safe_size)]
    total_batches = len(chunks)

    for b_idx, chunk in enumerate(chunks, start=1):
        prompt_text = build_chat_batch_prompt(
            b_idx,
            total_batches,
            [(sk, wine, vints) for sk, _, wine, vints in chunk],
        )
        out_file = prompt_dir / f"grapes_prompt_batch_{b_idx:02d}.txt"
        out_file.write_text(prompt_text, encoding="utf-8")

    print("\n=== Gemini 채팅용 분할 프롬프트 생성 완료 ===")
    print(f"- 대상 와인 그룹: {len(pending_entries)}개 (배치당 {safe_size}개 → 총 {total_batches}개 파일)")
    print(f"- 프롬프트 폴더: {prompt_dir}")
    print(f"- 인덱스 매핑:   {index_path}")
    print("다음 단계:")
    print("  1) grapes_prompt_batch_01.txt ~ 순차적으로 Gemini 채팅창에 붙여넣기")
    print("  2) 각 JSON 답변을 하나의 파일(예: ../wine_db/chat_answers.txt) 또는 폴더에 저장")
    print(f"  3) python scripts/update_grapes.py --apply-chat-json ../wine_db/chat_answers.txt 실행")


def apply_chat_json_responses(
    response_source: Path,
    prompt_dir: Path,
    original_db: Dict[str, Any],
    grouped: Dict[str, List[Dict[str, Any]]],
    checkpoint: Dict[str, Dict[str, Any]],
    checkpoint_path: Path,
    output_path: Path,
    report_path: Path,
    per_vintage: bool,
    only_missing: bool,
) -> None:
    """Gemini 채팅창 JSON 답변(단일 파일 또는 폴더)을 파싱·정규화해 wine_db_with_grapes.json 생성."""
    index_path = prompt_dir / "batch_index.json"
    index_map: Dict[str, Dict[str, Any]] = {}
    if index_path.exists():
        with index_path.open("r", encoding="utf-8") as f:
            index_map = json.load(f)

    if response_source.is_dir():
        source_files = sorted(
            p for p in response_source.iterdir()
            if p.is_file() and p.suffix.lower() in {".json", ".txt", ".md"}
        )
    elif response_source.is_file():
        source_files = [response_source]
    else:
        raise SystemExit(f"답변 경로를 찾을 수 없습니다: {response_source}")

    if not source_files:
        raise SystemExit(f"읽을 답변 파일(.json/.txt/.md)이 없습니다: {response_source}")

    wine_id_to_gkey = {
        w["id"]: build_group_key(w, per_vintage) for w in original_db.get("wines", [])
    }

    applied_groups = 0
    invalid_entries = 0
    for src in source_files:
        text = src.read_text(encoding="utf-8")
        items = extract_json_items_from_text(text)
        for item in items:
            raw_key = str(item.get("key") or item.get("group_key") or item.get("id") or "").strip()
            gkey: Optional[str] = None
            if raw_key in index_map:
                gkey = index_map[raw_key]["group_key"]
            elif raw_key in grouped:
                gkey = raw_key
            elif raw_key in wine_id_to_gkey:
                gkey = wine_id_to_gkey[raw_key]

            if not gkey:
                invalid_entries += 1
                continue

            grapes = normalize_grape_list(item.get("grapes"))
            if not grapes:
                invalid_entries += 1
                continue

            confidence = str(item.get("confidence", "high")).lower()
            if confidence not in {"high", "medium", "low"}:
                confidence = "high"
            reason = str(item.get("reason", "")).strip()

            checkpoint[gkey] = {
                "status": "ok",
                "grapes": grapes,
                "confidence": confidence,
                "reason": reason,
            }
            applied_groups += 1

    save_checkpoint(checkpoint_path, checkpoint)
    wines = original_db.get("wines", [])
    export_review_csv(report_path, wines, checkpoint, per_vintage)

    updated_db = copy.deepcopy(original_db)
    updated_count = 0
    for w in updated_db.get("wines", []):
        if only_missing and isinstance(w.get("grapes"), list) and len(w["grapes"]) > 0:
            continue
        gkey = build_group_key(w, per_vintage)
        res = checkpoint.get(gkey) or checkpoint.get(w["id"])
        if res and res.get("status") == "ok" and res.get("grapes"):
            w["grapes"] = list(res["grapes"])
            updated_count += 1

    verify_only_grapes_changed(original_db, updated_db)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as f:
        json.dump(updated_db, f, ensure_ascii=False, indent=2)

    missing_keys = [
        sk for sk, info in index_map.items()
        if (checkpoint.get(info["group_key"]) or {}).get("status") != "ok"
    ]
    print("\n=== Gemini 채팅 답변 반영 완료 ===")
    print(f"- 읽은 답변 파일: {len(source_files)}개 | 반영된 그룹 항목: {applied_groups}개 (무시/오류: {invalid_entries}개)")
    print(f"- 품종 반영된 와인 수: {updated_count} / {len(wines)}")
    if missing_keys:
        preview = ", ".join(missing_keys[:15])
        suffix = f" 외 {len(missing_keys) - 15}개" if len(missing_keys) > 15 else ""
        print(f"- 아직 미반영된 그룹({len(missing_keys)}개): {preview}{suffix}")
    else:
        print("- 누락 그룹 없음: 전체 그룹 100% 반영 완료!")
    print("- 무결성 검증 통과: wines[*].grapes 외 변경 없음")
    print(f"- 결과 JSON: {output_path}")
    print(f"- 검수용 CSV: {report_path}")


def main() -> None:
    parser = argparse.ArgumentParser(description="wine_db.json 전체 와인 품종(grapes) 일괄 산출 스크립트")
    parser.add_argument("--input", default=str(EXTERNAL_DATA_DIR / "wine_db.json"), help="원본 JSON 경로 (기본: ../wine_db/wine_db.json)")
    parser.add_argument("--output", default=str(EXTERNAL_DATA_DIR / "wine_db_with_grapes.json"), help="결과 JSON 경로 (기본: ../wine_db/wine_db_with_grapes.json)")
    parser.add_argument("--checkpoint", default=str(EXTERNAL_DATA_DIR / "grapes_checkpoint.json"), help="중간 저장 파일 경로 (기본: ../wine_db/grapes_checkpoint.json)")
    parser.add_argument("--report", default=str(EXTERNAL_DATA_DIR / "grapes_review_report.csv"), help="검수용 CSV 리포트 경로 (기본: ../wine_db/grapes_review_report.csv)")
    parser.add_argument("--export-chat-prompts", action="store_true", help="API 대신 Gemini 웹 채팅창 복붙용 분할 프롬프트(.txt) 파일 생성")
    parser.add_argument("--apply-chat-json", default="", help="Gemini 채팅창 JSON 답변 파일 또는 폴더 경로를 읽어 결과 JSON에 반영")
    parser.add_argument("--prompt-dir", default=str(EXTERNAL_DATA_DIR / "grapes_chat_prompts"), help="채팅용 분할 프롬프트 및 batch_index.json 폴더 (기본: ../wine_db/grapes_chat_prompts)")
    parser.add_argument("--batch-size", type=int, default=35, help="--export-chat-prompts 시 배치당 와인 그룹 수 (기본 35)")
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"API 모드 Gemini 모델명 (기본: {DEFAULT_MODEL})")
    parser.add_argument("--workers", type=int, default=5, help="API 모드 동시 호출 스레드 수 (기본 5)")
    parser.add_argument("--delay", type=float, default=0.0, help="API 모드 호출 전 기본 대기 시간(초, 기본 0)")
    parser.add_argument("--max-retries", type=int, default=5, help="API 모드 429/일시 오류 최대 재시도 횟수 (기본 5)")
    parser.add_argument("--limit", type=int, default=0, help="API 모드 테스트용 처리 그룹 수 제한 (0이면 전체)")
    parser.add_argument("--only-missing", action="store_true", help="이미 grapes가 입력된 와인은 제외하고 미입력 항목만 처리")
    parser.add_argument("--per-vintage", action="store_true", help="(와인명, 색상) 그룹 묶음 대신 빈티지별 개별 조회")
    parser.add_argument("--retry-failed", action="store_true", help="이전 실패 항목만 재시도")
    parser.add_argument("--retry-confidence", default="", help="특정 신뢰도 항목만 재검증 (예: low 또는 medium,low; 채팅/API 모드 공용)")
    parser.add_argument(
        "--thinking-level",
        default="",
        choices=["", "minimal", "low", "medium", "high"],
        help="API 모드 Gemini 3 사고(Thinking) 레벨 지정 (비우면 모델 기본값)",
    )
    args = parser.parse_args()

    retry_confidences = parse_confidence_filter(args.retry_confidence)

    input_path = Path(args.input)
    output_path = Path(args.output)
    checkpoint_path = Path(args.checkpoint)
    report_path = Path(args.report)
    prompt_dir = Path(args.prompt_dir)

    with input_path.open("r", encoding="utf-8") as f:
        original_db = json.load(f)

    wines: List[Dict[str, Any]] = original_db.get("wines", [])
    checkpoint = load_checkpoint(checkpoint_path)

    # (와인명, 색상) 그룹핑으로 형제 빈티지 중복 호출 제거
    grouped: Dict[str, List[Dict[str, Any]]] = {}
    for w in wines:
        if args.only_missing and isinstance(w.get("grapes"), list) and len(w["grapes"]) > 0:
            continue
        gkey = build_group_key(w, args.per_vintage)
        grouped.setdefault(gkey, []).append(w)

    if args.export_chat_prompts:
        export_chat_prompt_batches(
            prompt_dir=prompt_dir,
            grouped=grouped,
            checkpoint=checkpoint,
            batch_size=args.batch_size,
            retry_failed=args.retry_failed,
            retry_confidences=retry_confidences,
        )
        return

    if args.apply_chat_json:
        apply_chat_json_responses(
            response_source=Path(args.apply_chat_json),
            prompt_dir=prompt_dir,
            original_db=original_db,
            grouped=grouped,
            checkpoint=checkpoint,
            checkpoint_path=checkpoint_path,
            output_path=output_path,
            report_path=report_path,
            per_vintage=args.per_vintage,
            only_missing=args.only_missing,
        )
        return

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit(
            "환경 변수 GEMINI_API_KEY가 설정되어 있지 않습니다. "
            "(무료 채팅 복붙 모드는 --export-chat-prompts 옵션을 사용하세요)"
        )

    from google import genai
    from google.genai import types as genai_types

    targets: List[Tuple[str, Dict[str, Any], List[str]]] = []
    for gkey, members in grouped.items():
        prev = checkpoint.get(gkey)
        if not should_include_group(prev, args.retry_failed, retry_confidences):
            continue
        vintages = sorted({str(m.get("vintage", "")) for m in members if m.get("vintage")})
        targets.append((gkey, members[0], vintages))

    if args.limit > 0:
        targets = targets[: args.limit]

    already_ok = sum(1 for k in grouped if (checkpoint.get(k) or {}).get("status") == "ok")
    thinking_desc = args.thinking_level.upper() if args.thinking_level else "default"
    print(
        f"모델: {args.model} | thinking: {thinking_desc} | 워커: {args.workers} | "
        f"전체 와인: {len(wines)}종 ({len(grouped)}개 그룹) | "
        f"기존 완료: {already_ok}그룹 | 이번 실행 대상: {len(targets)}그룹"
    )

    client = genai.Client(api_key=api_key)
    cooldown = GlobalCooldown()
    stop_event = threading.Event()
    lock = threading.Lock()
    done_count = 0
    started_at = time.monotonic()
    interrupted = False

    def process_group(item: Tuple[str, Dict[str, Any], List[str]]) -> Tuple[str, Optional[Dict[str, Any]]]:
        gkey, rep_wine, vintages = item
        if stop_event.is_set():
            return gkey, None
        try:
            result = query_grapes(
                client=client,
                genai_types=genai_types,
                model_name=args.model,
                wine=rep_wine,
                vintages=vintages,
                cooldown=cooldown,
                stop_event=stop_event,
                max_retries=max(1, args.max_retries),
                base_delay=max(0.0, args.delay),
                thinking_level=args.thinking_level,
            )
            return gkey, {"status": "ok", **result}
        except InterruptedError:
            return gkey, None
        except Exception as exc:
            return gkey, {"status": "error", "error": str(exc)}

    if targets:
        executor = ThreadPoolExecutor(max_workers=max(1, args.workers))
        futures = {executor.submit(process_group, item): item for item in targets}
        try:
            for future in as_completed(futures):
                _, rep_wine, _ = futures[future]
                gkey, res = future.result()
                if res is None:
                    continue
                with lock:
                    # 신뢰도 재검증 중 오류가 나면 기존 정상(ok) 결과는 보존
                    if res["status"] == "ok" or not (
                        retry_confidences and (checkpoint.get(gkey) or {}).get("status") == "ok"
                    ):
                        checkpoint[gkey] = res
                    done_count += 1
                    elapsed = time.monotonic() - started_at
                    avg_per_item = elapsed / done_count
                    eta = avg_per_item * (len(targets) - done_count)

                    if res["status"] == "ok":
                        grapes_label = " · ".join(res["grapes"])
                        print(
                            f"[{done_count}/{len(targets)} | 경과 {format_duration(elapsed)} | "
                            f"남음 ~{format_duration(eta)}] OK  | "
                            f"{rep_wine['name']} ({rep_wine['color']}) -> "
                            f"{grapes_label} [{res['confidence']}]"
                        )
                    else:
                        print(
                            f"[{done_count}/{len(targets)} | 경과 {format_duration(elapsed)}] ERR | "
                            f"{rep_wine['name']} ({rep_wine['color']}) : {res['error']}"
                        )

                    if done_count % 5 == 0 or done_count == len(targets):
                        save_checkpoint(checkpoint_path, checkpoint)
        except KeyboardInterrupt:
            interrupted = True
            stop_event.set()
            print("\n중단 신호(Ctrl+C) 감지 — 현재까지 완료된 체크포인트와 리포트를 안전하게 저장합니다...")
            with lock:
                save_checkpoint(checkpoint_path, checkpoint)
            executor.shutdown(wait=False, cancel_futures=True)
        else:
            executor.shutdown(wait=True)

    export_review_csv(report_path, wines, checkpoint, args.per_vintage)

    if interrupted:
        ok_total = sum(1 for k in grouped if (checkpoint.get(k) or {}).get("status") == "ok")
        print(f"- 저장 완료 (누적 완료: {ok_total}/{len(grouped)}그룹)")
        print("- 같은 명령어를 다시 실행하면 남은 와인부터 자동으로 이어서 진행됩니다.")
        return

    # 최종 병합 (원본 deepcopy 후 오직 wines[*].grapes만 갱신)
    updated_db = copy.deepcopy(original_db)
    updated_count = 0
    for w in updated_db.get("wines", []):
        if args.only_missing and isinstance(w.get("grapes"), list) and len(w["grapes"]) > 0:
            continue
        gkey = build_group_key(w, args.per_vintage)
        res = checkpoint.get(gkey) or checkpoint.get(w["id"])
        if res and res.get("status") == "ok" and res.get("grapes"):
            w["grapes"] = list(res["grapes"])
            updated_count += 1

    verify_only_grapes_changed(original_db, updated_db)

    output_path.parent.mkdir(parents=True, exist_ok=True)
    with output_path.open("w", encoding="utf-8") as f:
        json.dump(updated_db, f, ensure_ascii=False, indent=2)

    error_count = sum(1 for k in grouped if (checkpoint.get(k) or {}).get("status") == "error")
    print("\n=== 완료 ===")
    print(f"- 총 소요 시간: {format_duration(time.monotonic() - started_at)}")
    print(f"- 품종 반영된 와인 수: {updated_count} / {len(wines)}")
    print(f"- 실패(미갱신) 그룹 수: {error_count} (실패 시 --retry-failed로 재실행)")
    print("- 무결성 검증 통과: wines[*].grapes 외 변경 없음")
    print(f"- 결과 JSON: {output_path}")
    print(f"- 검수용 CSV: {report_path}")


if __name__ == "__main__":
    main()
