import { ArrowLeftRight, ChevronDown, Trophy } from 'lucide-react'
import { type Ref, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { CardThumb } from '@/components/CardThumb'
import { TierChip } from '@/components/TierChip'
import { getExpansionById } from '@/lib/CardsDB'
import type { FrontierDriver, FrontierPack } from '@/lib/packFrontier'
import type { TradeOpportunity } from '@/lib/packTrade'
import { cn, getCardNameByLang } from '@/lib/utils'
import { demandScore, getCardValue } from '@/lib/ValueDB'
import { packArtworkUrl } from '@/pages/overview/components/BestPackCard'
import { useSelectedCard } from '@/services/collection/useCollection'
import { cardTier } from '../types'

const number = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 3 })
export const metric = (x: number) => number.format(x)
const percent = (x: number) => (x < 1 && x > 0.999 ? '>99.9%' : `${metric(x * 100)}%`)
type Details = Map<number, TradeOpportunity>
interface Props {
  ref: Ref<HTMLElement>
  points: FrontierPack[]
  pack: FrontierPack
  pick?: FrontierPack
  onSelect: (id: string) => void
  details?: Details
}

export function FrontierInspector({ ref, points, pack, pick, onSelect, details }: Props) {
  const { t } = useTranslation(['common/packs', 'common/sets'])
  const [versus, compare] = useState<string>()
  const name = (p: FrontierPack) => t(p.packName, { ns: 'common/packs' })
  const recommended = pack.id === pick?.id
  const other = points.find((p) => p.id === (versus ?? pick?.id) && p.id !== pack.id)
  const source = getExpansionById(pack.expansionId).packs.find((p) => p.name === pack.packName)
  const art = source && packArtworkUrl(source)
  return (
    <aside ref={ref} className="min-w-0 border-t border-neutral-800 lg:border-t-0 lg:border-l">
      <div
        className="relative isolate flex min-h-28 flex-col justify-center overflow-hidden px-4 py-3 lg:rounded-tr-2xl"
        style={{
          backgroundImage: `radial-gradient(ellipse at 87% 55%, ${pack.color}66, transparent 74%), linear-gradient(120deg, ${pack.color}20, transparent)`,
        }}
      >
        {art && (
          <img
            key={pack.id}
            src={art}
            alt=""
            className="absolute -right-1 -z-10 h-[115%] w-[40%] object-contain drop-shadow-xl motion-safe:animate-in motion-safe:fade-in"
          />
        )}
        <p className={cn('flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider', recommended ? 'text-amber-300' : 'text-cyan-200')}>
          {recommended ? (
            <>
              <Trophy className="size-3.5" />
              Recommended
            </>
          ) : pack.efficient ? (
            'Efficient pack'
          ) : (
            'Selected pack'
          )}
        </p>
        <label className="relative mt-1 flex w-fit max-w-[70%] items-center focus-within:ring-2 gap-1 text-xl font-semibold leading-tight">
          {name(pack)} <ChevronDown className="size-4 shrink-0" />
          <select
            aria-label="Inspect pack"
            className="absolute inset-0 w-full cursor-pointer opacity-0"
            value={pack.id}
            onChange={(e) => onSelect(e.target.value)}
          >
            {points.map((p) => (
              <option key={p.id} value={p.id}>
                {name(p)} · {p.expansionId}
              </option>
            ))}
          </select>
        </label>
        <p className="mt-1 max-w-[68%] text-xs text-neutral-300">
          {t(pack.expansionName, { ns: 'common/sets' })} · {pack.expansionId}
        </p>
      </div>
      <div className="space-y-4 p-4">
        <dl className="grid grid-cols-3 gap-1 text-xs text-neutral-400">
          {Object.entries({ 'New / pack': metric(pack.expectedNew), 'Value / pack': metric(pack.value), 'Odds of new': percent(pack.perPack) }).map(
            ([key, value]) => (
              <div key={key}>
                <dt>{key}</dt>
                <dd className="mt-0.5 text-lg font-semibold text-neutral-100 tabular-nums sm:text-xl">{value}</dd>
              </div>
            ),
          )}
        </dl>
        {details && (
          <div className="space-y-1.5">
            <div className="flex h-1.5 overflow-hidden rounded-full bg-neutral-800">
              {pack.value > 0 && (
                <>
                  <span className="bg-teal-300 transition-[width] motion-reduce:transition-none" style={{ width: `${(100 * pack.weighted) / pack.value}%` }} />
                  <span className="flex-1 bg-violet-400" />
                </>
              )}
            </div>
            <div className="flex flex-wrap justify-between gap-1 text-xs tabular-nums">
              <span className="text-teal-200">{metric(pack.weighted)} direct</span>
              <span className="text-violet-300">+{metric(pack.tradePotential)} trade potential</span>
            </div>
          </div>
        )}
        <div>
          <label className="flex items-center gap-2 text-xs text-neutral-400">
            <ArrowLeftRight className="size-4 shrink-0" />
            Compare with
            <select
              className="min-h-9 min-w-0 flex-1 cursor-pointer rounded-md border border-neutral-700 bg-neutral-800 px-2 text-sm text-neutral-200"
              value={other?.id ?? ''}
              onChange={(e) => compare(e.target.value)}
            >
              <option value="">Choose a pack</option>
              {points
                .filter((p) => p.id !== pack.id)
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {name(p)} · {p.expansionId}
                  </option>
                ))}
            </select>
          </label>
          {other && (
            <div className="mt-2 rounded-lg bg-black/20 px-3 py-2 text-xs text-neutral-400">
              <p className="mb-1 flex items-center gap-2 font-medium text-neutral-200">
                <span className="min-w-0 flex-1 truncate">{name(pack)} vs.</span>
                <span className="max-w-24 truncate">{name(other)}</span>
                <span className="w-20 text-right">Change</span>
              </p>
              <Delta title="New cards" value={pack.expectedNew - other.expectedNew} base={other.expectedNew} />
              <Delta title="Direct value" value={pack.weighted - other.weighted} base={other.weighted} />
              {details && <Delta title="Trade potential" value={pack.tradePotential - other.tradePotential} base={other.tradePotential} />}
              {details && <Delta title="Total value" value={pack.value - other.value} base={other.value} />}
              <Delta title="Odds of new" value={(pack.perPack - other.perPack) * 100} base={other.perPack} odds />
            </div>
          )}
        </div>
        <DriverList key={`${pack.id}-${Boolean(details)}`} pack={pack} details={details} />
      </div>
    </aside>
  )
}

function Delta({ title, value, base, odds = false }: { title: string; value: number; base: number; odds?: boolean }) {
  return (
    <div className="flex items-center gap-2 py-0.5 tabular-nums">
      <span className="flex-1">{title}</span>
      <span>{odds ? percent(base) : metric(base)}</span>
      <span className={cn('min-w-20 text-right', value > 0 ? 'text-emerald-300' : value < 0 ? 'text-rose-300' : 'text-neutral-300')}>
        {value === 0 ? 'Same' : `${value > 0 ? '+' : '−'}${metric(Math.abs(value))}${odds ? ' pp' : ''}`}
      </span>
    </div>
  )
}

function DriverList({ pack, details }: { pack: FrontierPack; details?: Details }) {
  const options = { 'New cards': pack.newDrivers, 'Direct value': pack.valueDrivers, Duplicates: pack.tradeDrivers }
  const [tab, setTab] = useState<keyof typeof options>(details && pack.tradePotential ? 'Duplicates' : pack.weighted ? 'Direct value' : 'New cards')
  const drivers = options[tab]
  return (
    <div>
      <div className="flex flex-wrap gap-3 border-b border-neutral-800 text-xs">
        {(Object.keys(options) as (keyof typeof options)[])
          .filter((k) => k !== 'Duplicates' || details)
          .map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={tab === k}
              onClick={() => setTab(k)}
              className={cn(
                'cursor-pointer border-b-2 py-2 font-medium',
                tab === k ? 'border-teal-300 text-neutral-100' : 'border-transparent text-neutral-400 hover:text-neutral-200',
              )}
            >
              {k}
            </button>
          ))}
      </div>
      {!drivers.length ? (
        <p className="mt-3 text-sm text-neutral-400">
          {tab === 'Duplicates' ? 'No duplicate adds a trade here.' : tab === 'Direct value' ? 'No ranked missing cards here.' : 'No new cards here.'}
        </p>
      ) : (
        <div key={tab} className="max-h-60 overflow-y-auto [scrollbar-width:thin]">
          {drivers.map((d) => (
            <DriverRow key={d.card.internal_id} driver={d} trade={tab === 'Duplicates' ? details?.get(d.card.internal_id) : undefined} />
          ))}
        </div>
      )}
    </div>
  )
}

function DriverRow({ driver, trade }: { driver: FrontierDriver; trade?: TradeOpportunity }) {
  const { i18n } = useTranslation()
  const { setSelectedCardId } = useSelectedCard()
  const { card, chance, share } = driver
  const tier = cardTier(card)
  const partnerTier = trade && cardTier(trade.partner)
  const value = getCardValue(card.card_id)
  const name = getCardNameByLang(card, i18n.language)
  return (
    <div className="flex items-center gap-2.5 border-b border-neutral-800/80 py-2.5 text-xs last:border-0">
      <CardThumb card={card} className="w-9 shrink-0" onClick={() => setSelectedCardId(card.internal_id)} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setSelectedCardId(card.internal_id)}
            className="cursor-pointer truncate font-medium text-neutral-100 hover:underline"
          >
            {name}
          </button>
          {tier && <TierChip tier={tier} className="shrink-0" />}
          <span className="ml-auto shrink-0 text-neutral-300 tabular-nums">{percent(share)} share</span>
        </div>
        <p className="mt-0.5 text-neutral-400">
          {card.rarity} · {percent(chance)} pull{trade && <> · {metric(demandScore(value))} wishes/offer</>}
        </p>
        {trade && (
          <>
            <Link className="mt-1 block text-violet-300 hover:underline" to={`/trade/check?give=${card.card_id}&get=${trade.partner.card_id}`}>
              ↔ {getCardNameByLang(trade.partner, i18n.language)} {partnerTier && <TierChip tier={partnerTier} className="inline-flex align-middle" />} ·{' '}
              {trade.dust ? `${trade.dust.toLocaleString('en-US')} Shinedust` : 'Free'}
            </Link>
            {trade.target !== trade.partner && <p className="text-neutral-400">Frees a spare for {getCardNameByLang(trade.target, i18n.language)}</p>}
          </>
        )}
      </div>
    </div>
  )
}
