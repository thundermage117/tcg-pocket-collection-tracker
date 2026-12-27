import { ArrowRight, Sparkles, Trophy } from 'lucide-react'
import { type KeyboardEvent, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { CardThumb, SetLogo } from '@/components/CardThumb'
import { DropdownFilter, TabsFilter } from '@/components/Filters'
import { Skeleton } from '@/components/Skeleton'
import { TierChip } from '@/components/TierChip'
import { Switch } from '@/components/ui/switch'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { latestExpansion } from '@/lib/altSupport'
import { getCardByInternalId } from '@/lib/CardsDB'
import { getJointPacks, repeatedHit } from '@/lib/jointPacks'
import { pullRateForSpecificCard } from '@/lib/stats'
import { cn, getCardNameByLang } from '@/lib/utils'
import { useSelectedCard } from '@/services/collection/useCollection'
import { useProfileAccount } from '@/services/profile/useProfile'
import { useProfileCollection } from '@/services/profile/useProfileCollection'
import type { Collection, RaritySettingsRow } from '@/types'
import { cardTier, kindOptions, rarityOptions, raritySlug, showKind, showRarity, tierMax, tierOptions } from './types'

const empty: Collection = new Map()
const noSettings: RaritySettingsRow[] = []
const presets = [1, 10, 20, 30]
const goalOptions = ['value', 'expectedNew'] as const
type Goal = (typeof goalOptions)[number]
const tierLabels = { all: 'All', top: 'A+', hot: 'S+' }

const fmt = (n: number) => n.toFixed(2)
const delta = (n: number) => `${n >= 0 ? '+' : '−'}${fmt(Math.abs(n))}`
const pct = (p: number) => (p >= 0.995 ? '>99%' : p < 0.01 && p > 0 ? '<1%' : `${Math.round(p * 100)}%`)

function integer(raw: string | undefined, fallback: number, max: number) {
  const n = raw === undefined ? fallback : Number(raw)
  return Number.isFinite(n) ? Math.min(max, Math.max(0, Math.floor(n))) : fallback
}

function heat(t: number) {
  return `rgb(${Math.round(25 + 161 * t)} ${Math.round(35 + 185 * t)} ${Math.round(40 + 143 * t)})`
}

export function JointPackMatrix() {
  const { setSelectedCardId } = useSelectedCard()
  const { t, i18n } = useTranslation(['common/packs', 'common/sets'])
  const packLabel = (name: string | undefined) => (name ? t(name, { ns: 'common/packs' }) : '')
  const setLabel = (name: string | undefined) => (name ? t(name, { ns: 'common/sets' }) : '')

  const main = useProfileCollection('main')
  const alt = useProfileCollection('alt')
  const { data: account } = useProfileAccount('main')
  const { get, update } = useUrlFilters('joint-view', ['jointRarity', 'jointTier', 'jointGoal'])

  const mainCount = integer(get('mainPacks'), 10, 100)
  const altCount = integer(get('altPacks'), 10, 100)
  const allowTrades = get('jointTrades') !== '0'
  const honorUnlock = get('unlock') !== 'all'
  const goal: Goal = get('jointGoal') === 'expectedNew' ? 'expectedNew' : 'value'
  const rarity = rarityOptions.find((option) => raritySlug[option] === get('jointRarity')) ?? 'all'
  const tier = tierOptions.find((option) => option === get('jointTier')) ?? 'all'
  const kind = rarity === '☆☆' ? kindOptions.find((option) => option === get('jointKind')) : undefined
  const series = get('jointSeries') ?? 'All'
  const settings = account?.trade_rarity_settings ?? noSettings

  const model = useMemo(
    () =>
      getJointPacks(main.data ?? empty, alt.data ?? empty, settings, {
        mainPacks: mainCount,
        altPacks: altCount,
        allowTrades,
        rarity,
        maxTier: tierMax[tier],
        kind: kind === 'all' ? undefined : kind,
        honorUnlock: false,
      }),
    [main.data, alt.data, settings, mainCount, altCount, allowTrades, rarity, tier, kind],
  )

  const { packs, cells, targets } = model
  const seriesOptions = useMemo(() => ['All', ...new Set(packs.map((p) => p.expansion.id[0]))], [packs])
  const visible = (id: string) => series === 'All' || id.startsWith(series)
  const rows = packs.filter((p) => visible(p.expansion.id))
  const unlockColIds = new Set(rows.filter((p) => p.unlockChance > 0).map((p) => p.id))
  const prioritizeUnlock = honorUnlock && model.altUnlockLeft > 0 && unlockColIds.size > 0
  const eligibleCols = prioritizeUnlock ? rows.filter((p) => unlockColIds.has(p.id)) : rows

  const allowedRows = new Set(rows.map((p) => p.id))
  const allowedCols = new Set(eligibleCols.map((p) => p.id))
  const allSeriesCells = cells.filter((c) => allowedRows.has(c.row) && allowedRows.has(c.column))
  const candidateCells = allSeriesCells.filter((c) => allowedCols.has(c.column))
  const lookup = new Map(allSeriesCells.map((c) => [`${c.row}|${c.column}`, c]))
  const tie: Goal = goal === 'value' ? 'expectedNew' : 'value'

  const rankCells = (list: typeof candidateCells) =>
    list.toSorted((a, b) => {
      if (Math.abs(b[goal] - a[goal]) > 1e-12) {
        return b[goal] - a[goal]
      }
      if (Math.abs(b[tie] - a[tie]) > 1e-12) {
        return b[tie] - a[tie]
      }
      return Number(b.column === model.independentAltId) - Number(a.column === model.independentAltId)
    })

  const topPairs = useMemo(() => rankCells(candidateCells).slice(0, 8), [candidateCells, goal, tie, model.independentAltId])
  const best = topPairs[0]
  const selected = lookup.get(get('pair') ?? '') ?? best
  const packById = useMemo(() => new Map(packs.map((p) => [p.id, p])), [packs])
  const chosenMain = selected ? packById.get(selected.row) : undefined
  const chosenAlt = selected ? packById.get(selected.column) : undefined
  const samePackCell = selected ? lookup.get(`${selected.row}|${selected.row}`) : undefined
  const gainVsSame = selected && samePackCell && selected.row !== selected.column ? selected[goal] - samePackCell[goal] : undefined

  const mainTargets = useMemo(() => {
    if (!chosenMain) {
      return []
    }
    return [...chosenMain.fromMain.entries()]
      .map(([id, chance]) => {
        const card = getCardByInternalId(id)
        const target = targets.get(id)
        const score = goal === 'value' ? chance * (target?.weight ?? 0) : chance
        return { card, chance, score }
      })
      .filter((entry): entry is { card: NonNullable<typeof entry.card>; chance: number; score: number } => Boolean(entry.card && entry.chance > 0))
      .sort((a, b) => b.score - a.score || b.chance - a.chance)
      .slice(0, 4)
  }, [chosenMain, targets, goal])

  const altTargets = useMemo(() => {
    if (!chosenMain || !chosenAlt) {
      return []
    }
    if (prioritizeUnlock && chosenAlt.unlockTargets.length > 0) {
      return chosenAlt.unlockTargets
        .map((card) => {
          const onePack = pullRateForSpecificCard(chosenAlt.expansion, chosenAlt.pack.name, card) / 100
          return { card, chance: repeatedHit(onePack, altCount) }
        })
        .filter((entry) => entry.chance > 0)
        .sort((a, b) => b.chance - a.chance)
        .slice(0, 4)
    }
    return [...chosenAlt.fromAlt.entries()]
      .map(([id, a]) => {
        const m = chosenMain.fromMain.get(id) ?? 0
        const chance = (1 - m) * a
        const card = getCardByInternalId(id)
        const target = targets.get(id)
        const score = goal === 'value' ? chance * (target?.weight ?? 0) : chance
        return { card, chance, score }
      })
      .filter((entry): entry is { card: NonNullable<typeof entry.card>; chance: number; score: number } => Boolean(entry.card && entry.chance > 0))
      .sort((a, b) => b.score - a.score || b.chance - a.chance)
      .slice(0, 4)
  }, [chosenMain, chosenAlt, targets, goal, prioritizeUnlock, altCount])

  const matrixLow = allSeriesCells.reduce((x, c) => Math.min(x, c[goal]), Infinity)
  const matrixHigh = allSeriesCells.reduce((x, c) => Math.max(x, c[goal]), -Infinity)

  const matrixRows = useMemo(() => {
    const score = new Map<string, number>()
    for (const c of allSeriesCells) {
      score.set(c.row, Math.max(score.get(c.row) ?? -Infinity, c[goal]))
    }
    return rows.toSorted((a, b) => (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0))
  }, [rows, allSeriesCells, goal])

  const matrixCols = useMemo(() => {
    const score = new Map<string, number>()
    for (const c of allSeriesCells) {
      score.set(c.column, Math.max(score.get(c.column) ?? -Infinity, c[goal]))
    }
    return rows.toSorted(
      (a, b) => (prioritizeUnlock ? Number(unlockColIds.has(b.id)) - Number(unlockColIds.has(a.id)) : 0) || (score.get(b.id) ?? 0) - (score.get(a.id) ?? 0),
    )
  }, [rows, allSeriesCells, goal, prioritizeUnlock, unlockColIds])

  const selectPair = (row: string, column: string) => update({ pair: `${row}|${column}` })
  const navigate = (event: KeyboardEvent<HTMLButtonElement>, row: number, column: number) => {
    const movement: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1] }
    const next = movement[event.key]
    if (!next) {
      return
    }
    event.preventDefault()
    const r = Math.max(0, Math.min(matrixRows.length - 1, row + next[0]))
    const c = Math.max(0, Math.min(matrixCols.length - 1, column + next[1]))
    selectPair(matrixRows[r].id, matrixCols[c].id)
    document.getElementById(`joint-cell-${r}-${c}`)?.focus()
  }

  const waitingParts = [
    model.existingGifts > 0 ? `${model.existingGifts} gift${model.existingGifts === 1 ? '' : 's'}` : '',
    model.existingTrades > 0 ? `${model.existingTrades} trade${model.existingTrades === 1 ? '' : 's'}` : '',
  ].filter(Boolean)

  if (main.isLoading || alt.isLoading) {
    return <Skeleton className="mt-5 h-96 rounded-2xl" />
  }

  return (
    <section className="mt-2 space-y-4 pb-12">
      <p className="text-sm text-neutral-400">Pick the best pack pair for Main and Alt to open together without chasing the same cards.</p>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 [&_label]:gap-2 [&_label]:text-sm">
        <TabsFilter
          options={goalOptions}
          value={goal}
          show={(key) => (key === 'value' ? 'Chase value' : 'Complete')}
          onChange={(next) => update({ jointGoal: next, pair: undefined })}
        />

        <div className="flex items-center gap-1 rounded-md border border-neutral-700 bg-neutral-800 p-1">
          {presets.map((count) => {
            const active = mainCount === count && altCount === count
            return (
              <button
                key={count}
                type="button"
                aria-pressed={active}
                onClick={() => update({ mainPacks: String(count), altPacks: String(count) })}
                className={cn(
                  'cursor-pointer rounded px-2 py-1 text-xs font-medium tabular-nums transition-colors',
                  active ? 'bg-neutral-950 text-teal-200' : 'text-neutral-300 hover:text-white',
                )}
              >
                {count}
              </button>
            )
          })}
          <span className="px-1 text-[11px] text-neutral-400">each</span>
        </div>

        <label className="flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 px-2 py-1 text-xs text-neutral-400">
          <span>Main</span>
          <input
            type="number"
            min={0}
            max={100}
            value={mainCount}
            onChange={(e) => update({ mainPacks: e.target.value || '0' })}
            className="w-12 bg-transparent text-right text-sm text-neutral-100 tabular-nums focus:outline-none"
          />
        </label>

        <label className="flex items-center gap-1.5 rounded-md border border-neutral-700 bg-neutral-800 px-2 py-1 text-xs text-neutral-400">
          <span>Alt</span>
          <input
            type="number"
            min={0}
            max={100}
            value={altCount}
            onChange={(e) => update({ altPacks: e.target.value || '0' })}
            className="w-12 bg-transparent text-right text-sm text-neutral-100 tabular-nums focus:outline-none"
          />
        </label>
      </div>

      <div className="flex flex-wrap items-center gap-2 sm:gap-3 [&_label]:gap-2 [&_label]:text-sm">
        <div className="min-w-0 overflow-x-auto [scrollbar-width:none] [&_button]:px-2">
          <TabsFilter
            options={rarityOptions}
            value={rarity}
            show={showRarity}
            onChange={(r) => update({ jointRarity: r === 'all' ? undefined : raritySlug[r], pair: undefined })}
            className="flex w-max flex-nowrap"
          />
        </div>
        <DropdownFilter
          label="Series"
          value={series}
          options={seriesOptions}
          onChange={(s) => update({ jointSeries: s === 'All' ? undefined : s, pair: undefined })}
        />
        <DropdownFilter
          label="Tier"
          value={tier}
          options={tierOptions}
          show={(k) => tierLabels[k]}
          onChange={(k) => update({ jointTier: k === 'all' ? undefined : k, pair: undefined })}
        />
        {rarity === '☆☆' && (
          <DropdownFilter
            label="Style"
            value={kind ?? 'all'}
            options={kindOptions}
            show={showKind}
            onChange={(k) => update({ jointKind: k === 'all' ? undefined : k, pair: undefined })}
          />
        )}
        <label htmlFor="joint-trades" className="flex cursor-pointer items-center gap-2 text-sm text-neutral-200">
          <Switch id="joint-trades" checked={allowTrades} onCheckedChange={(on) => update({ jointTrades: on ? undefined : '0', pair: undefined })} />
          <span>Include ☆+ trades</span>
        </label>
        {model.altUnlockLeft > 0 ? (
          <label htmlFor="joint-unlock" className="flex cursor-pointer items-center gap-2 text-sm text-neutral-200">
            <Switch id="joint-unlock" checked={honorUnlock} onCheckedChange={(on) => update({ unlock: on ? undefined : 'all', pair: undefined })} />
            <span>Alt unlock first</span>
          </label>
        ) : (
          <span className="text-xs text-neutral-400">Alt Wonder Pick unlock complete</span>
        )}
      </div>

      {!main.data && <p className="text-sm text-neutral-400">Preview with empty collections. Log in to use your own Main and Alt cards.</p>}

      {best && selected && chosenMain && chosenAlt && (
        <div className="overflow-hidden rounded-2xl border border-teal-800/50 bg-[#101c1e]">
          <div className="space-y-4 p-4 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold tracking-wider uppercase">
                {selected === best ? (
                  <>
                    <Trophy className="size-4 text-amber-300" />
                    <span className="text-amber-300">Recommended pair</span>
                  </>
                ) : (
                  <span className="text-teal-200">Selected pair</span>
                )}
              </div>
              {selected !== best && (
                <button type="button" className="cursor-pointer text-xs text-teal-200 underline underline-offset-2" onClick={() => update({ pair: undefined })}>
                  Reset to best
                </button>
              )}
            </div>

            <div className="grid gap-3 sm:grid-cols-[1fr_auto_1fr] sm:items-stretch">
              {(
                [
                  ['Main opens', mainCount, chosenMain],
                  ['Alt opens', altCount, chosenAlt],
                ] as const
              ).map(([heading, count, pack], index) => (
                <div
                  key={heading}
                  className={cn(
                    'flex items-center gap-3 rounded-xl border border-white/10 p-3 sm:p-4',
                    index === 1 ? 'sm:col-start-3 sm:row-start-1' : undefined,
                  )}
                  style={{ background: `linear-gradient(120deg, ${pack.pack.color}2e, rgba(0,0,0,0.25) 75%)` }}
                >
                  <SetLogo expansionId={pack.expansion.id} className="h-10 w-16 shrink-0 object-contain" />
                  <div className="min-w-0">
                    <p className="text-xs text-neutral-300">
                      {heading} · {count} pack{count === 1 ? '' : 's'}
                    </p>
                    <p className="truncate text-lg font-semibold text-white">{packLabel(pack.pack.name)}</p>
                    <p className="truncate text-xs text-neutral-300">
                      {setLabel(pack.expansion.name)} · {pack.expansion.id}
                    </p>
                  </div>
                </div>
              ))}
              <div className="hidden items-center justify-center sm:col-start-2 sm:row-start-1 sm:flex">
                <ArrowRight className="size-5 text-teal-400" />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 border-t border-teal-400/15 pt-4">
              <div>
                <p className="text-xl font-semibold text-teal-50 tabular-nums sm:text-2xl">{fmt(selected.expectedNew)}</p>
                <p className="text-xs text-neutral-300">New cards</p>
                <p className="mt-0.5 text-[11px] text-neutral-400 tabular-nums">
                  Main {fmt(selected.direct)} · Alt +{fmt(selected.altAdds)}
                </p>
              </div>
              <div>
                <p className="text-xl font-semibold text-teal-50 tabular-nums sm:text-2xl">{fmt(selected.value)}</p>
                <p className="text-xs text-neutral-300">Tier value</p>
                <p className="mt-0.5 text-[11px] text-neutral-400 tabular-nums">
                  Main {fmt(selected.directValue)} · Alt +{fmt(selected.altValue)}
                </p>
              </div>
              <div>
                {gainVsSame !== undefined ? (
                  <>
                    <p className={cn('text-xl font-semibold tabular-nums sm:text-2xl', gainVsSame >= 0 ? 'text-emerald-300' : 'text-amber-200')}>
                      {delta(gainVsSame)}
                    </p>
                    <p className="text-xs text-neutral-300">vs same pack</p>
                    <p className="mt-0.5 truncate text-[11px] text-neutral-400">
                      vs both {packLabel(chosenMain.pack.name)} · {fmt(selected.overlap)} overlap
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-xl font-semibold text-teal-50 tabular-nums sm:text-2xl">{fmt(selected.overlap)}</p>
                    <p className="text-xs text-neutral-300">Overlap</p>
                    <p className="mt-0.5 text-[11px] text-neutral-400">Same booster on both</p>
                  </>
                )}
              </div>
            </div>

            {prioritizeUnlock && chosenAlt.unlockChance > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-violet-500/30 bg-violet-500/10 px-3 py-2 text-xs text-violet-100">
                <span className="flex items-center gap-2">
                  <Sparkles className="size-4 shrink-0 text-violet-300" />
                  Alt focuses on {setLabel(latestExpansion.name)} Wonder Pick unlock ({pct(chosenAlt.unlockChance)} chance in {altCount} pack
                  {altCount === 1 ? '' : 's'})
                </span>
                <button
                  type="button"
                  className="cursor-pointer font-medium text-violet-200 underline underline-offset-2 hover:text-white"
                  onClick={() => update({ unlock: 'all', pair: undefined })}
                >
                  Compare without unlock lock
                </button>
              </div>
            )}

            {waitingParts.length > 0 && (
              <p className="text-xs text-neutral-300">
                Cards Alt already owns ({waitingParts.join(', ')}) are excluded — manage them on{' '}
                <Link to="/alt" className="text-teal-300 underline underline-offset-2 hover:text-teal-200">
                  Alt account
                </Link>
                .
              </p>
            )}

            {(mainTargets.length > 0 || altTargets.length > 0) && (
              <div className="grid gap-4 border-t border-teal-400/15 pt-4 md:grid-cols-2">
                <div>
                  <h3 className="mb-2 text-xs font-medium text-neutral-300 uppercase tracking-wider">Main is chasing</h3>
                  {mainTargets.length > 0 ? (
                    <div className="grid grid-cols-4 gap-2">
                      {mainTargets.map(({ card, chance }) => {
                        const tInfo = cardTier(card)
                        return (
                          <div key={card.internal_id} className="min-w-0 text-center">
                            <CardThumb card={card} onClick={() => setSelectedCardId(card.internal_id)} />
                            <div className="mt-1 flex items-center justify-center gap-1 text-[11px] tabular-nums">
                              <span className="text-teal-200">{pct(chance)}</span>
                              {tInfo && <TierChip tier={tInfo} className="scale-90" />}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-neutral-400">No missing targets in this pack.</p>
                  )}
                </div>

                <div>
                  <h3 className="mb-2 text-xs font-medium text-neutral-300 uppercase tracking-wider">
                    {prioritizeUnlock && chosenAlt.unlockTargets.length > 0 ? 'Alt unlock targets' : 'Alt adds'}
                  </h3>
                  {altTargets.length > 0 ? (
                    <div className="grid grid-cols-4 gap-2">
                      {altTargets.map(({ card, chance }) => {
                        const tInfo = cardTier(card)
                        return (
                          <div key={card.internal_id} className="min-w-0 text-center">
                            <CardThumb card={card} onClick={() => setSelectedCardId(card.internal_id)} />
                            <div className="mt-1 flex items-center justify-center gap-1 text-[11px] tabular-nums">
                              <span className="text-teal-200">{pct(chance)}</span>
                              {tInfo && <TierChip tier={tInfo} className="scale-90" />}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  ) : (
                    <p className="text-xs text-neutral-400">
                      {allowTrades ? 'Alt adds no missing cards from this pack.' : 'Turn on ☆+ trades to let Alt chase rarer cards.'}
                    </p>
                  )}
                </div>
              </div>
            )}

            <p className="text-xs text-neutral-400">
              Free shares added: {fmt(selected.shares)} · ☆+ trades added: {fmt(selected.trades)}
              {mainTargets[0] && ` · Top chase: ${getCardNameByLang(mainTargets[0].card, i18n.language)}`}
            </p>
          </div>
        </div>
      )}

      {topPairs.length > 0 && (
        <section className="space-y-2">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-sm font-semibold text-neutral-200">Top pairings</h2>
            <span className="text-xs text-neutral-400">Sorted by {goal === 'value' ? 'tier value' : 'new cards'}</span>
          </div>
          <ol className="grid gap-2 md:grid-cols-2">
            {topPairs.map((pair, idx) => {
              const rowPack = packById.get(pair.row)
              const colPack = packById.get(pair.column)
              if (!rowPack || !colPack) {
                return null
              }
              const active = pair === selected
              return (
                <li key={`${pair.row}|${pair.column}`}>
                  <button
                    type="button"
                    aria-pressed={active}
                    onClick={() => selectPair(pair.row, pair.column)}
                    className={cn(
                      'flex w-full cursor-pointer items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                      active ? 'border-teal-400 bg-teal-950/35' : 'border-neutral-800 bg-neutral-900/60 hover:border-neutral-600',
                    )}
                  >
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-neutral-800 text-xs font-semibold text-neutral-300 tabular-nums">
                      {idx + 1}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-neutral-100">
                        <SetLogo expansionId={rowPack.expansion.id} className="h-4 w-7 shrink-0 object-contain" />
                        <span className="truncate">{packLabel(rowPack.pack.name)}</span>
                        <span className="text-neutral-500">+</span>
                        <SetLogo expansionId={colPack.expansion.id} className="h-4 w-7 shrink-0 object-contain" />
                        <span className="truncate">{packLabel(colPack.pack.name)}</span>
                      </div>
                      <p className="mt-0.5 text-xs text-neutral-400 tabular-nums">
                        {fmt(pair.expectedNew)} new · Alt +{fmt(pair.altAdds)} · {fmt(pair.overlap)} overlap
                      </p>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <p className="text-sm font-semibold text-teal-200">{fmt(pair[goal])}</p>
                      <p className="text-[10px] text-neutral-400">{goal === 'value' ? 'value' : 'new'}</p>
                    </div>
                  </button>
                </li>
              )
            })}
          </ol>
        </section>
      )}

      {matrixRows.length > 0 && matrixCols.length > 0 && (
        <details className="rounded-xl border border-neutral-800 bg-neutral-900/40 p-3 sm:p-4">
          <summary className="cursor-pointer font-medium text-neutral-200">Compare all pack pairs</summary>
          <div className="mt-3 flex items-center justify-between gap-3 text-xs text-neutral-400">
            <span>Colored by {goal === 'value' ? 'tier value' : 'expected new cards'}. Click any cell to inspect.</span>
            <div className="hidden min-w-32 items-center gap-2 sm:flex">
              <span className="tabular-nums">{fmt(matrixLow)}</span>
              <div className="h-2 flex-1 rounded" style={{ background: `linear-gradient(90deg, ${heat(0)}, ${heat(1)})` }} />
              <span className="tabular-nums">{fmt(matrixHigh)}</span>
            </div>
          </div>
          <div className="mt-3 max-h-[min(60vh,520px)] overflow-auto rounded-lg border border-neutral-800">
            <table className="w-max border-separate border-spacing-0 text-xs">
              <thead className="sticky top-0 z-20">
                <tr>
                  <th scope="col" className="sticky left-0 z-30 min-w-[115px] bg-neutral-950 px-2 text-left text-teal-200">
                    Main ↓ · Alt →
                  </th>
                  {matrixCols.map((p) => (
                    <th
                      key={p.id}
                      scope="col"
                      title={`${p.expansion.id} · ${packLabel(p.pack.name)}`}
                      className={cn(
                        'h-20 w-[62px] min-w-[62px] border-b-2 px-1 text-center',
                        selected?.column === p.id ? 'bg-teal-950 text-teal-100' : 'bg-neutral-950 text-neutral-300',
                      )}
                      style={{ borderColor: p.pack.color }}
                    >
                      <SetLogo expansionId={p.expansion.id} className="mx-auto h-5 max-w-12 object-contain" />
                      <span className="mt-1 line-clamp-2 text-[10px] leading-tight">{packLabel(p.pack.name)}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {matrixRows.map((r, ri) => (
                  <tr key={r.id}>
                    <th
                      scope="row"
                      title={`${r.expansion.id} · ${packLabel(r.pack.name)}`}
                      className={cn(
                        'sticky left-0 z-10 border-l-2 px-2 text-left font-medium',
                        selected?.row === r.id ? 'bg-teal-950 text-teal-100' : 'bg-neutral-950 text-neutral-300',
                      )}
                      style={{ borderColor: r.pack.color }}
                    >
                      <span className="block w-[100px] truncate">{packLabel(r.pack.name)}</span>
                      <span className="text-[10px] text-neutral-400">{r.expansion.id}</span>
                    </th>
                    {matrixCols.map((c, ci) => {
                      const entry = lookup.get(`${r.id}|${c.id}`)
                      if (!entry) {
                        return <td key={c.id} />
                      }
                      const intensity = matrixHigh > matrixLow ? (entry[goal] - matrixLow) / (matrixHigh - matrixLow) : 0.35
                      const active = entry === selected
                      return (
                        <td key={c.id} className="border border-neutral-900 p-0">
                          <button
                            type="button"
                            id={`joint-cell-${ri}-${ci}`}
                            aria-label={`${packLabel(r.pack.name)} with ${packLabel(c.pack.name)}, ${fmt(entry[goal])}`}
                            aria-pressed={active}
                            tabIndex={active ? 0 : -1}
                            onClick={() => selectPair(r.id, c.id)}
                            onKeyDown={(e) => navigate(e, ri, ci)}
                            className={cn(
                              'relative h-10 w-full cursor-pointer font-mono text-[11px] tabular-nums hover:ring-2 hover:ring-inset hover:ring-white focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white',
                              active && 'ring-2 ring-inset ring-teal-100',
                            )}
                            style={{ backgroundColor: heat(intensity), color: intensity > 0.58 ? '#061614' : '#f0fffa' }}
                          >
                            {fmt(entry[goal])}
                          </button>
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}

      <details className="rounded-xl border border-neutral-800 px-4 py-3 text-sm text-neutral-400">
        <summary className="cursor-pointer font-medium text-neutral-300">How this works</summary>
        <div className="mt-2 max-w-3xl space-y-2 leading-relaxed">
          <p>
            This scores every pair of packs across cards neither Main nor Alt owns yet. Cards Alt already owns and can hand over are excluded — check them on{' '}
            <Link to="/alt" className="text-teal-300 underline underline-offset-2">
              Alt account
            </Link>
            .
          </p>
          <p>
            When both accounts can pull the same missing card, the pair only counts it once: Main gets direct credit, and Alt adds the chance that Main misses
            while Alt hits. Non-tradable cards (☆☆☆ and Crown Rare) only count for Main. Turn off “Include ☆+ trades” to count only free ◊–◊◊◊◊ Shares from Alt.
          </p>
          <p>
            With “Alt unlock first” on, the recommendation only considers latest-expansion packs for Alt while it still needs cards Main cannot gift for its
            24-hour Wonder Pick unlock.
          </p>
        </div>
      </details>
    </section>
  )
}
