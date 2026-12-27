import { altCovers, bestAltPacks, canMoveToMain, giftsToAlt, unlockProgress, withAltCards } from '@/lib/altSupport'
import { allCards, basicRarities, expansions, getCardByInternalId } from '@/lib/CardsDB'
import { type FrontierOptions, getPackFrontier } from '@/lib/packFrontier'
import { matchesFilters, tierWeight } from '@/lib/packValue'
import { pullRate } from '@/lib/stats'
import type { Card, Collection, RaritySettingsRow } from '@/types'

type Pulls = ReadonlyMap<number, number>

export interface JointTarget {
  weight: number
  gift: boolean
}

export interface JointOptions extends FrontierOptions {
  mainPacks: number
  altPacks: number
  allowTrades?: boolean
  honorUnlock?: boolean
}

export const repeatedHit = (p: number, n: number) => (n > 0 ? 1 - (1 - Math.max(0, Math.min(1, p))) ** n : 0)

export function scoreJointPair(main: Pulls, alt: Pulls, targets: ReadonlyMap<number, JointTarget>) {
  let direct = 0
  let directValue = 0
  let shares = 0
  let trades = 0
  let altValue = 0
  let overlap = 0

  for (const [id, target] of targets) {
    const m = main.get(id) ?? 0
    const a = alt.get(id) ?? 0
    if (m === 0 && a === 0) {
      continue
    }
    direct += m
    directValue += m * target.weight
    const altAdd = (1 - m) * a
    if (target.gift) {
      shares += altAdd
    } else {
      trades += altAdd
    }
    altValue += altAdd * target.weight
    overlap += m * a
  }

  const altAdds = shares + trades
  return {
    direct,
    directValue,
    shares,
    trades,
    altAdds,
    altValue,
    expectedNew: direct + altAdds,
    value: directValue + altValue,
    overlap,
  }
}

const sources = expansions
  .filter((expansion) => expansion.openable && !expansion.promo && expansion.packStructure)
  .flatMap((expansion) => expansion.packs.filter((pack) => pack.name !== 'everypack').map((pack) => ({ id: `${expansion.id}-${pack.name}`, expansion, pack })))

const isGift = (card: Card) => basicRarities.includes(card.rarity)
const emptyPulls: Pulls = new Map()
let cachedOdds: Map<string, ReturnType<typeof getPackFrontier>[number]['newDrivers']> | undefined

export function getJointPacks(main: Collection, alt: Collection, settings: RaritySettingsRow[], options: JointOptions) {
  cachedOdds ??= new Map(getPackFrontier(undefined).map((pack) => [pack.id, pack.newDrivers]))
  const { rarity = 'all', maxTier = Number.POSITIVE_INFINITY, kind, mainPacks, altPacks, allowTrades = true, honorUnlock = true } = options

  const mainUnlock = unlockProgress(main)
  const altUnlock = unlockProgress(alt)
  const reverseGifts = giftsToAlt(main, settings, alt)
  const reverseGiftIds = new Set(reverseGifts.map((card) => card.internal_id))
  const altUnlockIds = new Set(altUnlock.missing.filter((card) => !reverseGiftIds.has(card.internal_id)).map((card) => card.internal_id))
  const cover = altCovers(main, settings, alt)
  const merged = withAltCards(main, alt)

  const filters = { rarity, maxTier, kind, onlyMissing: true }
  const canAltMove = (card: Card) => canMoveToMain(card) && (allowTrades || isGift(card))
  const canonical = allCards.filter((card) => getCardByInternalId(card.internal_id) === card)
  const targets = new Map<number, JointTarget>()
  const altMovableIds = new Set<number>()
  for (const card of canonical) {
    if ((rarity === 'all' || card.rarity === rarity) && matchesFilters(card, merged, filters)) {
      targets.set(card.internal_id, { weight: tierWeight(card), gift: isGift(card) })
      if (canAltMove(card)) {
        altMovableIds.add(card.internal_id)
      }
    }
  }

  const packs = sources.map((source) => {
    const pulls = cachedOdds?.get(source.id) ?? []
    const fromMain = new Map<number, number>()
    const fromAlt = new Map<number, number>()
    const unlockTargets: Card[] = []

    for (const { card, chance } of pulls) {
      const id = card.internal_id
      if (targets.has(id)) {
        fromMain.set(id, repeatedHit(chance, mainPacks))
        if (altMovableIds.has(id)) {
          fromAlt.set(id, repeatedHit(chance, altPacks))
        }
      }
      if (altUnlockIds.has(id)) {
        unlockTargets.push(card)
      }
    }

    const unlockChance = unlockTargets.length > 0 ? repeatedHit(pullRate(unlockTargets, source.expansion, source.pack, false), altPacks) : 0
    return {
      ...source,
      fromMain,
      fromAlt,
      unlockTargets,
      unlockChance,
      solo: scoreJointPair(fromMain, emptyPulls, targets),
    }
  })

  const unlockPacks = packs.filter((pack) => pack.unlockChance > 0)
  const columns = honorUnlock && unlockPacks.length > 0 ? unlockPacks : packs
  const independentAlt = bestAltPacks(main, settings, alt).packs[0]
  const independentAltId = independentAlt ? `${independentAlt.expansion.id}-${independentAlt.pack.name}` : undefined

  const cells = packs.flatMap((row) =>
    packs.map((column) => ({
      row: row.id,
      column: column.id,
      ...scoreJointPair(row.fromMain, column.fromAlt, targets),
    })),
  )

  return {
    packs,
    columns,
    cells,
    targets,
    mainUnlock,
    altUnlock,
    altUnlockLeft: altUnlockIds.size,
    existingGifts: cover.gift.length,
    existingTrades: cover.trade.length,
    reverseGifts: reverseGifts.length,
    independentAltId,
  }
}
