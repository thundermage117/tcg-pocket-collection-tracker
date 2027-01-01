# Personal fork

A single-user fork of [marcelpanse/tcg-pocket-collection-tracker](https://github.com/marcelpanse/tcg-pocket-collection-tracker) (GPL-3.0). It keeps collection tracking and adds the pages below.

Work happens on the `personal` branch, which Vercel deploys. `main` mirrors upstream.

## What's added

- **Card value** on the card detail page: ☆☆ community vote Elo, trade-board demand/supply and wishlist/offer counts, plus its Rankings tier with a link to it, and "Check a trade". The collection gets "Sort by value".
- **Completion heatmap** on the overview, replacing upstream's expansion table: completion % for every set × rarity with per-set and per-rarity totals, and each pack's chance of a new card. It counts current ownership by default. **Count traded-away cards** (`?dex=1`, under More on phones) also counts previous registrations and carries through to Fill the gaps. It follows the deckbuilding and rarity filters, and a cell opens the collection filtered to those missing cards. Besides % and Cards left, cells can show **Packs to go** (packs until a 50% chance the cell is finished, opening whichever of the expansion's packs gives the most each time; the All column counts ◊–◊◊◊◊, or the filtered rarities; series rows add up their expansions) or **Odds** (the best pack's chance of a card you're missing). Both come from `lib/packSim.ts` (`?cells=packs|odds`). On phones each row shows the set logo.
- **Packs** (`/packs`): "Rank by" has two tabs, named by goal. **Complete** ranks by how many cards you're missing one pack gives on average. **Chase** ranks by how often one pack gives at least one A+ or S+ card you want (plus a style for ☆☆), where an A counts the same as an SSS. Chase has no "Any" tier (dropped 2026-11-28): the odds of any missing card of a rarity rank packs the same as Complete (for a rare rarity P(≥1) ≈ the expected count; for a common one every pack sits near 100%). A rarity with no card at A or above (◊, ☆☆☆, Crown) falls back to every card and points to Complete. Chase has a **Weighted tiers** switch (with the other switches, behind Filters on phones) that weighs each card by its tier instead (A = 1, S = 2, SS = 4, SSS = 8), shown as "1 A-card's worth every N packs". It's a switch, not a third tab, because it ranks the same cards as Chase: a three-tab version (Most new cards / Best chance / Best value, 2026-11-28) read as three near-identical choices. A pack card shows the number it's ranked by, a small line with how the other tab sees it (Complete: odds of at least one new card, when under 95%; Chase: missing cards of the rarity per pack, any tier), its bar and its tier strip; expanding it adds what it's **driven by** (the cards that make up most of that number, with their shares) and how many cards count. The banner shows the drivers without expanding, and flags a close call when #2 is within 5%. `?rank=new|value` (Chase is the default; `value` is Chase with the switch on; the URL keeps the old names). The old `?goal=complete` and `?sort=quality` links still map to Complete and the switch. On Complete, each pack also says how many packs it takes to finish the rarity (◊–◊◊◊◊ under All) at 50% and 90%, and the banner says it for the best pick and its whole expansion, with a chart. The model (`lib/packSim.ts`) is analytic: P(all owned after n) = Π(1 − (1 − p)^n) over the missing cards, greedy across an expansion's packs. **Compare** (`?vs=a,b`): a toggle on each pack card, a tray at the bottom, and a sheet with mirrored bars per rarity and summary rows, counting every missing card whatever the filters.
- **Frontier** (`/packs?view=frontier`) plots completion against tier value for every openable pack. The slider picks a compromise and **Include trade potential** adds an optional estimate for duplicates. See [Pack efficiency and trading](#pack-efficiency-and-trading).
- **Pack portfolio** (`/packs?view=portfolio`) finds the best fixed split of a pack budget across boosters, with a split curve or ternary plot for 2–3 packs and a budget bar chart with legend for more.
- **Main × Alt** (`/packs?view=joint`) recommends the best pack pair for Main and Alt to open together across cards neither account owns yet, with an optional Alt Wonder Pick unlock filter and ☆+ trade toggle.
- **Trade advice** (`/trade/network`, from Trade) highlights which spares to hold, which are safe to offer, and your best fair swaps by rarity. What-if checks stay in memory.
- **Collection fingerprint** (`/fingerprint`, from Overview) is an interactive equal-area map of the card catalog, with a shared geometry for Main and Alt.
- **Rankings** (`/rankings`): SSS–E tier lists. "☆☆ Elo" ranks every ☆☆ by community vote; "Most wanted" ranks every rarity by trade demand, with a "Deluxe foils" switch (off by default). "Demand map" plots the same cards by wishlists per offer against listings; "By rarity" lays Most wanted out as one column per rarity. See [Rankings](#rankings).
- **Trade** (`/trade`): "Looking for" and "For trade" grids from your keep/collect settings, filtered by rarity, set, pack and name, sorted by number or value. A flame marks the top quarter by demand. "Copy for Discord" turns them into LF / FT messages grouped by expansion, split under Discord's 2,000-character limit.
- **Trade check** (`/trade/check`): pick the card you give and the card you get for a fair / steal / overpay verdict with reasons, ownership, Shinedust and pack-point costs. See [Trade check](#trade-check).
- **Fill the gaps** (`/gaps`): one expansion's missing cards as a tight grid, grouped by pack. One tap marks a card owned; it stays in place as "got it", and a second tap undoes it. The overview heatmap's cells open it on their expansion, rarity and pack (`?set=B1&rarity=☆&pack=…`, `set=all` for every expansion).
- **Luck** (`/luck`): how many packs ahead or behind your pulled rares (main or alt) put you, against the packs your ◊–◊◊◊◊ say you opened, with traded-for rarities set aside. See [Luck](#luck).
- **Alt account** (`/alt`, header Main / Alt switch): a second game account tracked under the same login. See [Alt account](#alt-account).
- **Navigation**: below `lg` a bottom tab bar (Overview, Collection, Packs, Trade, More) replaces the hamburger; More holds the other pages and account actions. On desktop, Decks and Missions sit behind "More". Pages are listed once in `frontend/src/components/navItems.ts`.
- **Filters in the URL** on the overview, packs, rankings, trade and trade check pages, so refresh, back and links keep the view (e.g. `/#/rankings?tab=wanted&set=B1`). `useUrlFilters` also remembers a few choices (overview filters, pack goal, trade rarity and sort) for when the URL leaves them out.

Removed from navigation, with the files left in place so upstream merges stay clean: friends, chat, trade offers/matching, community/blog links, analytics, donation widget.

**English only.** Unlike the removals above, the other five languages' files are deleted: UI locales, card images, set logos, scan hashes and Pokédex entries, about 755 MB. The name-translation JSONs keep only `en-US`, and the language picker is gone. Upstream keeps adding and editing those paths with new sets. `scripts/merge-upstream.sh`, which the sync uses, resolves those conflicts by deleting the files again (`scripts/strip-locales.sh`) and takes upstream's new names into the trimmed JSONs. Any other conflict still stops the sync.

## Setup (once)

1. **Supabase**: create a free project, then run `scripts/sql/personal-schema.sql` in its SQL editor.
   - Auth → Providers: keep Email enabled, and set **Email OTP Length to 6**. New projects default to 8, but the login box has 6 slots.
   - Auth → Emails → SMTP: templates can only be edited with custom SMTP. Gmail with an app password works (`smtp.gmail.com:587`); ignore the "personal email provider" warning.
   - Auth → Emails → Templates: replace the body of both **Confirm signup** and **Magic Link** with `{{ .Token }}` and leave out the link. Tapping the link uses up the code.
   - After your first login, turn off new sign-ups (Auth → Sign In / Providers → "Allow new users to sign up") so it stays single-user.
2. **Local dev**: `cp frontend/.env.example frontend/.env.local`, fill in URL and anon key (Project Settings → API), then `pnpm install && pnpm dev`.
   - No global pnpm? Use `npx pnpm@12.4.1 <cmd>`.
   - The dev server is HTTPS via `vite-plugin-mkcert`. The first time, run `~/.vite-plugin-mkcert/mkcert -install` once (needs sudo), and start `dev` from a real terminal.
3. **Import your collection**: on tcgpocketcollectiontracker.com use Import/Export → export, then import that file on our Import page. Recheck any rarities that were stale.
4. **Hosting**: Vercel (Hobby, personal use) importing this repo, production branch `personal`.
   - Root directory `frontend`. Framework preset: Vite.
   - Install command `npx pnpm@12.4.1 install --frozen-lockfile`, build command `npx pnpm@12.4.1 build`, output `dist` (relative to the root directory).
   - `frontend/vercel.json` overrides the build command to `tsc -b && vite build`, skipping Biome: `vercel build` rewrites `vercel.json` on one line, which fails the format check. CI still lints. `frontend/.gitignore` ignores `.vercel` for the same reason (Vercel's generated `package-manifest.json`).
   - `frontend/vercel.json` also limits git deployments to `personal`. Each deployment stores the full ~340 MB build (mostly `public/images`) against the Hobby plan's 10 GB deployment storage, so keep Deployment Retention short in the project settings.
   - Env vars `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`.
   - It serves from `/`, so upstream's absolute asset paths work. Not GitHub Pages: a `/repo/` subpath breaks them.
   - No SPA rewrites needed (hash router).
   - Set the Vercel URL as Site URL in Supabase Auth → URL Configuration.
5. **Keepalive**: add repo secrets `SUPABASE_URL` and `SUPABASE_ANON_KEY`. `.github/workflows/supabase-keepalive.yml` pings weekly so the free project doesn't pause.
   - Scheduled workflows only run from the default branch, so the fork's default branch is `personal`.
   - Forks start with Actions off: enable them once in the Actions tab, then test with `gh workflow run supabase-keepalive.yml`.
6. **Upstream workflows**: disable `deploy.yml`, `build.yml`, `verify-*.yml` in the fork's Actions tab. They target upstream's domain and secrets.
   - The fork's own `.github/workflows/ci.yml` lints and builds every push and PR to `personal` instead. It's a separate file so upstream's edits to `build.yml` never conflict.
   - Dependabot is off (`open-pull-requests-limit: 0` in `.github/dependabot.yml`): upstream's Dependabot bumps arrive through the sync, and ours would conflict with them in `pnpm-lock.yaml`.
7. **Value refresh**: `.github/workflows/value-refresh.yml` runs `pnpm value:refresh` on the 1st and 15th and commits `values.json` and a compact history archive in `scripts/value/history/` to `personal`. No secrets needed. Run it by hand with `gh workflow run value-refresh.yml`.
   - A failed run usually means a new set's PackId is missing from `scripts/value/packs.py`.
   - The packs, rankings and trade pages show the data's age and turn amber after 21 days, which means the refresh has stopped.
8. **Upstream sync**: `.github/workflows/upstream-sync.yml` (see [Staying up to date](#staying-up-to-date)) needs a repo secret `SYNC_TOKEN`: a fine-grained personal access token for this repo with **Contents** and **Workflows** read/write. Without it, the sync still works until upstream changes a file in `.github/workflows`, which the default token isn't allowed to push.
9. **Collection backup**: `.github/workflows/collection-backup.yml` copies `accounts`, `card_amounts`, `trade_rarity_settings` and `decks` (main and alt) as sorted CSVs to the private repo [thundermage117/tcg-collection-backup](https://github.com/thundermage117/tcg-collection-backup) every night at 03:23 UTC, committing only when something changed. The CSVs hold your email, which is why they don't live in this public repo.
   - Run `scripts/sql/personal-migrations/2026-11-backup-reader.sql` in the SQL editor with your own password. `backup_reader` can only read those four tables.
   - Repo secret `BACKUP_DB_URL`: `postgresql://backup_reader.cjdqsonndawahfzzhcvr:<password>@aws-0-eu-west-1.pooler.supabase.com:5432/postgres?sslmode=require`. It goes through the session pooler because GitHub's runners have no IPv6 and the direct `db.<ref>.supabase.co` host is IPv6-only.
   - Repo secret `BACKUP_REPO_TOKEN`: a fine-grained personal access token for the backup repo only, with **Contents** read/write. `SYNC_TOKEN` can't push there.
   - The run fails without committing if `card_amounts` comes back nearly empty (under 100 rows), which means the role lost access, not that the cards are gone.
   - **Restore** into a fresh project: run `personal-schema.sql`, then from a clone of the backup repo, with `psql` connected as `postgres`:
     ```
     \copy accounts from 'accounts.csv' with csv header
     \copy card_amounts from 'card_amounts.csv' with csv header
     \copy trade_rarity_settings (email, rarity, to_collect, to_keep, collecting_carddex) from 'trade_rarity_settings.csv' with csv header
     \copy decks from 'decks.csv' with csv header
     select setval('decks_id_seq', (select max(id) from decks));
     ```

## Staying up to date

`upstream-sync.yml` checks upstream daily and merges it into `personal` every Monday, or as soon as upstream is 10+ commits ahead. It lints and builds the merge, refreshes value data if upstream added cards, then pushes `personal` and mirrors `main`. Run it now with `gh workflow run upstream-sync.yml`.

It fails without pushing anything, and GitHub emails you, when:

- **The merge conflicts** anywhere except the non-English files, which `scripts/merge-upstream.sh` deletes again. Merge by hand (below).
- **Upstream changes the database** (`scripts/sql/schema.sql` or a new `scripts/sql/migrations/*.sql`). Run whatever our tables need in our Supabase SQL editor (`personal-schema.sql` lists what we have), then `gh workflow run upstream-sync.yml -f force=true`.
- **Lint or build fails** on the merged code.

A failed value refresh (usually a new PackId) doesn't stop the merge: it shows as a warning, and the next `value-refresh.yml` run fails until `scripts/value/packs.py` has the line.

By hand:

```sh
git fetch upstream && git switch main && git merge --ff-only upstream/main
git switch personal && bash scripts/merge-upstream.sh main   # new cards, images, scan hashes, model; drops non-English files
# run any new scripts/sql/migrations/*.sql in our Supabase SQL editor
pnpm value:refresh                          # stops and names the new PackId if packs.py needs a line
git commit -am "Refresh value data for <set>" && git push && git push origin main
```

The newest set's ☆☆ values are marked *provisional* until its cards have ~200 votes. The twice-monthly refresh settles them.

The repo's front page is `.github/README.md`, which GitHub shows instead of upstream's `README.md`. Leave the root `README.md` as upstream's so merges never conflict on it.

## Value data

`scripts/value/` (standard-library Python): see the module docstrings.

| Source | What | Endpoint |
|---|---|---|
| pokemontcglivetrade.org | ☆☆ vote Elo; trade-board want/offer counts for all rarities | `pokemonvmdns.eastasia.cloudapp.azure.com/api/card-value/rankings?cardLevel=1..10` |
| pokemon.eleet.dev | Wishlist / trade-list counts | `pokemon.eleet.dev/api/data` |

- Raw API responses are cached locally in `scripts/value/data/latest/` (gitignored, overwritten each run). Each run saves a lossless, deterministic gzipped CSV archive at `scripts/value/history/YYYY-MM-DD.csv.gz` (~46 KB/run, ~1.1 MB/year — ~31× smaller than the raw 1.44 MB JSON folders, ignored by Biome and Vercel). Rebuild `values.json` from any archived date with `pnpm value:refresh --offline [--date YYYY-MM-DD]`.
- Adjusted Elo shrinks low-vote cards toward the ☆☆ mean by `votes / (votes + 200)`.
- Demand is eleet wishlists per offer. Every page that ranks or compares it (Rankings, Trade flames and sort, trade check, "Sort by value") uses `demandScore`, which adds 200 phantom offers at the average ratio (`DEMAND_K`), so a new set's card with ~80 spares listed can't outrank thousands of trades on a lucky ratio. Card detail shows both the raw and the adjusted figure.
- A same-art reprint (e.g. Deluxe A4b-1 Bulbasaur) shares its original's `internal_id` (A1-1), and eleet pools their numbers. `build_values.py` marks it `same_as: "A1-1"`; Most wanted ranks only the original.
- ☆☆ kind is full art → trainer → rainbow by print order, verified on card images.
- Check the Discord formatter: `pnpm tsx scripts/value/check-discord.ts`.

## Pack efficiency and trading

**Packs → Frontier** keeps Complete, Chase, Weighted tiers and the original comparison in **List**. The frontier has its own filtered comparison. Tap a point or pick a pack from the illustrated heading, then choose a second pack. The signed changes are per pack and odds differences are in percentage points. Close points share a chooser, with each mark still at its actual coordinates. Rarity, series, optional A+ / S+ (`level`) and ☆☆ style apply to the chart. Series limits the packs you open. Trade targets can come from any tradable expansion. Count alt’s cards uses the same planning collection as Overview. Signed out, the chart previews an empty collection.

### Direct pulls and the slider

`frontend/src/lib/packFrontier.ts` reads every openable non-promo booster from CardsDB, including those with no matches. For each matching missing identity i, pᵢ is the chance of at least one copy in this pack (`cardChance` and `stats.ts`, including rare packs, extra slots and shared cards). X = Σ pᵢ is the expected distinct count. Direct Y = Σ pᵢ wᵢ uses the existing tier weights (A = 1, double each step above, halve each step below, unranked = 0). Linearity needs no assumption of independent cards. The separate odds of *any* new card come from `pullRate` on the whole subset. They can be much lower than X.

A pack is efficient unless another is at least as good on both axes and strictly better on one. Exact ties stay on the frontier. The teal segments connect discrete choices. A single pack can lead on both measures, and a view with no return has no pick.

For each efficient pack, scale its gaps from the two separate maxima by the range of **efficient** packs on each axis. A constant axis contributes zero. With quality preference q from 0 to 1, minimize `max((1 − q) × gapX, q × gapY)` (weighted Chebyshev distance). A tie goes to the smaller sum of weighted gaps, then database order. This handles inward bends a linear weighted sum can skip. For any interior efficient point the two terms balance at `q = gapX / (gapX + gapY)`. Any other distinct efficient point has a worse gap on one axis, so it loses there. The continuous rule can reach every distinct efficient position. The slider has finite steps and the chart and pack picker allow direct inspection of even very close points. The 50/50 position minimizes the larger relative sacrifice. It does not promise equal absolute returns.

### What a duplicate can add

`frontend/src/lib/packTrade.ts` models a **possible** one-for-one external exchange by main. Switch it on with `trade=1`. The optional `dust` limit is the maximum Shinedust main will pay **per trade**, with no cap by default. It uses Trade Check’s cost table. The app does not know a dust balance or a defensible conversion rate between dust and tier value.

- Start with distinct, currently missing cards on main’s Looking for list, including collect and card-dex preferences. Remove cards the alt can supply, even when Count alt’s cards is off. Diamonds can arrive by free Share first. Higher rarities available from the alt stay in the internal plan. The alt contributes no external inventory.
- Only an already-owned main card can become a new spare. Protect the greater of keep and collect, or the card’s own quantity override, and always protect the first copy. Count reprints once. Rarity, tier and style constrain **what you want back**, so a full art duplicate can help get a rainbow of the same rarity.
- Both cards must be tradable, of equal rarity, have positive wishlists and offers and be within 15 points on Trade Check’s rarity scale. Use the adjusted wishlist/offer ratio, which already accounts for supply, and ☆☆ adjusted vote Elo. The separate trade board lacks reliable coverage across expansions, so its counts are not added to potentially overlapping eleet lists. Exclude thin samples (under 300 wishlists plus offers), missing or provisional ☆☆ votes and unweighted targets. Thin evidence never widens eligibility.
- Find the maximum total target tier weight coverable by existing spares. Each copy covers at most one target and each target counts once. Process targets in descending weight, using alternating paths to reassign earlier matches without dropping them. Matchable target subsets form a transversal matroid, so this greedy inclusion order is optimal. Propagate unmatched targets, best first, through the final matching to find the extra weight **one more copy** of each card can unlock. Existing coverage can reduce that gain to zero. The duplicate row links to the immediate pair in Trade Check and names the extra target if the plan rearranges spares.
- Add Σ pᵢ × marginal weightᵢ to Y only. X and every direct pull probability stay fixed. Recompute dominance and normalize on the new frontier, so the largest gain need not win. The purple line runs from direct to combined value where the difference is large enough to see. Biggest gains lists every benefiting pack.

This is an optimistic scenario. Pull probabilities are measured by the pack model. Market listings give no acceptance rates, partner availability, trade stamina or time to completion. A duplicate counts at most once per identity, against inventory before opening. Several pulls might compete for the same target or pull it directly. The summed potential can overstate what one pack can realize. It is neither a forecast of successful trades nor a promise that a particular player will accept.

Run `node --import tsx scripts/packs/check-frontier.ts` (Node 22.15+). It reads the bundled database, constructs synthetic collections in memory, checks pack odds and eligibility, verifies marginal matching against exhaustive searches on small markets, and prints timings. It never contacts Supabase.

## Collection planning views

### Pack portfolio

For each eligible missing inventory identity, multiply its miss probabilities across independent openings. With allocation
`nⱼ` and per-pack chance `pᵢⱼ`, the acquisition probability is `1 − ∏ⱼ(1 − pᵢⱼ)^nⱼ`. Expected distinct cards sum these
marginals, and tier value sums the same probabilities multiplied by the existing tier weights. Expectations and individual
chase odds require no assumption about independence between cards inside a pack. The booster pool uses the frontier’s
odds, including shared cards, special slots and mission exclusions. Reprints with the same inventory ID contribute once.

The portfolio normalizes completion and quality over the efficient allocations and minimizes the greater of the two
preference-weighted shortfalls. Up to 6,000 allocations the search is exhaustive; larger spaces use nine marginal-gain
searches with different completion/quality mixes and always include single-booster allocations as benchmarks. The UI shows
the recommended split, its single-booster comparison, the top cards you are most likely to hit (with card search), and
direct `−` / `+` split tweaking. Hovering the 2–3 booster plot previews a split without locking it. The portfolio fixes
the schedule before opening; recompute after opening packs if you pull a target early.

With empty Genetic Apex collections, the bundled data gives 79.34 distinct cards and 12.74 tier value for 30 Pikachu packs.
The 10/10/10 split gives 100.01 and 14.39. The 6/9/15 Mewtwo/Charizard/Pikachu split gives 98.42 and 14.65.

### Main × Alt

The planner scores every eligible Main × Alt booster pair for the supplied pack budgets (default 10 each) over cards
neither account owns yet. Cards Alt already owns and can hand over are excluded via `withAltCards(main, alt)`, since
those are managed directly on `/alt`. For each missing card, Main gets direct credit `m = 1 − (1 − pMain)^nMain`, and
Alt adds `(1 − m) × a` (where `a = 1 − (1 − pAlt)^nAlt`) so duplicate pulls are never double-counted. Non-tradable cards
(`☆☆☆`, Crown Rare, promos) only count for Main. Turning off **Include ☆+ trades** limits Alt to free `◊–◊◊◊◊` Shares.

When **Alt unlock first** is on (default while Alt still has missing latest-expansion unlock cards Main cannot gift), the
recommendation restricts Alt to latest-expansion boosters that advance its 24-hour Wonder Pick unlock. The UI leads with
the recommended pair, top chase cards for each account, and the top 8 pairings; the full heatmap sits inside a
collapsible **Compare all pack pairs** section.

### Trade advice

The view uses the frontier’s same-rarity, confidence and fairness rules, including the exclusion of targets already
available from Alt. It calculates maximum weighted coverage on a capacity-constrained bipartite graph where each spare
copy beyond keep/collect settings serves one target within the Trade Check fair band. It leads with three findings (a
spare to hold, a spare safe to offer, and a duplicate worth pulling), a visible rarity coverage strip, and **Best swaps**
/ **My spares** tabs. Clicking a spare opens its inspector with fair trade targets, duplicate upside, and optional
in-memory **What if?** copy checks. Market data estimates fairness rather than partner availability or acceptance.

### Collection fingerprint

Canvas 2D draws one ring per expansion, in catalog order, with cards in numerical order within each ring. Cards in a ring
share equal angular width. Each ring’s squared radial span is proportional to its card count, so printings have equal area
across rings. Shared inventory IDs repeat geometrically for each printing and share the same ownership state. Series
boundaries and the spare rim are separate visual marks. When segments fall below screen resolution, adjacent segments
are grouped and their colors averaged to represent the full geometry. Artwork loads only for inspected cards. Main, Alt,
Combined and Compare are all available in the top toolbar and reuse the same coordinates. The sidebar surfaces the Colour
selector, legend, and interactive Account overlap counters directly. Selecting an expansion highlights its ring borders,
switches the center readout to that expansion’s count and percentage, and shows each card’s owned count in the list.
Double-click zooms toward the cursor, panning clamps to the map bounds, and clicking empty space clears the selected ring.

Run the math checks with Node 22.15 or newer. They use bundled assets and synthetic inventory.

```bash
node --import tsx scripts/packs/check-frontier.ts
node --import tsx scripts/packs/check-portfolio.ts
node --import tsx scripts/packs/check-joint.ts
node --import tsx scripts/fingerprint/check-fingerprint.ts
node --import tsx scripts/luck/check-luck.ts
pnpm lint
pnpm --filter frontend exec tsc -b
pnpm build
```

## Alt account

The alt's rows live in the same tables as main's, under the key `alt:<login email>`
(`scripts/sql/personal-migrations/2026-11-alt-collection.sql` adds the RLS policies; `personal-schema.sql` has them too).

- **Main / Alt switch** under the header on Collection, Scan and Import only (`components/ProfileSwitch.tsx`, `ProfileBar`):
  those pages, and card detail opened from them, show and edit the picked profile. Every other page is main's whatever the
  switch says (`useActiveProfile()` returns main off those routes, `isProfileRoute`). While the alt is picked the bar turns amber. `/alt` has buttons
  that open Collection or Scan with Alt picked. The choice lasts
  only for the browser session (`sessionStorage`), so every new visit starts on main. This works through one upstream file, `services/collection/useCollection.ts`, whose hooks take
  the email from `useProfileEmail()` instead of the login. If an upstream merge conflicts there, keep upstream's change and put the
  `useProfileEmail()` / `useProfileAccount()` calls back.
- **The goal is always main.** Overview, Packs, Rankings and Trade read main's collection whatever the switch says.
  "Count alt's cards" (Overview, Packs, Rankings; off by default) counts cards the alt can hand over as owned (`lib/altSupport.ts`, `withAltCards`),
  so missing cards and the pack pick only chase cards neither account has.
- **What the alt can hand over:** ◊–◊◊◊◊ by Share (each account receives one gift a day), ☆ and up by trading (main offers a spare of the same rarity, with Shinedust paid by both accounts), both only from tradable sets. `/alt` lists them. "Gifted" moves a gift between the two collections; a trade opens
  in Trade check (`/trade/check?…&alt=1`), whose "Finalize trade" moves both cards. The alt never trades with other people.
- **Trade to main** uses the [trade model](#what-a-duplicate-can-add) in reverse. For each eligible main spare, compare maximum external target value with and without one copy. A replacement path to an unused spare costs nothing. Otherwise the lightest reachable matched target gives the loss. The Alt page prefers settled data, then the lowest loss, then the lower Trade Check score. It reserves each suggested copy in list order and recalculates the next row. An amber alternative shows a possible outside swap and the missing card at stake, which can differ if other spares are reassigned. With no spare, the manual picker remains available. Trade Check evaluates the chosen card independently against actual inventory before finalizing. These estimates exclude alt-held targets and assume a willing partner. A zero loss only preserves modeled total value, not necessarily the same exact cards.
- **Latest-set unlock** (community-tested, not official): with every ◊–◊◊◊◊ of the newest openable set registered, an account's
  24-hour Wonder Picks show its missing ☆ / ☆☆; with every ☆ too, only ☆☆. `/alt` tracks this for both accounts, puts those
  cards first in both gift queues (main can gift the alt its spares too) and names the best pack for what's left.
  Overview shows main's progress as the "Unlock" row of its today panel (`pages/overview/components/TodayPanel.tsx`, data
  from `useUnlockPlan.ts`). It shows main's real counts, never the "Count alt's cards" view, and the best pack for the cards
  the alt can't hand over (when the set has more than one); the rows under it give the next gift and trade. The Unlock row
  is hidden when logged out and once main has registered every ◊–☆☆ of the set.
  "Registered" is `collected` or owned. They reportedly stop once the account owns every ☆☆ of the set (unconfirmed).
  Sources, checked 2026-11-07: [Nintenpedia](https://nintenpedia.com/how-to-get-2-star-wonder-picks-in-pokemon-tcg-pocket/),
  [PokeTrade's test](https://x.com/ptcgptrade/status/1999219869900845152) (both from Mega Rising, B1: 226 ◊ and 24 ☆);
  Share rules: [Game8](https://game8.co/games/Pokemon-TCG-Pocket/archives/557585). Recheck if the game changes Wonder Picks.
- **Which pack the alt opens** (`/alt`, `bestAltPacks` in `lib/altSupport.ts`): while the alt still misses newest-set ◊–☆
  that main can't gift it, the newest set's packs ranked by the chance of one of those (its own unlock comes first).
  After that every openable pack, by the chance of a ☆-or-rarer card main needs that neither account has. ◊–◊◊◊◊ for
  main only break ties, and only while the alt holds fewer than 14 of them for main (one gift a day).
- **Trade:** "Looking for" hides cards the alt has (switch to show them, marked "alt"). "For trade" is main's spares only.

## Rankings

`frontend/src/lib/rankings.ts`. Tiers are taken over the whole ranking, so a card keeps its tier when the list is filtered. A sticky row of tier chips (with how many of each you own) jumps to a tier, and each tier header has an ownership bar in its color. The page doesn't wait for the collection; owned marks fill in when it loads.

- **☆☆ Elo**: by adjusted Elo. Tiers are Jenks natural breaks (least within-tier variance), so they end where the Elo jumps and read as Elo ranges.
- **Most wanted**: by `demandScore`, in fixed shares: top 1 / 3 / 8 / 20 / 45 / 70 / 90 / 100%.
- **By rarity** (`?tab=rarity`, `RarityStrips.tsx`): Most wanted as a sina plot, one column per rarity, each card a dot at its `demandScore` (log). A dot's sideways spread follows how many cards of that column share its height, so a column's outline is the shape of its demand and ~1,000 ◊ still fit a phone-width column. Dots take their Most wanted tier colour (bands behind them mark each tier's score range); owned cards are filled, missing ones rings. A white tick marks each column's median, the dashed line the average. A column header sets `?rarity=` to that rarity (again for all). Zoom is vertical only, with the demand map's gestures; names appear once few enough dots are in view.
- **Too many dots** (both the demand map and By rarity): more than one card per 500px² in view (`tooDense`, ~1,200 on desktop, ~200 on a phone) and the chart drops the dots. By rarity draws each column as its outline, shaded by tier top to bottom; the demand map draws a heatmap of square cells, ~120 across (~9px on desktop; 16px read as blocks, a smooth blurred density was tried and dropped), the Highlight group in blue over the rest in grey. A click on either zooms in there; zooming or filtering below the limit brings every dot back. Cards grow by ~120 an expansion, so a fixed dot budget is what keeps both readable. Showing a subset as dots in the dense view (missing A+ cards) was tried and dropped: a few dots over a shape read as if those were the only cards.
- **Deluxe foils** (◊–◊◊◊ holo versions from the deluxe packs) are scarce enough to fill the top tiers on their own, so the switch swaps in a separate ranking that includes them rather than filtering one.

## Luck

`frontend/src/lib/luckModel.ts` (the maths, no imports) and `lib/luck.ts` (bound to the card data). The app never knows how many packs you opened, only which cards you own, so both numbers are estimates.

- **Packs opened**: after n packs a card with per-pack chance p is owned with probability 1 − (1 − p)^n, so the pattern of owned and missing ◊ and ◊◊ has a most likely n for each booster. The bracketed range is two standard errors either way, worked out per booster.
- **Why not ◊◊◊ and ◊◊◊◊**: the last few missing cards are what the estimate leans on most, and those are mostly ◊◊◊ and ◊◊◊◊, which alt gifts, trades for the Wonder Pick unlock and pack points fill in. On the main account (Nov 2026) counting them added about 400 packs (2,800 vs 2,400), which made every rarity read unlucky (bottom 1% instead of about the 27th percentile). The page shows how far they run ahead of the packs instead. Detecting the filling per player was tried and dropped: the main's ◊◊◊◊ were far ahead overall but only in 14 of 21 expansions.
- **The ladder**: once a booster's ◊ and ◊◊ are all owned there's no upper limit, so the next rarities join the evidence: ☆ (about as easy per card as ◊◊◊◊, so it rarely helps), then ☆☆ and ✵ (0.2–0.4% per card per pack, good for well over a thousand packs). A rarity that counted the packs isn't judged for luck in that expansion. With those all owned too, the expansion shows "at least" and isn't judged.
- **What each rarity can say**: the app can't see how a card arrived, so ☆☆☆ and Crown (untradable) are pure luck, and a tradable rarity far ahead of the pack odds overall (top 0.5%), by 5+ cards and in 3 of 4 expansions is treated as traded for (`looksTradedFor`). A traded-for rarity doesn't count the packs or the luck; the page shows only its gap to the odds. The other tradable rarities count as pulls.
- **Luck in packs** (the headline): one factor over every expansion (`packsScale`) at which a typical player, opening the same mix of boosters, owns as many of the pulled cards as you; times your packs, against your packs, it's "N packs ahead / behind". The untradable rarities alone get the same line as a check. Where fewer than 10 cards are typical (Crowns), one card would swing that by hundreds of packs, so it reads as odds instead (`countOdds`: "about 1 player in 19 has this few").
- **Percentile**: the share of players with as many packs who'd own fewer of the judged cards, averaged over the packs it could have been. Without that averaging, ordinary error in the pack estimate reads as luck. Shown overall, per rarity (rarest first) and per expansion; the page lists the newest expansion and any outside 10–90%, and folds the rest.
- **How good it is** (simulated on the real odds): the range holds the true pack count about 9 times in 10 or better. Counted from ◊ and ◊◊ the estimate runs about 14% high (it was 4–10% with ◊◊◊ and ◊◊◊◊ in, before gifts and trades are counted), and luck still averages the 47th–51st percentile for typical players.
- **What it still can't see**: alt gifts and trades of ◊ and ◊◊ add packs (luck reads worse); Wonder Picks, pack points and trades in a rarity not spotted as traded add rares (luck reads better). Deluxe and special packs are left out: deluxe ◊–◊◊◊◊ share their ids with the originals, so nothing unique to them can count their packs (only their ☆-and-rarer cards are unique). A card counts once it's in the dex (`collected` or owned). The page has its own Main / Alt switch (starts on main, leaves the header's switch alone); each account is read on its own cards only.
- Check the model: `pnpm tsx scripts/luck/check-luck.ts` deals simulated collections from known pack counts and checks it finds them again.

## Trade check

Scoring is pure in `frontend/src/lib/tradeFairness.ts`, with the Shinedust and pack-point tables.

- Score = percentile among all tradable cards of that rarity. ☆☆: 70% vote Elo + 30% demand (Elo weight scales down below 200 votes); other rarities: demand.
- Gap within 15 points is fair, over 35 is "big". Under 300 wishlists + offers or a provisional Elo makes it a lean ("Leaning steal") with a 25-point band.
- Checked Oct 2026: trade tokens were replaced by Shinedust in July 2025, both sides pay, ☆☆☆ / Crown / promos aren't tradable. Recheck the tables if the game changes trading.
