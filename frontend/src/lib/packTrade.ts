// Personal fork: what one more main-account spare could add to a portfolio of same-rarity trades.
// No independence or acceptance-rate assumption about the market. Only the pack pull has a probability.
import { matchesFilters, type PackRarity, tierWeight } from '@/lib/packValue'
import { FAIR_BAND, shinedustCost } from '@/lib/tradeFairness'
import { getWantedCards } from '@/lib/utils'
import { getCardValue, type TwoStarKind } from '@/lib/ValueDB'
import { cardScore, tradableCards } from '@/pages/trade/tradeCheckData'
import { type Card, type Collection, defaultRaritySettings, type RaritySettingsRow, tradableRarities } from '@/types'

interface Options {
  rarity?: PackRarity
  maxTier?: number
  kind?: TwoStarKind
  maxDust?: number
}

export interface TradeOpportunity {
  target: Card // the additional missing card covered, possibly by reassigning existing spares
  partner: Card // the card the new duplicate would actually trade for
  dust: number
}

export interface Spare {
  capacity: number
  score: number
}
export interface Need {
  weight: number
  score: number
}

/**
 * Maximum-weight matching with unit-demand targets and multiple copies of a give card. Sets of
 * simultaneously coverable targets form a transversal matroid: greedily take the most valuable
 * remaining target whenever an augmenting path can add it without dropping any earlier target.
 *
 * A failed search reaches only saturated spares with no way out. Mark that region closed for later
 * searches. In the final matching, propagate unmatched needs (best first) back along alternating
 * paths. The first one reaching a spare is the exact marginal gain of one more copy there. This
 * computes ALL counterfactuals together, including swaps, without solving a matching per card.
 */
export function matchTrades(spares: Spare[], needs: Need[]) {
  const order = needs.map((_, i) => i).sort((a, b) => needs[b].weight - needs[a].weight)
  const edges = needs.map((need) => spares.flatMap((s, i) => (Math.abs(s.score - need.score) <= FAIR_BAND ? [i] : [])))
  const assigned = spares.map(() => [] as number[])
  const closed = new Set<number>()
  const unmatched: number[] = []

  for (const root of order) {
    const seen = new Set<number>()
    function place(target: number): boolean {
      for (const i of edges[target]) {
        if (closed.has(i) || seen.has(i) || !spares[i].capacity) {
          continue
        }
        if (assigned[i].length < spares[i].capacity) {
          assigned[i].push(target)
          return true
        }
      }
      for (const i of edges[target]) {
        if (closed.has(i) || seen.has(i) || !spares[i].capacity) {
          continue
        }
        seen.add(i)
        const slot = assigned[i].findIndex(place)
        if (slot >= 0) {
          assigned[i][slot] = target
          return true
        }
      }
      return false
    }
    if (!place(root)) {
      unmatched.push(root)
      for (const i of seen) {
        closed.add(i)
      }
    }
  }

  return { assigned, edges, unmatched, order }
}

export function marginalTrades(spares: Spare[], needs: Need[], matching = matchTrades(spares, needs)) {
  const { assigned, edges, unmatched } = matching
  const gain = new Map<number, { target: number; partner: number }>()
  for (const target of unmatched) {
    const queue = [target]
    for (const partner of queue) {
      for (const i of edges[partner]) {
        if (gain.has(i)) {
          continue
        }
        gain.set(i, { target, partner })
        queue.push(...assigned[i])
      }
    }
  }
  return gain
}

// Reverse the question for an alt swap. A free slot anywhere along an alternating path
// makes the removal harmless. Otherwise drop the lightest reachable matched target.
// Propagating from free slots, then from matches cheapest first, visits each edge once.
export function lostTrades(spares: Spare[], needs: Need[], matching = matchTrades(spares, needs)) {
  const { assigned, edges, order } = matching
  const owner = new Map<number, number>()
  const incoming = spares.map(() => [] as number[])
  for (const [i, targets] of assigned.entries()) {
    for (const target of targets) {
      owner.set(target, i)
      for (const j of edges[target]) {
        incoming[j].push(target)
      }
    }
  }
  const seen = new Set<number>()
  const loss = new Map<number, { target: number; partner: number }>()
  function visit(start: number, target?: number) {
    if (seen.has(start)) {
      return
    }
    seen.add(start)
    if (target !== undefined) {
      loss.set(start, { target, partner: target })
    }
    const queue = [start]
    for (const i of queue) {
      for (const partner of incoming[i]) {
        const j = owner.get(partner)
        if (j === undefined || seen.has(j)) {
          continue
        }
        seen.add(j)
        if (target !== undefined) {
          loss.set(j, { target, partner })
        }
        queue.push(j)
      }
    }
  }
  for (const [i, s] of spares.entries()) {
    if (assigned[i].length < s.capacity) {
      visit(i)
    }
  }
  for (const target of order.toReversed()) {
    const i = owner.get(target)
    if (i !== undefined) {
      visit(i, target)
    }
  }
  return loss
}

export const reserveFor = (override: number | null | undefined, policy: typeof defaultRaritySettings) =>
  Math.max(1, override ?? Math.max(policy.to_keep, policy.to_collect))
function settled(card: Card) {
  const market = getCardValue(card.card_id)
  const { score, thin } = cardScore(card)
  return !thin && score !== undefined && !!market?.wish && !!market.offers && (card.rarity !== '☆☆' || !!market.votes)
}

const originals = tradableCards.filter((c) => !getCardValue(c.card_id)?.same_as)

export interface Market {
  rarity: Card['rarity']
  spares: (Spare & { card: Card })[]
  needs: (Need & { card: Card })[]
  dust: number
}

export function* tradeMarkets(main: Collection, settings: RaritySettingsRow[], alt: Collection | undefined, options: Options): Generator<Market> {
  const wanted = new Set(getWantedCards(main, settings))
  const { rarity = 'all', maxTier = Number.POSITIVE_INFINITY, kind, maxDust = Number.POSITIVE_INFINITY } = options
  for (const r of tradableRarities) {
    const dust = shinedustCost[r]
    if ((rarity !== 'all' && r !== rarity) || dust > maxDust) {
      continue
    }
    const policy = settings.find((s) => s.rarity === r) ?? defaultRaritySettings
    const spares: (Spare & { card: Card })[] = []
    const needs: (Need & { card: Card })[] = []
    const seen = new Set<number>()
    for (const card of originals) {
      const id = card.internal_id
      if (card.rarity !== r || seen.has(id)) {
        continue
      }
      seen.add(id)
      const row = main.get(id)
      const owned = row?.amount_owned ?? 0
      const { score } = cardScore(card)
      // Use the settled band only. A provisional Elo or very few listings isn't a wider trading opportunity.
      if (score === undefined || !settled(card)) {
        continue
      }
      if (owned) {
        const reserve = reserveFor(row?.amount_wanted, policy)
        if (owned >= reserve) {
          spares.push({ card, score, capacity: owned - reserve })
        }
      } else if (wanted.has(id) && !alt?.get(id)?.amount_owned && matchesFilters(card, main, { rarity, maxTier, kind, onlyMissing: true })) {
        const weight = tierWeight(card)
        if (weight) {
          needs.push({ card, score, weight })
        }
      }
    }
    yield { rarity: r, spares, needs, dust }
  }
}

export function getTradePotential(main: Collection, settings: RaritySettingsRow[], alt?: Collection, options: Options = {}) {
  const values = new Map<number, number>()
  const details = new Map<number, TradeOpportunity>()
  for (const { spares, needs, dust } of tradeMarkets(main, settings, alt, options)) {
    if (!spares.length || !needs.length) {
      continue
    }
    for (const [i, { target, partner }] of marginalTrades(spares, needs)) {
      const id = spares[i].card.internal_id
      values.set(id, needs[target].weight)
      details.set(id, { target: needs[target].card, partner: needs[partner].card, dust })
    }
  }
  return { values, details }
}

// Use the same reserve and eligibility rules as Packs. Only copies already spare can leave main.
// Re-evaluate after each proposed swap so two interchangeable spares cannot both look expendable.
export function altTradeCosts(main: Collection, settings: RaritySettingsRow[], alt: Collection, rarity: Card['rarity']) {
  return removalCosts(tradeMarkets(main, settings, alt, { rarity }).next().value)
}

function removalCosts(market: Market | void) {
  const costs = new Map<number, TradeOpportunity>()
  if (market) {
    const { needs, dust } = market
    const spares = market.spares.filter((s) => s.capacity > 0)
    for (const [i, { target, partner }] of lostTrades(spares, needs)) {
      costs.set(spares[i].card.internal_id, { target: needs[target].card, partner: needs[partner].card, dust })
    }
  }
  return costs
}

export function planAltTrades(main: Collection, settings: RaritySettingsRow[], alt: Collection, targets: Card[]) {
  const byRarity = new Map([...tradeMarkets(main, settings, alt, {})].map((m) => [m.rarity, m]))
  const rarities = new Set(targets.map((t) => t.rarity))
  const candidates = originals.flatMap((card) => {
    const row = main.get(card.internal_id)
    if (!row || !rarities.has(card.rarity)) {
      return []
    }
    const policy = settings.find((s) => s.rarity === card.rarity) ?? defaultRaritySettings
    const reserve = reserveFor(row.amount_wanted, policy)
    return row.amount_owned > reserve ? [{ card, left: row.amount_owned - reserve, score: cardScore(card).score }] : []
  })
  return targets.map((card) => {
    const available = candidates.filter((c) => c.card.rarity === card.rarity && c.card.internal_id !== card.internal_id && c.left > 0)
    const market = byRarity.get(card.rarity)
    const costs = available.length ? removalCosts(market) : new Map<number, TradeOpportunity>()
    const cost = (c: Card) => {
      const loss = costs.get(c.internal_id)
      return loss ? tierWeight(loss.target) : 0
    }
    const best = available.sort(
      (a, b) => Number(!settled(a.card)) - Number(!settled(b.card)) || cost(a.card) - cost(b.card) || (a.score ?? Infinity) - (b.score ?? Infinity),
    )[0]
    const back = best?.card
    if (best) {
      best.left--
      const row = market?.spares.find((s) => s.card.internal_id === best.card.internal_id)
      if (row) {
        row.capacity--
      }
    }
    return { card, back, loss: back && costs.get(back.internal_id), uncertain: back && !settled(back) }
  })
}
