// Personal fork: "best pick" banner — the answer for the current filters without scanning the grid.
import { Trophy } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CardThumb, SetLogo } from '@/components/CardThumb'
import { TierChip } from '@/components/TierChip'
import { ownsCard } from '@/lib/packValue'
import { getCardNameByLang } from '@/lib/utils'
import { useSelectedCard } from '@/services/collection/useCollection'
import { useMainWithAlt } from '@/services/profile/useProfileCollection'
import {
  cardTier,
  describeTarget,
  gives,
  newPerPack,
  otherStats,
  type PackRow,
  packOdds,
  type Rank,
  scoreOf,
  showRarity,
  type TargetFilters,
  topHits,
  valueScaleTitle,
  valueStat,
} from '../types'
import { Drivers } from './Drivers'
import { OtherStats } from './OtherStats'

// within this share of the best pack, the order between the two is down to small differences in the odds
const CLOSE_CALL = 0.05

interface Props {
  pack: PackRow
  next?: PackRow // the runner-up, for "close call"
  filters: TargetFilters
  rank: Rank
  canWeigh: boolean
  children?: ReactNode // "how many packs until…", under the pick it's about
}

export function PackSummary({ pack, next, filters, rank, canWeigh, children }: Props) {
  const { t, i18n } = useTranslation(['common/sets', 'common/packs'])
  const { data: collection } = useMainWithAlt()
  const { setSelectedCardId } = useSelectedCard()
  // the best card that counts for these filters; the pack's top card when none does
  const highlight = pack.wanted[0] ?? pack.best
  const highlightTier = cardTier(highlight)
  const completion = rank === 'new'
  const quality = rank === 'value'
  const perPack = newPerPack(pack.expectedNew)
  const value = valueStat(pack.weighted)
  const others = otherStats(pack, rank, canWeigh, collection !== undefined)
  const top = scoreOf(pack, rank)
  const gap = next && top > 0 ? 1 - scoreOf(next, rank) / top : undefined

  return (
    <section
      className="mb-6 rounded-xl border border-neutral-800 p-4 sm:p-5"
      style={{ background: `linear-gradient(120deg, ${pack.color}33, transparent 70%)` }}
    >
      <div className="flex items-center gap-4 sm:gap-6">
        <div className="min-w-0 flex-1">
          <p className="mb-1 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wider text-amber-400">
            <Trophy className="size-3.5" />{' '}
            {completion
              ? `Best pack to complete ${filters.rarity === 'all' ? 'your collection' : `your ${showRarity(filters.rarity)}`}`
              : quality
                ? 'Best value'
                : 'Best chance'}
          </p>
          <div className="flex items-center gap-3">
            <SetLogo expansionId={pack.expansionId} className="hidden h-10 max-w-[90px] sm:block" />
            <div className="min-w-0">
              <h2 className="truncate text-xl font-semibold sm:text-2xl">{t(pack.packName, { ns: 'common/packs' })}</h2>
              <p className="truncate text-sm text-neutral-400">{t(pack.expansionName, { ns: 'common/sets' })}</p>
            </div>
          </div>
          <p className="mt-3 text-sm text-neutral-200">
            {completion ? (
              pack.missing > 0 ? (
                <>
                  <span className="font-semibold">{perPack.stat}</span> {perPack.caption}
                  <span className="text-neutral-400">
                    {' '}
                    · {pack.missing} left, {pack.owned} / {pack.cards.length} owned
                  </span>
                </>
              ) : (
                'You own every card here. Pick another rarity or series.'
              )
            ) : quality && pack.weighted > 0 ? (
              <span title={valueScaleTitle}>
                <span className="font-semibold">{value.stat}</span> {value.caption}
                <span className="text-neutral-400"> · from {describeTarget(filters)}</span>
              </span>
            ) : pack.perPack > 0 ? (
              <>
                <span className="font-semibold">{packOdds(pack.perPack)}</span> {gives(pack.perPack)} {describeTarget(filters)}
                <span className="text-neutral-400"> ({pack.wanted.length} in this pack)</span>
              </>
            ) : (
              `No pack here gives ${describeTarget(filters)}. Try a lower tier, another style or series.`
            )}
          </p>
          {others.length > 0 && <OtherStats parts={others} className="mt-1 text-neutral-400" />}
          <Drivers pack={pack} rank={rank} className="mt-1.5" />
          {next && gap !== undefined && gap < CLOSE_CALL && (
            <p className="mt-1.5 text-xs text-amber-300/90">
              Close call: #2 {t(next.packName, { ns: 'common/packs' })} ({t(next.expansionName, { ns: 'common/sets' })}) is{' '}
              {gap < 0.005 ? 'level with it' : `within ${Math.max(1, Math.round(100 * gap))}%`}.
            </p>
          )}
          {quality && pack.perPack > 0 && pack.topOdds.length > 0 && (
            <p className="mt-1 text-sm text-neutral-200 tabular-nums">
              <span className="text-neutral-400">Top hits:</span> {topHits(pack)}
            </p>
          )}
          {!completion && (
            <p className="mt-1 flex items-center gap-1.5 text-xs text-neutral-400">
              <span className="truncate">
                {highlight === pack.wanted[0] ? (filters.onlyMissing ? "Best card you're missing" : 'Best matching card') : 'Top card'}:{' '}
                {getCardNameByLang(highlight, i18n.language)}
              </span>
              {highlightTier && <TierChip tier={highlightTier} className="shrink-0" />}
            </p>
          )}
        </div>
        <CardThumb
          card={highlight}
          owned={ownsCard(collection, highlight)}
          className="w-24 shrink-0 shadow-lg sm:w-28"
          onClick={() => setSelectedCardId(highlight.internal_id)}
        />
      </div>
      {children}
    </section>
  )
}
