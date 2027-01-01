# TCG Pocket Collection Tracker — Personal Fork & Android Auto-Scanner

A single-user personal fork of [TCG Pocket Collection Tracker](https://github.com/marcelpanse/tcg-pocket-collection-tracker) by Marcel Panse and contributors, extended into a full **collection analytics suite** and paired with a **native Android floating auto-scanner** (`android/`) that syncs cards directly from Pokémon TCG Pocket in real time.

Want to track your own collection? Use the original at [tcgpocketcollectiontracker.com](https://tcgpocketcollectiontracker.com). This fork runs for a personal Main + Alt setup with public sign-ups turned off.

## Highlights

### Native Android Companion Scanner (`android/`)
A lightweight (`~2.4 MB` signed R8 release APK) Kotlin + Jetpack Compose floating overlay app that watches Pokémon TCG Pocket and syncs directly to Supabase:
- **On-device computer vision (`~36–50 ms/frame`, zero ML Kit bloat):** custom perceptual card hashing + template-matched digit OCR working automatically across **Binder scrolling**, **Pack openings**, and **Wonder Picks** (including 10+ gold-border neutralization, deluxe foil discrimination, and 1-tap Quick Pick for ambiguous foil twins).
- **Hands-light Main / Alt workflow:** detects Pokémon TCG Pocket opening and surfaces a non-blocking floating **`[ Main ] [ Alt ] [ ✕ ]`** bar while the game loads, defaults to 1-tap entire-screen capture, stays calm during gameplay (green ring only when a card page finishes syncing), and stops immediately on exit.
- **Zero-rebuild catalog sync & TWA:** refreshes card hashes and metadata automatically from `/cards_index.json` every 7 days (or on demand when a new expansion drops), and opens the hosted web tracker as a borderless full-screen Trusted Web Activity.
- **Hardened security:** Android Keystore AES-256-GCM token encryption, strict host validation, Cloudflare DoH fallback, stripped release debug logs, and automated CI security checks (`lintRelease` + secret scanning).

### Web App Analytics & Planning (`frontend/`)
- **Card value & Rankings:** ☆☆ community vote Elo (Bayesian-shrunk) + wishlist/offer trade demand on every card, Jenks natural-break SSS–E tier lists, interactive demand map, and per-rarity sina strips.
- **Pack optimization:** analytic pack simulator powering **Complete**, **Chase**, **Frontier** (Pareto efficiency + duplicate trade upside), **Pack portfolio** (multi-booster budget split), and **Main × Alt** joint pack recommendations.
- **Trade check & Trade advice:** fair / steal / overpay evaluator with Shinedust costs, maximum-weighted bipartite matching over spares vs. missing targets, and Discord LF/FT export.
- **Overview, Fill the gaps & Collection fingerprint:** `expansion × rarity` completion heatmap (`%`, `Cards left`, `Packs to go`, `Odds`), 1-tap gap-filler grid, and an equal-area Canvas 2D ring map comparing Main and Alt.
- **Alt account & Luck:** first-class Alt tracking (daily Share + Wonder Pick unlock queues) and an MLE pack-count & pull-luck estimator.
- **Phone-first UI:** bottom tab navigation, URL-persisted filters, English-only asset pruning (~755 MB removed), and social/community pages unlinked.

### Automated Pipelines (`.github/workflows/`)
- **Value refresh & compact history:** twice-monthly fetches from [pokemontcglivetrade.org](https://pokemontcglivetrade.org) and [pokemon.eleet.dev](https://pokemon.eleet.dev), archived as lossless `~47 KB` `.csv.gz` snapshots in `scripts/value/history/`.
- **Weekly upstream sync:** merges upstream automatically while keeping English-only assets stripped.
- **Nightly collection backup & Security CI:** automated Supabase CSV backups to a private repo, plus secret scanning, Android release lint, and dependency audit summaries.

## Docs

- [FORK.md](../FORK.md) documents every added feature, math model, setup step (Supabase, Vercel, GitHub Actions), upstream merge flow, and value data pipeline.
- Upstream's README and contributor list live at [README.md](../README.md).

## License

GPL-3.0, the same as upstream ([LICENSE](../LICENSE)). Active work lives on `personal` (deployed to Vercel); `main` mirrors upstream.
