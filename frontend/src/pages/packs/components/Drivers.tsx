// Personal fork: "Driven by" — the few cards a pack's score mostly comes from, each with its share, so a ranking can be
// checked at a glance (a pack can lead on two common ◊◊◊ you're missing rather than on its rare cards).
import { useTranslation } from 'react-i18next'
import { TierChip } from '@/components/TierChip'
import { cn, getCardNameByLang } from '@/lib/utils'
import { useSelectedCard } from '@/services/collection/useCollection'
import { cardTier, driversOf, type PackRow, type Rank, tierChipTitle } from '../types'

export function Drivers({ pack, rank, count = 3, className }: { pack: PackRow; rank: Rank; count?: number; className?: string }) {
  const { i18n } = useTranslation()
  const { setSelectedCardId } = useSelectedCard()
  const drivers = driversOf(pack, rank).slice(0, count)
  if (drivers.length === 0) {
    return null
  }
  return (
    <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-neutral-400', className)}>
      <span className="text-neutral-500">Driven by</span>
      {drivers.map(({ card, share }) => {
        const tier = cardTier(card)
        return (
          <button
            key={card.card_id}
            type="button"
            onClick={() => setSelectedCardId(card.internal_id)}
            className="flex cursor-pointer items-center gap-1 hover:text-neutral-200"
          >
            <span className="max-w-[9rem] truncate">{getCardNameByLang(card, i18n.language)}</span>
            <span className="text-neutral-500">{card.rarity}</span>
            {tier && (
              <span title={tierChipTitle(card)}>
                <TierChip tier={tier} />
              </span>
            )}
            <span className="tabular-nums text-neutral-300">{Math.round(100 * share)}%</span>
          </button>
        )
      })}
    </p>
  )
}
