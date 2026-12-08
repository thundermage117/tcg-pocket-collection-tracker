// Personal fork: "how many packs until it's finished" — the Complete tab's answer to how long, under the best pick's banner.
// A sentence for the best pack and one for its whole expansion (switching packs as you go), with the chart folded behind
// them: each pack's chance of owning every missing card of the rarity (◊–◊◊◊◊ under All) after n packs, best pick in
// colour, the rest grey.
import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, type TooltipContentProps, XAxis, YAxis } from 'recharts'
import type { NameType, ValueType } from 'recharts/types/component/DefaultTooltipContent'
import { ChartContainer, ChartTooltip } from '@/components/ui/chart'
import { getExpansionById } from '@/lib/CardsDB'
import { daysFor, doneAfter, FINISH_CAP, finishPackMix, formatPacks, scopeLabel } from '@/lib/packSim'
import type { PackRarity } from '@/lib/packValue'
import { cn } from '@/lib/utils'
import { useMainWithAlt } from '@/services/profile/useProfileCollection'
import { expansionFinishFor } from '../finish'
import type { PackRow } from '../types'
import { chartConfig, dayWord, niceCeil, pct } from './chartParts'

const STEPS = 120
const TOOLTIP_ROWS = 5
const MAX_LINES = 12 // grey context lines past this add noise, not information

type Row = { n: number } & Record<string, number>

export function PackFinishChart({ packs, rarity }: { packs: PackRow[]; rarity: PackRarity }) {
  const { t } = useTranslation(['common/packs', 'common/sets'])
  const { data: collection } = useMainWithAlt()
  const [chartOpen, setChartOpen] = useState(false)
  const scope = scopeLabel(rarity)
  const live = packs.filter((p) => p.finish && p.finish.cards > 0 && p.finishOdds).slice(0, MAX_LINES)
  const best = live[0]

  // the best pick's whole expansion: only worth a line when it has other packs with cards of the scope left
  const whole = useMemo(() => {
    if (!best || !collection) {
      return undefined
    }
    const expansion = getExpansionById(best.expansionId)
    const curve = expansionFinishFor(best.expansionId, collection, rarity)
    const mix = finishPackMix(expansion, curve)
    return mix.length > 1 && curve.cards > (best.finish?.cards ?? 0) ? { curve, mix } : undefined
  }, [best, collection, rarity])

  const chart = useMemo(() => {
    if (!chartOpen || !best?.finish || !best.finishOdds) {
      return undefined
    }
    const maxN = Math.min(FINISH_CAP, niceCeil(Math.max(10, 1.2 * (best.finish.p90 ?? FINISH_CAP))))
    const ns = [...new Set(Array.from({ length: STEPS + 1 }, (_, i) => Math.round((i * maxN) / STEPS)))]
    const rows: Row[] = ns.map((n) => {
      const row = { n } as Row
      for (const pack of live) {
        row[pack.id] = doneAfter(pack.finishOdds ?? [], n)
      }
      return row
    })
    return { maxN, rows }
  }, [chartOpen, best, live])

  if (!best?.finish) {
    return null
  }
  const { p50, p90, unreachable } = best.finish
  const name = (pack: PackRow) => t(pack.packName, { ns: 'common/packs' })
  const setName = t(best.expansionName, { ns: 'common/sets' })
  const rest = live.slice(1)
  // a pull nearly every pack finishes: nothing to chart
  const chartable = (p90 ?? FINISH_CAP) > 2

  const tooltip = ({ active, label }: TooltipContentProps<ValueType, NameType>) => {
    const n = Number(label)
    if (!active || Number.isNaN(n)) {
      return null
    }
    return (
      <div className="w-60 rounded-lg border border-neutral-700 bg-neutral-900 p-2 text-xs shadow-xl">
        <div className="font-medium text-neutral-100">After {n.toLocaleString()} packs</div>
        <div className="mb-1.5 text-neutral-400">
          ≈ {daysFor(n).toLocaleString()} {dayWord(daysFor(n))} of free packs · chance it's all yours
        </div>
        <ul className="flex flex-col gap-0.5">
          {live.slice(0, TOOLTIP_ROWS).map((pack) => (
            <li key={pack.id} className="flex items-center gap-2">
              <span aria-hidden className="w-3 shrink-0 border-t-2" style={{ borderColor: pack === best ? 'var(--color-best)' : 'var(--color-rest)' }} />
              <span className="min-w-0 flex-1 truncate text-neutral-300">
                {name(pack)} <span className="text-neutral-400">{pack.expansionId}</span>
              </span>
              <span className="font-medium text-neutral-100 tabular-nums">{pct(doneAfter(pack.finishOdds ?? [], n))}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  const packsText = (n: number | undefined) =>
    n === undefined ? (
      <>more than {FINISH_CAP.toLocaleString()}</>
    ) : (
      <>
        <span className="font-semibold tabular-nums">{formatPacks(n)}</span> packs (≈ {daysFor(n).toLocaleString()} {dayWord(daysFor(n))})
      </>
    )

  return (
    <div className="mt-4 border-white/10 border-t pt-3">
      <p className="text-sm text-neutral-300">
        <span className="text-neutral-400">
          To finish the {best.finish.cards} {scope} you're missing in {name(best)}:
        </span>{' '}
        a 50% chance within {packsText(p50)}, 90% within {packsText(p90)}.
        {unreachable > 0 && <span className="text-neutral-400"> {unreachable} more don't come from packs.</span>}
      </p>
      {whole && (
        <p className="mt-1 text-sm text-neutral-300">
          <span className="text-neutral-400">
            All {whole.curve.cards} missing {scope} of {setName}, switching packs as you go:
          </span>{' '}
          50% within {packsText(whole.curve.p50)}, 90% within {packsText(whole.curve.p90)}
          <span className="text-neutral-400">
            {' '}
            (opening {whole.mix.map((m) => `${t(m.name, { ns: 'common/packs' })} ${Math.round(100 * m.share)}%`).join(', ')} of the time)
          </span>
          .
        </p>
      )}
      {chartable && (
        <button
          type="button"
          aria-expanded={chartOpen}
          onClick={() => setChartOpen((x) => !x)}
          className="mt-2 flex cursor-pointer items-center gap-1 text-neutral-400 text-sm hover:text-white"
        >
          {chartOpen ? 'Hide chart' : 'Show chart'}
          <ChevronDown className={cn('size-4 transition-transform', chartOpen && 'rotate-180')} />
        </button>
      )}
      {chartable && chart && (
        <>
          <div className="mt-2 mb-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-400">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="w-4 border-t-2" style={{ borderColor: chartConfig.best.theme.dark }} />
              Best pick: {name(best)}
            </span>
            {rest.length > 0 && (
              <span className="flex items-center gap-1.5">
                <span aria-hidden className="w-4 border-t opacity-70" style={{ borderColor: chartConfig.rest.theme.dark }} />
                Next {rest.length} packs
              </span>
            )}
          </div>
          <ChartContainer
            config={chartConfig}
            className="aspect-[4/3] w-full sm:aspect-[21/9] [&_g]:outline-hidden"
            role="img"
            aria-label={`Chance of owning every missing ${scope} against packs opened, for ${live.length} packs. ${name(best)} reaches 50% after ${formatPacks(p50)} packs and 90% after ${formatPacks(p90)}.`}
          >
            <LineChart data={chart.rows} margin={{ top: 12, right: 12, bottom: 20, left: 4 }}>
              <CartesianGrid stroke="#262626" strokeWidth={1} vertical={false} />
              <XAxis
                type="number"
                dataKey="n"
                domain={[0, chart.maxN]}
                tickCount={6}
                allowDecimals={false}
                tickLine={false}
                axisLine={{ stroke: '#383835' }}
                label={{ value: 'Packs opened', position: 'insideBottom', offset: -14, className: 'fill-neutral-400' }}
              />
              <YAxis
                domain={[0, 1]}
                ticks={[0, 0.25, 0.5, 0.75, 1]}
                tickFormatter={(v: number) => `${Math.round(v * 100)}%`}
                tickLine={false}
                axisLine={false}
                width={40}
              />
              <ReferenceLine y={0.5} stroke="#737373" strokeDasharray="4 4" strokeWidth={1} />
              <ChartTooltip content={tooltip} cursor={{ stroke: '#737373', strokeWidth: 1 }} isAnimationActive={false} />
              {/* grey context first, the best pick last so it draws on top */}
              {rest.map((pack) => (
                <Line
                  key={pack.id}
                  dataKey={pack.id}
                  type="monotone"
                  stroke="var(--color-rest)"
                  strokeOpacity={0.45}
                  strokeWidth={1}
                  dot={false}
                  activeDot={false}
                  isAnimationActive={false}
                />
              ))}
              <Line
                dataKey={best.id}
                type="monotone"
                stroke="var(--color-best)"
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: 'var(--color-best)', fill: '#1a1a1a', strokeWidth: 2 }}
                isAnimationActive={false}
              />
              {(
                [
                  [p50, 0.5],
                  [p90, 0.9],
                ] as const
              ).map(([n, target]) =>
                n !== undefined && n <= chart.maxN ? (
                  <ReferenceDot
                    key={target}
                    x={n}
                    y={doneAfter(best.finishOdds ?? [], n)}
                    r={4}
                    fill="var(--color-best)"
                    stroke="#1a1a1a"
                    strokeWidth={2}
                    label={{
                      value: `${Math.round(target * 100)}% · ${formatPacks(n)}`,
                      position: target === 0.5 ? 'right' : 'left',
                      offset: 8,
                      className: 'fill-neutral-300 text-[11px]',
                    }}
                  />
                ) : null,
              )}
            </LineChart>
          </ChartContainer>
          <p className="mt-1 text-xs text-neutral-400">
            Chance you own every {scope} you're missing from that pack after that many packs, from each card's real pull odds. The last one or two cards take
            most of the packs. Days count two free packs a day. It leaves out trades, gifts from your alt and pack points.
          </p>
        </>
      )}
    </div>
  )
}
