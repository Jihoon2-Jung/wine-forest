#!/usr/bin/env python3
"""
wine_db.json의 모든 와인(wines 배열 전체)에 대해 Gemini API (gemini-4-hydrogen) +
Google Search Grounding으로 drinkingWindowStart / drinkingWindowEnd만 다시 산출해
새 JSON으로 저장하는 스크립트.

원칙:
- drinkingWindowStart, drinkingWindowEnd 외의 모든 필드/구조는 절대 수정하지 않음.
- 산출 근거(reason, confidence)와 중간 진행 상태는 별도 파일(dw_checkpoint.json, dw_review_report.csv)에만 기록.
- 429 / 5xx 발생 시 전역 쿨다운 + 지수 백오프(Jitter 포함)로 자동 재시도.
"""

import argparse
import copy
import csv
import json
import os
import random
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from google import genai
from google.genai import types


DEFAULT_MODEL = "gemini-4-hydrogen"
CURRENT_YEAR = 2026
# Public 저장소 보안을 위해 개인 와인 JSON/CSV 기본 경로는 프로젝트 외부(../wine_db)로 격리
EXTERNAL_DATA_DIR = Path(__file__).resolve().parents[2] / "wine_db"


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
        """대기 완료 시 True, 중단 요청 시 False 반환."""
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


def build_bottle_hints(bottles: List[Dict[str, Any]]) -> Dict[str, Dict[str, Any]]:
    """bottles 배열을 읽기 전용으로 스캔해 NV 와인 등의 구매일/메모 힌트를 수집."""
    hints: Dict[str, Dict[str, Any]] = {}
    for b in bottles:
        wid = b.get("wineId")
        if not wid:
            continue
        entry = hints.setdefault(wid, {"purchaseDates": [], "memos": []})
        pdate = b.get("purchaseDate")
        if pdate and pdate not in entry["purchaseDates"]:
            entry["purchaseDates"].append(pdate)
        memo = (b.get("memo") or "").strip()
        if memo and memo not in entry["memos"]:
            entry["memos"].append(memo)

    for entry in hints.values():
        entry["purchaseDates"].sort()
    return hints


def build_prompt(wine: Dict[str, Any], bottle_hint: Optional[Dict[str, Any]]) -> str:
    name = wine.get("name", "")
    country = wine.get("country", "")
    region = wine.get("region", "")
    sub_region = wine.get("subRegion", "")
    color = wine.get("color", "")
    vintage = str(wine.get("vintage", ""))
    size_ml = wine.get("bottleSizeMl", 750)

    hint_lines = []
    if bottle_hint:
        if bottle_hint["purchaseDates"]:
            hint_lines.append(f"- 구매일 기록(참고용): {', '.join(bottle_hint['purchaseDates'][:3])}")
        if bottle_hint["memos"]:
            hint_lines.append(f"- 메모(데고르주망/에디션 힌트 가능): {' / '.join(bottle_hint['memos'][:2])}")
    hint_text = "\n".join(hint_lines) if hint_lines else "- 없음"

    return f"""당신은 파인 와인 전문 소믈리에이자 와인 데이터 애널리스트입니다.
Google 검색을 활용해 아래 와인의 실제 시음적기(Drinking Window: 시작 연도, 종료 연도)를 정확하게 산출하세요.
기준 연도는 {CURRENT_YEAR}년입니다.

[와인 정보]
- 와인명: {name}
- 국가/지역/세부지역: {country} / {region} / {sub_region or "미기입"}
- 색상 코드: {color} (R=레드, W=화이트, SP=스파클링, SW=스위트/주정강화, RO=로제)
- 빈티지: {vintage}
- 용량: {size_ml}ml
{hint_text}

[판단 규칙 — 반드시 준수]
1. 실제 와인 정체성 우선: 입력된 와인명에 철자 오타가 있거나 지역·색상 코드가 부정확해도, 검색으로 확인한 실제 공식 와인(생산자·등급·품종·빈티지)을 기준으로 시음적기를 판단하세요.
2. 평론가·커뮤니티 기준: CellarTracker, Wine-Searcher, Robert Parker(WA), Vinous, Burghound, Jancis Robinson, Decanter 등의 시음적기 합의(consensus)를 우선 반영하세요.
3. 등급·스타일 구분: 데일리 와인(예: Bread & Butter, 엔트리급 보르도/부르고뉴)은 짧게, 그랑 크뤼·보르도 1~5등급·슈퍼 투스칸·나파 컬트·아이콘 와인은 실제 숙성 잠재력에 맞게 산정하세요.
4. 특수 숙성·레이트 디고르주망: Dom Perignon P2 등 장기 효모 숙성 후 출시된 샴페인은 일반 빈티지보다 훨씬 긴 시음적기를 반영하세요.
5. NV / MV 와인:
   - 에디션 번호(예: Krug 172, Roederer 242, Henri Giraud MV 17)가 있으면 베이스 빈티지와 출시 연도 기준으로 산정하세요.
   - 일반 NV 샴페인/스파클링/스틸은 메모의 데고르주망(deg) 연도 또는 구매 연도를 참고해 현실적인 시음적기를 산정하세요.
6. 스위트·주정강화 와인: 소테른, 바르삭, 토카이 아수/에센시아, 독일 아우스레제/TBA, 셰리(Oloroso, PX), 라타피아 등은 짧은 일반 화이트 기준을 쓰지 말고 실제 장기 숙성력을 반영하세요.
7. 병 용량 보정: 375ml(하프)는 750ml 대비 숙성이 빠르므로 종료 연도를 2~3년 단축, 1500ml(매그넘)는 시작 +1~2년·종료 +4~6년 연장 반영하세요.
8. 올빈(1980~2000년대): 이미 정점이 지났거나 종료된 와인은 억지로 미래로 늘리지 말고 실제 시음적기를 그대로 적되, 1985 Latour·1988 Rieussec 등 현재도 시음 가능한 장기 숙성형은 최신 시음 노트를 반영하세요.

[출력 형식]
반드시 아래 JSON 형식만 출력하세요. 다른 설명 문구는 붙이지 마세요.
{{
  "drinkingWindowStart": 2025,
  "drinkingWindowEnd": 2038,
  "confidence": "high",
  "reason": "근거를 한국어 1문장으로 간결하게 요약"
}}
"""


def extract_json_object(text: str) -> Dict[str, Any]:
    """모델 응답에서 JSON 객체만 안전하게 추출."""
    cleaned = re.sub(r"```(?:json)?", "", text, flags=re.IGNORECASE).replace("```", "").strip()
    start_idx = cleaned.find("{")
    end_idx = cleaned.rfind("}")
    if start_idx == -1 or end_idx == -1 or end_idx <= start_idx:
        raise ValueError(f"JSON 객체를 찾을 수 없습니다: {cleaned[:200]}")
    return json.loads(cleaned[start_idx : end_idx + 1])


def validate_window(start: Any, end: Any, vintage: str) -> Tuple[int, int]:
    """산출된 연도값 타입 및 기본 논리 검증."""
    s = int(start)
    e = int(end)
    if s > e:
        raise ValueError(f"시작 연도({s})가 종료 연도({e})보다 큽니다.")
    if not (1950 <= s <= 2120 and 1950 <= e <= 2150):
        raise ValueError(f"연도 범위 이상: {s}~{e}")
    if re.fullmatch(r"\d{4}", vintage.strip()):
        v_year = int(vintage.strip())
        if s < v_year:
            raise ValueError(f"시음 시작 연도({s})가 빈티지({v_year})보다 빠릅니다.")
    return s, e


def classify_error(exc: Exception) -> str:
    """오류 유형 분류: rate_limit / transient / other."""
    code = getattr(exc, "code", None)
    msg = str(exc).lower()
    if code == 429 or any(k in msg for k in ("429", "resource_exhausted", "too many requests", "rate limit", "quota")):
        return "rate_limit"
    if code in {500, 502, 503, 504} or any(
        k in msg for k in ("500", "502", "503", "504", "unavailable", "internal", "deadline", "timed out", "connection")
    ):
        return "transient"
    return "other"


def query_drinking_window(
    client: genai.Client,
    model_name: str,
    wine: Dict[str, Any],
    bottle_hint: Optional[Dict[str, Any]],
    cooldown: GlobalCooldown,
    stop_event: threading.Event,
    max_retries: int = 5,
    base_delay: float = 0.0,
) -> Dict[str, Any]:
    prompt = build_prompt(wine, bottle_hint)
    last_err: Optional[Exception] = None

    for attempt in range(1, max_retries + 1):
        if not cooldown.wait(stop_event):
            raise InterruptedError("사용자 중단 요청")

        if base_delay > 0:
            if stop_event.wait(base_delay):
                raise InterruptedError("사용자 중단 요청")

        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    tools=[types.Tool(google_search=types.GoogleSearch())],
                    temperature=0.1,
                ),
            )
            raw_text = (response.text or "").strip()
            if not raw_text:
                raise ValueError("빈 응답 반환")

            parsed = extract_json_object(raw_text)
            start_y, end_y = validate_window(
                parsed.get("drinkingWindowStart"),
                parsed.get("drinkingWindowEnd"),
                str(wine.get("vintage", "")),
            )
            confidence = str(parsed.get("confidence", "medium")).lower()
            if confidence not in {"high", "medium", "low"}:
                confidence = "medium"
            reason = str(parsed.get("reason", "")).strip()

            return {
                "drinkingWindowStart": start_y,
                "drinkingWindowEnd": end_y,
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
                # 429: 지수 백오프 (4s -> 8s -> 16s -> 32s -> 60s) + 랜덤 지터 + 전역 쿨다운
                wait_sec = min(60.0, 4.0 * (2 ** (attempt - 1))) + random.uniform(0.5, 2.5)
                cooldown.trigger(wait_sec)
                print(
                    f"  [429 백오프] {wine.get('name')} ({wine.get('vintage')}) "
                    f"- {wait_sec:.1f}초 대기 후 재시도 ({attempt}/{max_retries})"
                )
            elif err_type == "transient":
                wait_sec = min(30.0, 2.5 * (2 ** (attempt - 1))) + random.uniform(0.3, 1.5)
                print(
                    f"  [일시 오류] {wine.get('name')} ({wine.get('vintage')}) "
                    f"- {wait_sec:.1f}초 대기 후 재시도 ({attempt}/{max_retries})"
                )
            else:
                # 파싱/검증 오류는 짧게 대기 후 재시도 (최대 3회)
                if attempt >= 3:
                    break
                wait_sec = 1.5 * attempt

            if stop_event.wait(wait_sec):
                raise InterruptedError("사용자 중단 요청")

    raise RuntimeError(f"조회 실패 ({wine.get('name')} {wine.get('vintage')}): {last_err}")


def verify_only_drinking_window_changed(original: Dict[str, Any], updated: Dict[str, Any]) -> None:
    """drinkingWindowStart/End 외에 단 하나의 값도 변경되지 않았는지 엄격 검증."""
    orig_copy = copy.deepcopy(original)
    upd_copy = copy.deepcopy(updated)

    for w in orig_copy.get("wines", []):
        w.pop("drinkingWindowStart", None)
        w.pop("drinkingWindowEnd", None)
    for w in upd_copy.get("wines", []):
        w.pop("drinkingWindowStart", None)
        w.pop("drinkingWindowEnd", None)

    if orig_copy != upd_copy:
        raise RuntimeError(
            "무결성 검증 실패: drinkingWindowStart/drinkingWindowEnd 외의 데이터가 변경되었습니다!"
        )


def load_checkpoint(path: Path) -> Dict[str, Dict[str, Any]]:
    if path.exists():
        with path.open("r", encoding="utf-8") as f:
            return json.load(f)
    return {}


def save_checkpoint(path: Path, data: Dict[str, Dict[str, Any]]) -> None:
    tmp = path.with_suffix(".tmp")
    with tmp.open("w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
    tmp.replace(path)


def export_review_csv(
    csv_path: Path,
    original_wines: List[Dict[str, Any]],
    checkpoint: Dict[str, Dict[str, Any]],
) -> None:
    """엑셀에서 한글 깨짐 없이 변경 전/후 비교 검수할 수 있도록 UTF-8-SIG CSV 생성."""
    fieldnames = [
        "id",
        "name",
        "vintage",
        "country",
        "region",
        "subRegion",
        "color",
        "bottleSizeMl",
        "old_start",
        "old_end",
        "new_start",
        "new_end",
        "diff_start",
        "diff_end",
        "confidence",
        "reason",
        "status",
    ]
    with csv_path.open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        for w in original_wines:
            wid = w["id"]
            old_s = w.get("drinkingWindowStart")
            old_e = w.get("drinkingWindowEnd")
            res = checkpoint.get(wid)

            if res and res.get("status") == "ok":
                new_s = res["drinkingWindowStart"]
                new_e = res["drinkingWindowEnd"]
                diff_s = (new_s - old_s) if isinstance(old_s, int) else ""
                diff_e = (new_e - old_e) if isinstance(old_e, int) else ""
                writer.writerow({
                    "id": wid,
                    "name": w.get("name", ""),
                    "vintage": w.get("vintage", ""),
                    "country": w.get("country", ""),
                    "region": w.get("region", ""),
                    "subRegion": w.get("subRegion", ""),
                    "color": w.get("color", ""),
                    "bottleSizeMl": w.get("bottleSizeMl", ""),
                    "old_start": old_s,
                    "old_end": old_e,
                    "new_start": new_s,
                    "new_end": new_e,
                    "diff_start": diff_s,
                    "diff_end": diff_e,
                    "confidence": res.get("confidence", ""),
                    "reason": res.get("reason", ""),
                    "status": "ok",
                })
            else:
                writer.writerow({
                    "id": wid,
                    "name": w.get("name", ""),
                    "vintage": w.get("vintage", ""),
                    "country": w.get("country", ""),
                    "region": w.get("region", ""),
                    "subRegion": w.get("subRegion", ""),
                    "color": w.get("color", ""),
                    "bottleSizeMl": w.get("bottleSizeMl", ""),
                    "old_start": old_s,
                    "old_end": old_e,
                    "new_start": "",
                    "new_end": "",
                    "diff_start": "",
                    "diff_end": "",
                    "confidence": "",
                    "reason": res.get("error", "미처리") if res else "미처리",
                    "status": res.get("status", "pending") if res else "pending",
                })


def main() -> None:
    parser = argparse.ArgumentParser(description="wine_db.json 전체 와인 시음적기 재작성 스크립트")
    parser.add_argument("--input", default=str(EXTERNAL_DATA_DIR / "wine_db.json"), help="원본 JSON 경로 (기본: ../wine_db/wine_db.json)")
    parser.add_argument("--output", default=str(EXTERNAL_DATA_DIR / "wine_db_updated.json"), help="결과 JSON 경로 (기본: ../wine_db/wine_db_updated.json)")
    parser.add_argument("--checkpoint", default=str(EXTERNAL_DATA_DIR / "dw_checkpoint.json"), help="중간 저장 파일 경로 (기본: ../wine_db/dw_checkpoint.json)")
    parser.add_argument("--report", default=str(EXTERNAL_DATA_DIR / "dw_review_report.csv"), help="변경 비교 CSV 리포트 경로 (기본: ../wine_db/dw_review_report.csv)")
    parser.add_argument("--model", default=DEFAULT_MODEL, help=f"사용할 Gemini 모델명 (기본: {DEFAULT_MODEL})")
    parser.add_argument("--workers", type=int, default=5, help="동시 호출 스레드 수 (기본 5, 429 잦으면 2~3으로 축소)")
    parser.add_argument("--delay", type=float, default=0.0, help="호출 전 기본 대기 시간(초, 기본 0)")
    parser.add_argument("--max-retries", type=int, default=5, help="429/일시 오류 최대 재시도 횟수 (기본 5)")
    parser.add_argument("--limit", type=int, default=0, help="테스트용 처리 건수 제한 (0이면 전체)")
    parser.add_argument("--retry-failed", action="store_true", help="이전 실패 항목만 재시도")
    args = parser.parse_args()

    api_key = os.environ.get("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("환경 변수 GEMINI_API_KEY가 설정되어 있지 않습니다.")

    input_path = Path(args.input)
    output_path = Path(args.output)
    checkpoint_path = Path(args.checkpoint)
    report_path = Path(args.report)

    with input_path.open("r", encoding="utf-8") as f:
        original_db = json.load(f)

    wines = original_db.get("wines", [])
    bottles = original_db.get("bottles", [])
    bottle_hints = build_bottle_hints(bottles)
    checkpoint = load_checkpoint(checkpoint_path)

    # 처리 대상 선정 (이미 성공한 항목은 스킵)
    targets: List[Dict[str, Any]] = []
    for w in wines:
        wid = w["id"]
        prev = checkpoint.get(wid)
        if args.retry_failed:
            if prev and prev.get("status") == "error":
                targets.append(w)
        else:
            if not prev or prev.get("status") != "ok":
                targets.append(w)

    if args.limit > 0:
        targets = targets[: args.limit]

    already_ok = sum(1 for v in checkpoint.values() if v.get("status") == "ok")
    print(
        f"모델: {args.model} | 워커: {args.workers} | "
        f"전체 와인: {len(wines)}종 | 기존 완료: {already_ok}종 | 이번 실행 대상: {len(targets)}종"
    )

    client = genai.Client(api_key=api_key)
    cooldown = GlobalCooldown()
    stop_event = threading.Event()
    lock = threading.Lock()
    done_count = 0
    started_at = time.monotonic()
    interrupted = False

    def process_one(wine: Dict[str, Any]) -> Tuple[str, Optional[Dict[str, Any]]]:
        if stop_event.is_set():
            return wine["id"], None
        wid = wine["id"]
        try:
            result = query_drinking_window(
                client=client,
                model_name=args.model,
                wine=wine,
                bottle_hint=bottle_hints.get(wid),
                cooldown=cooldown,
                stop_event=stop_event,
                max_retries=max(1, args.max_retries),
                base_delay=max(0.0, args.delay),
            )
            return wid, {"status": "ok", **result}
        except InterruptedError:
            return wid, None
        except Exception as exc:
            return wid, {"status": "error", "error": str(exc)}

    if targets:
        executor = ThreadPoolExecutor(max_workers=max(1, args.workers))
        futures = {executor.submit(process_one, w): w for w in targets}
        try:
            for future in as_completed(futures):
                w = futures[future]
                wid, res = future.result()
                if res is None:
                    continue
                with lock:
                    checkpoint[wid] = res
                    done_count += 1
                    elapsed = time.monotonic() - started_at
                    avg_per_item = elapsed / done_count
                    eta = avg_per_item * (len(targets) - done_count)

                    if res["status"] == "ok":
                        print(
                            f"[{done_count}/{len(targets)} | 경과 {format_duration(elapsed)} | "
                            f"남음 ~{format_duration(eta)}] OK  | "
                            f"{w['name']} ({w['vintage']}) : "
                            f"{w.get('drinkingWindowStart')}~{w.get('drinkingWindowEnd')} -> "
                            f"{res['drinkingWindowStart']}~{res['drinkingWindowEnd']} "
                            f"[{res['confidence']}]"
                        )
                    else:
                        print(
                            f"[{done_count}/{len(targets)} | 경과 {format_duration(elapsed)}] ERR | "
                            f"{w['name']} ({w['vintage']}) : {res['error']}"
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

    # 검수 리포트는 중단 시에도 항상 최신 상태로 갱신
    export_review_csv(report_path, original_db.get("wines", []), checkpoint)

    if interrupted:
        ok_total = sum(1 for v in checkpoint.values() if v.get("status") == "ok")
        print(f"- 저장 완료 (누적 완료: {ok_total}/{len(wines)}종)")
        print("- 같은 명령어를 다시 실행하면 남은 와인부터 자동으로 이어서 진행됩니다.")
        return

    # 최종 병합 (원본 deepcopy 후 오직 drinkingWindowStart / drinkingWindowEnd만 갱신)
    updated_db = copy.deepcopy(original_db)
    updated_count = 0
    for w in updated_db.get("wines", []):
        res = checkpoint.get(w["id"])
        if res and res.get("status") == "ok":
            w["drinkingWindowStart"] = int(res["drinkingWindowStart"])
            w["drinkingWindowEnd"] = int(res["drinkingWindowEnd"])
            updated_count += 1

    # 엄격 무결성 검증
    verify_only_drinking_window_changed(original_db, updated_db)

    with output_path.open("w", encoding="utf-8") as f:
        json.dump(updated_db, f, ensure_ascii=False, indent=2)

    error_count = sum(1 for v in checkpoint.values() if v.get("status") == "error")
    print("\n=== 완료 ===")
    print(f"- 총 소요 시간: {format_duration(time.monotonic() - started_at)}")
    print(f"- 갱신된 와인 수: {updated_count} / {len(wines)}")
    print(f"- 실패(미갱신) 수: {error_count} (실패 시 --retry-failed로 재실행)")
    print("- 무결성 검증 통과: drinkingWindowStart / drinkingWindowEnd 외 변경 없음")
    print(f"- 결과 JSON: {output_path}")
    print(f"- 검수용 CSV: {report_path}")


if __name__ == "__main__":
    main()