// Personal fork: shared types and wording for the packs page.
import { type BoosterValue, matchesFilters, type PackFilters, type PackRarity } from '@/lib/packValue'
import { tierFor, tiers, twoStarPosition } from '@/lib/rankings'
import { demandScore, getCardValue, kindLabel, type TwoStarKind } from '@/lib/ValueDB'
import type { Card } from '@/types'

export interface PackRow extends BoosterValue {
  id: string
}

/** Min/max across all packs, so headline bars show spread instead of all sitting near 100%. */
export interface Range {
  min: number
  max: number
}

// Every rarity a booster can give, in the order the game lists them, after 'all'; promos never come from a booster
export const rarityOptions: PackRarity[] = ['all', '◊', '◊◊', '◊◊◊', '◊◊◊◊', '☆', '☆☆', '☆☆☆', '✵', '✵✵', 'Crown Rare']

/**
 * What the packs are ranked by, and the number each pack leads with: the most cards you're missing per pack, the
 * chance of at least one card you want, or that chance with better cards counting for more. Only the first two are
 * tabs; the third is Odds with the "Count higher tiers more" switch on (?rank=value).
 */
export const rankOptions = ['new', 'chance', 'value'] as const
export type Rank = (typeof rankOptions)[number]
export const rankTabs = ['new', 'chance'] as const
export const rankLabels: Record<Rank, string> = { new: 'New cards', chance: 'Odds', value: 'Odds by tier' }
export const weighLabel = 'Count higher tiers more'
export const rankDescriptions: Record<Rank, string> = {
  new: "The most cards you're missing per pack, on average",
  chance: 'The best odds of at least one card that matches your filters',
  value: 'Same odds, but an S counts as 2 A’s, an SS as 4, an SSS as 8',
}

/** ?rank=, or what the links from before it meant: ?goal=complete was New cards, ?sort=quality was Odds weighed by tier. */
export function parseRank(get: (key: string) => string | undefined): Rank {
  const rank = rankOptions.find((x) => x === get('rank'))
  if (rank) {
    return rank
  }
  return get('goal') === 'complete' ? 'new' : get('sort') === 'quality' ? 'value' : 'chance'
}

// ?rarity= values, readable in a URL where the symbols would be percent-escaped
export const raritySlug: Record<PackRarity, string> = {
  all: 'all',
  '◊': '1d',
  '◊◊': '2d',
  '◊◊◊': '3d',
  '◊◊◊◊': '4d',
  '☆': '1s',
  '☆☆': '2s',
  '☆☆☆': '3s',
  '✵': '1sh',
  '✵✵': '2sh',
  'Crown Rare': 'crown',
  P: 'promo',
}

export const showRarity = (r: PackRarity) => (r === 'all' ? 'All' : r === 'Crown Rare' ? 'Crown' : r)

/** The rarity as a noun in a sentence: "an S+ ◊◊◊", "an A+ card", "12 ☆☆", "40 cards". */
const rarityNoun = (r: PackRarity) => (r === 'all' ? 'card' : r)
export const rarityCount = (n: number, r: PackRarity) => (r === 'all' ? `${n} card${n === 1 ? '' : 's'}` : `${n} ${r}`)

/** Which tier scale a rarity is judged by: ☆☆ by community vote Elo, every other rarity by trade demand. */
export const scaleName = (r: PackRarity) => (r === '☆☆' ? 'vote' : r === 'all' ? 'vote (☆☆) or Most wanted' : 'Most wanted')

// Same names as the overview's Value filter; the tiers are the vote tiers for ☆☆ and Most wanted for the rest
export const tierOptions = ['all', 'top', 'hot'] as const
export type TierOption = (typeof tierOptions)[number]

export const tierLabel = (key: TierOption, r: PackRarity) =>
  key === 'all' ? `Any ${r === 'all' ? 'card' : showRarity(r)}` : `${key === 'hot' ? 'S+ (SSS–S)' : 'A+ (SSS–A)'} by ${scaleName(r)} tier`

// Lowest tier each option keeps, as an index into `tiers` (0 = SSS, 3 = A)
export const tierMax: Record<TierOption, number> = { all: Number.POSITIVE_INFINITY, top: 3, hot: 2 }

export const kindOptions = ['all', 'full_art', 'trainer', 'rainbow'] as const
export type KindOption = (typeof kindOptions)[number]

export const showKind = (k: KindOption) => (k === 'all' ? 'All' : kindLabel[k])

/** A card's tier for its chip; undefined for cards nobody trades (☆☆☆, Crown Rare), which get no chip. */
export const cardTier = (card: Card) => {
  const index = tierFor(card)
  return index === undefined ? undefined : tiers[index]
}

export const tierChipTitle = (card: Card) =>
  card.rarity === '☆☆'
    ? `Vote tier ${cardTier(card)?.name} · #${twoStarPosition(card.card_id)} of all ☆☆ by community vote`
    : `Most wanted tier ${cardTier(card)?.name} · ×${demandScore(getCardValue(card.card_id)).toFixed(1)} wishlists per trade offer`

/** Per-pack odds read better as "1 in N packs" than as fractions of a percent. */
export const oneIn = (p: number) => (p > 0 ? `1 in ${Math.round(1 / p)}` : '–')

/** "1 in 28 packs"; common pulls (◊ and the like) as "83% of packs", where "1 in 1" would round the odds away. */
export const packOdds = (p: number) => (p >= 0.5 ? `${Math.round(100 * p)}% of packs` : `${oneIn(p)} packs`)

/** The verb after packOdds: "1 in 28 packs gives", "83% of packs give". */
export const gives = (p: number) => (p >= 0.5 ? 'give' : 'gives')

/** The odds of a top-tier card, which is what weighing by tier ranks higher:"S+ 1 in 95 · SS+ 1 in 240", "S+ 1 in 400 · no SS+". */
export function topHits(pack: PackRow) {
  return pack.topOdds
    .map(({ tier, perPack }) => {
      const name = `${tiers[tier].name}${tier === 0 ? '' : '+'}`
      return perPack > 0 ? `${name} ${perPack >= 0.5 ? `${Math.round(100 * perPack)}%` : oneIn(perPack)}` : `no ${name}`
    })
    .join(' · ')
}

export const fill = (x: number, { min, max }: Range) => (max > min ? 0.08 + (0.92 * (x - min)) / (max - min) : 1)

/** A pack's place under the Value ranking that isn't selected: "#4 most likely". */
export interface OtherRank {
  rank: number
  label: string
}

export interface TargetFilters extends PackFilters {
  tier: TierOption
}

/** What a pack is ranked on, e.g. "an S+ trainer ☆☆ you're missing" or "an A+ ◊◊◊"; shared by the cards, the banner and the chart. */
export function describeTarget({ rarity, tier, kind, onlyMissing }: TargetFilters) {
  const words = [tier === 'hot' ? 'S+' : tier === 'top' ? 'A+' : '', kind ? kindLabel[kind as TwoStarKind].toLowerCase() : '', rarityNoun(rarity)]
  const phrase = words.filter(Boolean).join(' ')
  return `${tier === 'all' ? 'a' : 'an'} ${phrase}${onlyMissing ? " you're missing" : ''}`
}

/** The headline for a pack: the odds and what they're for, or why there are none. */
export function packStat(pack: PackRow, filters: TargetFilters) {
  if (pack.perPack > 0) {
    return { stat: packOdds(pack.perPack), caption: `${gives(pack.perPack)} ${describeTarget(filters)}` }
  }
  if (filters.onlyMissing && pack.missing === 0) {
    return { stat: 'None left', caption: `you own every ${rarityNoun(filters.rarity)} here` }
  }
  return filters.onlyMissing && pack.cards.some((c) => matchesFilters(c, undefined, filters))
    ? { stat: 'None left', caption: `you own every ${rarityNoun(filters.rarity)} here that matches` }
    : { stat: 'None', caption: `no ${rarityNoun(filters.rarity)} here match${filters.rarity === 'all' ? 'es' : ''}` }
}

/**
 * A value card's count line in plain words: "4 of your 11 missing ☆☆ are A+", "11 of 13 ☆☆ missing",
 * "2 of 13 ☆☆ are S+ trainers", "You own all 13 ☆☆".
 */
export function poolLine(pack: PackRow, { rarity, tier, kind, onlyMissing }: TargetFilters, hasCollection: boolean) {
  const total = rarityCount(pack.cards.length, rarity)
  if (hasCollection && pack.missing === 0) {
    return `You own all ${total}`
  }
  const n = pack.wanted.length
  const quality = [tier === 'hot' ? 'S+' : tier === 'top' ? 'A+' : '', kind ? `${kindLabel[kind as TwoStarKind].toLowerCase()}${n === 1 ? '' : 's'}` : '']
    .filter(Boolean)
    .join(' ')
  const are = n === 1 ? 'is' : 'are'
  const missing = `${pack.missing} of ${total} missing`
  if (hasCollection && onlyMissing) {
    const noun = rarity === 'all' ? `card${pack.missing === 1 ? '' : 's'}` : rarity
    return quality ? `${n} of your ${pack.missing} missing ${noun} ${are} ${quality}` : missing
  }
  if (quality) {
    return `${n} of ${total} ${are} ${quality}`
  }
  return hasCollection ? missing : total
}

/** Missing cards one pack gives on average: "≈1.8 new cards per pack" above one, "1 new card every 6 packs" below. */
export function newPerPack(x: number) {
  if (x <= 0) {
    return { stat: '–', caption: 'new cards per pack' }
  }
  return x >= 1 ? { stat: `≈${x.toFixed(1)}`, caption: 'new cards per pack' } : { stat: '1 new card', caption: `every ${Math.round(1 / x)} packs` }
}

/**
 * The Odds by tier headline:tier-weighted cards per pack, on a scale where one A-tier card is 1 (S 2, SS 4, SSS 8, each
 * tier below A half the one above). "≈1.3 A-cards' worth per pack" above one, "1 A-card's worth every 5 packs" below.
 */
export function valueStat(x: number) {
  if (x <= 0) {
    return { stat: '–', caption: 'nothing here counts' }
  }
  return x >= 1
    ? { stat: `≈${x.toFixed(1)} A-cards' worth`, caption: 'per pack' }
    : { stat: "1 A-card's worth", caption: `every ${Math.round(1 / x)} pack${Math.round(1 / x) === 1 ? '' : 's'}` }
}

export const valueScaleTitle = 'An A-tier card counts as 1, an S as 2, an SS as 4, an SSS as 8; each tier below A as half the one above'

/** A pack's score under a ranking: what the page sorts by and the bars compare. */
export const scoreOf = (pack: PackRow, rank: Rank) => (rank === 'new' ? pack.expectedNew : rank === 'value' ? pack.weighted : pack.perPack)

/**
 * The tabs' other number, small under the headline, so comparing doesn't need a switch: "Odds 1 in 59 packs" or
 * "New cards ≈1.8 new cards per pack". The tier-weighted number only shows while its switch is on, as the headline.
 */
export function otherStats(pack: PackRow, rank: Rank, hasCollection: boolean) {
  const parts: string[] = []
  // logged out every card counts as missing, so "new cards" would only be the pull rate
  if (rank !== 'new' && hasCollection && pack.missing > 0 && pack.expectedNew > 0) {
    const n = newPerPack(pack.expectedNew)
    parts.push(`${rankLabels.new} ${n.stat} ${n.caption}`)
  }
  if (rank !== 'chance' && pack.perPack > 0) {
    parts.push(`${rankLabels.chance} ${packOdds(pack.perPack)}`)
  }
  return parts
}

/** The cards a pack's score comes from, under a ranking that has one (Odds' headline already says what counts). */
export const driversOf = (pack: PackRow, rank: Rank) => (rank === 'new' ? pack.newDrivers : rank === 'value' ? pack.valueDrivers : [])

/** The completion headline for a pack: new cards per pack, or "Complete" once every card of the scope is owned. */
export function completionStat(pack: PackRow, rarity: PackRarity) {
  return pack.missing === 0 ? { stat: 'Complete', caption: `you own every ${rarityNoun(rarity)} here` } : newPerPack(pack.expectedNew)
}
