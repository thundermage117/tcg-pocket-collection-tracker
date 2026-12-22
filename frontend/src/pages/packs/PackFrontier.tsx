import { useQuery } from '@tanstack/react-query'
import { SlidersHorizontal, Trophy } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CountAltSwitch } from '@/components/CountAltSwitch'
import { DropdownFilter, TabsFilter } from '@/components/Filters'
import { Skeleton } from '@/components/Skeleton'
import { Switch } from '@/components/ui/switch'
import { ValueDataAge } from '@/components/ValueDataAge'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { expansions } from '@/lib/CardsDB'
import { type FrontierPack, frontierChoices, getPackFrontier, withFrontierTradePotential } from '@/lib/packFrontier'
import { getTradePotential } from '@/lib/packTrade'
import { bestTierOf } from '@/lib/packValue'
import { shinedustCost } from '@/lib/tradeFairness'
import { userQuery } from '@/services/auth/useAuth'
import { useProfileAccount } from '@/services/profile/useProfile'
import { useMainWithAlt, useProfileCollection } from '@/services/profile/useProfileCollection'
import { FrontierInspector, metric } from './components/FrontierInspector'
import { PackEfficiencyChart } from './components/PackEfficiencyChart'
import { kindOptions, rarityOptions, raritySlug, showKind, showRarity, tierMax, tierOptions } from './types'

const seriesOptions = ['All', ...new Set(expansions.filter((e) => e.openable && !e.promo).map((e) => e.id[0]))]
const costs = [...new Set(Object.values(shinedustCost))].sort((a, b) => a - b)
const dustOptions = ['any', ...costs.map(String)]
const tierLabels = { all: 'All', top: 'A+', hot: 'S+' }

export function PackFrontier() {
  const { t } = useTranslation('common/packs')
  const method = useRef<HTMLDetailsElement>(null)
  const inspector = useRef<HTMLElement>(null)
  const { get, update } = useUrlFilters('packs-view', ['rarity', 'kind'])
  const { data: user, isLoading } = useQuery(userQuery)
  const { data: account } = useProfileAccount('main')
  const { data: main } = useProfileCollection('main')
  const { data: alt } = useProfileCollection('alt')
  const { data: collection } = useMainWithAlt()
  const rarity = rarityOptions.find((r) => raritySlug[r] === get('rarity')) ?? 'all'
  const series = seriesOptions.find((s) => s === get('series')) ?? 'All'
  const best = bestTierOf(rarity)
  const levels = tierOptions.filter((k) => k === 'all' || (best !== undefined && best <= tierMax[k]))
  const level = levels.find((k) => k === get('level')) ?? 'all'
  const maxTier = tierMax[level]
  const kind = rarity === '☆☆' ? kindOptions.filter((k) => k !== 'all').find((k) => k === get('kind')) : undefined
  const dust = dustOptions.find((d) => d === get('dust')) ?? 'any'
  const includeTrade = Boolean(main && account && alt && get('trade') === '1')
  const [weight, setWeight] = useState(50)
  const [inspection, inspect] = useState<string>()
  const direct = useMemo(() => getPackFrontier(collection, { rarity, series, maxTier, kind }), [collection, rarity, series, maxTier, kind])
  const market = useMemo(
    () =>
      includeTrade && main && account
        ? getTradePotential(main, account.trade_rarity_settings, alt, { rarity, kind, maxTier, maxDust: dust === 'any' ? undefined : Number(dust) })
        : undefined,
    [includeTrade, main, account, alt, rarity, kind, maxTier, dust],
  )
  const points = useMemo(() => (market ? withFrontierTradePotential(direct, market.values, rarity) : direct), [direct, market, rarity])
  const choices = (pool: FrontierPack[]) => (pool.some((p) => p.value || p.expectedNew) ? frontierChoices(pool, weight / 100) : [])
  const ranked = choices(points)
  const pick = ranked[0]?.pack
  const baseline = market ? choices(direct)[0]?.pack : undefined
  const previous = ranked.find((entry) => entry.pack.id === baseline?.id)
  const selected = points.find((p) => p.id === inspection) ?? pick
  const tied = ranked.filter((entry) => entry.distance === ranked[0].distance && entry.sum === ranked[0].sum)
  const gains = points.filter((p) => p.tradePotential > 0).sort((a, b) => b.tradePotential - a.tradePotential)
  const label = (p: FrontierPack) => t(p.packName)
  const [showFilters, toggleFilters] = useState(false)
  const active = [series !== 'All' && `Series ${series}`, level !== 'all' && tierLabels[level], kind && showKind(kind)].filter(Boolean).join(' · ')
  const pending = isLoading || (user && (!account || !main))
  const reset = () => inspect(undefined)
  return (
    <div className="pb-12">
      <p className="mt-1 mb-4 text-sm text-neutral-400">
        Find the balance between filling gaps and pulling higher tiers.{' '}
        <button
          type="button"
          className="cursor-pointer underline underline-offset-2 hover:text-neutral-200"
          onClick={() => {
            const target = method.current
            if (target) {
              target.open = true
              target.scrollIntoView({ block: 'nearest' })
            }
          }}
        >
          How it works
        </button>
      </p>
      <div className="mb-3 flex flex-wrap items-center gap-2 sm:gap-3 [&_label]:gap-2 [&_label]:text-sm">
        <div className="min-w-0 overflow-x-auto [scrollbar-width:none] [&_button]:px-2">
          <TabsFilter
            options={rarityOptions}
            value={rarity}
            show={showRarity}
            onChange={(r) => update({ rarity: r === 'all' ? undefined : raritySlug[r], level: undefined })}
            className="flex w-max flex-nowrap"
          />
        </div>
        <button
          type="button"
          className="flex min-h-9 items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 px-2 text-xs text-neutral-200 sm:hidden"
          aria-expanded={showFilters}
          onClick={() => toggleFilters(!showFilters)}
        >
          <SlidersHorizontal className="size-3.5" />
          {active || 'Filters'}
        </button>
        <CountAltSwitch id="frontier-alt" className="max-sm:!text-xs" />
        <div className={`${showFilters ? 'flex' : 'hidden'} flex-wrap items-center gap-2 sm:contents`}>
          <DropdownFilter label="Series" value={series} options={seriesOptions} onChange={(s) => update({ series: s === 'All' ? undefined : s })} />
          {levels.length > 1 && (
            <DropdownFilter
              label="Tier"
              value={level}
              options={levels}
              show={(k) => tierLabels[k]}
              onChange={(k) => update({ level: k === 'all' ? undefined : k })}
            />
          )}
          {rarity === '☆☆' && (
            <DropdownFilter
              label="Style"
              value={kind ?? 'all'}
              options={kindOptions}
              show={showKind}
              onChange={(k) => update({ kind: k === 'all' ? undefined : k })}
            />
          )}
        </div>
      </div>
      {pending ? (
        <Skeleton className="h-96" />
      ) : (
        <section className="rounded-2xl border border-neutral-800 bg-neutral-900/50">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-neutral-800 px-4 py-3 sm:px-5">
            <div className="flex flex-wrap items-baseline gap-x-3">
              <h2 className="font-semibold sm:text-lg">Efficiency frontier</h2>
              <span className="text-xs text-neutral-400">
                {points.length} packs
                {pick && (
                  <>
                    {' '}
                    · <span className="text-teal-300">{ranked.length} efficient</span>
                  </>
                )}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 max-sm:[&_label]:gap-1.5 max-sm:[&_label]:text-xs">
              <label
                htmlFor="frontier-trade"
                className="flex cursor-pointer items-center gap-2 text-sm text-neutral-200 has-disabled:cursor-default has-disabled:opacity-60"
              >
                <Switch
                  id="frontier-trade"
                  checked={includeTrade}
                  disabled={!main || !account || !alt}
                  onCheckedChange={(on) => {
                    reset()
                    update({ trade: on ? '1' : undefined })
                  }}
                />
                <span>
                  <span className="hidden sm:inline">Include </span>
                  <span className="capitalize sm:normal-case">trade</span> potential
                </span>
              </label>
              {includeTrade && (
                <DropdownFilter
                  label="Shinedust"
                  className="max-sm:[&_select]:max-w-16"
                  options={dustOptions}
                  value={dust}
                  show={(d) => (d === 'any' ? 'Any' : d === '0' ? 'Free' : `≤ ${Number(d).toLocaleString('en-US')}`)}
                  onChange={(d) => update({ dust: d === 'any' ? undefined : d })}
                />
              )}
            </div>
          </div>
          {!user && <p className="px-4 pt-3 text-sm text-neutral-400">Preview with an empty collection. Log in for your missing cards and trade potential.</p>}
          <div className="grid min-w-0 lg:grid-cols-[minmax(0,1.8fr)_minmax(360px,1fr)]">
            <div className="min-w-0 p-3 sm:p-5">
              <div className="mb-2 flex items-center justify-between gap-3 text-xs font-semibold sm:mb-3 sm:text-sm">
                <span className="text-teal-200">Completion</span>
                <input
                  type="range"
                  aria-label="Priority from completion to quality"
                  aria-valuetext={`${Math.round(100 - weight)}% completion, ${Math.round(weight)}% quality`}
                  min={0}
                  max={100}
                  step={0.1}
                  value={weight}
                  onChange={(e) => {
                    reset()
                    setWeight(e.target.valueAsNumber)
                  }}
                  className="pack-preference min-w-0 flex-1"
                />
                <span className="text-violet-200">Quality</span>
              </div>
              <PackEfficiencyChart points={points} recommendedId={pick?.id} selectedId={selected?.id} onSelect={inspect} includeTrade={includeTrade} />
              <div aria-live="polite" className="mt-3 flex flex-wrap items-center gap-x-1.5 text-sm text-neutral-400">
                {pick ? (
                  <>
                    <Trophy className="size-4 text-amber-300" />
                    <button className="cursor-pointer font-semibold text-amber-300 hover:underline" type="button" onClick={reset}>
                      {label(pick)} · {pick.expansionId}
                    </button>
                    {tied.length > 1
                      ? `ties with ${tied.length - 1} other pack${tied.length > 2 ? 's' : ''}.`
                      : ranked.length === 1
                        ? 'leads at every preference.'
                        : weight === 50
                          ? 'is the balanced pick.'
                          : `at ${Math.round(100 - weight)}% completion · ${Math.round(weight)}% quality`}
                  </>
                ) : (
                  'No matching pulls. Try another rarity or series.'
                )}
              </div>
            </div>
            {selected ? (
              <FrontierInspector ref={inspector} points={points} pack={selected} pick={pick} onSelect={inspect} details={market?.details} />
            ) : (
              <div className="m-auto p-5 text-sm text-neutral-400">All packs are tied at zero. Select the group at the origin to explore them.</div>
            )}
          </div>
          {market && (
            <div className="border-t border-neutral-800 px-4 py-3 text-sm text-neutral-300 sm:px-5">
              {gains.length ? (
                <>
                  <p>
                    {baseline?.id !== pick?.id && pick ? (
                      <>
                        <strong className="text-amber-300">
                          {label(pick)} · {pick.expansionId}
                        </strong>{' '}
                        {baseline ? `replaces ${label(baseline)} · ${baseline.expansionId}.` : 'becomes the pick.'}{' '}
                        {baseline &&
                          (previous
                            ? previous.distance === ranked[0].distance
                              ? 'The two are level on their largest weighted gap. '
                              : `On the new frontier, its largest weighted gap is ${metric(ranked[0].distance * 100)}% vs ${metric(previous.distance * 100)}%. `
                            : 'The previous pick is now off the frontier. ')}
                      </>
                    ) : (
                      'The recommendation stays the same. '
                    )}
                    Trade potential assumes a fair swap is available. Your pull odds stay the same.
                  </p>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-violet-300 hover:text-violet-200">
                      Biggest gains · {label(gains[0])} +{metric(gains[0].tradePotential)} per pack · {gains.length} {gains.length === 1 ? 'pack' : 'packs'}
                    </summary>
                    <div className="mt-3 max-h-80 overflow-y-auto">
                      {gains.map((p) => (
                        <button
                          type="button"
                          key={p.id}
                          className="flex w-full cursor-pointer items-center gap-3 rounded-md px-2 py-2 text-left text-xs hover:bg-white/5"
                          onClick={() => {
                            inspect(p.id)
                            inspector.current?.scrollIntoView({ block: 'nearest' })
                          }}
                        >
                          <span className="w-2/5 truncate sm:w-60">
                            {label(p)} · {p.expansionId}
                          </span>
                          <span className="h-1.5 flex-1 rounded-full bg-neutral-800">
                            <span
                              className="block h-full rounded-full bg-violet-400"
                              style={{ width: `${(100 * p.tradePotential) / gains[0].tradePotential}%` }}
                            />
                          </span>
                          <span className="w-16 text-right text-violet-300 tabular-nums">+{metric(p.tradePotential)}</span>
                        </button>
                      ))}
                    </div>
                  </details>
                </>
              ) : (
                'No duplicate adds coverage here. Your spares may already cover the eligible cards, or the trade limits exclude them.'
              )}
            </div>
          )}
        </section>
      )}
      <details ref={method} className="mt-4 scroll-mt-20 rounded-xl border border-neutral-800 px-4 py-3 text-sm text-neutral-400">
        <summary className="cursor-pointer font-medium text-neutral-300">How the frontier works</summary>
        <div className="mt-3 max-w-3xl space-y-3">
          <p>
            <strong className="text-neutral-200">Right means more new cards.</strong> Each missing card contributes its chance of appearing at least once in a
            pack. The odds of any new card account for every slot and pack type.
          </p>
          <p>
            <strong className="text-neutral-200">Up means higher value.</strong> Multiply each chance by its Rankings tier weight. A counts as 1, S as 2, SS as
            4 and SSS as 8. Each lower step halves the weight. Unranked cards count only toward completion.
          </p>
          <p>
            <strong className="text-neutral-200">The teal line joins efficient packs.</strong> No other pack equals or beats them on both measures and beats
            them on at least one. We scale each shortfall from the best to the full range on that line. The slider weights those gaps and picks the pack with
            the smallest worst gap. This lets even inward bends win. Smaller total weighted gaps break ties, then expansion order. Tap any point to inspect
            close calls.
          </p>
          <p>
            <strong className="text-neutral-200">Trading is a what-if.</strong> Only spare copies on main count. We protect your keep and collect goals and at
            least one copy. Targets are missing cards on your trade list within the tier and style filters, across all expansions. Cards available from the alt
            are reserved for Shares or internal trades. Count alt’s cards also removes them from direct pulls.
          </p>
          <p>
            We match existing spares first. A duplicate adds the tier value of one more reachable target, weighted by the chance of pulling it. Only same-rarity
            matches within 15 Trade Check points qualify. Scores use adjusted wishlists per offer and, for ☆☆, community votes. We skip thin markets and
            provisional votes. Shinedust limits apply separately to each swap.
          </p>
          <p>
            The dashed purple line starts at the selected pack’s direct value. There’s no record of which offers succeed. Multiple pulls could compete for the
            same target, so the combined value is optimistic. Use direct value for a forecast.
          </p>
          <ValueDataAge />
        </div>
      </details>
    </div>
  )
}
