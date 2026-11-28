// Personal fork: rank boosters by the chance one pack gives a card you want, of one rarity or of all of them.
// "Want" is a filter over the booster's cards of that rarity (or every card, each on its own scale): at or above a tier (☆☆ by community vote Elo, every
// other rarity by Most wanted), of a style (☆☆ only: full art / trainer / rainbow), and optionally only the ones
// you're missing. perPack uses the real pull odds (stats.ts), rare packs included.
// expectedNew is the completion side: how many cards you're missing one pack gives on average.

import { allCards, expansions } from '@/lib/CardsDB'
import { tierFor, tiers } from '@/lib/rankings'
import { pullRate, pullRateForSpecificCard } from '@/lib/stats'
import { getCardValue, type TwoStarKind, valueSortKey } from '@/lib/ValueDB'
import { type Card, type Collection, type ExpansionId, type Rarity, rarities } from '@/types'

export type PackRarity = Rarity | 'all'

export interface PackFilters {
  rarity: PackRarity
  maxTier: number // lowest tier index that counts (0 = SSS); Infinity for every card, ranked or not
  kind?: TwoStarKind // ☆☆ only; undefined for every style
  onlyMissing: boolean
  everyCard?: boolean // completion: keep ☆☆ without an Elo yet (a new set's), which value stats leave out
}

const defaultPackFilters: PackFilters = { rarity: '☆☆', maxTier: Number.POSITIVE_INFINITY, onlyMissing: true }

export interface BoosterValue {
  expansionId: ExpansionId
  expansionName: string
  packName: string
  color: string
  cards: Card[] // every card of the rarity (or of every rarity), best first
  wanted: Card[] // the ones matching the filters, best first
  missing: number // every missing card of the rarity, whatever the filters
  owned: number // cards.length - missing
  tierMix: { total: number; owned: number }[] // per tier, index as in `tiers`, then one for unranked cards
  minVotes: number // fewest votes behind any of its ☆☆'s Elo; Infinity without ☆☆
  best: Card
  perPack: number // chance one pack opened gives a card in `wanted`
  expectedNew: number // missing cards one pack gives on average: the sum of each one's chance to be in it
  topOdds: { tier: number; perPack: number }[] // chance one pack gives a wanted card at or above each of topTiers
  weighted: number // tier-weighted value one pack gives on average, over `wanted`: each card's chance × tierWeight
  newDrivers: Driver[] // the missing cards that make up most of expectedNew
  valueDrivers: Driver[] // the wanted cards that make up most of weighted
}

/** A card's share of a pack's score (0–1). */
export interface Driver {
  card: Card
  share: number
}

const A_TIER = tiers.findIndex((t) => t.name === 'A')

/**
 * What a card is worth next to an A when Odds counts higher tiers more: each tier up doubles it (S 2, SS 4, SSS 8), each tier
 * down halves it. Cards nobody trades (☆☆☆, Crown Rare) have no tier and add nothing.
 */
export const tierWeight = (card: Card) => {
  const tier = tierFor(card)
  return tier === undefined ? 0 : 2 ** (A_TIER - tier)
}

export const ownsCard = (collection: Collection | undefined, card: Card) => (collection?.get(card.internal_id)?.amount_owned ?? 0) > 0

export const matchesFilters = (card: Card, collection: Collection | undefined, { maxTier, kind, onlyMissing }: PackFilters) =>
  (maxTier === Number.POSITIVE_INFINITY || (tierFor(card) ?? Number.POSITIVE_INFINITY) <= maxTier) &&
  (!kind || getCardValue(card.card_id)?.kind === kind) &&
  !(onlyMissing && ownsCard(collection, card))

// openable === false excludes the Deluxe packs (A4b, B4b) and promos
const openableExpansions = expansions.filter((e) => e.openable && !e.promo)

/** A rarity's cards in openable packs (every rarity's for 'all'); ☆☆ only those with an Elo, since every ☆☆ value stat comes from it. */
const poolOf = (rarity: PackRarity, everyCard = false) =>
  allCards.filter(
    (c) =>
      (rarity === 'all' ? c.rarity !== 'P' : c.rarity === rarity) &&
      openableExpansions.some((e) => e.id === c.expansion) &&
      (everyCard || c.rarity !== '☆☆' || getCardValue(c.card_id)?.adj !== undefined),
  )

const rarityRank = (card: Card) => rarities.indexOf(card.rarity)

/**
 * Best first. One rarity sorts by its own score (Elo for ☆☆, demand otherwise). Every rarity can't: the two scores
 * aren't comparable, and valueSortKey would put each ☆☆ ahead of everything. So tier first, then the rarer card, then score.
 */
const bestFirst = (rarity: PackRarity) => (a: Card, b: Card) =>
  rarity === 'all'
    ? (tierFor(a) ?? tiers.length) - (tierFor(b) ?? tiers.length) || rarityRank(b) - rarityRank(a) || valueSortKey(b.card_id) - valueSortKey(a.card_id)
    : valueSortKey(b.card_id) - valueSortKey(a.card_id)

const bestTiers = new Map<PackRarity, number | undefined>()

/** The best tier index any openable card of the rarity reaches, so tier choices it can't meet can be switched off. */
export function bestTierOf(rarity: PackRarity): number | undefined {
  if (!bestTiers.has(rarity)) {
    const ranked = poolOf(rarity)
      .map(tierFor)
      .filter((t) => t !== undefined)
    bestTiers.set(rarity, ranked.length ? Math.min(...ranked) : undefined)
  }
  return bestTiers.get(rarity)
}

/**
 * The tiers a "top hit" is counted at, lowest first: S+ and SS+, or the rarity's own two best tiers when none of its
 * cards get that high (no ◊ is above B). Only the ones above what the filters already count, which the headline covers.
 */
function topTiers({ rarity, maxTier }: PackFilters) {
  const best = bestTierOf(rarity)
  if (best === undefined) {
    return []
  }
  const sPlus = tiers.findIndex((t) => t.name === 'S')
  return (best > sPlus - 1 ? [best + 1, best] : [sPlus, sPlus - 1]).filter((t) => t < Math.min(maxTier, tiers.length - 1))
}

/** The cards with the biggest part of a score, biggest first, each with its share of the total. */
function topDrivers(parts: { card: Card; part: number }[], total: number, count = 3): Driver[] {
  return total > 0
    ? parts
        .filter((x) => x.part > 0)
        .toSorted((a, b) => b.part - a.part)
        .slice(0, count)
        .map((x) => ({ card: x.card, share: x.part / total }))
    : []
}

export function getBoosterValues(collection: Collection | undefined, filters: PackFilters = defaultPackFilters): BoosterValue[] {
  const result: BoosterValue[] = []
  const top = topTiers(filters)
  const pool = poolOf(filters.rarity, filters.everyCard)

  for (const expansion of openableExpansions) {
    const inSet = pool.filter((c) => c.expansion === expansion.id)
    for (const pack of expansion.packs.filter((p) => p.name !== 'everypack')) {
      const cards = inSet.filter((c) => c.pack === pack.name || c.pack === 'everypack').toSorted(bestFirst(filters.rarity))
      if (cards.length === 0) {
        continue
      }
      const wanted = cards.filter((c) => matchesFilters(c, collection, filters))
      const missing = cards.filter((c) => !ownsCard(collection, c))
      const tierMix = [...tiers, undefined].map(() => ({ total: 0, owned: 0 }))
      for (const c of cards) {
        const mix = tierMix[tierFor(c) ?? tiers.length]
        mix.total++
        mix.owned += ownsCard(collection, c) ? 1 : 0
      }
      // each card's part of a score, so a pack can say which cards put it where it is
      const chanceOf = (c: Card) => (expansion.packStructure ? pullRateForSpecificCard(expansion, pack.name, c) / 100 : 0)
      const newParts = missing.map((c) => ({ card: c, part: chanceOf(c) }))
      const valueParts = wanted.map((c) => ({ card: c, part: tierWeight(c) * chanceOf(c) }))
      const expectedNew = newParts.reduce((sum, x) => sum + x.part, 0)
      const weighted = valueParts.reduce((sum, x) => sum + x.part, 0)
      result.push({
        expansionId: expansion.id,
        expansionName: expansion.name,
        packName: pack.name,
        color: pack.color,
        cards,
        wanted,
        missing: missing.length,
        owned: cards.length - missing.length,
        tierMix,
        minVotes: Math.min(...cards.filter((c) => c.rarity === '☆☆').map((c) => getCardValue(c.card_id)?.votes ?? 0)),
        best: cards[0],
        perPack: wanted.length && expansion.packStructure ? pullRate(wanted, expansion, pack, false) : 0,
        // by linearity, the expected number of distinct missing cards in one pack (pullRateForSpecificCard is a percent)
        expectedNew,
        topOdds: top.map((tier) => {
          const hits = wanted.filter((c) => (tierFor(c) ?? Number.POSITIVE_INFINITY) <= tier)
          return { tier, perPack: hits.length && expansion.packStructure ? pullRate(hits, expansion, pack, false) : 0 }
        }),
        weighted,
        newDrivers: topDrivers(newParts, expectedNew),
        valueDrivers: topDrivers(valueParts, weighted),
      })
    }
  }
  return result
}
