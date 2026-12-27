import { ArrowLeft, ArrowRight, RotateCcw, Search, ShieldAlert, ShieldCheck, Sparkles } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { TabsFilter } from '@/components/Filters'
import { TierChip } from '@/components/TierChip'
import { Button } from '@/components/ui/button'
import { ValueDataAge } from '@/components/ValueDataAge'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { getLocalizedImagePath } from '@/lib/imageLocales'
import { tradeMarkets } from '@/lib/packTrade'
import { tierFor, tiers } from '@/lib/rankings'
import { analyzeTradeNetwork, duplicateTradeRoute, emptyTradeScenario, tradeBottleneck } from '@/lib/tradeNetwork'
import { cn, getCardNameByLang } from '@/lib/utils'
import { useProfileAccount } from '@/services/profile/useProfile'
import { useProfileCollection } from '@/services/profile/useProfileCollection'
import type { Card } from '@/types'
import { cardScore, scoreHint } from './tradeCheckData'

type ViewTab = 'swaps' | 'spares'

const tierOf = (card: Card) => {
  const index = tierFor(card)
  return index === undefined ? undefined : tiers[index]
}

function CardRowLabel({ card, detail }: { card: Card; detail: string }) {
  const { i18n } = useTranslation()
  const tier = tierOf(card)
  return (
    <span className="flex min-w-0 items-center gap-2.5 text-left">
      <img src={getLocalizedImagePath(card, i18n.language)} alt="" loading="lazy" className="aspect-[367/512] w-10 shrink-0 rounded-sm object-cover" />
      <span className="min-w-0">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-sm font-semibold text-neutral-100">{getCardNameByLang(card, i18n.language)}</span>
          {tier && <TierChip tier={tier} className="shrink-0" />}
        </span>
        <span className="block truncate text-xs text-neutral-400">
          {card.card_id} · {detail}
        </span>
      </span>
    </span>
  )
}

export default function TradeNetwork() {
  const { i18n } = useTranslation()
  const { data: account } = useProfileAccount('main')
  const { data: collection, isLoading } = useProfileCollection('main')
  const { data: alt } = useProfileCollection('alt')
  const { get, update } = useUrlFilters('trade-network', ['rarity'])
  const [scenario, setScenario] = useState(emptyTradeScenario)
  const [query, setQuery] = useState('')
  const [tabOverride, setTabOverride] = useState<ViewTab>()

  const markets = useMemo(
    () => (account && collection ? [...tradeMarkets(collection, account.trade_rarity_settings, alt, {})] : []),
    [account, collection, alt],
  )
  const baseline = useMemo(() => markets.map((market) => analyzeTradeNetwork(market)), [markets])
  const visibleRarities = useMemo(() => baseline.filter((group) => group.needs.length > 0 || group.capacity > 0), [baseline])

  const discoveries = useMemo(() => {
    const spares = baseline.flatMap((group) =>
      group.spares.flatMap((spare, i) => {
        const target = group.needs[group.loss.get(i)?.target ?? -1]
        const unlocked = group.needs[group.gain.get(i)?.target ?? -1]
        return [{ spare, target, unlocked, rarity: group.rarity }]
      }),
    )
    const protect = spares.filter((entry) => entry.target && entry.spare.capacity > 0).sort((a, b) => (b.target?.weight ?? 0) - (a.target?.weight ?? 0))[0]
    const expendable = spares
      .filter((entry) => !entry.target && entry.spare.capacity > 0)
      .sort((a, b) => (tierFor(a.spare.card) ?? 99) - (tierFor(b.spare.card) ?? 99) || b.spare.score - a.spare.score)[0]
    const ownedUnlocks = spares
      .filter((entry) => entry.unlocked && entry.spare.capacity > 0)
      .sort((a, b) => (b.unlocked?.weight ?? 0) - (a.unlocked?.weight ?? 0))
    const distinctOwnedUnlock = ownedUnlocks.find((entry) => entry.spare.card.internal_id !== protect?.spare.card.internal_id)
    const anyUnlock = spares.filter((entry) => entry.unlocked).sort((a, b) => (b.unlocked?.weight ?? 0) - (a.unlocked?.weight ?? 0))[0]
    return {
      protect,
      expendable,
      duplicate: distinctOwnedUnlock ?? ownedUnlocks[0] ?? anyUnlock,
    }
  }, [baseline])

  const selectedRarity = get('rarity')
  const base =
    baseline.find((group) => group.rarity === (selectedRarity ?? discoveries.protect?.rarity)) ??
    baseline.find((group) => group.matches.size > 0) ??
    visibleRarities[0] ??
    baseline[0]
  const market = markets.find((group) => group.rarity === base?.rarity)
  const network = useMemo(() => (market && scenario !== emptyTradeScenario ? analyzeTradeNetwork(market, scenario) : base), [market, base, scenario])

  if (!network || !base) {
    return (
      <main className="mx-auto max-w-6xl px-4 py-12 text-center text-neutral-400">
        {isLoading ? 'Reading inventory…' : 'Log in to see trade advice for your collection.'}
      </main>
    )
  }

  const { spares, needs, gain, loss, adjacent, matches } = network
  const activeTab: ViewTab = tabOverride ?? (matches.size > 0 ? 'swaps' : 'spares')
  const spareIndex = spares.findIndex(({ card }) => card.card_id === get('spare'))
  const selectedSpare = spareIndex >= 0 ? spares[spareIndex] : undefined
  const lost = selectedSpare ? needs[loss.get(spareIndex)?.target ?? -1] : undefined
  const unlocked = selectedSpare ? needs[gain.get(spareIndex)?.target ?? -1] : undefined
  const route = selectedSpare ? duplicateTradeRoute(network, spareIndex) : []
  const bottleneck = selectedSpare ? tradeBottleneck(network, { spare: spareIndex }) : undefined

  const q = query.trim().toLowerCase()
  const matchesQuery = (card: Card) => !q || `${getCardNameByLang(card, i18n.language)} ${card.name} ${card.card_id}`.toLowerCase().includes(q)

  const swapRows = [...matches.entries()]
    .map(([j, i]) => ({ spare: spares[i], need: needs[j], i, j }))
    .filter(({ spare, need }) => matchesQuery(spare.card) || matchesQuery(need.card))
    .sort((a, b) => b.need.weight - a.need.weight || b.need.score - a.need.score)

  const ownedSpares = spares
    .map((spare, i) => ({ spare, i, protects: needs[loss.get(i)?.target ?? -1], unlocks: needs[gain.get(i)?.target ?? -1] }))
    .filter(({ spare }) => spare.capacity > 0 && matchesQuery(spare.card))
  const holdSpares = ownedSpares.filter((entry) => entry.protects).sort((a, b) => (b.protects?.weight ?? 0) - (a.protects?.weight ?? 0))
  const safeSpares = ownedSpares
    .filter((entry) => !entry.protects)
    .sort((a, b) => (tierFor(a.spare.card) ?? 99) - (tierFor(b.spare.card) ?? 99) || b.spare.score - a.spare.score)

  const fairTargets = selectedSpare
    ? adjacent[spareIndex]
        .map((j) => ({ target: needs[j], j, matched: matches.get(j) === spareIndex }))
        .sort((a, b) => Number(b.matched) - Number(a.matched) || b.target.weight - a.target.weight)
    : []

  const hypothetical = scenario !== emptyTradeScenario
  const changed = [...new Set([...base.pairs.keys(), ...network.pairs.keys()])].filter((id) => base.pairs.get(id) !== network.pairs.get(id))
  const byId = new Map([...base.spares, ...base.needs].map(({ card }) => [card.internal_id, getCardNameByLang(card, i18n.language)]))

  function changeCopies(id: number, amount: number) {
    setScenario((previous) => {
      const copies = new Map(previous.copies)
      copies.set(id, (copies.get(id) ?? 0) + amount)
      return { ...previous, copies }
    })
  }

  function openSpare(rarity: string, cardId: string) {
    setTabOverride('spares')
    update({ rarity, spare: cardId })
  }

  const cardName = (card: Card) => getCardNameByLang(card, i18n.language)
  const tierTag = (card: Card) => {
    const t = tierOf(card)
    return t ? ` (${t.name})` : ''
  }

  return (
    <main className="mx-auto max-w-6xl space-y-5 px-4 pb-12">
      <header>
        <Link to="/trade" className="mb-2 inline-flex items-center gap-1 text-sm text-neutral-400 hover:text-neutral-200">
          <ArrowLeft className="size-4" />
          Trade
        </Link>
        <h1 className="text-2xl font-semibold sm:text-3xl">Trade advice</h1>
        <p className="mt-1 text-sm text-neutral-400">
          Which spares to hold for your best trades, which are safe to offer, and the top fair swaps available now.
        </p>
        <ValueDataAge className="mt-2" />
      </header>

      <section className="grid gap-3 sm:grid-cols-3" aria-label="Quick findings">
        {discoveries.protect && (
          <button
            type="button"
            onClick={() => openSpare(discoveries.protect.rarity, discoveries.protect.spare.card.card_id)}
            className="cursor-pointer space-y-2 rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 text-left transition-colors hover:border-amber-400/60"
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
              <ShieldAlert className="size-4" />
              Hold for top trade
            </span>
            <CardRowLabel
              card={discoveries.protect.spare.card}
              detail={`${discoveries.protect.rarity} · ${discoveries.protect.spare.capacity} spare${discoveries.protect.spare.capacity === 1 ? '' : 's'}`}
            />
            {discoveries.protect.target && (
              <p className="text-xs text-neutral-300">
                Keeps {cardName(discoveries.protect.target.card)}
                {tierTag(discoveries.protect.target.card)} open
              </p>
            )}
          </button>
        )}

        {discoveries.expendable && (
          <button
            type="button"
            onClick={() => openSpare(discoveries.expendable.rarity, discoveries.expendable.spare.card.card_id)}
            className="cursor-pointer space-y-2 rounded-xl border border-teal-500/30 bg-teal-950/20 p-3.5 text-left transition-colors hover:border-teal-400/60"
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold text-teal-300">
              <ShieldCheck className="size-4" />
              Safe to offer
            </span>
            <CardRowLabel
              card={discoveries.expendable.spare.card}
              detail={`${discoveries.expendable.rarity} · ${discoveries.expendable.spare.capacity} spare${discoveries.expendable.spare.capacity === 1 ? '' : 's'}`}
            />
            <p className="text-xs text-neutral-300">Your other spares cover your {discoveries.expendable.rarity} wants</p>
          </button>
        )}

        {discoveries.duplicate && (
          <button
            type="button"
            onClick={() => openSpare(discoveries.duplicate.rarity, discoveries.duplicate.spare.card.card_id)}
            className="cursor-pointer space-y-2 rounded-xl border border-emerald-500/30 bg-emerald-950/20 p-3.5 text-left transition-colors hover:border-emerald-400/60"
          >
            <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
              <Sparkles className="size-4" />
              Duplicate worth pulling
            </span>
            <CardRowLabel
              card={discoveries.duplicate.spare.card}
              detail={`${discoveries.duplicate.rarity} · ${discoveries.duplicate.spare.capacity} spare${discoveries.duplicate.spare.capacity === 1 ? '' : 's'}`}
            />
            {discoveries.duplicate.unlocked && (
              <p className="text-xs text-neutral-300">
                Pulling {discoveries.duplicate.spare.capacity > 0 ? 'another' : 'a'} {cardName(discoveries.duplicate.spare.card)} opens{' '}
                {cardName(discoveries.duplicate.unlocked.card)}
                {tierTag(discoveries.duplicate.unlocked.card)}
              </p>
            )}
          </button>
        )}
      </section>

      <section className="flex flex-wrap gap-2" aria-label="Coverage by rarity">
        {visibleRarities.map((group) => (
          <button
            key={group.rarity}
            type="button"
            aria-pressed={group === base}
            onClick={() => {
              setTabOverride(undefined)
              setScenario(emptyTradeScenario)
              update({ rarity: group.rarity, spare: undefined })
            }}
            className={cn(
              'cursor-pointer rounded-xl border px-3 py-2 text-left transition-colors',
              group === base ? 'border-teal-400 bg-teal-950/35' : 'border-neutral-800 bg-neutral-900/60 hover:border-neutral-600',
            )}
          >
            <span className="block text-sm font-semibold text-teal-200">{group.rarity}</span>
            <span className="block text-xs text-neutral-200 tabular-nums">
              {group.matches.size}/{group.needs.length}
            </span>
            <span className="block text-[11px] text-neutral-400 tabular-nums">
              {group.capacity} spare{group.capacity === 1 ? '' : 's'}
            </span>
          </button>
        ))}
      </section>

      {hypothetical && (
        <aside className="rounded-xl border border-cyan-800 bg-cyan-950/30 p-3.5 text-sm" aria-live="polite">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-medium text-cyan-200">
              What-if active · {changed.length} swap{changed.length === 1 ? '' : 's'} changed ·{' '}
              {(network.weight - base.weight >= 0 ? '+' : '−') + Math.abs(network.weight - base.weight).toFixed(1)} tier value
            </p>
            <Button variant="outline" size="sm" onClick={() => setScenario(emptyTradeScenario)}>
              <RotateCcw className="size-3.5" /> Reset
            </Button>
          </div>
          {changed.length > 0 && (
            <ul className="mt-2 space-y-1 text-xs text-neutral-300">
              {changed.map((id) => (
                <li key={id}>
                  {byId.get(id)}: {byId.get(base.pairs.get(id) ?? -1) ?? 'Unmatched'} → {byId.get(network.pairs.get(id) ?? -1) ?? 'Unmatched'}
                </li>
              ))}
            </ul>
          )}
        </aside>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-800 bg-neutral-900/50 px-4 py-3">
        <div className="space-y-0.5 text-sm">
          <p className="font-medium text-neutral-100 tabular-nums">
            {network.matches.size} of {needs.length} missing {network.rarity} covered
          </p>
          <p className="text-xs text-neutral-400 tabular-nums">
            {network.capacity} spare{network.capacity === 1 ? '' : 's'} ·{' '}
            {network.dust > 0 ? `${network.dust.toLocaleString()} Shinedust per trade` : 'Free trades'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <TabsFilter
            options={['swaps', 'spares'] as const}
            value={activeTab}
            show={(tab) => (tab === 'swaps' ? `Best swaps (${matches.size})` : `My spares (${ownedSpares.length})`)}
            onChange={(tab) => setTabOverride(tab)}
          />
          <label className="relative flex items-center">
            <Search className="pointer-events-none absolute left-2.5 size-3.5 text-neutral-500" />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Filter cards…"
              className="w-40 rounded-md border border-neutral-700 bg-neutral-950 py-1.5 pr-2.5 pl-8 text-xs text-neutral-100 placeholder:text-neutral-500 focus:border-teal-400 focus:outline-none sm:w-48"
            />
          </label>
        </div>
      </div>

      <div className={cn('grid items-start gap-4', selectedSpare && 'lg:grid-cols-[minmax(0,1.4fr)_minmax(320px,1fr)]')}>
        <div className="space-y-4">
          {activeTab === 'swaps' ? (
            swapRows.length === 0 ? (
              <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-6 text-center text-sm text-neutral-400">
                {matches.size === 0 ? `No spares available to cover missing ${network.rarity} cards yet.` : 'No swaps match your filter.'}
              </div>
            ) : (
              <ul className="space-y-2">
                {swapRows.map(({ spare, need }) => (
                  <li
                    key={`${spare.card.card_id}-${need.card.card_id}`}
                    className={cn(
                      'flex flex-wrap items-center gap-3 rounded-xl border bg-neutral-900/60 p-3',
                      selectedSpare?.card.card_id === spare.card.card_id ? 'border-teal-400/70' : 'border-neutral-800',
                    )}
                  >
                    <div className="min-w-0 flex-1 basis-36">
                      <CardRowLabel card={spare.card} detail={`×${spare.capacity} spare`} />
                    </div>
                    <ArrowRight className="size-4 shrink-0 text-neutral-500" aria-hidden="true" />
                    <div className="min-w-0 flex-1 basis-36">
                      <CardRowLabel card={need.card} detail="Wanted" />
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => update({ spare: spare.card.card_id })}
                        className="cursor-pointer rounded-md border border-neutral-700 px-2.5 py-1.5 text-xs text-neutral-200 hover:border-neutral-500"
                      >
                        Inspect
                      </button>
                      <Link
                        to={`/trade/check?${new URLSearchParams({ give: spare.card.card_id, get: need.card.card_id })}`}
                        className="inline-flex items-center gap-1 rounded-md bg-teal-500/15 px-2.5 py-1.5 text-xs font-medium text-teal-200 hover:bg-teal-500/25"
                      >
                        Check trade <ArrowRight className="size-3.5" />
                      </Link>
                    </div>
                  </li>
                ))}
              </ul>
            )
          ) : ownedSpares.length === 0 ? (
            <div className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-6 text-center text-sm text-neutral-400">
              {network.capacity === 0 ? `You have no ${network.rarity} spares to offer right now.` : 'No spares match your filter.'}
            </div>
          ) : (
            <div className="space-y-4">
              {holdSpares.length > 0 && (
                <section className="space-y-2">
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-amber-300">
                    <ShieldAlert className="size-4" />
                    Hold for top trades ({holdSpares.length})
                  </h2>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {holdSpares.map(({ spare, protects }) => {
                      const protectsTier = protects ? tierOf(protects.card) : undefined
                      return (
                        <li key={spare.card.card_id}>
                          <button
                            type="button"
                            onClick={() => update({ spare: spare.card.card_id })}
                            className={cn(
                              'flex w-full cursor-pointer flex-col gap-1.5 rounded-xl border bg-amber-950/15 p-3 text-left transition-colors',
                              selectedSpare?.card.card_id === spare.card.card_id ? 'border-amber-400' : 'border-amber-500/25 hover:border-amber-400/60',
                            )}
                          >
                            <CardRowLabel card={spare.card} detail={`×${spare.capacity} spare`} />
                            {protects && (
                              <span className="flex items-center gap-1.5 text-xs text-amber-200">
                                Keeps {cardName(protects.card)} covered
                                {protectsTier && <TierChip tier={protectsTier} />}
                              </span>
                            )}
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                </section>
              )}

              {safeSpares.length > 0 && (
                <section className="space-y-2">
                  <h2 className="flex items-center gap-1.5 text-sm font-semibold text-teal-300">
                    <ShieldCheck className="size-4" />
                    Safe to offer ({safeSpares.length})
                  </h2>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {safeSpares.map(({ spare }) => (
                      <li key={spare.card.card_id}>
                        <button
                          type="button"
                          onClick={() => update({ spare: spare.card.card_id })}
                          className={cn(
                            'flex w-full cursor-pointer flex-col gap-1.5 rounded-xl border bg-neutral-900/60 p-3 text-left transition-colors',
                            selectedSpare?.card.card_id === spare.card.card_id ? 'border-teal-400' : 'border-neutral-800 hover:border-neutral-600',
                          )}
                        >
                          <CardRowLabel card={spare.card} detail={`×${spare.capacity} spare`} />
                          <span className="text-xs text-teal-300">Safe to trade away</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </div>
          )}
        </div>

        {selectedSpare && (
          <aside className="space-y-4 rounded-2xl border border-neutral-800 bg-neutral-900/80 p-4 lg:sticky lg:top-4">
            <div className="flex items-start justify-between gap-2">
              <CardRowLabel card={selectedSpare.card} detail={`×${selectedSpare.capacity} · ${scoreHint(cardScore(selectedSpare.card))}`} />
              <button
                type="button"
                aria-label="Close inspector"
                onClick={() => update({ spare: undefined })}
                className="cursor-pointer rounded px-2 py-1 text-xs text-neutral-400 hover:bg-neutral-800 hover:text-white"
              >
                Close
              </button>
            </div>

            <div className="space-y-2 text-sm text-neutral-300">
              {selectedSpare.capacity === 0 ? (
                <p>You have no spare copies of this card right now.</p>
              ) : lost ? (
                <p className="text-amber-200">
                  Hold this copy: offering it drops coverage for {cardName(lost.card)}
                  {tierTag(lost.card)}.
                </p>
              ) : (
                <p className="text-teal-200">Safe to offer: trading one copy leaves all your highest-tier wants covered.</p>
              )}

              {unlocked && (
                <p className="text-xs text-emerald-200">
                  One more copy opens {cardName(unlocked.card)}
                  {tierTag(unlocked.card)}
                  {route.length > 1 && spares[route[1].spare] && needs[route[1].target]
                    ? ` (frees ${cardName(spares[route[1].spare].card)} for ${cardName(needs[route[1].target].card)}).`
                    : '.'}
                </p>
              )}

              {bottleneck && bottleneck.shortfall > 0 && (
                <p className="text-xs text-neutral-400">
                  {bottleneck.targets.length} wanted cards compete for {bottleneck.copies} compatible spare{bottleneck.copies === 1 ? '' : 's'} here.
                </p>
              )}
            </div>

            <details className="border-t border-neutral-800 pt-3 text-xs">
              <summary className="cursor-pointer font-medium text-neutral-300">What if?</summary>
              <div className="mt-2.5 flex flex-wrap gap-2">
                <Button variant="outline" size="sm" disabled={selectedSpare.capacity < 1} onClick={() => changeCopies(selectedSpare.card.internal_id, -1)}>
                  Test removing 1
                </Button>
                <Button variant="outline" size="sm" onClick={() => changeCopies(selectedSpare.card.internal_id, 1)}>
                  Test adding 1
                </Button>
              </div>
            </details>

            <div className="space-y-2 border-t border-neutral-800 pt-3">
              <h3 className="text-xs font-semibold tracking-wider text-neutral-300 uppercase">Fair trade targets ({fairTargets.length})</h3>
              {fairTargets.length === 0 ? (
                <p className="text-xs text-neutral-400">No wanted cards are in this card’s fair trade range.</p>
              ) : (
                <ul className="max-h-80 space-y-1.5 overflow-y-auto">
                  {fairTargets.map(({ target, matched }) => (
                    <li key={target.card.card_id}>
                      <Link
                        to={`/trade/check?${new URLSearchParams({ give: selectedSpare.card.card_id, get: target.card.card_id })}`}
                        className={cn(
                          'flex items-center justify-between gap-2 rounded-lg border p-2 transition-colors hover:border-teal-400',
                          matched ? 'border-teal-700 bg-teal-950/30' : 'border-neutral-800 bg-neutral-950/40',
                        )}
                      >
                        <CardRowLabel card={target.card} detail={matched ? 'Matched' : 'Fair option'} />
                        <ArrowRight className="size-4 shrink-0 text-neutral-400" />
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </aside>
        )}
      </div>

      <details className="rounded-xl border border-neutral-800 px-4 py-3 text-sm text-neutral-400">
        <summary className="cursor-pointer font-medium text-neutral-300">How this works</summary>
        <p className="mt-2 max-w-3xl leading-relaxed">
          This pairs each spare copy beyond your keep and collect settings with one same-rarity missing card inside the Trade Check fair band, aiming to cover
          the highest-tier wants first. Cards your Alt already owns are excluded. “Hold” marks spares whose removal would lose coverage for a top want; “Safe to
          offer” spares can be traded away without dropping that coverage. Market data estimates fairness, not whether a partner will accept.
        </p>
      </details>
    </main>
  )
}
