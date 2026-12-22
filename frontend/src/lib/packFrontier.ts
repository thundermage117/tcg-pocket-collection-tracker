import { allCards, expansions } from '@/lib/CardsDB'
import { cardChance } from '@/lib/packSim'
import { matchesFilters, type PackRarity, tierWeight } from '@/lib/packValue'
import { pullRate } from '@/lib/stats'
import type { TwoStarKind } from '@/lib/ValueDB'
import type { Card, Collection, Expansion, ExpansionId, Pack } from '@/types'

export interface FrontierOptions {
  rarity?: PackRarity
  kind?: TwoStarKind
  maxTier?: number
  series?: string
  expansionId?: ExpansionId
  packName?: string
  tradeValue?: ReadonlyMap<number, number>
}

interface Pull {
  card: Card
  chance: number
}

interface Contribution extends Pull {
  contribution: number
}

export interface FrontierDriver extends Contribution {
  share: number
}

interface FrontierPoint {
  expectedNew: number
  value: number
}

export interface FrontierPack extends FrontierPoint {
  id: string
  expansionId: ExpansionId
  expansionName: string
  packName: string
  color: string
  weighted: number // direct value, in A-tier equivalents per pack
  tradePotential: number // additional value, in the same units
  perPack: number // odds of at least one direct hit, 0–1
  missing: number // distinct missing cards this pack can give within the filters
  newDrivers: FrontierDriver[]
  valueDrivers: FrontierDriver[] // direct value only
  tradeDrivers: FrontierDriver[]
  efficient: boolean
}

interface PackPool {
  expansion: Expansion
  pack: Pack
  pulls?: Pull[]
}

const cardsByExpansion = Map.groupBy(allCards, (card) => card.expansion)
const packPools = new Map<string, PackPool>()
for (const expansion of expansions.filter((entry) => entry.openable && !entry.promo)) {
  for (const pack of expansion.packs.filter((entry) => entry.name !== 'everypack')) {
    packPools.set(`${expansion.id}-${pack.name}`, { expansion, pack })
  }
}

function packPulls(pool: PackPool): Pull[] {
  const { expansion, pack } = pool
  if (pool.pulls) {
    return pool.pulls
  }
  // The full pool is shared by scoring scenarios. Own-pack and everypack cards
  // can drop together, and mission-only cards have zero odds.
  const inPack = (cardsByExpansion.get(expansion.id) ?? []).filter((card) => card.pack === pack.name || card.pack === 'everypack')
  const unique = new Map(inPack.map((card) => [card.internal_id, card]))
  pool.pulls = [...unique.values()].map((card) => ({ card, chance: cardChance(expansion, pack, card) })).filter(({ chance }) => chance > 0)
  return pool.pulls
}

const inRarity = (card: Card, rarity: PackRarity) => rarity === 'all' || card.rarity === rarity

function summarize(parts: Contribution[]) {
  // Equal multisets of probabilities or weighted contributions sum in the same order.
  const sorted = parts.filter(({ contribution }) => contribution > 0).toSorted((a, b) => b.contribution - a.contribution)
  const total = sorted.reduce((sum, part) => sum + part.contribution, 0)
  const drivers = sorted.map((part) => ({ ...part, share: part.contribution / total }))
  return { total, drivers }
}

/** A point is efficient when no other point equals or exceeds both scores and exceeds at least one. */
export function markPackFrontier<T extends FrontierPoint>(points: readonly T[]): (T & { efficient: boolean })[] {
  return points.map((point) => ({
    ...point,
    efficient: !points.some(
      (other) => other.expectedNew >= point.expectedNew && other.value >= point.value && (other.expectedNew > point.expectedNew || other.value > point.value),
    ),
  }))
}

/** Apply the value of eligible duplicate pulls and recompute the frontier for the same candidate packs. */
export function withFrontierTradePotential(
  packs: readonly FrontierPack[],
  tradeValue: ReadonlyMap<number, number>,
  rarity: PackRarity = 'all',
): FrontierPack[] {
  return markPackFrontier(
    packs.map((point) => {
      const pool = packPools.get(point.id)
      const parts = pool
        ? packPulls(pool)
            .filter(({ card }) => inRarity(card, rarity))
            .map((pull) => ({ ...pull, contribution: pull.chance * (tradeValue.get(pull.card.internal_id) ?? 0) }))
        : []
      const { total, drivers } = summarize(parts)
      return { ...point, value: point.weighted + total, tradePotential: total, tradeDrivers: drivers }
    }),
  )
}

/** Score each candidate using per-card pull odds and the collection used by the existing Packs page. */
export function getPackFrontier(collection: Collection | undefined, options: FrontierOptions = {}): FrontierPack[] {
  const { rarity = 'all', kind, maxTier = Number.POSITIVE_INFINITY, series, expansionId, packName, tradeValue } = options
  const filters = { rarity, kind, maxTier, onlyMissing: true }
  const packs: FrontierPack[] = []
  for (const [id, pool] of packPools) {
    const { expansion, pack } = pool
    if ((series && series !== 'All' && !expansion.id.startsWith(series)) || (expansionId && expansionId !== expansion.id)) {
      continue
    }
    if (packName && packName !== pack.name) {
      continue
    }
    const missing = packPulls(pool).filter(({ card }) => inRarity(card, rarity) && matchesFilters(card, collection, filters))
    const wanted = missing.map(({ card }) => card)
    // Linearity of expectation: the sum of each distinct card's chance to appear.
    const completion = summarize(missing.map((pull) => ({ ...pull, contribution: pull.chance })))
    const direct = summarize(missing.map((pull) => ({ ...pull, contribution: pull.chance * tierWeight(pull.card) })))
    packs.push({
      id,
      expansionId: expansion.id,
      expansionName: expansion.name,
      packName: pack.name,
      color: pack.color,
      expectedNew: completion.total,
      weighted: direct.total,
      value: direct.total,
      tradePotential: 0,
      perPack: wanted.length > 0 ? pullRate(wanted, expansion, pack, false) : 0,
      missing: missing.length,
      newDrivers: completion.drivers,
      valueDrivers: direct.drivers,
      tradeDrivers: [],
      efficient: false,
    })
  }
  return tradeValue ? withFrontierTradePotential(packs, tradeValue, rarity) : markPackFrontier(packs)
}

/** Minimize the largest weighted shortfall from the two best scores, on the frontier's own axis ranges. */
export function recommendFrontierPack<T extends FrontierPoint & { efficient: boolean }>(packs: readonly T[], chase: number): T | undefined {
  const efficient = packs.filter((pack) => pack.efficient)
  if (efficient.length === 0) {
    return undefined
  }
  const x = efficient.map(({ expectedNew }) => expectedNew)
  const y = efficient.map(({ value }) => value)
  const xMax = Math.max(...x)
  const yMax = Math.max(...y)
  const xRange = xMax - Math.min(...x) || 1
  const yRange = yMax - Math.min(...y) || 1
  const chaseWeight = Math.max(0, Math.min(1, chase))
  let best = efficient[0]
  let bestDistance = Number.POSITIVE_INFINITY
  let bestSum = Number.POSITIVE_INFINITY
  for (const pack of efficient) {
    const completionLoss = ((xMax - pack.expectedNew) / xRange) * (1 - chaseWeight)
    const chaseLoss = ((yMax - pack.value) / yRange) * chaseWeight
    const distance = Math.max(completionLoss, chaseLoss)
    const sum = completionLoss + chaseLoss
    if (distance < bestDistance || (distance === bestDistance && sum < bestSum)) {
      best = pack
      bestDistance = distance
      bestSum = sum
    }
  }
  return best
}
