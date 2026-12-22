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

interface Spare {
  capacity: number
  score: number
}
interface Need {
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
export function marginalTrades(spares: Spare[], needs: Need[]) {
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

const originals = tradableCards.filter((c) => !getCardValue(c.card_id)?.same_as)

export function getTradePotential(main: Collection, settings: RaritySettingsRow[], alt?: Collection, options: Options = {}) {
  const values = new Map<number, number>()
  const details = new Map<number, TradeOpportunity>()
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
      const market = getCardValue(card.card_id)
      const { score, thin } = cardScore(card)
      // Use the settled band only. A provisional Elo or very few listings isn't a wider trading opportunity.
      if (thin || score === undefined || !market?.wish || !market.offers || (r === '☆☆' && !market.votes)) {
        continue
      }
      if (owned) {
        const reserve = Math.max(1, row?.amount_wanted ?? Math.max(policy.to_keep, policy.to_collect))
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
