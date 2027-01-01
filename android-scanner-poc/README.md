# Android Binder Scroll-Sync Scanner — Phase 0 PoC

Local Python/OpenCV proof-of-concept verifying card recognition and count-badge OCR on a real Android 17 screen recording of Pokémon TCG Pocket (`1080×2400`) before writing the Android companion app.

## Key Observations from Brainstorming & Screen Recording

- **Two My Cards modes** (top switch):
  - **Collection view (toggle OFF, 3-column)**: Every owned card — **including `1`-copy cards** — displays a crisp dark slate-grey count badge at the bottom-left corner when scrolling settles. Primary target for exact `amount_owned` sync.
  - **Packs / Card Dex view (toggle ON, 5-column)**: No count badges; shows registered vs empty numbered slots (`091`, `094`, `099`) and set totals (`88/88`). Optional future mode for detecting traded-away (`collected = true, amount_owned = 0`) cards.
- **Badges vanish mid-scroll**: While scrolling, all dark slate count badges fade out and reappear ~200–300ms after motion pauses. This makes settled-frame detection unambiguous — **never treat a missing badge as `1`**.
- **Opening Results screen**: Shows the 5 pulled cards in a 3+2 grid with the **exact same dark slate badges showing updated total counts**, enabling idempotent pack capture as a bonus.
- **Main + Alt on Android 17**: Personal, Work Profile, and Private Space instances exist on the same phone (Alt seen in Private Space). Both accounts already share one Supabase login (`<email>` and `alt:<email>`).
- **Card matching assets reused**:
  - `frontend/public/hashes/en-US/hashes.json` (4,272 RGB DCT perceptual hashes, 189 bits each)
  - `frontend/assets/cards.json` (card metadata keyed by `internal_id`)
  - Reference algorithm: `frontend/src/lib/hash.ts` and `scripts/generate-scan-hashes.ts`

## Geometry Measured (`1080×2400` 3-column Collection View)

- Card width ≈ `318px`, card height ≈ `443px` (aspect `1.393` vs reference `.webp` `512/367 = 1.395`).
- Columns: col 0 `49..367`, col 1 `381..699`, col 2 `713..1029` (13px gutters).
- Horizontal row gap bands: flat light slate RGB `~[204, 210, 218]`, `14–16px` tall, row pitch `457px`.

## Scripts

- `hasher.py` — NumPy perceptual hasher matching `frontend/src/lib/hash.ts` bit-for-bit (`python3 android-scanner-poc/hasher.py --self-test`).
- `scanner.py` — Settled-frame gating, YOLO-free 3-column grid extractor, Pack Opening Results detector, dark-slate badge detector, and `tesseract` digit OCR.
- `RESULTS.md` — Benchmark metrics and edge-case findings.
