// Personal fork: how many packs until you finish a group of cards, as a range ("50% by 38 packs, 90% by 61").
// Analytic, not Monte Carlo, so it's deterministic and cheap: each missing card c has a chance p_c to be in one pack (the
// real pull odds, stats.ts), so after n packs it's still missing with S_c = (1 − p_c)^n. Treating the cards as independent
// (the usual coupon-collector approximation), P(all owned) = Π(1 − S_c). With several packs to pick from, each step opens
// the pack that gives the most expected new cards right now (greedy), so an expansion's curve switches packs as you go.

import { pullRate } from '@/lib/stats'
import type { Card, Expansion, Pack, Rarity } from '@/types'
import type { PackRarity } from './packValue'

export const FINISH_CAP = 5000 // packs; past this a number stops meaning anything
const CHART_UNTIL = 0.95 // the curve runs a little past 90% so a chart has its shoulder
const CHUNK = 0.02 // each step opens 2% of the packs opened so far (at least 1), so a 5,000-pack curve is ~450 steps

const oddsCache = new Map<string, number>()

/** The chance one pack of `pack` gives `card` (0 when it can't: another pack's card, or mission-only). Cached for the session. */
export function cardChance(expansion: Expansion, pack: Pack, card: Card, deckbuilding = false): number {
  if (!expansion.packStructure || card.expansion !== expansion.id || card.rarity === 'P') {
    return 0
  }
  const key = `${expansion.id}|${pack.name}|${card.internal_id}|${deckbuilding ? 1 : 0}`
  let p = oddsCache.get(key)
  if (p === undefined) {
    // pullRate draws from the pack's real pool, so a card that isn't in it (other pack, mission reward) comes out 0
    p = pullRate([card], expansion, pack, deckbuilding)
    oddsCache.set(key, p)
  }
  return p
}

export interface FinishPack {
  id: string
  odds: number[] // per card, in the order of the cards passed to finishCurve
}

export interface FinishPoint {
  n: number // packs opened
  done: number // chance every card is owned by then
  left: number // cards expected to be still missing
  pack: number // index of the pack opened in the step that got here
}

export interface FinishCurve {
  cards: number // cards that can still come from these packs
  unreachable: number // missing cards no pack here gives (mission rewards, promos)
  points: FinishPoint[]
  p50?: number
  p90?: number
  capped: boolean // 90% wasn't reached within FINISH_CAP packs
  opened: number[] // per pack: how many the plan opens until a 90% chance of done (or until it stops)
}

/** Packs needed for a `target` chance of owning every card, read off the curve (linear between steps). */
function packsAt(points: FinishPoint[], target: number): number | undefined {
  const i = points.findIndex((pt) => pt.done >= target)
  if (i < 0) {
    return undefined
  }
  if (i === 0) {
    return points[0].n
  }
  const a = points[i - 1]
  const b = points[i]
  return Math.ceil(a.n + ((target - a.done) / (b.done - a.done || 1)) * (b.n - a.n))
}

export function finishCurve(packs: FinishPack[], cardCount: number, cap = FINISH_CAP): FinishCurve {
  const reachable = Array.from({ length: cardCount }, (_, c) => packs.some((k) => k.odds[c] > 0))
  const idx = reachable.flatMap((r, c) => (r ? [c] : []))
  const unreachable = cardCount - idx.length
  const S = idx.map(() => 1)
  const points: FinishPoint[] = [{ n: 0, done: idx.length === 0 ? 1 : 0, left: idx.length, pack: -1 }]
  const opened = packs.map(() => 0)
  let n = 0
  let done = points[0].done
  while (done < CHART_UNTIL && n < cap && packs.length > 0) {
    let best = 0
    let bestGain = -1
    for (let k = 0; k < packs.length; k++) {
      let gain = 0
      for (let j = 0; j < idx.length; j++) {
        gain += S[j] * packs[k].odds[idx[j]]
      }
      if (gain > bestGain) {
        bestGain = gain
        best = k
      }
    }
    const m = Math.min(Math.max(1, Math.floor(CHUNK * n)), cap - n)
    let prod = 1
    let left = 0
    for (let j = 0; j < idx.length; j++) {
      S[j] *= (1 - packs[best].odds[idx[j]]) ** m
      prod *= 1 - S[j]
      left += S[j]
    }
    if (done < 0.9) {
      opened[best] += m
    }
    n += m
    done = prod
    points.push({ n, done, left, pack: best })
  }
  const p90 = packsAt(points, 0.9)
  return { cards: idx.length, unreachable, points, p50: packsAt(points, 0.5), p90, capped: p90 === undefined, opened }
}

/** Finish curve for some missing cards of one expansion, opening any of its packs (or only `onlyPack`). */
export function expansionFinish(expansion: Expansion, missing: Card[], deckbuilding = false, onlyPack?: string): FinishCurve {
  const packs = expansion.packs.filter((p) => p.name !== 'everypack' && (!onlyPack || p.name === onlyPack))
  return finishCurve(
    packs.map((pack) => ({ id: pack.name, odds: missing.map((c) => cardChance(expansion, pack, c, deckbuilding)) })),
    missing.length,
  )
}

/** The packs a curve opens, most-opened first, with each one's share of the packs: [{ name: 'Mewtwo', share: 0.7 }, …]. */
export function finishPackMix(expansion: Expansion, curve: FinishCurve) {
  const packs = expansion.packs.filter((p) => p.name !== 'everypack')
  const total = curve.opened.reduce((a, b) => a + b, 0)
  return total === 0
    ? []
    : curve.opened
        .map((count, k) => ({ name: packs[k]?.name ?? '', share: count / total }))
        .filter((x) => x.name && x.share > 0)
        .toSorted((a, b) => b.share - a.share)
}

// Under All, finishing means ◊–◊◊◊◊: ☆ and up would put most numbers in the thousands
const commonRarities: Rarity[] = ['◊', '◊◊', '◊◊◊', '◊◊◊◊']
export const finishScope = (rarity: PackRarity | Rarity[]): Rarity[] =>
  Array.isArray(rarity) ? (rarity.length === 0 ? commonRarities : rarity) : rarity === 'all' ? commonRarities : [rarity]
export const scopeLabel = (rarity: PackRarity) => (rarity === 'all' ? '◊–◊◊◊◊' : rarity === 'Crown Rare' ? 'Crown' : rarity)

export const FREE_PACKS_PER_DAY = 2 // two pack hourglass refills a day
export const daysFor = (n: number) => Math.max(1, Math.round(n / FREE_PACKS_PER_DAY))

/** "38", "1.2k", "5k+" */
export function formatPacks(n: number | undefined) {
  if (n === undefined) {
    return `${FINISH_CAP / 1000}k+`
  }
  return n < 1000 ? n.toLocaleString() : `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`
}

/** Chance every card is owned after n packs of one pack, from each card's odds in it (closed form, for charts). */
export const doneAfter = (odds: number[], n: number) => odds.reduce((acc, p) => (p > 0 ? acc * (1 - (1 - p) ** n) : acc), 1)
