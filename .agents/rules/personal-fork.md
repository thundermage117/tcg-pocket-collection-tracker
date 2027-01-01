---
trigger: always_on
---

# Personal Fork & Project Memory Rules

This repo is a personal single-user fork of `marcelpanse/tcg-pocket-collection-tracker`. `upstream-sync.yml` merges upstream into `personal` automatically, and `main` mirrors `upstream/main`.
Read [`.claude/CLAUDE.md`](../../.claude/CLAUDE.md) and [`FORK.md`](../../FORK.md) before any non-trivial change or recommendation. The root `CLAUDE.md` is upstream's file — **do not edit it**.

## Pre-Change Side-Effects Checklist

1. **Does upstream own the path?** Check `git log --oneline upstream/main -- <path>`. Prefer adding new files or wrapping/hiding upstream code instead of modifying upstream files.
2. **Where does it deploy?** Vercel, production branch `personal`, root directory `frontend`. (The root `CLAUDE.md` GitHub Pages note is upstream's and does not apply.)
3. **Git history:** Never rewrite commits shared with upstream (`filter-repo`, rebasing merged commits, force-pushing `personal`/`main`).
4. **Database:** Our Supabase schema is `scripts/sql/personal-schema.sql`, not upstream's `schema.sql`. Apply upstream migrations manually.
5. **Concurrent pushes:** `value-refresh.yml` and `upstream-sync.yml` share the `push-personal` concurrency group. Pull before pushing.
6. **Measure, don't guess:** Verify sizes (`du` / `git count-objects -vH`), upstream churn (`git log`), and build output (`frontend/dist`).

## Fork Conventions & Key State

- **English only:** Non-English locales, images, logos, hashes, and Pokédex entries are stripped. Always merge upstream via `scripts/merge-upstream.sh`, never a bare `git merge`.
- **Alt collection:** Second account lives under `alt:<login email>` in `accounts`, `card_amounts`, and `trade_rarity_settings`. Planning pages read Main via `useProfileCollection('main')` / `useMainWithAlt()`, never `useCollection()`.
- **UI wording:** Use **"expansion"** for a set like `A1`, and **"pack"** for a booster inside one. Avoid writing "set" in user-visible text. Reword upstream strings via `overrides` in `frontend/src/i18n.ts`.
- **`evolves_from`:** Fork-only Pokédex evolution data; `scripts/backfill-evolves-from.ts` must stay chained after `import-pokemon-zone`.
- **Tooling:** `pnpm` is not installed globally on this machine — use `npx pnpm@12.4.1 <cmd>`. Never pipe `pnpm build` through `grep` in a commit chain (pipes hide non-zero exit codes).
- **CI & Dependabot:** Fork CI is `.github/workflows/ci.yml` + `.github/workflows/security.yml`. Do not bump upstream dependencies on `personal` (conflicts in `pnpm-lock.yaml`).

## Migrated Project Memory

- **lefthook needs a `pnpm` shim:** Git pre-commit/pre-push hooks call bare `pnpm`. Put a shim to `npx pnpm@12.4.1` on PATH, or run `npx pnpm@12.4.1 run lint` first and commit with `-c core.hooksPath=/dev/null` only after lint/build actually passes.
- **Worktrees break root Biome:** Never create git worktrees under `.claude/worktrees/*` (nested `biome.json` fails root lint). Put worktrees beside the repo and copy `.env.local` in.
- **Fetch JSON assets, don't import:** `cards.json`, `values.json`, and translation JSONs load via `fetchJsonAsset` + Vite preload (`?url&no-inline` when under 4 KB). Reuse existing exports instead of static-importing them.
- **Commit often:** Commit each verified step as it lands on the working branch / `personal` without waiting to be asked. (Do not push unless asked.)
- **Repo detached from fork:** Standalone repo since 2026-11-02; large pushes may need `http.postBuffer` and smaller chunks.
- **Pokédex visuals, not completion:** Keep Pokédex visual ideas aesthetic rather than completion/progress-centric.
- **Check side effects first:** Run the `.claude/CLAUDE.md` fork checklist before structural changes.
- **Prefer shares over trades:** Alt helps Main primarily via daily **Share** (`◊–◊◊◊◊`, free), not Shinedust trades; rank alt packs by Main-missing `◊–◊◊◊◊`.
- **No partial dots:** Dense charts should be all-shape or all-dots — never draw a partial subset of dots over a heatmap or shape.

## Android Companion App (`android/`)

- Native Kotlin + Jetpack Compose floating scanner (`com.tcgpocket.scanner`), ignored by Vercel builds (`Root Directory = frontend`).
- Signed R8 release keystore lives outside git at `~/.tcg-pocket-scanner/` (`release-keystore.jks` + `keystore.properties`).
- Vite emits `/cards_index.json` alongside `/hashes/en-US/hashes.json` for zero-rebuild 12h auto-refresh, and serves `frontend/public/.well-known/assetlinks.json` for borderless full-screen TWA.
