import json
import sys
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT_DIR / "scripts"))

import instagram_review_importer as iri  # noqa: E402


def _mojibake_encode(text: str) -> str:
    """Meta/Instagram Export JSON 특유의 Latin-1 UTF-8 깨짐 현상 재현."""
    return text.encode("utf-8").decode("latin1")


def _make_sample_db() -> dict:
    return {
        "metadata": {
            "schemaVersion": 1,
            "appName": "JH Wine Forest",
            "trackingSinceDate": "2023-02-18",
            "lastModifiedAt": "2026-11-29T00:00:00Z",
            "lastBackupAt": None,
        },
        "locations": [
            {
                "id": "loc_1",
                "zone": "삼성",
                "shelf": "1-1",
                "displayName": "삼성 1-1",
                "maxCapacity": 12,
                "sortOrder": 1,
            }
        ],
        "wines": [
            {
                "id": "w_margaux_2019",
                "name": "Château Margaux",
                "producer": "Château Margaux",
                "country": "프랑스",
                "region": "보르도",
                "subRegion": "마고",
                "color": "R",
                "vintage": "2019",
                "bottleSizeMl": 750,
                "labelImageFileId": "drive_label_margaux",
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-01-01T00:00:00Z",
            },
            {
                "id": "w_chablis_2022",
                "name": "도멘 라블레 샤블리",
                "producer": "Domaine Raveneau",
                "country": "프랑스",
                "region": "부르고뉴",
                "subRegion": "샤블리",
                "color": "W",
                "vintage": "2022",
                "bottleSizeMl": 750,
                "labelImageFileId": "drive_label_chablis",
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-01-01T00:00:00Z",
            },
            {
                "id": "w_instock_only",
                "name": "Krug Grande Cuvée",
                "producer": "Krug",
                "country": "프랑스",
                "region": "샴페인",
                "color": "SP",
                "vintage": "NV",
                "bottleSizeMl": 750,
                "labelImageFileId": "drive_label_krug",
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-01-01T00:00:00Z",
            },
        ],
        "bottles": [
            {
                "id": "b_margaux_consumed",
                "wineId": "w_margaux_2019",
                "status": "CONSUMED",
                "locationId": "loc_1",
                "purchaseDate": "2026-01-01",
                "purchaseSource": "직구",
                "purchasePrice": 900000,
                "includeInTrackingSince": True,
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-05-01T00:00:00Z",
            },
            {
                "id": "b_chablis_consumed",
                "wineId": "w_chablis_2022",
                "status": "CONSUMED",
                "locationId": "loc_1",
                "purchaseDate": "2026-02-01",
                "purchaseSource": "와인샵",
                "purchasePrice": 150000,
                "includeInTrackingSince": True,
                "createdAt": "2026-02-01T00:00:00Z",
                "updatedAt": "2026-05-01T00:00:00Z",
            },
            {
                "id": "b_krug_instock",
                "wineId": "w_instock_only",
                "status": "IN_STOCK",
                "locationId": "loc_1",
                "purchaseDate": "2026-03-01",
                "purchaseSource": "면세점",
                "purchasePrice": 350000,
                "includeInTrackingSince": True,
                "createdAt": "2026-03-01T00:00:00Z",
                "updatedAt": "2026-03-01T00:00:00Z",
            },
        ],
        "tastings": [
            {
                "id": "t_margaux_1",
                "bottleId": "b_margaux_consumed",
                "type": "CONSUMED",
                "eventDate": "2026-04-30",
                "memo": "기존 메모 보존 테스트",
                "createdAt": "2026-05-01T00:00:00Z",
            },
            {
                "id": "t_chablis_1",
                "bottleId": "b_chablis_consumed",
                "type": "CONSUMED",
                "eventDate": "2026-04-30",
                "memo": "샤블리 모임",
                "createdAt": "2026-05-01T00:00:00Z",
            },
        ],
    }


class InstagramReviewImporterTests(unittest.TestCase):
    def test_mojibake_and_theater_filtering(self) -> None:
        raw_ko = "20260430\n좋은 와인이다. 밸런스가 좋고 피니쉬가 길다."
        broken = _mojibake_encode(raw_ko)
        self.assertNotEqual(broken, raw_ko)
        self.assertEqual(iri.fix_instagram_mojibake(broken), raw_ko)

        # 연극 후기 속에 와인명 비유가 있어도 theater로 제외되어야 함
        theater_caption = (
            "샘플 연극\n20260414-1 15:00\n샘플 예술극장\n샘플극단\n\n"
            "Chateau d'Yquem 같은 연출과 연기"
        )
        cat, _ = iri.classify_instagram_post(theater_caption, account="personal_sample")
        self.assertEqual(cat, "theater")

        wine_caption = (
            "20260430\n/w 와인모임\n@sample.bistro\n\n"
            "Chateau Margaux 2019\nB 30후반\n\n밸런스가 좋고 피니쉬가 매우 길다. 훌륭했다."
        )
        cat_w, _ = iri.classify_instagram_post(wine_caption, account="sample_wine_log")
        self.assertEqual(cat_w, "wine")

    def test_price_line_detection_multibottle_parse_and_offline_rating(self) -> None:
        self.assertTrue(iri.is_price_memo_line("B 12후반"))
        self.assertTrue(iri.is_price_memo_line("면세 7.7"))
        self.assertTrue(iri.is_price_memo_line("NGO 30중후반"))
        self.assertTrue(iri.is_price_memo_line("업장 주문 6정도 (소매가 2.x)"))
        self.assertFalse(iri.is_price_memo_line("밸런스가 좋고 산도가 높다."))

        multi_post = {
            "postedDate": "2026-05-02",
            "caption": (
                "20260430\n/w 와인모임\n@sample.bistro\n\n"
                "Chateau Margaux 2019\nNGO 30중후반\n"
                "레드베리와 삼나무 향이 훌륭했다. 밸런스가 좋고 피니쉬가 길다.\n\n"
                "Domaine Raveneau Chablis 2022\n면세 15정도\n"
                "산화된 느낌이 있어 아쉬웠다. 다시 구매하진 않을듯.\n"
                "#wine #bourgogne"
            ),
        }
        entries, needs_ai = iri.parse_wine_entries_from_post(multi_post)
        self.assertTrue(needs_ai)
        self.assertEqual(len(entries), 2)
        self.assertEqual(entries[0]["wineName"], "Chateau Margaux")
        self.assertEqual(entries[0]["vintage"], "2019")
        self.assertEqual(entries[0]["eventDate"], "2026-04-30")
        self.assertEqual(entries[0]["companions"], "와인모임")
        self.assertEqual(entries[0]["occasion"], "sample.bistro")
        self.assertNotIn("30중후반", entries[0]["tastingNote"])
        self.assertGreaterEqual(entries[0]["rating"], 4.0)

        self.assertEqual(entries[1]["wineName"], "Domaine Raveneau Chablis")
        self.assertEqual(entries[1]["vintage"], "2022")
        self.assertNotIn("#wine", entries[1]["tastingNote"])
        self.assertLessEqual(entries[1]["rating"], 3.0)

    def test_end_to_end_ai_prompt_apply_server_and_safe_merge(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            root_insta = tmp / "sample_insta_export"
            acct_wine = root_insta / "instagram-sample_wine_log-2026-11-28-xxxx"
            acct_pers = root_insta / "instagram-personal_sample-2026-11-28-yyyy"
            (acct_wine / "your_instagram_activity/media").mkdir(parents=True)
            (acct_pers / "your_instagram_activity/media").mkdir(parents=True)
            (acct_wine / "media/posts").mkdir(parents=True)

            # 더미 1px JPEG 파일 생성
            dummy_jpg = acct_wine / "media/posts/sample_01.jpg"
            dummy_jpg.write_bytes(b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9")

            wine_posts = [
                {
                    "title": _mojibake_encode(
                        "20260430\n/w 테이스팅팀\n@성수바\n\n"
                        "Chateau Margaux 2019\nB 30중반\n훌륭했다. 밸런스가 좋고 긴 피니시.\n\n"
                        "External Guest Wine 2020\n지인 오픈 와인. 무난하고 맛있다."
                    ),
                    "creation_timestamp": 1777680000,
                    "media": [{"uri": "media/posts/sample_01.jpg"}],
                }
            ]
            pers_posts = [
                {
                    "title": _mojibake_encode("공연제목\n20260913-2 15:00\n대학로 소극장\n정말 좋은 연극이었다."),
                    "creation_timestamp": 1789300000,
                    "media": [],
                },
                {
                    "title": _mojibake_encode(
                        "20260430\n샤블리 오브리옹 스타일 비교\n도멘 라블레 샤블리 2022\n"
                        "미네랄과 산도가 엄청났다. 추천할만한 와인."
                    ),
                    "creation_timestamp": 1777680100,
                    "media": [],
                },
            ]
            (acct_wine / "your_instagram_activity/media/posts_1.json").write_text(
                json.dumps(wine_posts), encoding="utf-8"
            )
            (acct_pers / "your_instagram_activity/media/posts_1.json").write_text(
                json.dumps(pers_posts), encoding="utf-8"
            )

            db_path = tmp / "wine_db.json"
            work_dir = tmp / "insta_work"
            out_path = tmp / "wine_db_with_reviews.json"
            orig_db = _make_sample_db()
            orig_db["bottles"].append(
                {
                    "id": "b_krug_gifted",
                    "wineId": "w_instock_only",
                    "status": "GIFTED",
                    "locationId": None,
                    "purchaseDate": "2026-03-01",
                    "includeInTrackingSince": True,
                    "createdAt": "2026-03-01T00:00:00Z",
                    "updatedAt": "2026-05-05T00:00:00Z",
                }
            )
            orig_db["tastings"].append(
                {
                    "id": "t_krug_gifted_1",
                    "bottleId": "b_krug_gifted",
                    "type": "GIFTED",
                    "eventDate": "2026-05-05",
                    "memo": "선물 이력 테스트",
                    "createdAt": "2026-05-05T00:00:00Z",
                }
            )
            db_path.write_text(json.dumps(orig_db, ensure_ascii=False), encoding="utf-8")

            pipe = iri.InstagramReviewPipeline(
                insta_dirs=[root_insta],
                db_path=db_path,
                work_dir=work_dir,
                ai_batch_size=0,
            )
            session = pipe.run_parse_and_match()
            self.assertEqual(session["summary"]["wine"], 2)
            self.assertEqual(session["summary"]["theater"], 1)

            # IN_STOCK 전용 Krug는 consumed_index에 포함되지 않아야 함
            self.assertEqual({r["tastingId"] for r in pipe.consumed_index}, {"t_margaux_1", "t_chablis_1"})

            prompt_res = pipe.generate_ai_prompts()
            self.assertEqual(prompt_res["promptCount"], 1)
            batch_file = Path(prompt_res["files"][0])
            self.assertEqual(batch_file.name, "ai_prompt_all.txt")
            batch_txt = batch_file.read_text(encoding="utf-8")
            self.assertIn("<INPUT_JSON>", batch_txt)
            self.assertIn("consumedTastings", batch_txt)
            self.assertIn("t_margaux_1", batch_txt)

            # 외부 채팅 AI 단일 matches[] JSON 응답 (코드블록 + 존재하지 않는 ID 환각 방어 포함)
            wine_post_key = next(p["postKey"] for p in session["posts"] if p["account"] == "sample_wine_log")
            chablis_post_key = next(
                p["postKey"]
                for p in session["posts"]
                if p["account"] == "personal_sample" and p["category"] == "wine"
            )
            fake_ai_reply = f"""여기 정리된 단일 JSON 결과입니다:
```json
{{
  "schemaVersion": 1,
  "matches": [
    {{
      "tastingId": "t_margaux_1",
      "postKey": "{wine_post_key}",
      "wineName": "Chateau Margaux",
      "vintage": "2019",
      "eventDate": "2026-04-30",
      "companions": "테이스팅팀",
      "occasion": "성수바",
      "rating": 4.5,
      "ratingReason": "밸런스와 여운 극찬",
      "tastingNote": "레드베리와 삼나무 향이 조화롭고 긴 여운이 돋보인다."
    }},
    {{
      "tastingId": "hallucinated_bad_id",
      "postKey": "{wine_post_key}",
      "wineName": "External Guest Wine",
      "vintage": "2020",
      "rating": 3.5,
      "tastingNote": "환각 ID 차단 테스트"
    }},
    {{
      "tastingId": "t_chablis_1",
      "postKey": "{chablis_post_key}",
      "wineName": "도멘 라블레 샤블리",
      "vintage": "2022",
      "eventDate": "2026-04-30",
      "companions": "",
      "occasion": "",
      "rating": 88,
      "ratingReason": "100점제 입력 자동 0.5 스냅 테스트",
      "tastingNote": "강렬한 미네랄과 생생한 산도가 돋보인다."
    }}
  ]
}}
```"""

            server = iri.create_review_server(pipe, out_path=out_path, port=0)
            port = server.server_address[1]
            th = threading.Thread(target=server.serve_forever, daemon=True)
            th.start()
            try:
                base = f"http://127.0.0.1:{port}"
                with urllib.request.urlopen(f"{base}/api/state") as r:
                    st = json.loads(r.read().decode("utf-8"))
                hist_map = {h["tastingId"]: h for h in st["historyRecords"]}
                self.assertEqual(set(hist_map.keys()), {"t_margaux_1", "t_chablis_1", "t_krug_gifted_1"})
                self.assertEqual(hist_map["t_krug_gifted_1"]["type"], "GIFTED")
                self.assertEqual(hist_map["t_krug_gifted_1"]["existingTastingNote"], "")

                with urllib.request.urlopen(f"{base}/api/insta-photo/{wine_post_key}/0") as r:
                    self.assertEqual(r.status, 200)

                req_ai = urllib.request.Request(
                    f"{base}/api/apply-ai-json",
                    data=json.dumps({"rawText": fake_ai_reply}).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_ai) as r:
                    ai_res = json.loads(r.read().decode("utf-8"))
                self.assertEqual(ai_res["updatedPosts"], 2)
                self.assertEqual(ai_res["matchedEntries"], 2)
                self.assertEqual(ai_res["rejectedTastingIds"], ["hallucinated_bad_id"])

                req_exp = urllib.request.Request(
                    f"{base}/api/export",
                    data=b"{}",
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_exp) as r:
                    exp_res = json.loads(r.read().decode("utf-8"))
                self.assertEqual(exp_res["summary"]["updatedTastings"], 2)

                merged = json.loads(out_path.read_text(encoding="utf-8"))
                # 기존 라벨/와인/보틀 100% 보존 확인
                self.assertEqual(merged["wines"], orig_db["wines"])
                self.assertEqual(merged["bottles"], orig_db["bottles"])
                t_map = {t["id"]: t for t in merged["tastings"]}
                self.assertEqual(t_map["t_margaux_1"]["rating"], 4.5)
                self.assertEqual(t_map["t_margaux_1"]["memo"], "기존 메모 보존 테스트")
                self.assertEqual(t_map["t_margaux_1"]["companions"], "테이스팅팀")
                self.assertEqual(t_map["t_chablis_1"]["rating"], 4.5)  # 88 / 20 = 4.4 -> 4.5
            finally:
                server.shutdown()
                server.server_close()

    def test_cross_batch_duplicate_tasting_reassignment_and_collision(self) -> None:
        db = _make_sample_db()
        # 다병 와인(Château Margaux 2019)에 미사용 형제 CONSUMED 병 추가
        db["bottles"].append(
            {
                "id": "b_margaux_consumed_2",
                "wineId": "w_margaux_2019",
                "status": "CONSUMED",
                "locationId": "loc_1",
                "purchaseDate": "2026-01-01",
                "includeInTrackingSince": True,
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-06-01T00:00:00Z",
            }
        )
        db["tastings"].append(
            {
                "id": "t_margaux_2",
                "bottleId": "b_margaux_consumed_2",
                "type": "CONSUMED",
                "eventDate": "2026-06-01",
                "memo": "마고 두 번째 병",
                "createdAt": "2026-06-01T00:00:00Z",
            }
        )
        consumed_index = iri.build_consumed_tasting_index(db)

        session = {
            "schemaVersion": 1,
            "posts": [
                {
                    "postKey": "p_margaux_apr",
                    "category": "wine",
                    "postedDate": "2026-04-30",
                    "headerEventDate": "2026-04-30",
                    "entries": [],
                },
                {
                    "postKey": "p_margaux_jun",
                    "category": "wine",
                    "postedDate": "2026-06-02",
                    "headerEventDate": "2026-06-01",
                    "entries": [],
                },
                {
                    "postKey": "p_chablis_apr",
                    "category": "wine",
                    "postedDate": "2026-04-30",
                    "headerEventDate": "2026-04-30",
                    "entries": [],
                },
                {
                    "postKey": "p_chablis_old",
                    "category": "wine",
                    "postedDate": "2025-01-10",
                    "headerEventDate": "2025-01-10",
                    "entries": [],
                },
            ],
        }

        batch1 = json.dumps(
            {
                "schemaVersion": 1,
                "matches": [
                    {
                        "tastingId": "t_margaux_1",
                        "postKey": "p_margaux_apr",
                        "wineName": "Chateau Margaux",
                        "vintage": "2019",
                        "eventDate": "2026-04-30",
                        "rating": 4.5,
                        "ratingReason": "밸런스 우수",
                        "tastingNote": "4월 마고 첫 번째 병 후기",
                    },
                    {
                        "tastingId": "t_chablis_1",
                        "postKey": "p_chablis_apr",
                        "wineName": "도멘 라블레 샤블리",
                        "vintage": "2022",
                        "eventDate": "2026-04-30",
                        "rating": 4.0,
                        "ratingReason": "산도 좋음",
                        "tastingNote": "4월 샤블리 후기",
                    },
                ],
            }
        )
        res1 = iri.apply_ai_response_json(session, batch1, consumed_index)
        self.assertEqual(res1["reassignedDuplicates"], 0)
        self.assertEqual(res1["collisionPending"], 0)

        # 배치 2에서 동일한 t_margaux_1 (형제 병 존재) 및 t_chablis_1 (단병 충돌) 중복 매칭
        batch2 = json.dumps(
            {
                "schemaVersion": 1,
                "matches": [
                    {
                        "tastingId": "t_margaux_1",
                        "postKey": "p_margaux_jun",
                        "wineName": "Chateau Margaux",
                        "vintage": "2019",
                        "eventDate": "2026-06-01",
                        "rating": 5.0,
                        "ratingReason": "6월 인생 와인",
                        "tastingNote": "6월 마고 두 번째 병 후기",
                    },
                    {
                        "tastingId": "t_chablis_1",
                        "postKey": "p_chablis_old",
                        "wineName": "도멘 라블레 샤블리",
                        "vintage": "2022",
                        "eventDate": "2025-01-10",
                        "rating": 3.5,
                        "ratingReason": "무난함",
                        "tastingNote": "이전 연도 샤블리 후기",
                    },
                ],
            }
        )
        res2 = iri.apply_ai_response_json(session, batch2, consumed_index)
        self.assertEqual(res2["reassignedDuplicates"], 1)
        self.assertEqual(res2["collisionPending"], 1)

        post_map = {p["postKey"]: p for p in session["posts"]}
        e_m_apr = post_map["p_margaux_apr"]["entries"][0]
        e_m_jun = post_map["p_margaux_jun"]["entries"][0]
        self.assertEqual(e_m_apr["selectedTastingId"], "t_margaux_1")
        self.assertEqual(e_m_jun["selectedTastingId"], "t_margaux_2")
        self.assertEqual(e_m_jun["decision"], "approved")

        e_c_apr = post_map["p_chablis_apr"]["entries"][0]
        e_c_old = post_map["p_chablis_old"]["entries"][0]
        self.assertEqual(e_c_apr["selectedTastingId"], "t_chablis_1")
        self.assertEqual(e_c_apr["decision"], "approved")
        self.assertIsNone(e_c_old["selectedTastingId"])
        self.assertEqual(e_c_old["decision"], "pending")
        self.assertTrue(e_c_old["ratingReason"].startswith("[중복 충돌:"))

        merged, summary = iri.build_merged_wine_db(db, session)
        self.assertEqual(summary["updatedTastings"], 3)
        t_map = {t["id"]: t for t in merged["tastings"]}
        self.assertEqual(t_map["t_margaux_1"]["tastingNote"], "4월 마고 첫 번째 병 후기")
        self.assertEqual(t_map["t_margaux_2"]["tastingNote"], "6월 마고 두 번째 병 후기")
        self.assertEqual(t_map["t_chablis_1"]["tastingNote"], "4월 샤블리 후기")

    def test_same_wine_vintage_review_propagation(self) -> None:
        db = _make_sample_db()
        db["bottles"].extend(
            [
                {
                    "id": "b_margaux_consumed_2",
                    "wineId": "w_margaux_2019",
                    "status": "CONSUMED",
                    "locationId": "loc_1",
                    "purchaseDate": "2026-01-01",
                    "includeInTrackingSince": True,
                    "createdAt": "2026-01-01T00:00:00Z",
                    "updatedAt": "2026-06-01T00:00:00Z",
                },
                {
                    "id": "b_margaux_gifted_1",
                    "wineId": "w_margaux_2019",
                    "status": "GIFTED",
                    "locationId": None,
                    "purchaseDate": "2026-01-01",
                    "includeInTrackingSince": True,
                    "createdAt": "2026-01-01T00:00:00Z",
                    "updatedAt": "2026-06-02T00:00:00Z",
                },
            ]
        )
        db["tastings"].extend(
            [
                {
                    "id": "t_margaux_2",
                    "bottleId": "b_margaux_consumed_2",
                    "type": "CONSUMED",
                    "eventDate": "2026-06-01",
                    "memo": "두 번째 병 메모 유지",
                    "companions": "기존 동반자",
                    "createdAt": "2026-06-01T00:00:00Z",
                },
                {
                    "id": "t_margaux_gift",
                    "bottleId": "b_margaux_gifted_1",
                    "type": "GIFTED",
                    "eventDate": "2026-06-02",
                    "memo": "선물 기록 무변경",
                    "createdAt": "2026-06-02T00:00:00Z",
                },
            ]
        )
        session = {
            "schemaVersion": 1,
            "posts": [
                {
                    "postKey": "p_margaux_1",
                    "category": "wine",
                    "entries": [
                        {
                            "entryId": "p_margaux_1__e1",
                            "entryIndex": 1,
                            "wineName": "Chateau Margaux",
                            "vintage": "2019",
                            "eventDate": "2026-04-30",
                            "companions": "모임A",
                            "occasion": "레스토랑A",
                            "tastingNote": "카시스와 삼나무 향, 탄닌이 실크처럼 부드럽다.",
                            "rating": 4.5,
                            "selectedTastingId": "t_margaux_1",
                            "decision": "approved",
                        }
                    ],
                }
            ],
        }
        merged, summary = iri.build_merged_wine_db(db, session)
        self.assertEqual(summary["propagatedSiblings"], 1)
        self.assertEqual(summary["updatedTastings"], 2)
        t_map = {t["id"]: t for t in merged["tastings"]}

        # 두 번째 소비 병에 동일 와인·빈티지 후기·별점 자동 전파, 기존 메모·동반자 유지
        self.assertEqual(t_map["t_margaux_2"]["tastingNote"], "카시스와 삼나무 향, 탄닌이 실크처럼 부드럽다.")
        self.assertEqual(t_map["t_margaux_2"]["rating"], 4.5)
        self.assertEqual(t_map["t_margaux_2"]["memo"], "두 번째 병 메모 유지")
        self.assertEqual(t_map["t_margaux_2"]["companions"], "기존 동반자")
        self.assertIsNone(t_map["t_margaux_2"].get("occasion"))

        # GIFTED에는 전파하지 않음
        self.assertIsNone(t_map["t_margaux_gift"].get("tastingNote"))
        self.assertIsNone(t_map["t_margaux_gift"].get("rating"))

        # 다수 기부자 중 별점 있는 상세 후기를 우선 선택하는지 검증
        db["bottles"].append(
            {
                "id": "b_margaux_consumed_3",
                "wineId": "w_margaux_2019",
                "status": "CONSUMED",
                "locationId": "loc_1",
                "purchaseDate": "2026-01-01",
                "includeInTrackingSince": True,
                "createdAt": "2026-01-01T00:00:00Z",
                "updatedAt": "2026-07-01T00:00:00Z",
            }
        )
        db["tastings"].append(
            {
                "id": "t_margaux_3",
                "bottleId": "b_margaux_consumed_3",
                "type": "CONSUMED",
                "eventDate": "2026-07-01",
                "createdAt": "2026-07-01T00:00:00Z",
            }
        )
        # t_margaux_2에 별점 없는 짧은 메모를 직접 부여해도 t_margaux_1(별점 있음)이 우선됨
        session["posts"][0]["entries"].append(
            {
                "entryId": "p_margaux_1__e2",
                "entryIndex": 2,
                "wineName": "Chateau Margaux",
                "vintage": "2019",
                "eventDate": "2026-06-01",
                "tastingNote": "짧은 메모",
                "rating": None,
                "selectedTastingId": "t_margaux_2",
                "decision": "approved",
            }
        )
        merged2, summary2 = iri.build_merged_wine_db(db, session)
        self.assertEqual(summary2["propagatedSiblings"], 1)
        t_map2 = {t["id"]: t for t in merged2["tastings"]}
        self.assertEqual(t_map2["t_margaux_3"]["tastingNote"], "카시스와 삼나무 향, 탄닌이 실크처럼 부드럽다.")
        self.assertEqual(t_map2["t_margaux_3"]["rating"], 4.5)

    def test_strict_same_vintage_matching_for_wine_list(self) -> None:
        db = _make_sample_db()
        session = {
            "schemaVersion": 1,
            "posts": [
                {
                    "postKey": "p_m_2019",
                    "account": "sample_wine_log",
                    "category": "wine",
                    "postedDate": "2025-05-01",
                    "caption": "Chateau Margaux 2019 시음",
                    "mediaPaths": [],
                    "entries": [
                        {
                            "entryId": "p_m_2019__e1",
                            "entryIndex": 1,
                            "wineName": "Chateau Margaux",
                            "vintage": "2019",
                            "eventDate": "2025-05-01",
                            "tastingNote": "2019 빈티지 후기",
                            "rating": 4.5,
                        }
                    ],
                },
                {
                    "postKey": "p_m_2018",
                    "account": "sample_wine_log",
                    "category": "wine",
                    "postedDate": "2024-05-01",
                    "caption": "Chateau Margaux 2018 시음",
                    "mediaPaths": [],
                    "entries": [
                        {
                            "entryId": "p_m_2018__e1",
                            "entryIndex": 1,
                            "wineName": "Chateau Margaux",
                            "vintage": "2018",
                            "eventDate": "2024-05-01",
                            "tastingNote": "2018 다른 빈티지 후기",
                            "rating": 4.0,
                        }
                    ],
                },
                {
                    "postKey": "p_krug_nv",
                    "account": "sample_wine_log",
                    "category": "wine",
                    "postedDate": "2025-01-10",
                    "caption": "Krug Grande Cuvee NV",
                    "mediaPaths": [],
                    "entries": [
                        {
                            "entryId": "p_krug_nv__e1",
                            "entryIndex": 1,
                            "wineName": "Krug Grande Cuvee",
                            "vintage": "NV",
                            "eventDate": "2025-01-10",
                            "tastingNote": "크룩 NV 시음 후기",
                            "rating": 5.0,
                        },
                        {
                            "entryId": "p_krug_2015",
                            "entryIndex": 2,
                            "wineName": "Krug Grande Cuvee",
                            "vintage": "2015",
                            "eventDate": "2025-01-10",
                            "tastingNote": "크룩 빈티지 다른 해",
                            "rating": 4.5,
                        },
                    ],
                },
            ],
        }
        wines = iri.build_wine_list_index(db, session)
        w_map = {w["wineId"]: w for w in wines}

        margaux_cands = w_map["w_margaux_2019"]["instaCandidates"]
        self.assertEqual([c["postKey"] for c in margaux_cands], ["p_m_2019"])

        krug_cands = w_map["w_instock_only"]["instaCandidates"]
        self.assertEqual([c["entryId"] for c in krug_cands], ["p_krug_nv__e1"])

    def test_wine_review_api_instock_reference_only_and_gifted_merge(self) -> None:
        with tempfile.TemporaryDirectory() as tmpdir:
            tmp = Path(tmpdir)
            db = _make_sample_db()
            # GIFTED 와인 추가 (A3 테스트)
            db["wines"].append(
                {
                    "id": "w_gifted_wine",
                    "name": "Domaine Gift Pinot Noir",
                    "producer": "Domaine Gift",
                    "country": "프랑스",
                    "region": "부르고뉴",
                    "color": "R",
                    "vintage": "2020",
                    "bottleSizeMl": 750,
                    "createdAt": "2026-01-01T00:00:00Z",
                    "updatedAt": "2026-01-01T00:00:00Z",
                }
            )
            db["bottles"].append(
                {
                    "id": "b_gifted_1",
                    "wineId": "w_gifted_wine",
                    "status": "GIFTED",
                    "locationId": None,
                    "purchaseDate": "2026-01-01",
                    "includeInTrackingSince": True,
                    "createdAt": "2026-01-01T00:00:00Z",
                    "updatedAt": "2026-05-05T00:00:00Z",
                }
            )
            db["tastings"].append(
                {
                    "id": "t_gifted_1",
                    "bottleId": "b_gifted_1",
                    "type": "GIFTED",
                    "eventDate": "2026-05-05",
                    "memo": "지인 선물",
                    "createdAt": "2026-05-05T00:00:00Z",
                }
            )
            db_path = tmp / "wine_db.json"
            work_dir = tmp / "work"
            out_path = tmp / "wine_db_with_reviews.json"
            db_path.write_text(json.dumps(db, ensure_ascii=False), encoding="utf-8")

            pipe = iri.InstagramReviewPipeline(insta_dirs=[tmp], db_path=db_path, work_dir=work_dir)
            pipe.session["posts"] = [
                {
                    "postKey": "p_krug_ref",
                    "account": "sample_wine_log",
                    "category": "wine",
                    "postedDate": "2026-05-10",
                    "caption": "Krug Grande Cuvee NV 후기",
                    "mediaPaths": [],
                    "entries": [],
                }
            ]
            pipe.save_session()

            server = iri.create_review_server(pipe, out_path=out_path, port=0)
            port = server.server_address[1]
            th = threading.Thread(target=server.serve_forever, daemon=True)
            th.start()
            try:
                base = f"http://127.0.0.1:{port}"
                # 1) IN_STOCK 전용 와인(Krug) 참고용 확정 -> /api/state 반영, wine_db에는 기록 안 됨
                for wid, patch in [
                    (
                        "w_instock_only",
                        {
                            "status": "approved",
                            "matchedPostKey": "p_krug_ref",
                            "rating": 5.0,
                            "tastingNote": "보유 와인 참고 후기",
                        },
                    ),
                    (
                        "w_gifted_wine",
                        {
                            "status": "approved",
                            "rating": 4.0,
                            "tastingNote": "양도 전 마셔본 동일 빈티지 후기",
                        },
                    ),
                    (
                        "w_margaux_2019",
                        {
                            "status": "approved",
                            "rating": 4.5,
                            "tastingNote": "와인 리스트 기준 소비 후기",
                        },
                    ),
                ]:
                    req = urllib.request.Request(
                        f"{base}/api/wine-review",
                        data=json.dumps({"wineId": wid, "patch": patch}).encode("utf-8"),
                        headers={"Content-Type": "application/json"},
                        method="POST",
                    )
                    with urllib.request.urlopen(req) as r:
                        self.assertEqual(r.status, 200)

                with urllib.request.urlopen(f"{base}/api/state") as r:
                    st = json.loads(r.read().decode("utf-8"))
                w_map = {w["wineId"]: w for w in st["wines"]}
                self.assertEqual(w_map["w_instock_only"]["reviewState"]["status"], "approved")
                self.assertEqual(w_map["w_instock_only"]["reviewState"]["matchedPostKey"], "p_krug_ref")
                self.assertFalse(w_map["w_instock_only"]["canMergeToDb"])

                req_exp = urllib.request.Request(
                    f"{base}/api/export",
                    data=b"{}",
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urllib.request.urlopen(req_exp) as r:
                    exp_res = json.loads(r.read().decode("utf-8"))
                self.assertEqual(exp_res["summary"]["updatedTastings"], 2)

                merged = json.loads(out_path.read_text(encoding="utf-8"))
                self.assertEqual(len(merged["tastings"]), len(db["tastings"]))
                self.assertEqual(merged["bottles"], db["bottles"])
                t_map = {t["id"]: t for t in merged["tastings"]}
                self.assertEqual(t_map["t_margaux_1"]["tastingNote"], "와인 리스트 기준 소비 후기")
                self.assertEqual(t_map["t_gifted_1"]["tastingNote"], "양도 전 마셔본 동일 빈티지 후기")
                self.assertEqual(t_map["t_gifted_1"]["rating"], 4.0)
                self.assertEqual(t_map["t_gifted_1"]["memo"], "지인 선물")
            finally:
                server.shutdown()
                server.server_close()

    def test_same_day_zero_diff_prompt_inclusion_and_split_brain_sync(self) -> None:
        """H16 + 당일(0일) 매칭 누락 회귀: 당일 포스트가 AI 프롬프트에 포함되고, AI 적용·UI 보류 상태가 일치한다."""
        with tempfile.TemporaryDirectory() as td:
            tmp = Path(td)
            db = _make_sample_db()
            db_path = tmp / "wine_db.json"
            work_dir = tmp / "work"
            db_path.write_text(json.dumps(db, ensure_ascii=False), encoding="utf-8")

            # 1) 당일(0일 차) 포스트가 candidates=[]여도 relevant 범위 프롬프트에 포함되어야 함
            consumed_idx = iri.build_consumed_tasting_index(db)
            same_day_session = {
                "schemaVersion": 1,
                "posts": [
                    {
                        "postKey": "post_same_day",
                        "account": "sample",
                        "category": "wine",
                        "postedDate": "2026-04-30",
                        "headerEventDate": "2026-04-30",
                        "caption": "20260430 오늘의 와인 마고 최고",
                        "mediaPaths": [],
                        "needsAiReview": False,
                        "entries": [
                            {
                                "entryId": "post_same_day__e1",
                                "entryIndex": 1,
                                "wineName": "오늘의 와인",
                                "vintage": "",
                                "candidates": [],
                                "selectedTastingId": None,
                                "decision": "pending",
                            }
                        ],
                    }
                ],
                "wineReviews": {},
            }
            prompt_res = iri.export_ai_prompt_batches(
                same_day_session,
                consumed_idx,
                out_dir=work_dir / "prompts",
                scope="relevant",
            )
            prompt_txt = Path(prompt_res["files"][0]).read_text(encoding="utf-8")
            self.assertIn("post_same_day", prompt_txt)

            # 2) AI JSON 적용 결과가 신규 와인리스트 UI(build_wine_list_index)에서 즉시 approved로 보여야 함
            ai_json = json.dumps(
                {
                    "matches": [
                        {
                            "tastingId": "t_margaux_1",
                            "postKey": "post_same_day",
                            "wineName": "Chateau Margaux",
                            "vintage": "2019",
                            "rating": 4.5,
                            "tastingNote": "AI가 추출한 마고 후기",
                        }
                    ]
                },
                ensure_ascii=False,
            )
            pipe = iri.InstagramReviewPipeline(insta_dirs=[tmp], db_path=db_path, work_dir=work_dir)
            pipe.session["posts"] = same_day_session["posts"]
            pipe._rebuild_indexes()
            pipe.apply_ai_text(ai_json)

            wl_after_ai = iri.build_wine_list_index(db, pipe.session, work_dir=work_dir)
            margaux_ui = next(w for w in wl_after_ai if w["wineId"] == "w_margaux_2019")
            self.assertEqual(margaux_ui["reviewState"]["status"], "approved")
            self.assertEqual(margaux_ui["reviewState"]["tastingNote"], "AI가 추출한 마고 후기")
            self.assertEqual(margaux_ui["reviewState"]["matchedPostKey"], "post_same_day")

            # 3) 와인리스트 UI에서 hold(보류)로 되돌리면 내보내기 DB에 과거 AI 승인이 절대 유출되지 않아야 함
            pipe.update_wine_review("w_margaux_2019", {"status": "hold"})
            with self.assertRaises(ValueError):
                iri.build_merged_wine_db(db, pipe.session)

            # 다른 와인(샤블리)만 승인해 내보내기를 실행해도 보류 처리한 마고에는 과거 AI 후기가 절대 병합되지 않음
            pipe.update_wine_review(
                "w_chablis_2022",
                {"status": "approved", "rating": 4.0, "tastingNote": "샤블리 정상 확정 후기"},
            )
            merged, summary = iri.build_merged_wine_db(db, pipe.session)
            self.assertEqual(summary["updatedTastings"], 1)
            t_map = {t["id"]: t for t in merged["tastings"]}
            self.assertNotIn("tastingNote", t_map["t_margaux_1"])
            self.assertNotIn("rating", t_map["t_margaux_1"])
            self.assertEqual(t_map["t_chablis_1"]["tastingNote"], "샤블리 정상 확정 후기")


if __name__ == "__main__":
    unittest.main()
