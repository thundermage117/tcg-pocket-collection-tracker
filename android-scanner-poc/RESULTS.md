# Phase 0 PoC Results — Binder Scroll-Sync Scanner

Tested on the real Android 17 screen recording (`1080×2400`, H.264) across three real scenarios:

1. **Expansion-order 3-column binder scroll (`frames_expansion/`, `02:12`–`02:39`, `C2`)** — 54 frames @ 2 FPS.
2. **Number-of-cards 3-column binder scroll (`frames_highcount/`, `01:14`–`01:34`, multi-set, counts `19`–`37`)** — 40 frames @ 2 FPS.
3. **Pack Opening Results (`f_0100.png`, `01:00`, 3+2 layout)** — `Palossand 8`, `Pikachu 11`, `Frillish 10`, `Togekiss 2`, `Bellossom 5`.

All scripts run against the existing repo assets (`frontend/public/hashes/en-US/hashes.json` with 4,272 hashes and `frontend/assets/cards.json`) without modifying the web app.

---

## 1. Perceptual Hasher Verification (`hasher.py --self-test`)

Critical fix vs naive NumPy port: `frontend/src/lib/hash.ts` packs `dct[u * 8 + v]` with `u` as X-frequency and `v` as Y-frequency, which matches `order='F'` (column-major flattening) on `C @ channel @ C.T`.

Tested on 16 reference `.webp` images (`512×367`) against `hashes.json`:

| Resize Kernel | Avg Similarity | Min Similarity | Exact 189/189 Matches |
| :--- | :---: | :---: | :---: |
| `cv2.INTER_AREA` *(chosen)* | **0.9927** | **0.9841** | **6 / 16** *(incl. all 4 `C2` cards)* |
| `cv2.INTER_LINEAR` | 0.9775 | 0.9524 | 0 / 16 |
| `cv2.INTER_CUBIC` | 0.9772 | 0.9524 | 0 / 16 |
| `cv2.INTER_LANCZOS4` | 0.9772 | 0.9524 | 0 / 16 |

Top-1 accuracy on reference `.webp`s: **16 / 16 (100%)**, margin range `0.074`–`0.333`.

---

## 2. Badge-Masking Impact (39 cards across 5 expansion frames)

Replacing the bottom-left dark slate badge `RGB(74, 91, 113)` with median pixels sampled just to its right before computing the DCT hash:

| Hash Input | Avg Similarity | Avg Top-1/Top-2 Margin | Disagreements |
| :--- | :---: | :---: | :---: |
| **Badge-masked** *(default)* | **0.9073** | **0.1438** | 0 |
| Raw (badge visible) | 0.8557 | 0.1100 | 0 |

Masking gives **+0.0516 similarity** and **+0.0338 margin** for virtually zero cost (`< 0.1 ms/card`).

---

## 3. Full Benchmark Summary

| Benchmark | Frames (Settled / Motion / No-Badge) | Observations | Unique Cards | Empty OCR | Consensus Count Accuracy | Avg Sim | Avg Margin (Min) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`frames_expansion` (`exp=ALL`)** | 54 (**20** / 23 / 11) | 188 | **36 (`C2-1`–`C2-36`)** | **0 / 188** | **36 / 36 (100%)** | 0.9122 | 0.1388 (0.0635) |
| **`frames_expansion` (`exp=C2`)** | 54 (**20** / 23 / 11) | 188 | **36 (`C2-1`–`C2-36`)** | **0 / 188** | **36 / 36 (100%)** | 0.9122 | **0.1917 (0.1217)** |
| **`frames_highcount` (`exp=ALL`)** | 40 (**19** / 18 / 3) | 161 | **32 (`x19`–`x37`)** | **0 / 161** | **32 / 32 (100%, all unanimous)** | 0.8105 | 0.0914 (0.011) |
| **`f_0100.png` (`auto → pack`, `292×407`)** | 1 | 5 | **5 / 5 exact** | **0 / 5** | **5 / 5 (100%)** | **0.8574** | **0.1492 (0.095)** |
| **`f_0306_b.png` (`auto → wonder_result`, `278×388`)** | 1 | 5 | **5 / 5 exact** | **0 / 5** | **5 / 5 (100%)** | **0.9206** | **0.1272 (0.095)** |
| **`f_0313.png` (`auto → wonder_feed`, `262×366`)** | 1 | 5 | **5 / 5 exact** | **0 / 5** | **5 / 5 (100%)** | **0.9164** | **0.1534 (0.122)** |
| **`f_0250.png` (`auto → wonder_feed`, `262×366`)** | 1 | 5 | **5 / 5 exact** | **0 / 5** | **5 / 5 (100%)** | **0.8964** | **0.1110 (0.074)** |

Key highlights:
- **Zero non-`C2` false matches** in `frames_expansion` even when searching all 4,272 hashes unfiltered.
- **Single-digit `1`s verified**: `C2-14 Mega Delphox ex x1` (`2/2`) and `C2-25 Piplup ex x1` (`3/3`).
- **Two-digit counts verified**: `x10`, `x11`, and every count `x19`–`x37` (e.g. `Rockruff x37 8/8`, `Furfrou x33 8/8`, `Fidough x31 8/8`, `Slowpoke x30 5/5`, `Piplup x29 8/8`).
- **Only 1 single-frame OCR misread out of 349 binder observations** (**99.7%** single-frame OCR, **100%** multi-frame consensus): `C2-29 Pikachu` read `1` on `frame_048.jpg` (vs `11` on `frame_041, 042, 043, 049, 050` → voted `11` with `5/6`). The likely cause is partial fade-in of the digit right as the scroll settled. Requiring **2 consecutive settled frames** or higher badge opacity before accepting eliminates this completely.

---

## 4. Latency Breakdown (1080×2400, 9 cards on `f_0225.png`)

| Stage | Time (ms) | Notes |
| :--- | :---: | :--- |
| Badge + grid detection | **30.8 ms** | Full frame, YOLO-free |
| Mask + 96×96 DCT hash + 4,272-NN | **8.6 ms** | **0.96 ms / card** |
| **Total non-OCR** | **39.5 ms** | Easily real-time on Android |
| `tesseract` CLI subprocess (PoC only) | ~438 ms | Replaced by ML Kit or tiny 10-digit template matcher on Android |

---

## 5. Edge Cases Discovered (Feed Directly Into Android App Design)

1. **Same-art Deluxe/reprint cards have low margin when unfiltered**:
   - `B4b-300 Yamper` (`s=0.857`) vs `B3b-25 Yamper` (`s=0.847`) → margin `0.011`.
   - `B4b-282 Feebas` (`s=0.751`) vs `B3b-14 Feebas` (`s=0.720`) → margin `0.032`.
   - `B3b-10 Growlithe` (`s=0.815`) vs `B4b-260 Growlithe` (`s=0.778`) → margin `0.037`.
   - **Fix in Android app**: Let the user pick a set filter (which lifted `C2` min margin to `0.1217`), AND/OR flag any match with `margin < 0.04` in amber on the Diff Review sheet with its top-2 candidates for a 1-tap choice.
2. **Shared `internal_id` reprints**: Cards like `Eevee ['A3b-55', 'A4b-285']` and `Rockruff ['B3b-38', 'B4b-134']` share one `internal_id` in `cards.json`, which is harmless for DB writes since `card_amounts` is keyed by `internal_id`.
3. **Floating circular sort button (bottom-right)**: Overlaps the bottom-right corner of row 4 (e.g., `C2-30 Alolan Raichu` in `debug_expansion.png`). Detection caught it (`is_occluded_by_sort_button`) and consensus voting ignores occluded observations whenever an unobstructed one exists.
4. **Badge-fade timing (`frame_048.jpg`)**: First frame where the badge becomes visible after scrolling can still be partially rendered (`1` instead of `11`). A 2-frame settle stability check (or checking digit contrast) fixes it cleanly.
5. **Unified auto-layout detection across all 4 screens (constant-size badge!)**:
   - The `#4A5B71` count badge stays **constant at `~146×46 px`** on `1080×2400` even while card widths change across screens: Binder **`318×444`**, Pack Results **`292×407`**, Wonder Pick Results **`278×388`**, Wonder Pick Feed **`262×366`**.
   - Snapping rightwards from the badge's left edge to the outer card-to-cool-background transition (`B - R >= 6`, bright, low vertical std) and taking the frame median classifies all 4 layouts automatically with **0 misclassifications** (`frames_expansion` regression: `layouts={'binder': 20}`, still 36/36 cards & counts, 0 empty OCR).
   - Clamping badge height to `46 px` from `y2` prevented Frillish's golden pull sparkle from stretching the badge box and boosted Pack Results margins sharply (**Frillish margin `0.016 → 0.106`**, frame avg margin **`0.082 → 0.1492`**).
6. **Wonder Pick end-to-end verified (idempotent before → after)**:
   - Before (`f_0250.png`, `wonder_feed`): `Wimpod x5`, `Wimpod x5`, `Braixen x6`, `Tynamo x7`, **`Giant Bomb x5`**.
   - After (`f_0306_b.png`, `wonder_result`): `Wimpod x5`, **`Giant Bomb x6`** (even with the teal `Picked!` banner covering the top), `Braixen x6`, `Wimpod x5`, `Tynamo x7`.
   - Note on `f_0313.png`: `Frillish` (`10`) and `Drakloak` (`10`) had a small yellow indicator dot inside the right side of their badge — cleanly ignored by our white-glyph filter, worth keeping in mind for the Android OCR/template matcher. Also note the Wonder Pick Feed shows `0` badges on unowned cards (e.g., `Charmeleon x0`, partially covered by the swap swirl icon); clipped bottom-row cards are skipped cleanly.
7. **Bottom row clipping (`debug_highcount.png`)**: `Patrat`, `Chespin`, and `Hisuian Lilligant` were visible near the bottom above the nav bar when the `My Cards` header pushed row 4 lower; adjusting `SAFE_BOT_REF` / keeping the next scroll frame handles them automatically.

---

## Annotated Debug Outputs (local, gitignored under `android-scanner-poc/out/`)

- `debug_expansion.png` — `frames_expansion/frame_043.jpg` (12/12 cards & counts, sort button flagged orange on `C2-30`)
- `debug_highcount.png` — `frames_highcount/frame_040.jpg` (9/9 cards & counts, `Yamper` flagged red for `m=0.01`)
- `debug_pack.png` — `f_0100.png` (`auto → pack`, `292×407`, 5/5 green)
- `debug_wonder_result.png` — `f_0306_b.png` (`auto → wonder_result`, `278×388`, 5/5 green)
- `debug_wonder_feed.png` — `f_0313.png` (`auto → wonder_feed`, `262×366`, 5/5 green)

## Verdict

**Go for Android companion app.** One unified YOLO-free badge-anchored scanner (`mode="auto"`) handles **Collection Binder, Pack Opening Results, Wonder Pick Results, and Wonder Pick Feed** with **100% consensus accuracy** on both card IDs and counts, and **<40ms/frame** before OCR. Local toolchain check: OpenJDK 21, Android SDK `android-36`, `build-tools 35.0.0`, and `adb` are installed and ready.
