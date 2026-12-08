// Personal fork: packs to finish on the packs page's Complete tab: one booster on its own, and its whole expansion.
import { allCards, getExpansionById } from '@/lib/CardsDB'
import { cardChance, expansionFinish, type FinishCurve, finishCurve, finishScope, formatPacks, scopeLabel } from '@/lib/packSim'
import { type BoosterValue, ownsCard, type PackRarity } from '@/lib/packValue'
import type { Collection, ExpansionId } from '@/types'

export interface PackFinish {
  finish?: FinishCurve
  finishOdds?: number[] // the reachable missing cards' odds in this pack, for the chart's closed form
}

/** How long one booster takes to finish the missing cards of the rarity (◊–◊◊◊◊ under All). */
export function packFinish(pack: BoosterValue, collection: Collection | undefined, rarity: PackRarity): PackFinish {
  const expansion = getExpansionById(pack.expansionId)
  const booster = expansion.packs.find((p) => p.name === pack.packName)
  if (!collection || !booster) {
    return {}
  }
  const scope = finishScope(rarity)
  const missing = pack.cards.filter((c) => scope.includes(c.rarity) && !ownsCard(collection, c))
  const odds = missing.map((c) => cardChance(expansion, booster, c))
  return { finish: finishCurve([{ id: pack.packName, odds }], missing.length), finishOdds: odds.filter((p) => p > 0) }
}

/** The whole expansion's missing cards of the rarity, opening whichever of its packs gives the most at each step. */
export function expansionFinishFor(expansionId: ExpansionId, collection: Collection, rarity: PackRarity): FinishCurve {
  const scope = finishScope(rarity)
  const seen = new Set<number>()
  const missing = allCards.filter(
    (c) => c.expansion === expansionId && scope.includes(c.rarity) && !ownsCard(collection, c) && !seen.has(c.internal_id) && seen.add(c.internal_id),
  )
  return expansionFinish(getExpansionById(expansionId), missing)
}

/** A pack card's line: "Finish ◊–◊◊◊◊: 50% by 38 · 90% by 61 packs". */
export function finishLine(curve: FinishCurve | undefined, rarity: PackRarity) {
  if (!curve || curve.cards === 0) {
    return undefined
  }
  const ninety = curve.p90 === undefined ? `90% takes ${formatPacks(undefined)}` : `90% by ${formatPacks(curve.p90)}`
  return `Finish ${scopeLabel(rarity)}: 50% by ${formatPacks(curve.p50)} · ${ninety} packs`
}
