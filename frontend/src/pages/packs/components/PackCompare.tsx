// Personal fork: two packs head to head (?vs=B1-Mewtwo,B1-Pikachu). Each pack card has a Compare toggle; a tray at the
// bottom holds the picks and opens a sheet with mirrored bars per rarity and a few summary rows. It counts every card
// you're missing, whatever tab or filters the page is on, so the comparison means the same thing wherever it's opened.
import { X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SetLogo } from '@/components/CardThumb'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { expansions, getExpansionById } from '@/lib/CardsDB'
import { cardChance, formatPacks } from '@/lib/packSim'
import { type BoosterValue, getBoosterValues, ownsCard } from '@/lib/packValue'
import { pullRate } from '@/lib/stats'
import { cn } from '@/lib/utils'
import { useMainWithAlt } from '@/services/profile/useProfileCollection'
import type { Collection, ExpansionId, Pack } from '@/types'
import { packFinish } from '../finish'
import { packOdds, rarityOptions, showRarity, tierMax } from '../types'

/** "B1-Mewtwo" → the expansion and its pack; the id is `${expansionId}-${packName}`, and expansion ids have no dash. */
export function parsePackId(id: string): { expansionId: ExpansionId; pack: Pack } | undefined {
  const dash = id.indexOf('-')
  const expansion = expansions.find((e) => e.id === id.slice(0, dash))
  const pack = expansion?.packs.find((p) => p.name === id.slice(dash + 1))
  return expansion && pack ? { expansionId: expansion.id, pack } : undefined
}

type Metric = 'new' | 'odds' | 'missing'
const metricLabels: Record<Metric, string> = { new: 'New per pack', odds: 'Chance of one', missing: 'Missing' }
const metricHelp: Record<Metric, string> = {
  new: "Cards you're missing one pack gives, on average",
  odds: "Chance one pack gives at least one card you're missing",
  missing: "Cards you're missing in the pack",
}

interface Side {
  booster: BoosterValue
  byRarity: Map<string, { new: number; odds: number; missing: number }>
  aPlus: number
  sPlus: number
  p50?: number
  p90?: number
  finishCards: number
  onlyHere: number // missing cards this pack gives and the other doesn't
}

const id = (b: BoosterValue) => `${b.expansionId}-${b.packName}`

// within 1% of each other is a tie: the odds behind two packs often differ only in rounding
const winnerOf = (a: number, b: number, lower = false) => (Math.abs(a - b) <= 0.01 * Math.max(Math.abs(a), Math.abs(b)) ? -1 : (lower ? a < b : a > b) ? 0 : 1)

function buildSides(ids: [string, string], collection: Collection | undefined): [Side, Side] | undefined {
  const every = { rarity: 'all' as const, maxTier: tierMax.all, onlyMissing: true, everyCard: true }
  const find = (list: BoosterValue[], packId: string) => list.find((b) => id(b) === packId)
  const all = getBoosterValues(collection, every)
  const top = getBoosterValues(collection, { ...every, maxTier: tierMax.top, everyCard: false })
  const hot = getBoosterValues(collection, { ...every, maxTier: tierMax.hot, everyCard: false })
  const boosters = ids.map((x) => find(all, x))
  if (!boosters[0] || !boosters[1]) {
    return undefined
  }
  const missingIds = boosters.map((b) => new Set((b?.cards ?? []).filter((c) => !ownsCard(collection, c)).map((c) => c.internal_id)))
  const sides = boosters.map((booster, i) => {
    const b = booster as BoosterValue
    const expansion = getExpansionById(b.expansionId)
    const pack = expansion.packs.find((p) => p.name === b.packName) as Pack
    const byRarity = new Map<string, { new: number; odds: number; missing: number }>()
    for (const r of rarityOptions.filter((x) => x !== 'all')) {
      const cards = b.cards.filter((c) => c.rarity === r)
      if (cards.length === 0) {
        continue
      }
      const missing = cards.filter((c) => !ownsCard(collection, c))
      byRarity.set(r, {
        new: missing.reduce((sum, c) => sum + cardChance(expansion, pack, c), 0),
        odds: missing.length ? pullRate(missing, expansion, pack, false) : 0,
        missing: missing.length,
      })
    }
    // logged out, every card counts as missing
    const finish = packFinish(b, collection ?? new Map(), 'all').finish
    const other = missingIds[1 - i]
    return {
      booster: b,
      byRarity,
      aPlus: find(top, ids[i])?.perPack ?? 0,
      sPlus: find(hot, ids[i])?.perPack ?? 0,
      p50: finish?.p50,
      p90: finish?.p90,
      finishCards: finish?.cards ?? 0,
      onlyHere: [...missingIds[i]].filter((x) => !other.has(x)).length,
    }
  })
  return sides as [Side, Side]
}

const formatMetric = (metric: Metric, x: number) => {
  if (metric === 'missing') {
    return String(x)
  }
  if (x <= 0) {
    return '–'
  }
  if (metric === 'odds') {
    return `${(100 * x).toFixed(x < 0.01 ? 2 : x < 0.1 ? 1 : 0)}%`
  }
  return x >= 0.1 ? x.toFixed(2) : `1 in ${Math.round(1 / x)}`
}

interface Props {
  ids: string[]
  onRemove: (id: string) => void
  onClear: () => void
}

export function PackCompare({ ids, onRemove, onClear }: Props) {
  const { t } = useTranslation(['common/packs', 'common/sets'])
  const { data: collection } = useMainWithAlt()
  const [open, setOpen] = useState(false)
  const [metric, setMetric] = useState<Metric>('new')
  const picks = ids.map((x) => ({ id: x, parsed: parsePackId(x) })).filter((x) => x.parsed)
  const ready = picks.length === 2
  // pull rates for two whole packs and three rankings: only while the sheet is open
  const pickKey = picks.map((p) => p.id).join(',')
  const sides = useMemo(() => {
    const [first, second] = pickKey.split(',')
    return open && second ? buildSides([first, second], collection) : undefined
  }, [open, pickKey, collection])

  if (picks.length === 0) {
    return null
  }
  const packName = (p: Pack) => t(p.name, { ns: 'common/packs' })

  return (
    <>
      <div className="fixed inset-x-0 bottom-19 z-30 px-3 lg:bottom-4">
        <div className="mx-auto flex max-w-xl items-center gap-2 rounded-xl border border-neutral-700 bg-neutral-900/95 p-2 shadow-xl backdrop-blur">
          <ul className="flex min-w-0 flex-1 flex-wrap gap-1.5">
            {picks.map(({ id: pickId, parsed }) => (
              <li
                key={pickId}
                className="flex min-w-0 items-center gap-1.5 rounded-md bg-neutral-800 py-1 pr-1 pl-2 text-xs"
                style={{ boxShadow: `inset 3px 0 0 ${parsed?.pack.color}` }}
              >
                <span className="truncate">
                  {parsed && packName(parsed.pack)} <span className="text-neutral-400">{parsed?.expansionId}</span>
                </span>
                <button
                  type="button"
                  onClick={() => onRemove(pickId)}
                  className="rounded p-0.5 text-neutral-400 hover:text-white"
                  aria-label="Remove from compare"
                >
                  <X className="size-3.5" />
                </button>
              </li>
            ))}
            {!ready && <li className="self-center px-1 text-neutral-400 text-xs">Pick one more pack</li>}
          </ul>
          {picks.length > 1 && (
            <button type="button" onClick={onClear} className="shrink-0 px-1 text-neutral-400 text-xs hover:text-white">
              Clear
            </button>
          )}
          <button
            type="button"
            disabled={!ready}
            onClick={() => setOpen(true)}
            className="shrink-0 rounded-md bg-neutral-100 px-3 py-1.5 font-semibold text-neutral-900 text-sm disabled:opacity-40"
          >
            Compare
          </button>
        </div>
      </div>

      <Sheet open={open && ready} onOpenChange={setOpen}>
        <SheetContent side="bottom" className="max-h-[88vh] overflow-y-auto border-neutral-800 p-4 sm:p-6">
          <SheetHeader className="mx-auto w-full max-w-3xl">
            <SheetTitle>Compare packs</SheetTitle>
            <SheetDescription>Every card you're missing, whatever the page's filters.</SheetDescription>
          </SheetHeader>
          {sides ? (
            <div className="mx-auto mt-4 w-full max-w-3xl">
              {/* the two packs, left and right, over their bars */}
              <div className="grid grid-cols-[1fr_auto_1fr] items-end gap-3">
                {sides.map((s, i) => (
                  <div
                    key={id(s.booster)}
                    className={cn('flex min-w-0 flex-col gap-1', i === 0 ? 'col-start-1 items-end text-right' : 'col-start-3 items-start')}
                  >
                    <SetLogo expansionId={s.booster.expansionId} className="h-7 max-w-[72px]" />
                    <p className="max-w-full truncate font-semibold" style={{ color: s.booster.color }}>
                      {t(s.booster.packName, { ns: 'common/packs' })}
                    </p>
                    <p className="text-neutral-400 text-xs tabular-nums">
                      {s.booster.owned} / {s.booster.cards.length} owned
                    </p>
                  </div>
                ))}
              </div>

              <ToggleGroup
                type="single"
                value={metric}
                onValueChange={(v) => v && setMetric(v as Metric)}
                className="mx-auto mt-4 w-fit gap-0.5 rounded-md border-1 border-neutral-700 p-0.5"
                aria-label="Bars show"
              >
                {(Object.keys(metricLabels) as Metric[]).map((m) => (
                  <ToggleGroupItem key={m} value={m} className="h-7 px-2 text-xs" title={metricHelp[m]}>
                    {metricLabels[m]}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <p className="mt-1 text-center text-neutral-400 text-xs">{metricHelp[metric]}, per rarity</p>

              <MirroredBars sides={sides} metric={metric} />

              <SummaryTable sides={sides} />
            </div>
          ) : (
            <p className="mt-4 text-center text-neutral-400 text-sm">Working out the odds…</p>
          )}
        </SheetContent>
      </Sheet>
    </>
  )
}

function MirroredBars({ sides, metric }: { sides: [Side, Side]; metric: Metric }) {
  const rarities = rarityOptions.filter((r) => r !== 'all' && sides.some((s) => s.byRarity.has(r)))
  const value = (s: Side, r: string) => s.byRarity.get(r)?.[metric] ?? 0
  const max = Math.max(...rarities.flatMap((r) => sides.map((s) => value(s, r))), 1e-9)
  return (
    <div className="mt-3 flex flex-col gap-1.5">
      {rarities.map((r) => {
        const [a, b] = sides.map((s) => value(s, r))
        // for Missing, fewer isn't better or worse; only the two odds metrics have a winner
        const winner = metric === 'missing' ? -1 : winnerOf(a, b)
        return (
          <div key={r} className="grid grid-cols-[1fr_3.5rem_1fr] items-center gap-2 text-xs tabular-nums">
            {sides.map((s, i) => {
              const x = value(s, r)
              const has = s.byRarity.has(r)
              return (
                <div key={id(s.booster)} className={cn('flex items-center gap-1.5', i === 0 ? 'col-start-1 flex-row-reverse' : 'col-start-3')}>
                  <span
                    className="h-4 rounded-sm transition-[width] duration-300"
                    style={{
                      width: `${(80 * x) / max}%`,
                      minWidth: x > 0 ? 2 : 0,
                      backgroundColor: s.booster.color,
                      opacity: winner === -1 || winner === i ? 1 : 0.4,
                    }}
                  />
                  <span className={cn('shrink-0', winner === i ? 'font-semibold text-neutral-100' : 'text-neutral-400')}>
                    {has ? formatMetric(metric, x) : 'none'}
                  </span>
                </div>
              )
            })}
            <span className="col-start-2 row-start-1 text-center text-neutral-300">{showRarity(r)}</span>
          </div>
        )
      })}
    </div>
  )
}

function SummaryTable({ sides }: { sides: [Side, Side] }) {
  const [a, b] = sides
  // higher is better unless `lower`; undefined (past the cap) counts as worst
  const rows: { label: string; values: [number | undefined, number | undefined]; format: (x: number | undefined) => string; lower?: boolean }[] = [
    { label: 'New cards per pack', values: [a.booster.expectedNew, b.booster.expectedNew], format: (x) => (x ? `≈${x.toFixed(2)}` : '–') },
    { label: "An A+ card you're missing", values: [a.aPlus, b.aPlus], format: (x) => (x ? packOdds(x) : '–') },
    { label: "An S+ card you're missing", values: [a.sPlus, b.sPlus], format: (x) => (x ? packOdds(x) : '–') },
    {
      label: 'Finish ◊–◊◊◊◊, 50% chance',
      values: [a.finishCards ? a.p50 : 0, b.finishCards ? b.p50 : 0],
      format: (x) => (x === 0 ? 'done' : `${formatPacks(x)} packs`),
      lower: true,
    },
    {
      label: 'Finish ◊–◊◊◊◊, 90% chance',
      values: [a.finishCards ? a.p90 : 0, b.finishCards ? b.p90 : 0],
      format: (x) => (x === 0 ? 'done' : `${formatPacks(x)} packs`),
      lower: true,
    },
    { label: 'Missing cards only this pack has', values: [a.onlyHere, b.onlyHere], format: (x) => String(x ?? 0) },
  ]
  const score = (x: number | undefined, lower?: boolean) => (x === undefined ? (lower ? Number.POSITIVE_INFINITY : 0) : x)
  return (
    <table className="mt-5 w-full text-sm">
      <tbody>
        {rows.map(({ label, values, format, lower }) => {
          const [x, y] = values.map((v) => score(v, lower))
          const winner = x === y ? -1 : winnerOf(x, y, lower)
          const cell = (i: 0 | 1) => (
            <td
              className={cn(
                'w-1/3 py-1.5 tabular-nums',
                i === 0 ? 'text-right' : 'text-left',
                winner === i ? 'font-semibold text-neutral-100' : 'text-neutral-400',
              )}
            >
              {format(values[i])}
            </td>
          )
          return (
            <tr key={label} className="border-neutral-800 border-t">
              {cell(0)}
              <th scope="row" className="w-1/3 px-2 py-1.5 text-center font-normal text-neutral-300 text-xs">
                {label}
              </th>
              {cell(1)}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
