# SPEC: 인스타그램 와인 후기·별점 오프라인 이식 도구 (`SPEC_INSTAGRAM_IMPORTER`)

> **상태:** 구현 및 단위·통합 테스트 검증 완료 (`tests/test_instagram_review_importer.py` 8개 통과)  
> **원칙:** 기존 웹·모바일 앱 코드(`src/`, `ios/`, `android/`) 및 기존 라벨·구매가격·보유 병을 변경하지 않고 `wine_db.json`의 소비(`CONSUMED`) 및 확정된 양도(`GIFTED`) `TastingRecord`만 비파괴 보강한다. (API 비용 0원 오프라인 규칙 + 외부 채팅 AI 질문/응답 JSON 라운드트립 지원)

---

## 1. 처리 파이프라인 및 핵심 규칙

| 단계 | 동작 | 세부 규칙 |
| :--- | :--- | :--- |
| **1. 인스타 Export 로드 & 복구** | `discover_instagram_accounts()` | `your_instagram_activity/media/posts_1.json` · `archived_posts.json` 자동 탐색, Meta Export 특유의 Latin-1 UTF-8 깨짐(`fix_instagram_mojibake`) 자동 복구 |
| **2. 비와인/연극 필터링** | `classify_instagram_post()` | 연극·공연 포맷(`\b20\d{6}-\d+\s+\d{1,2}:\d{2}\b`, 극장/국립극단/연출 등)은 본문 비유에 와인명이 포함되어도 `theater`로 안전 제외 |
| **3. 오프라인 파싱 & 가격 분리** | `extract_post_header_meta()`, `parse_wine_entries_from_post()` | 첫 줄 음용일(`YYYYMMDD`), `/w`·`w/` 동반자, `@` 장소 추출 / `is_price_memo_line()`으로 구매처·가격 줄(`B 12후반`, `면세 7.7` 등)을 시음노트·별점에서 분리 / 다병(빈티지 헤더·번호 목록) 자동 분할 |
| **4. 무료 오프라인 별점 초안** | `estimate_offline_rating()` | 한국어 시음 감성 키워드 기반 `1.5 ~ 5.0` (`0.5` 단위) 추천 별점 + 근거 산출 *(평가 생략·순수 묘사는 `None`)* |
| **5. 와인 리스트 기준 매칭 & `CONSUMED`/`GIFTED` 기록** | `build_wine_list_index()`, `match_instagram_candidates_for_wine()`, `_entry_matches_strict_vintage()` | `wine_db.json`의 `WineMaster`를 중심으로 **엄격한 동일 빈티지(`_entry_matches_strict_vintage`)** 인스타 후기 후보만 매칭 표시. `CONSUMED`·`GIFTED` 확정 시 `wine_db_with_reviews.json`에 반영(`IN_STOCK` 전용 와인은 검수 UI 참고 전용) |
| **6. 외부 채팅 AI 질문 & 답변 반영** | `export_ai_prompt_batches()`, `apply_ai_response_json()`, `resolve_duplicate_tasting_assignments()` | 기존 질문 파일을 모두 정리하고 `ai_prompt_all.txt` 단일 파일(또는 `--ai-batch-size N` 지정 시 `ai_prompt_batch_XX.txt` 분할 배치, 당일 `0일` 포함 ±21일 근접 포스트 선별) 생성 → ChatGPT/Gemini/Claude 웹 응답 JSON(`matches[]`, 텍스트 붙여넣기 또는 `.json` 파일 업로드) 다중 적용 시 환각 ID 차단·`0.5` 단위 스냅과 함께 배치 간 중복 `tastingId`를 다병 형제 `CONSUMED` 병으로 자동 재배정(단병 충돌 시 `pending` 안전 보류) 후 `posts[*].entries`와 와인 리스트 UI(`wineReviews`) 상태를 자동 동기화 저장 |
| **7. 비파괴 병합 & 검증** | `build_merged_wine_db()`, `validate_merged_wine_db()` | `wines` (`labelImageFileId` 포함), `bottles`, `locations`, `tasting.memo` 무수정 검증 통과 후 `CONSUMED` 및 확정된 `GIFTED`에 후기·별점을 반영해 `wine_db_with_reviews.json` 출력 (`--export` CLI 또는 `/api/export`). 와인 리스트 UI(`wineReviews`)에서 보류(`hold`)/미결(`pending`) 처리하거나 수동 수정한 와인은 해당 상태를 권위 소스로 존중해 과거 `posts[*].entries` 승인분이 유출되지 않도록 차단하며, 동일 `wineId`(동일 와인+동일 빈티지) 내 미작성 `CONSUMED` 형제 병이 있으면 대표 후기·별점을 자동 전파(`propagate_same_wine=True`)한다. |

---

## 2. 로컬 검수 서버 (`127.0.0.1:8766`) & CLI

- **API 엔드포인트:** `GET /`, `GET /api/state`(와인 리스트 중심 `wines`, `posts`, `consumedRecords`, `historyRecords`, `aiPromptsDir`), `GET /api/insta-photo/<postKey>/<idx>`, `POST /api/wine-review`(와인 단위 후기·별점·인스타 링크·`pending`/`hold`/`approved` 저장), `POST /api/entry`, `POST /api/post-add-entry`, `POST /api/post-delete-entry`, `POST /api/apply-ai-json`, `POST /api/generate-prompts`, `POST /api/save`, `POST /api/export`.
- **와인 리스트 기준 검수 UI 탭 & 필터:**
  - **상단 상태 탭 3종:** `1. 미결/보류 전체` / `2. 확정 전체` / `3. 모든 리스트의 와인 전체`
  - **모든 탭 공통 보유/이력 서브필터:** `전체` · `🍷 소비` · `🎁 양도` · `📦 IN_STOCK` (+ `인스타 동일 빈티지 추천 후보 있음만 보기` 체크박스 & 검색창)
  - **카드 기능:** 이미 매칭된 인스타 후기가 있으면 **`📖 매칭된 인스타 후기 원문·사진 보기`** 모달 링크 제공, 엄격 동일 빈티지 추천 후보 1클릭 확정(`✅ 이 후기로 확정`), **`🔎 인스타 전체에서 직접 검색해 연결`** 수동 검색 모달 제공.
- **CLI 실행 예시 (개인 데이터는 프로젝트 밖 경로 지정):**

```bash
# 1. 오프라인 1차 파싱·매칭 + 외부 채팅 AI 질문 파일 생성 (--ai-batch-size N 지정 시 배치 분할)
python3 scripts/instagram_review_importer.py \
  --insta-dirs ~/Documents/instagram_export_folder \
  --db ~/Documents/wine_db.json \
  --work-dir ~/Documents/insta_review_work \
  --out ~/Documents/wine_db_with_reviews.json \
  --ai-batch-size 60 \
  --no-server

# 2. 외부 AI 답변 JSON 파일(선택, 여러 배치 가능) 반영 + 즉시 병합 내보내기(--export) 또는 127.0.0.1 로컬 검수 UI 실행
python3 scripts/instagram_review_importer.py \
  --db ~/Documents/wine_db.json \
  --work-dir ~/Documents/insta_review_work \
  --out ~/Documents/wine_db_with_reviews.json \
  --serve-only \
  --apply-ai-json ~/Documents/insta_review_work/reply_01.json ~/Documents/insta_review_work/reply_02.json \
  --export --no-server
```

---

## 3. Public 저장소 보안 가드레일

- `.gitignore`로 `insta_review_work/`, `ai_prompt_*.txt`, `wine_db_with_reviews*.json`을 차단한다.
- 스크립트·테스트·문서에는 실제 개인 인스타 계정 데이터, 와인 목록, 로컬 사용자 절대 경로를 포함하지 않는다.
