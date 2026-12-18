// Personal fork: the completion heatmap's packs-to-go mode. Per expansion × rarity cell, how many packs until it's finished
// (opening whichever of the expansion's packs gives the most at each step). The "all" column finishes ◊–◊◊◊◊ (or the
// rarities the overview filter picks); series and All rows add up their expansions' 50% marks.

import { expansions } from '@/lib/CardsDB'
import { expansionFinish, type FinishCurve, finishPackMix, finishScope } from '@/lib/packSim'
import { isSeriesRow, seriesOf, seriesRow } from '@/pages/overview/heatmapCells'
import type { Card, ExpansionId, Rarity } from '@/types'

export interface Effort {
  curve?: FinishCurve // one expansion's cell
  mix?: { name: string; share: number }[] // which packs the curve opens
  p50?: number // the cell's 50% mark (series / All rows: the sum of their expansions'); undefined = past the cap
  capped?: boolean
  noPacks?: boolean // every missing card comes from somewhere else (missions, promos)
  expansions?: number // series / All rows: how many expansions went into the number
}

export function getCellEffort(availableCards: Card[], collectedCards: Card[], deckbuilding: boolean, rarityFilter: Rarity[]) {
  const owned = new Set(collectedCards.map((c) => c.internal_id))
  const allScope = finishScope(rarityFilter)
  const efforts = new Map<string, Effort>()
  const totals = new Map<string, Effort[]>() // per "<series or all>|<col>", the expansion cells to fold in

  for (const expansion of expansions.filter((e) => e.openable && !e.promo && e.packStructure)) {
    const seen = new Set<number>()
    const missing = availableCards.filter(
      (c) => c.expansion === expansion.id && !owned.has(c.internal_id) && c.rarity !== 'P' && !seen.has(c.internal_id) && seen.add(c.internal_id),
    )
    if (missing.length === 0) {
      continue
    }
    const byRarity = Object.groupBy(missing, (c) => c.rarity) as Partial<Record<Rarity, Card[]>>
    const cells: [string, Card[]][] = [
      ...Object.entries(byRarity).map(([r, cards]) => [r, cards ?? []] as [string, Card[]]),
      ['all', missing.filter((c) => allScope.includes(c.rarity))],
    ]
    for (const [col, cards] of cells) {
      if (cards.length === 0) {
        continue
      }
      const curve = expansionFinish(expansion, cards, deckbuilding)
      const effort: Effort = { curve, mix: finishPackMix(expansion, curve), p50: curve.p50, capped: curve.p50 === undefined, noPacks: curve.cards === 0 }
      efforts.set(`${expansion.id}|${col}`, effort)
      for (const row of [seriesRow(seriesOf(expansion.id as ExpansionId)), 'all']) {
        const key = `${row}|${col}`
        totals.set(key, [...(totals.get(key) ?? []), effort])
      }
    }
  }

  for (const [key, parts] of totals) {
    const live = parts.filter((e) => !e.noPacks)
    if (live.length === 0) {
      efforts.set(key, { noPacks: true })
    } else {
      const capped = live.some((e) => e.capped)
      efforts.set(key, { p50: capped ? undefined : live.reduce((sum, e) => sum + (e.p50 ?? 0), 0), capped, expansions: live.length })
    }
  }
  return efforts
}

export const isTotalRow = (row: string) => row === 'all' || isSeriesRow(row)
