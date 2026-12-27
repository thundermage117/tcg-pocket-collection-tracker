// Personal fork: which booster to open, ranked by one of two tabs (Rank by): how many cards you're missing one pack
// gives on average (Complete), or the chance one pack gives an A+ or S+ card you want (Chase). Chase has a switch,
// Weighted tiers, that weighs each card by its tier instead (?rank=value). Each pack leads with the number it's ranked by.

import { useQuery } from '@tanstack/react-query'
import { ChartScatter, Grid2x2, Layers, ListOrdered } from 'lucide-react'
import { lazy, Suspense, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router'
import { TabsFilter } from '@/components/Filters'
import { Skeleton, SkeletonGrid } from '@/components/Skeleton'
import { ValueDataAge } from '@/components/ValueDataAge'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { bestTierOf, getBoosterValues } from '@/lib/packValue'
import { cn } from '@/lib/utils'
import { PROVISIONAL_VOTES } from '@/lib/ValueDB'
import { useAccount } from '@/services/account/useAccount'
import { userQuery } from '@/services/auth/useAuth'
import { useMainWithAlt } from '@/services/profile/useProfileCollection'
import { PackCard } from './components/PackCard'
import { PackCompare } from './components/PackCompare'
import { PackControls } from './components/PackControls'
import { PackFinishChart } from './components/PackFinishChart'
import { PackOdds } from './components/PackOdds'
import { PackSummary } from './components/PackSummary'
import { packFinish } from './finish'
import { PackFrontier } from './PackFrontier'
import {
  chaseTiers,
  describeTarget,
  kindOptions,
  type PackRow,
  parseRank,
  type Range,
  rankLabels,
  rarityOptions,
  raritySlug,
  scoreOf,
  showRarity,
  type TargetFilters,
  type TierOption,
  tierMax,
  weighLabel,
} from './types'

const PackPortfolio = lazy(() => import('./PackPortfolio').then((module) => ({ default: module.PackPortfolio })))
const JointPackMatrix = lazy(() => import('./JointPackMatrix').then((module) => ({ default: module.JointPackMatrix })))
const packViews = {
  list: { label: 'List', icon: ListOrdered },
  frontier: { label: 'Frontier', icon: ChartScatter },
  portfolio: { label: 'Portfolio', icon: Layers },
  joint: { label: 'Main × Alt', icon: Grid2x2 },
} as const
const viewKeys = Object.keys(packViews) as (keyof typeof packViews)[]

export default function PackValue() {
  const { get, update } = useUrlFilters('packs-view')
  const view = viewKeys.find((key) => key === get('view')) ?? 'list'
  return (
    <main className="mx-auto max-w-6xl px-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-semibold sm:text-3xl">Best packs</h1>
        <TabsFilter
          options={viewKeys}
          value={view}
          show={(key) => {
            const { icon: Icon, label } = packViews[key]
            return (
              <span className="flex items-center gap-1.5">
                <Icon className="hidden size-4 sm:block" />
                {label}
              </span>
            )
          }}
          onChange={(next) => update({ view: next === 'list' ? undefined : next })}
        />
      </header>
      <Suspense fallback={<Skeleton className="mt-5 h-96 rounded-2xl" />}>
        {view === 'frontier' && <PackFrontier />}
        {view === 'portfolio' && <PackPortfolio />}
        {view === 'joint' && <JointPackMatrix />}
        {view === 'list' && <PackList />}
      </Suspense>
    </main>
  )
}

function PackList() {
  const { data: user, isLoading: userLoading } = useQuery(userQuery)
  const { isLoading: accountLoading } = useAccount()
  const { data: collection, isLoading: collectionLoading } = useMainWithAlt()
  // logged in, collection on its way: "only missing" has to wait for it
  const collectionPending = userLoading || (Boolean(user) && (accountLoading || collectionLoading))
  const hasCollection = Boolean(collection) || collectionPending
  // filters live in the URL (?rarity=3d&tier=hot&kind=trainer&owned=1&series=B); rarity, tier and style are
  // remembered for the next visit
  // goal and sort are what ?rank= replaced: still read (parseRank) so old links and saved views keep their ranking
  const { get, update } = useUrlFilters('packs-view', ['rank', 'goal', 'sort', 'rarity', 'tier', 'kind'])
  const wantedRank = parseRank(get)
  const completion = wantedRank === 'new'
  // both tabs start on every rarity
  const defaultRarity = 'all'
  const rarity = rarityOptions.find((r) => raritySlug[r] === get('rarity')) ?? defaultRarity
  // global tiers: a rarity can't be A+ or S+ when none of its cards reach them (no ◊ is above B)
  const bestTier = bestTierOf(rarity)
  const reachable = (key: TierOption) => key === 'all' || (bestTier !== undefined && bestTier <= tierMax[key])
  // Chase is A+ or S+: the odds of any missing card of a rarity rank the packs the same as Complete (for a rare rarity
  // the odds and the count are the same number; for a common one every pack sits near 100%). A rarity with no card at
  // A or above (◊, ☆☆☆, Crown) has nothing to pick, so every card of it counts.
  const defaultTier = reachable('top') ? 'top' : 'all'
  const wantedTier = chaseTiers.find((x) => x === get('tier')) ?? defaultTier
  const tier = reachable(wantedTier) ? wantedTier : defaultTier
  // styles are a ☆☆ thing (full art / trainer / rainbow)
  const kind = rarity === '☆☆' ? (kindOptions.find((x) => x === get('kind')) ?? 'all') : 'all'
  // Weighted tiers weighs each card by its tier, so it needs a rarity that has tiers (☆☆☆ and Crown Rare don't)
  const canWeigh = bestTier !== undefined
  const rank = wantedRank === 'value' && !canWeigh ? 'chance' : wantedRank
  // without a collection every pack gives about five new cards: nothing to rank
  const ranked = !completion || hasCollection
  // completion counts every card you're missing, whatever its tier or style
  const onlyMissing = hasCollection && (completion || get('owned') !== '1')
  const waiting = collectionPending && onlyMissing
  const [expanded, setExpanded] = useState<string | undefined>()
  // ?vs=B1-Mewtwo,B1-Pikachu: up to two packs head to head; a third pick drops the oldest
  const vs = (get('vs') ?? '').split(',').filter(Boolean).slice(0, 2)
  const setVs = (next: string[]) => update({ vs: next.length ? next.join(',') : undefined })
  const toggleVs = (id: string) => setVs(vs.includes(id) ? vs.filter((x) => x !== id) : [...vs, id].slice(-2))
  const howItWorks = useRef<HTMLDetailsElement>(null)
  const openHowItWorks = () => {
    if (howItWorks.current) {
      howItWorks.current.open = true
      howItWorks.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }
  }

  const filters: TargetFilters = useMemo(
    () =>
      completion
        ? { rarity, tier: 'all', maxTier: tierMax.all, onlyMissing, everyCard: true }
        : { rarity, tier, maxTier: tierMax[tier], kind: kind === 'all' ? undefined : kind, onlyMissing },
    [completion, rarity, tier, kind, onlyMissing],
  )

  const all: PackRow[] = useMemo(
    () =>
      getBoosterValues(collection, filters).map((b) => ({
        ...b,
        id: `${b.expansionId}-${b.packName}`,
        // Complete only: how many packs until the rarity (◊–◊◊◊◊ under All) is finished
        ...(completion ? packFinish(b, collection, filters.rarity) : {}),
      })),
    [collection, filters, completion],
  )
  const score = (b: PackRow) => scoreOf(b, rank)
  const seriesOptions = useMemo(() => ['All', ...new Set(all.map((b) => b.expansionId[0]))], [all])
  const series = seriesOptions.find((x) => x === get('series')) ?? 'All'

  const inSeries = all.filter((b) => series === 'All' || b.expansionId.startsWith(series))
  const packs = inSeries
    // a pack you own every card of (of the chosen rarity) has nothing left to give
    .filter((b) => !(collection && b.missing === 0))
    // unranked packs stay in release order
    .toSorted((a, b) => (ranked ? score(b) - score(a) : 0))
  // against the best pack on show; scores start at zero so "twice as likely" looks twice as long
  const range: Range = { min: 0, max: Math.max(0, ...packs.map(score)) }
  return (
    <div className={cn(vs.length > 0 ? 'pb-36' : 'pb-12')}>
      <header className="mb-5">
        {/* the question the page answers, in the words of the current filters; the details live in "How this works" */}
        <p className="mt-1 text-sm text-neutral-400">
          {completion ? (
            <>
              Which pack fills in <span className="text-neutral-100">{rarity === 'all' ? 'your collection' : `your ${showRarity(rarity)} cards`}</span> fastest.
            </>
          ) : rank === 'value' ? (
            <>
              Which pack is worth most to open: the chance of <span className="text-neutral-100">{describeTarget(filters)}</span>, with higher tiers counting
              for more.
            </>
          ) : (
            <>
              Which pack most often gives <span className="text-neutral-100">{describeTarget(filters)}</span>.
            </>
          )}
          {!hasCollection && ranked && ' Log in to count only what you’re missing.'}{' '}
          <button type="button" onClick={openHowItWorks} className="cursor-pointer underline underline-offset-2 hover:text-neutral-200">
            How this works
          </button>
        </p>
      </header>

      <PackControls
        rank={rank}
        rarity={rarity}
        defaultRarity={defaultRarity}
        tier={tier}
        defaultTier={defaultTier}
        reachable={reachable}
        canWeigh={canWeigh}
        kind={kind}
        onlyMissing={onlyMissing}
        series={series}
        seriesOptions={seriesOptions}
        hasCollection={hasCollection}
        update={update}
      />

      {!waiting && packs.length > 0 && ranked && (
        <PackSummary pack={packs[0]} next={packs[1]} filters={filters} rank={rank}>
          {/* the "≥1 hit within n packs" curve sits at 100% for nearly every pack with a missing ◊, so completion skips it */}
          {completion ? <PackFinishChart packs={packs} rarity={rarity} /> : <PackOdds packs={packs} filters={filters} />}
        </PackSummary>
      )}
      {!ranked && (
        <p className="mb-6 rounded-xl border border-neutral-800 bg-neutral-900/60 px-4 py-3 text-sm text-neutral-300">
          Without your collection, every pack gives about five new cards, so there's nothing to rank. Log in to see which pack fills in the most of what you're
          missing. Until then the packs are in release order.
        </p>
      )}

      {waiting ? (
        <>
          <Skeleton className="mb-6 h-36" />
          <SkeletonGrid count={6} className="gap-4 sm:grid-cols-2 lg:grid-cols-3" itemClassName="h-80" />
        </>
      ) : packs.length === 0 ? (
        <p className="py-12 text-center text-neutral-400">
          {inSeries.length > 0 ? `You own every ${rarity === 'all' ? 'card' : showRarity(rarity)} in these packs.` : 'No packs match these filters.'}
        </p>
      ) : (
        <div className="grid grid-flow-row-dense gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {packs.map((pack, i) => (
            <PackCard
              key={pack.id}
              pack={pack}
              position={ranked ? i + 1 : undefined}
              filters={filters}
              rank={rank}
              range={range}
              expanded={expanded === pack.id}
              onToggle={() => setExpanded(expanded === pack.id ? undefined : pack.id)}
              comparing={vs.includes(pack.id)}
              onCompare={() => toggleVs(pack.id)}
            />
          ))}
        </div>
      )}

      <details ref={howItWorks} className="mt-8 scroll-mt-20 rounded-lg border border-neutral-800 px-4 py-3 text-sm text-neutral-400">
        <summary className="cursor-pointer font-medium text-neutral-300">How this works</summary>
        {!completion && <ValueDataAge className="mt-2" />}
        <dl className="mt-3 space-y-3">
          <Faq q="What's the difference between Complete and Chase?">
            {rankLabels.new} counts how many cards you're missing one pack gives, any tier: it's for filling in your collection. {rankLabels.chance} is your
            odds of at least one good card (A+ or S+, and a style for ☆☆); an A counts the same as an SSS unless you turn on “{weighLabel}”. Each pack leads
            with the number it's ranked by, and the small line under it is how the other tab sees the same pack.
          </Faq>
          <Faq q="What does “Driven by” show?">
            The cards the pack's number mostly comes from, with each one's share. It shows when a pack leads because of a few common cards you're missing rather
            than its rare ones, and which cards you'd stop needing it for once you have them.
          </Faq>
          {completion ? (
            <>
              <Faq q="What does “≈1.8 new cards per pack” mean?">
                On average, one pack gives that many cards you don't have yet. It's each missing card's chance to be in a pack, added up, using the real pull
                odds of every slot, rare packs included. A pack where you miss 40 cards beats one where you miss 3, even if both nearly always give something
                new.
              </Faq>
              <Faq q="Why does it start on All?">
                It ranks almost exactly as ◊–◊◊◊◊ alone would: ☆ and up come so rarely they barely move the number. They do count toward "Complete" and the
                owned bar, though. Pick one rarity to chase it alone.
              </Faq>
              <Faq q="What does “Finish ◊–◊◊◊◊: 50% by 38 · 90% by 61 packs” mean?">
                How many packs of that pack it takes to own every card of the rarity you're missing from it: half the time 38 are enough, 9 times in 10 it's 61.
                Under All it counts ◊–◊◊◊◊ only, since ☆ and up would put most packs in the thousands; pick one rarity to see its own number. The banner adds
                the whole expansion, opening whichever of its packs gives the most at each point. It uses each card's real pull odds and treats the cards as
                independent, a close approximation; trades, alt gifts and pack points aren't counted.
              </Faq>
              <Faq q="What's the bar under each pack?">How much of that pack you already own. Count alt's cards adds what your alt can give you.</Faq>
            </>
          ) : (
            <>
              <Faq q="What does “1 in 59 packs” mean?">
                On average, one pack in 59 gives at least one card that counts: the chosen rarity, tier and style, and only ones you're missing unless you turn
                that off. It uses the real pull odds of every slot, rare packs included.
              </Faq>
              <Faq q="Why is there no “Any” tier?">
                Your odds of any missing card of a rarity rank the packs the same as {rankLabels.new} does. For a rare rarity, “1 in 9 packs” and “0.11 per
                pack” are the same number; for a common one, nearly every pack sits near 100%. Use {rankLabels.new} for that. Rarities with no card at A or
                above (◊, ☆☆☆, Crown) have nothing to pick, so every card of them counts.
              </Faq>
              <Faq q="What does “1 A-card's worth every 5 packs” mean?">
                It's the number packs are ranked by with “{weighLabel}” on. Each card that counts is weighed by its tier: an A counts as 1, an S as 2, an SS as
                4, an SSS as 8, and each tier below A as half the one above. Each card's weight times its chance to be in a pack, added up, is what one pack
                gives on average. So a pack can come first on one SSS, or on several A cards that show up often. The doubling is a rule of thumb, not a market
                price.
              </Faq>
              <Faq q="What's the bar under the number?">
                The pack's number as a share of the best pack's on show, so you can see how close the ranking is. Two packs at 98% and 100% are about the same.
              </Faq>
              <Faq q="What are A+ and S+?">
                Value tiers, as on{' '}
                <Link to="/rankings" className="underline underline-offset-2 hover:text-neutral-200">
                  Rankings
                </Link>
                . S+ is SSS–S (S or better), A+ is SSS–A (A or better). ☆☆ are tiered by community votes (an Elo score from pokemontcglivetrade); every other
                rarity by trade demand (wishlists per trade offer, eleet). Under All, each card uses its own scale.
              </Faq>
              <Faq q="Why are A+ or S+ greyed out?">
                No card of that rarity reaches those tiers: commons aren't in demand enough (no ◊ is above B, no ◊◊ above A), and ☆☆☆ and Crown Rare can't be
                traded, so they have no tier.
              </Faq>
              <Faq q="What's the coloured strip on each pack?">
                Its cards split by tier. The bright part is the cards that count for the odds (the chosen tiers and style, and only ones you're missing unless
                you turn that off); the faded part is the rest. Hover it for the numbers.
              </Faq>
              <Faq q="What does “new expansion” mean?">
                Some ☆☆ in that pack have fewer than {PROVISIONAL_VOTES} votes, so their tiers may still move. Usual in an expansion's first month.
              </Faq>
              <Faq q="Which packs are left out?">Packs that can no longer be opened (Deluxe Pack: ex) and promos.</Faq>
            </>
          )}
        </dl>
      </details>
      <PackCompare ids={vs} onRemove={(id) => setVs(vs.filter((x) => x !== id))} onClear={() => setVs([])} />
    </div>
  )
}

function Faq({ q, children }: { q: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="font-medium text-neutral-300">{q}</dt>
      <dd className="mt-0.5">{children}</dd>
    </div>
  )
}
