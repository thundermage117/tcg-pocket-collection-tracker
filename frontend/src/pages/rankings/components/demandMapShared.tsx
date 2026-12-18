// Personal fork: helpers for the rankings page's demand map — every card on a log–log scatter of offers (supply) against
// wishlists (demand).
import { useTranslation } from 'react-i18next'
import { expansions, getExpansionById } from '@/lib/CardsDB'
import { getLocalizedImagePath } from '@/lib/imageLocales'
import type { DemandPoint } from '@/lib/rankings'
import { getCardNameByLang } from '@/lib/utils'
import type { Card } from '@/types'

// The highlighted group (owned cards, or the newest set) is the one categorical hue; the rest is context grey, also drawn
// smaller and underneath. Plain values, since the canvas can't read CSS variables and the app is dark-only.
export const DEMAND_COLORS = { high: '#3987e5', rest: '#737373', surface: '#1a1a1a' }

// Offers against wishlists is a thin diagonal band, so the map is turned to lie it flat: x is how much a card is traded
// (wishlists + offers), y is wishlists per offer. The average and its 2× and ½× lines are then horizontal, and a card's
// height is how wanted it is. Both axes are log; the ratio is (wish + 1) / (offers + 1), so a card nobody offers or
// wants still has a finite height.
export const activity = (p: DemandPoint) => p.wish + p.offers
export const ratioOf = (p: DemandPoint) => (p.wish + 1) / (p.offers + 1)
export const formatCount = (n: number) => (n >= 1000 ? `${n / 1000}k` : `${n}`)

// The axes hug the data, padded by a twentieth of its log span on each side, rather than rounding out to whole decades
export const logDomain = (values: number[]): [number, number] => {
  const lo = Math.log10(Math.min(...values))
  const hi = Math.log10(Math.max(...values))
  const pad = Math.max(hi - lo, 0.5) / 20
  return [10 ** (lo - pad), 10 ** (hi + pad)]
}

// The newest set's cards have few spares listed yet, so they sit apart on the left; marking it explains that cluster
export const newestSet = (points: DemandPoint[]) => {
  const present = new Set(points.map((p) => p.card.expansion))
  return expansions.findLast((e) => present.has(e.id))?.id
}

export const MAX_ZOOM = 40 // the narrowest view, as a fraction of the full span of each axis

// Keeps a span between full / MAX_ZOOM and full, starting at `lo`, slid back inside [f0, f1]
export const slide = (lo: number, span: number, f0: number, f1: number): [number, number] => {
  const s = Math.min(Math.max(span, (f1 - f0) / MAX_ZOOM), f1 - f0)
  const start = Math.min(Math.max(lo, f0), f1 - s)
  return [start, start + s]
}

// Scales [a0, a1] by 1 / factor around c, keeping c at the same place on screen
export const zoomAxis = (a0: number, a1: number, factor: number, c: number, f0: number, f1: number) => {
  const s = Math.min(Math.max((a1 - a0) / factor, (f1 - f0) / MAX_ZOOM), f1 - f0)
  return slide(c - ((c - a0) / (a1 - a0)) * s, s, f0, f1)
}

// Ticks per decade, coarse to fine; the finest set that stays within `most` ticks wins, so they get finer as the view
// zooms in. Past a few tenths of a decade even 1…9 gives under three, so the ticks fall back to evenly stepped round numbers.
const tickSets = [[1], [1, 3], [1, 2, 5], [1, 1.5, 2, 3, 5, 7], [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7, 8, 9]]
export const ticksFor = (lo: number, hi: number, most: number) => {
  const [min, max] = [10 ** lo, 10 ** hi]
  let best: number[] = []
  for (const steps of tickSets) {
    const ticks: number[] = []
    for (let k = Math.floor(lo); 10 ** k <= max; k++) {
      for (const m of steps) {
        const tick = Number((m * 10 ** k).toPrecision(2))
        if (tick >= min && tick <= max) {
          ticks.push(tick)
        }
      }
    }
    if (ticks.length > most) {
      break
    }
    best = ticks
  }
  if (best.length >= 3) {
    return best
  }
  const raw = (max - min) / 3
  const unit = 10 ** Math.floor(Math.log10(raw))
  const step = unit * (raw / unit >= 5 ? 5 : raw / unit >= 2 ? 2 : 1)
  const ticks: number[] = []
  for (let tick = Math.ceil(min / step) * step; tick <= max; tick += step) {
    ticks.push(Number(tick.toPrecision(6)))
  }
  return ticks
}

// Level of detail. A view holding more than one card per DOT_AREA px² (~1,200 on desktop, ~200 on a phone) draws the crowd as a
// shape (By rarity) or a heatmap (demand map) with no dots at all; zooming in or filtering brings every dot back.
// Cards grow by ~120 an expansion, so a fixed dot budget is what keeps both charts readable as sets are added.
export const DOT_AREA = 500
export const tooDense = (inView: number, plotArea: number) => inView > plotArea / DOT_AREA

// How far a tap may land from a dot and still pick it, in px: dense clusters are far smaller than a fingertip
export const TAP_RADIUS = 32

export type Highlight = 'owned' | 'newest' | 'none'

export function CardDetails({ point, owned }: { point: DemandPoint; owned?: (card: Card) => boolean }) {
  const { t, i18n } = useTranslation('common/sets')
  const { card } = point
  return (
    <div className="flex min-w-0 flex-1 gap-3">
      <img src={getLocalizedImagePath(card, i18n.language)} alt="" className="aspect-[367/512] w-14 shrink-0 rounded object-cover" />
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <div>
          <div className="truncate font-medium text-neutral-100">{getCardNameByLang(card, i18n.language)}</div>
          <div className="truncate text-neutral-400">
            {t(getExpansionById(card.expansion).name)} · {card.card_id} · {card.rarity}
          </div>
        </div>
        <dl className="grid grid-cols-[1fr_auto] gap-x-2 text-neutral-400">
          <dt>Wishlists</dt>
          <dd className="text-right font-medium text-neutral-100 tabular-nums">{point.wish.toLocaleString()}</dd>
          <dt>Offers</dt>
          <dd className="text-right font-medium text-neutral-100 tabular-nums">{point.offers.toLocaleString()}</dd>
          <dt>Adj. demand</dt>
          <dd className="text-right font-medium text-neutral-100 tabular-nums">×{point.score.toFixed(2)}</dd>
        </dl>
        {owned && <div className="text-neutral-500">{owned(card) ? 'In your collection' : 'Not in your collection'}</div>}
      </div>
    </div>
  )
}
