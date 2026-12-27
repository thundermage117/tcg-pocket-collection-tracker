import { Minus, Plus, Trophy } from 'lucide-react'
import { type PointerEvent, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CardThumb, SetLogo } from '@/components/CardThumb'
import { CountAltSwitch } from '@/components/CountAltSwitch'
import { DropdownFilter, TabsFilter } from '@/components/Filters'
import { TierChip } from '@/components/TierChip'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { expansions } from '@/lib/CardsDB'
import { type FrontierPack, getPackFrontier, markPackFrontier, recommendFrontierPack } from '@/lib/packFrontier'
import {
  evaluatePortfolio,
  makePortfolioPool,
  type PortfolioPoint,
  portfolioCandidates,
  portfolioOdds,
  portfolioPreference,
  recommendPortfolio,
} from '@/lib/packPortfolio'
import { cn, getCardNameByLang } from '@/lib/utils'
import { useSelectedCard } from '@/services/collection/useCollection'
import { useMainWithAlt } from '@/services/profile/useProfileCollection'
import { cardTier, kindOptions, rarityOptions, raritySlug, showKind, showRarity, tierMax, tierOptions } from './types'

const budgetPresets = [10, 20, 30, 50, 100]
const profileBudgets = [1, 5, 10, 20, 30, 50, 100]
const tierLabels = { all: 'All', top: 'A+', hot: 'S+' }
const fmt = (n: number) => n.toFixed(2)
const delta = (n: number) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n))}`
const pct = (p: number) => (p >= 0.995 ? '>99%' : p < 0.01 && p > 0 ? '<1%' : `${Math.round(p * 100)}%`)

function AllocationPlot({
  packs,
  points,
  budget,
  preference,
  best,
  active,
  onHover,
  onSelect,
  label,
}: {
  packs: FrontierPack[]
  points: PortfolioPoint[]
  budget: number
  preference: number
  best: PortfolioPoint
  active: PortfolioPoint
  onHover: (counts: number[] | undefined) => void
  onSelect: (counts: number[]) => void
  label: (pack: FrontierPack) => string
}) {
  const ternary = packs.length === 3
  const { location, positions, marks, curve } = useMemo(() => {
    const { score } = portfolioPreference(points, preference)
    const scores = points.map(score)
    const min = Math.min(...scores)
    const range = Math.max(...scores) - min || 1
    const location = (point: PortfolioPoint) => {
      const a = point.counts[0] / budget
      const b = point.counts[1] / budget
      return ternary ? [40 + 320 * b + 160 * a, 230 - 197 * a] : [40 + 320 * b, 225 - (185 * (score(point) - min)) / range]
    }
    const positions = points.map(location)
    const marks = positions.map(([x, y], index) => {
      const strength = (scores[index] - min) / range
      return (
        <circle
          key={points[index].counts.join(',')}
          cx={x}
          cy={y}
          r={ternary ? Math.max(1.2, Math.min(5, 100 / budget)) : 2.5}
          fill={`oklch(${0.44 + 0.4 * strength} 0.13 ${260 - 70 * strength})`}
        />
      )
    })
    return { location, positions, marks, curve: positions.map((position) => position.join(',')).join(' ') }
  }, [budget, points, preference, ternary])

  const [bestX, bestY] = location(best)
  const activeSumsToBudget = active.counts.reduce((sum, c) => sum + c, 0) === budget
  const [activeX, activeY] = activeSumsToBudget ? location(active) : [bestX, bestY]

  const nearestCounts = (event: PointerEvent<SVGSVGElement>, maxRadius: number) => {
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) {
      return undefined
    }
    const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse())
    let nearest = 0
    let distance = Infinity
    positions.forEach(([px, py], index) => {
      const gap = (px - x) ** 2 + (py - y) ** 2
      if (gap < distance) {
        nearest = index
        distance = gap
      }
    })
    return distance <= maxRadius ** 2 ? points[nearest].counts : undefined
  }

  return (
    <div>
      <svg
        role="img"
        aria-label={ternary ? 'Ternary plot of pack splits' : 'Pack split curve'}
        viewBox="0 0 400 260"
        className="mx-auto max-h-96 w-full cursor-crosshair touch-none select-none"
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture(event.pointerId)
          const counts = nearestCounts(event, Infinity)
          if (counts) {
            onSelect(counts)
          }
        }}
        onPointerMove={(event) => {
          if (event.pointerType === 'mouse' && !event.buttons) {
            onHover(nearestCounts(event, 20))
          } else if (event.buttons) {
            const counts = nearestCounts(event, Infinity)
            if (counts) {
              onSelect(counts)
            }
          }
        }}
        onPointerLeave={() => onHover(undefined)}
      >
        {ternary ? <path d="M40 230 200 33 360 230Z" fill="#121b24" stroke="#546173" /> : <polyline points={curve} fill="none" stroke="#546173" />}
        {marks}
        <circle cx={bestX} cy={bestY} r={8} fill="none" stroke="#fbbf24" strokeWidth={2} />
        {activeSumsToBudget && <circle cx={activeX} cy={activeY} r={5} fill="none" stroke="white" strokeWidth={1.5} />}
        <g className="fill-neutral-300 text-[11px]" textAnchor="middle">
          {ternary && (
            <text x="200" y="20">
              {label(packs[0])}
            </text>
          )}
          <text x="56" y="251">
            {label(packs[ternary ? 2 : 0])}
          </text>
          <text x="344" y="251">
            {label(packs[1])}
          </text>
        </g>
      </svg>
      <p className="mt-1 text-center text-xs text-neutral-400">Hover to preview a split, click to pin it. Gold marks the best split.</p>
    </div>
  )
}

export function PackPortfolio() {
  const { t, i18n } = useTranslation(['common/packs', 'common/sets'])
  const { setSelectedCardId } = useSelectedCard()
  const { data: collection } = useMainWithAlt()
  const { get, update } = useUrlFilters('packs-view', ['rarity', 'kind', 'budget', 'quality', 'portfolioSet', 'portfolioExcluded'])
  const budget = Math.min(100, Math.max(0, Math.floor(Number(get('budget') ?? 30) || 0)))
  const preferenceParam = Number(get('quality') ?? 50)
  const quality = Number.isFinite(preferenceParam) ? Math.min(100, Math.max(0, preferenceParam)) : 50
  const preference = quality / 100
  const set = get('portfolioSet') ?? ''
  const rarity = rarityOptions.find((entry) => raritySlug[entry] === get('rarity')) ?? 'all'
  const tier = tierOptions.find((entry) => entry === get('level')) ?? 'all'
  const kindOption = kindOptions.find((entry) => entry === get('kind'))
  const kind = rarity === '☆☆' && kindOption !== 'all' ? kindOption : undefined
  const excluded = get('portfolioExcluded') ?? ''
  const excludedSet = useMemo(() => new Set(excluded.split(',').filter(Boolean)), [excluded])

  const [manual, setManual] = useState<{ scenario: string; counts: number[] }>()
  const [hovered, setHovered] = useState<{ scenario: string; counts: number[] }>()
  const [cardQuery, setCardQuery] = useState('')
  const [addPackIdx, setAddPackIdx] = useState('')

  const expansionOptions = useMemo(() => ['', ...expansions.filter((entry) => entry.openable && !entry.promo).map((entry) => entry.id)], [])
  const expansionNames = useMemo(() => new Map<string, string>(expansions.map((entry) => [entry.id, t(entry.name, { ns: 'common/sets' })])), [t])

  const all = useMemo(() => getPackFrontier(collection, { rarity, maxTier: tierMax[tier], kind }), [collection, rarity, tier, kind])
  const visible = useMemo(() => all.filter((pack) => !set || pack.expansionId === set), [all, set])
  const packs = useMemo(() => visible.filter((pack) => !excludedSet.has(pack.id)), [visible, excludedSet])
  const pool = useMemo(() => makePortfolioPool(packs), [packs])
  const candidates = useMemo(() => portfolioCandidates(pool, packs.length > 3 ? [budget, ...profileBudgets] : [budget]), [pool, packs.length, budget])
  const scenario = `${budget}:${packs.map((pack) => pack.id).join(',')}`
  const result = candidates.get(budget)
  const best = useMemo(() => result && recommendPortfolio(result.points, preference), [result, preference])
  const lockedCounts = manual?.scenario === scenario ? manual.counts : undefined
  const previewCounts = hovered?.scenario === scenario ? hovered.counts : undefined
  const activeCounts = previewCounts ?? lockedCounts
  const active = useMemo(() => (activeCounts ? evaluatePortfolio(pool, activeCounts) : best), [pool, activeCounts, best])
  const activeTotal = active ? active.counts.reduce((sum, count) => sum + count, 0) : 0
  const isCustom = Boolean(lockedCounts) && !previewCounts
  const isPreview = Boolean(previewCounts)
  const odds = useMemo(() => (active ? portfolioOdds(pool, active.counts) : undefined), [pool, active])

  const single = useMemo(() => recommendFrontierPack(markPackFrontier(packs), preference), [packs, preference])
  const baseline = useMemo(
    () =>
      single && activeTotal > 0
        ? evaluatePortfolio(
            pool,
            packs.map((pack) => (pack.id === single.id ? activeTotal : 0)),
          )
        : undefined,
    [single, pool, packs, activeTotal],
  )

  const profile = useMemo(
    () => [...candidates.entries()].sort(([a], [b]) => a - b).map(([size, entry]) => ({ size, point: recommendPortfolio(entry.points, preference) })),
    [candidates, preference],
  )

  const legendPacks = useMemo(() => {
    const used = new Set<number>()
    for (const { point } of profile) {
      point?.counts.forEach((count, index) => {
        if (count > 0) {
          used.add(index)
        }
      })
    }
    return [...used].map((index) => packs[index]).filter(Boolean)
  }, [profile, packs])

  const topChases = useMemo(() => {
    if (!odds || pool.cards.length === 0) {
      return []
    }
    return pool.cards
      .map((card, index) => {
        const p = odds[index] ?? 0
        const w = pool.weights[index] ?? 0
        const score = (1 - preference) * p + preference * p * w
        return { card, p, score }
      })
      .filter(({ p }) => p > 0)
      .sort((a, b) => b.score - a.score || b.p - a.p)
      .slice(0, 6)
  }, [odds, pool, preference])

  const searchMatches = useMemo(() => {
    const q = cardQuery.trim().toLowerCase()
    if (!q || !odds) {
      return []
    }
    return pool.cards
      .map((card, index) => ({ card, p: odds[index] ?? 0 }))
      .filter(({ card }) => `${getCardNameByLang(card, i18n.language)} ${card.name} ${card.card_id}`.toLowerCase().includes(q))
      .sort((a, b) => b.p - a.p)
      .slice(0, 5)
  }, [cardQuery, odds, pool, i18n.language])

  const label = (pack: FrontierPack) => t(pack.packName, { ns: 'common/packs' })
  const activeRows = useMemo(
    () =>
      active
        ? packs
            .map((pack, index) => ({ pack, index, count: active.counts[index] }))
            .filter(({ count }) => count > 0)
            .sort((a, b) => b.count - a.count)
        : [],
    [active, packs],
  )
  const availableToAdd = useMemo(
    () => (active ? packs.map((pack, index) => ({ pack, index })).filter(({ index }) => active.counts[index] === 0) : []),
    [active, packs],
  )

  const adjustCount = (index: number, nextCount: number) => {
    if (!active) {
      return
    }
    const clamped = Math.max(0, Math.min(100, Math.floor(nextCount)))
    const counts = [...active.counts]
    counts[index] = clamped
    setHovered(undefined)
    setManual({ scenario, counts })
  }

  const headline = (() => {
    if (!pool.cards.length) {
      return 'No missing cards in scope'
    }
    if (isPreview) {
      return `Previewing split (${activeTotal} pack${activeTotal === 1 ? '' : 's'})`
    }
    if (isCustom) {
      return `Custom split (${activeTotal} pack${activeTotal === 1 ? '' : 's'})`
    }
    if (activeRows.length === 1) {
      return `Open all ${activeTotal} on ${label(activeRows[0].pack)}`
    }
    return `Best split for ${activeTotal} pack${activeTotal === 1 ? '' : 's'}`
  })()

  return (
    <section className="mt-2 space-y-4 pb-12">
      <p className="text-sm text-neutral-400">Split a fixed number of packs across boosters to cover more cards without wasting duplicate pulls.</p>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 [&_label]:gap-2 [&_label]:text-sm">
        <DropdownFilter
          label="Expansion"
          value={set}
          options={expansionOptions}
          show={(id) => (id ? `${expansionNames.get(id) ?? id} (${id})` : 'All expansions')}
          onChange={(next) => update({ portfolioSet: next || undefined })}
        />

        <div className="flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800 p-1">
          {budgetPresets.map((preset) => (
            <button
              key={preset}
              type="button"
              aria-pressed={budget === preset}
              onClick={() => update({ budget: String(preset) })}
              className={cn(
                'cursor-pointer rounded px-2 py-1 text-xs font-medium tabular-nums transition-colors',
                budget === preset ? 'bg-neutral-950 text-teal-200' : 'text-neutral-300 hover:text-white',
              )}
            >
              {preset}
            </button>
          ))}
          <input
            aria-label="Custom pack budget"
            type="number"
            min={0}
            max={100}
            value={budget}
            onChange={(event) => update({ budget: event.target.value || '0' })}
            className="ml-1 w-12 rounded bg-neutral-950/70 px-1.5 py-0.5 text-right text-xs text-neutral-100 tabular-nums focus:outline-none focus:ring-1 focus:ring-teal-400"
          />
        </div>

        <div className="flex min-w-44 flex-1 items-center gap-2.5 text-xs font-semibold sm:max-w-xs sm:text-sm">
          <span className="text-teal-200">Completion</span>
          <input
            aria-label="Quality preference"
            type="range"
            min={0}
            max={100}
            value={quality}
            onChange={(event) => update({ quality: event.target.value })}
            className="pack-preference min-w-0 flex-1"
          />
          <span className="text-violet-200">Quality</span>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 [&_label]:gap-2 [&_label]:text-sm">
        <div className="min-w-0 overflow-x-auto [scrollbar-width:none] [&_button]:px-2">
          <TabsFilter
            options={rarityOptions}
            value={rarity}
            show={showRarity}
            onChange={(r) => update({ rarity: r === 'all' ? undefined : raritySlug[r], level: undefined })}
            className="flex w-max flex-nowrap"
          />
        </div>
        <DropdownFilter
          label="Tier"
          value={tier}
          options={tierOptions}
          show={(k) => tierLabels[k]}
          onChange={(k) => update({ level: k === 'all' ? undefined : k })}
        />
        {rarity === '☆☆' && (
          <DropdownFilter
            label="Style"
            value={kind ?? 'all'}
            options={kindOptions}
            show={showKind}
            onChange={(k) => update({ kind: k === 'all' ? undefined : k })}
          />
        )}
        <CountAltSwitch id="portfolio-alt" className="max-sm:!text-xs" />
      </div>

      <details className="rounded-xl border border-neutral-800 px-3 py-2 text-sm">
        <summary className="cursor-pointer text-neutral-300">Exclude boosters{excludedSet.size > 0 && ` (${visible.length - packs.length} excluded)`}</summary>
        <div className="mt-3 grid max-h-48 grid-cols-1 gap-x-4 gap-y-2 overflow-auto sm:grid-cols-2 lg:grid-cols-3">
          {visible.map((pack) => (
            <label key={pack.id} className="flex cursor-pointer items-center gap-2 text-xs text-neutral-300">
              <input
                type="checkbox"
                className="accent-teal-400"
                checked={!excludedSet.has(pack.id)}
                onChange={(event) => {
                  const ids = new Set(excludedSet)
                  if (event.target.checked) {
                    ids.delete(pack.id)
                  } else {
                    ids.add(pack.id)
                  }
                  update({ portfolioExcluded: [...ids].join(',') || undefined })
                }}
              />
              <span className="truncate">
                {pack.expansionId} · {label(pack)}
              </span>
            </label>
          ))}
        </div>
      </details>

      {!packs.length || !result || !best || !active ? (
        <p className="rounded-xl border border-neutral-800 p-5 text-sm text-neutral-300">Select at least one booster to plan a split.</p>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
          <div className="space-y-4 rounded-2xl border border-teal-800/70 bg-[#101e20] p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wider uppercase text-amber-300">
                  {!isCustom && !isPreview && <Trophy className="size-3.5" />}
                  {isPreview ? 'Hover preview' : isCustom ? 'Custom plan' : 'Recommended split'}
                </p>
                <h2 className="mt-1 text-xl font-semibold tracking-tight text-teal-50">{headline}</h2>
                <p className="text-xs text-neutral-400">{result.exact ? 'Exact best split' : 'Best split found'}</p>
              </div>
              {isCustom && (
                <button
                  type="button"
                  className="cursor-pointer text-xs text-teal-300 underline underline-offset-2"
                  onClick={() => {
                    setManual(undefined)
                    setHovered(undefined)
                  }}
                >
                  Reset to best
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-teal-900/75 pt-3">
              <div>
                <div className="text-2xl font-semibold text-teal-200 tabular-nums sm:text-3xl">{fmt(active.expectedNew)}</div>
                <div className="text-xs text-neutral-300">Expected new cards</div>
                {single && baseline && (
                  <div className="mt-0.5 text-[11px] text-neutral-400 tabular-nums">
                    {delta(active.expectedNew - baseline.expectedNew)} vs {activeTotal}× {label(single)}
                  </div>
                )}
              </div>
              <div>
                <div className="text-2xl font-semibold text-neutral-50 tabular-nums sm:text-3xl">{fmt(active.value)}</div>
                <div className="text-xs text-neutral-300">Expected tier value</div>
                {single && baseline && (
                  <div className="mt-0.5 text-[11px] text-neutral-400 tabular-nums">
                    {delta(active.value - baseline.value)} vs {activeTotal}× {label(single)}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-2.5 border-y border-teal-900/75 py-3">
              {activeRows.length === 0 ? (
                <p className="text-xs text-neutral-400">No packs allocated yet.</p>
              ) : (
                activeRows.map(({ pack, count }) => {
                  const share = activeTotal > 0 ? (100 * count) / activeTotal : 0
                  return (
                    <div key={pack.id} className="space-y-1">
                      <div className="flex items-center gap-2.5 text-sm">
                        <SetLogo expansionId={pack.expansionId} className="h-6 w-10 shrink-0 object-contain" />
                        <span className="min-w-0 flex-1 truncate font-medium text-neutral-100">{label(pack)}</span>
                        <span className="shrink-0 text-xs font-semibold text-neutral-200 tabular-nums">
                          {count} pack{count === 1 ? '' : 's'}
                        </span>
                        <span className="w-9 shrink-0 text-right text-xs text-neutral-400 tabular-nums">{Math.round(share)}%</span>
                      </div>
                      <div className="h-1.5 overflow-hidden rounded-full bg-neutral-900/90">
                        <div className="h-full rounded-full" style={{ width: `${share}%`, backgroundColor: pack.color }} />
                      </div>
                    </div>
                  )
                })
              )}
            </div>

            <details className="text-sm">
              <summary className="cursor-pointer font-medium text-teal-300">Tweak split</summary>
              <div className="mt-3 space-y-2">
                {activeRows.map(({ pack, index, count }) => (
                  <div key={pack.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="min-w-0 flex-1 truncate text-neutral-200">
                      {pack.expansionId} · {label(pack)}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        aria-label={`Remove one ${label(pack)} pack`}
                        disabled={count <= 0}
                        onClick={() => adjustCount(index, count - 1)}
                        className="flex size-7 cursor-pointer items-center justify-center rounded border border-neutral-700 bg-neutral-900 text-neutral-200 hover:border-neutral-500 disabled:opacity-40"
                      >
                        <Minus className="size-3.5" />
                      </button>
                      <span className="w-7 text-center font-semibold tabular-nums text-neutral-100">{count}</span>
                      <button
                        type="button"
                        aria-label={`Add one ${label(pack)} pack`}
                        disabled={count >= 100}
                        onClick={() => adjustCount(index, count + 1)}
                        className="flex size-7 cursor-pointer items-center justify-center rounded border border-neutral-700 bg-neutral-900 text-neutral-200 hover:border-neutral-500 disabled:opacity-40"
                      >
                        <Plus className="size-3.5" />
                      </button>
                    </div>
                  </div>
                ))}

                {availableToAdd.length > 0 && (
                  <div className="flex items-center gap-2 pt-1">
                    <select
                      aria-label="Add booster to split"
                      value={addPackIdx}
                      onChange={(event) => {
                        const idx = event.target.value
                        setAddPackIdx('')
                        if (idx !== '') {
                          adjustCount(Number(idx), 1)
                        }
                      }}
                      className="min-w-0 flex-1 rounded-md border border-neutral-700 bg-neutral-900 px-2 py-1.5 text-xs text-neutral-200"
                    >
                      <option value="">Add booster…</option>
                      {availableToAdd.map(({ pack, index }) => (
                        <option key={pack.id} value={index}>
                          {pack.expansionId} · {label(pack)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {isCustom && (
                  <button
                    type="button"
                    className="cursor-pointer pt-1 text-xs text-teal-300 underline underline-offset-2"
                    onClick={() => {
                      setManual(undefined)
                      setHovered(undefined)
                    }}
                  >
                    Reset to recommended split
                  </button>
                )}
              </div>
            </details>

            {pool.cards.length > 0 && (
              <div className="space-y-3 border-t border-teal-900/75 pt-3">
                {topChases.length > 0 && (
                  <div>
                    <h3 className="mb-2 text-xs font-medium text-neutral-300 uppercase tracking-wider">Top cards you’re likely to hit</h3>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {topChases.map(({ card, p }) => {
                        const tInfo = cardTier(card)
                        return (
                          <div key={card.internal_id} className="min-w-0 text-center">
                            <CardThumb card={card} onClick={() => setSelectedCardId(card.internal_id)} />
                            <div className="mt-1 flex items-center justify-center gap-0.5 text-[10px] tabular-nums">
                              <span className="text-teal-200">{pct(p)}</span>
                              {tInfo && <TierChip tier={tInfo} className="scale-90" />}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <input
                    type="search"
                    value={cardQuery}
                    onChange={(event) => setCardQuery(event.target.value)}
                    placeholder="Check odds for a card…"
                    className="w-full rounded-md border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-xs text-neutral-100 placeholder:text-neutral-500 focus:border-teal-400 focus:outline-none"
                  />
                  {cardQuery.trim().length > 0 && (
                    <ul className="mt-2 space-y-1 text-xs">
                      {searchMatches.length === 0 ? (
                        <li className="text-neutral-400">No missing cards match in this split.</li>
                      ) : (
                        searchMatches.map(({ card, p }) => (
                          <li key={card.internal_id} className="flex items-center justify-between gap-2 rounded bg-neutral-900/70 px-2 py-1">
                            <button
                              type="button"
                              onClick={() => setSelectedCardId(card.internal_id)}
                              className="cursor-pointer truncate text-left text-neutral-200 hover:underline"
                            >
                              {getCardNameByLang(card, i18n.language)} <span className="text-neutral-500">· {card.card_id}</span>
                            </button>
                            <span className="shrink-0 font-semibold text-teal-200 tabular-nums">{pct(p)}</span>
                          </li>
                        ))
                      )}
                    </ul>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="space-y-4 rounded-2xl border border-neutral-800 bg-neutral-950 p-4 sm:p-5">
            <h3 className="font-medium text-neutral-100">{packs.length <= 3 ? 'Split landscape' : 'How the split changes with budget'}</h3>
            {packs.length >= 2 && packs.length <= 3 && budget > 0 ? (
              <AllocationPlot
                packs={packs}
                points={result.points}
                budget={budget}
                preference={preference}
                best={best}
                active={active}
                onHover={(counts) => setHovered(counts ? { scenario, counts } : undefined)}
                onSelect={(counts) => {
                  setHovered(undefined)
                  setManual({ scenario, counts })
                }}
                label={label}
              />
            ) : packs.length > 3 ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  {profile.map(({ size, point }) => {
                    if (!point) {
                      return null
                    }
                    const caption = packs.flatMap((pack, index) => (point.counts[index] ? [`${point.counts[index]} ${label(pack)}`] : [])).join(', ')
                    return (
                      <button
                        key={size}
                        type="button"
                        title={caption}
                        aria-label={`${size} packs. ${caption}`}
                        aria-pressed={size === budget}
                        className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-neutral-800 aria-pressed:bg-neutral-800 aria-pressed:ring-1 aria-pressed:ring-teal-500/50"
                        onClick={() => update({ budget: String(size) })}
                      >
                        <span className="w-8 text-right font-medium text-neutral-200 tabular-nums">{size}</span>
                        <span className="flex h-5 flex-1 overflow-hidden rounded bg-neutral-800" aria-hidden="true">
                          {packs.map(
                            (pack, index) =>
                              point.counts[index] > 0 && (
                                <span
                                  key={pack.id}
                                  className="grid min-w-0 place-items-center overflow-hidden text-[10px] font-semibold text-black tabular-nums"
                                  style={{ width: `${(100 * point.counts[index]) / size}%`, backgroundColor: pack.color }}
                                >
                                  {point.counts[index] / size >= 0.09 ? point.counts[index] : null}
                                </span>
                              ),
                          )}
                        </span>
                      </button>
                    )
                  })}
                </div>
                {legendPacks.length > 0 && (
                  <ul className="flex flex-wrap gap-x-4 gap-y-2 border-t border-neutral-800 pt-3 text-xs text-neutral-300" aria-label="Packs in chart">
                    {legendPacks.map((pack) => (
                      <li key={pack.id} className="flex items-center gap-1.5">
                        <span className="size-2.5 shrink-0 rounded-sm" style={{ backgroundColor: pack.color }} aria-hidden="true" />
                        <span>
                          {pack.expansionId} · {label(pack)}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ) : (
              <p className="text-sm text-neutral-400">{budget ? 'Only one booster is in scope.' : 'Pick a pack budget above 0 to compare splits.'}</p>
            )}
          </div>
        </div>
      )}

      <details className="rounded-xl border border-neutral-800 px-4 py-3 text-sm text-neutral-400">
        <summary className="cursor-pointer font-medium text-neutral-300">How this works</summary>
        <p className="mt-2 max-w-3xl leading-relaxed">
          For each missing card, this multiplies its chance of missing every pack in the split to get its overall pull odds. Expected new cards add up those
          odds once per unique card, and tier value weights them the same way as Best packs. With 2–3 boosters it checks every split directly; with more
          boosters it searches strong mixes and always checks putting every pack into one booster. It plans the batch ahead of time, so re-check after opening
          packs if you pull something big early.
        </p>
      </details>
    </section>
  )
}
