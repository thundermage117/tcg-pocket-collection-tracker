import { ChevronDown, ChevronRight, CircleHelp, X } from 'lucide-react'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from 'react-responsive'
import { useNavigate } from 'react-router'
import { Tooltip } from 'react-tooltip'
import { SetLogo } from '@/components/CardThumb'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { formatRarity } from '@/components/utils'
import { expansions, getExpansionById } from '@/lib/CardsDB.ts'
import { tiers } from '@/lib/rankings'
import { getCellEffort } from '@/pages/overview/cellEffort'
import { MissingThumbs } from '@/pages/overview/components/MissingThumbs'
import { type MapSet, PackValueMap, tierOf } from '@/pages/overview/components/PackValueMap'
import {
  type Cell,
  type CellMode,
  cellSwatch,
  countByCell,
  describeEffort,
  formatChance,
  formatEffort,
  formatLeft,
  formatPct,
  isNearlyDone,
  isSeriesRow,
  legend,
  type MapSize,
  missingByCell,
  rarityFamily,
  rarityLabel,
  type Selection,
  seriesOf,
  seriesRow,
  swatches,
} from '@/pages/overview/heatmapCells'
import { bestChance, type PackChance } from '@/pages/overview/packChances'
import { getPackTierMap } from '@/pages/overview/packMap'
import type { ValueOption } from '@/pages/overview/valueTiers'
import { type Card, type ExpansionId, type Pack, type Rarity, rarities } from '@/types'
import './heatmap.css'

// Which series are open, kept across visits. Until one is toggled, only the newest is: older series are mostly finished
// and each new expansion would otherwise make the table one row longer.
const openSeriesKey = 'overview-open-series'
function loadOpenSeries(): string[] | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(openSeriesKey) ?? 'null')
    return Array.isArray(saved) ? saved.filter((s) => typeof s === 'string') : undefined
  } catch {
    return undefined
  }
}

interface Props {
  availableCards: Card[]
  collectedCards: Card[]
  chances: Map<ExpansionId, PackChance[]>
  cellMode: CellMode
  setCellMode: (mode: CellMode) => void
  sortByValue: boolean // the overview's Value filter is on
  rarity: Rarity[] // the overview's rarity filter, carried to Rankings when a pack map block opens its tier
  value: ValueOption // the overview's Value filter, for the pack map's sentences
  deckbuildingMode: boolean // the overview's deckbuilding filter, for the packs / odds cells
}

export function CompletionHeatmap({ availableCards, collectedCards, chances, cellMode, setCellMode, sortByValue, rarity, value, deckbuildingMode }: Props) {
  const { t } = useTranslation(['common/sets', 'common/packs'])
  const navigate = useNavigate()
  const isMobile = useMediaQuery({ query: '(max-width: 767px)' }) // tailwind "md"
  const [selected, setSelected] = useState<Selection | null>(null)
  // Desktop: the hovered cell lights up its set and rarity headers, so a cell 15 columns in is easy to place
  const [hovered, setHovered] = useState<{ row: string; col: string } | null>(null)
  const headerLit = 'rounded bg-neutral-600/70 text-white'
  // The pack value map is local: Overview owns cellMode (it lives in the URL) and only knows 'pct' | 'left'. Phones keep
  // the grid, where thirty-odd packs would shrink the smaller ones' tiles to slivers below a usable tap target.
  const [mapOn, setMapOn] = useState(false)
  const [mapSize, setMapSize] = useState<MapSize>('missing')
  const showMap = mapOn && !isMobile
  // The map's key picks out one tier across every pack: hovering previews it, a click pins it until clicked again
  const [hoverTier, setHoverTier] = useState<number>()
  const [pinnedTier, setPinnedTier] = useState<number>()
  const focusTier = hoverTier ?? pinnedTier

  // Scroll state drives the right-edge fade and the pinned column's shadow
  const scrollRef = useRef<HTMLDivElement>(null)
  const [scroll, setScroll] = useState({ start: false, end: false })
  const updateScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    const next = { start: el.scrollLeft > 0, end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1 }
    setScroll((prev) => (prev.start === next.start && prev.end === next.end ? prev : next))
  }, [])
  useEffect(() => {
    const el = scrollRef.current
    if (!el) {
      return
    }
    updateScroll()
    const observer = new ResizeObserver(updateScroll)
    observer.observe(el)
    if (el.firstElementChild) {
      observer.observe(el.firstElementChild)
    }
    return () => observer.disconnect()
  }, [updateScroll])

  const openable = expansions.filter((e) => e.openable)
  // Memoized: scrolling and selecting re-render the table
  const { available, collected, missingCards } = useMemo(() => {
    const openableIds = new Set(expansions.filter((e) => e.openable).map((e) => e.id))
    const openableAvailable = availableCards.filter((c) => openableIds.has(c.expansion))
    const openableCollected = collectedCards.filter((c) => openableIds.has(c.expansion))
    return {
      available: countByCell(openableAvailable),
      collected: countByCell(openableCollected),
      missingCards: missingByCell(openableAvailable, openableCollected),
    }
  }, [availableCards, collectedCards])
  // odds are a pull rate per missing card, so they're only worked out while the map is on (its sizes and hover text use them)
  // packs to finish / odds per cell: pull rates per missing card, so only worked out while one of those modes is on
  const effortMode = cellMode === 'packs' || cellMode === 'odds' ? cellMode : undefined
  const efforts = useMemo(
    () => (effortMode && !showMap ? getCellEffort(availableCards, collectedCards, deckbuildingMode, effortMode, rarity) : undefined),
    [availableCards, collectedCards, deckbuildingMode, effortMode, rarity, showMap],
  )
  const effortText = (row: string, col: string) =>
    effortMode ? describeEffort(effortMode, efforts?.get(`${row}|${col}`), (name) => t(name, { ns: 'common/packs' })) : ''
  const packGaps = useMemo(() => getPackTierMap(availableCards, collectedCards, showMap), [availableCards, collectedCards, showMap])

  const cell = (row: string, col: string): Cell | undefined => {
    const n = available.get(`${row}|${col}`) ?? 0
    return n === 0 ? undefined : { collected: collected.get(`${row}|${col}`) ?? 0, available: n }
  }

  const columns = rarities.filter((r) => available.has(`all|${r}`))
  const familyStarts = new Set(columns.filter((r, i) => i > 0 && rarityFamily(columns[i - 1]) !== rarityFamily(r)))
  const cellPad = (col: Rarity | 'all') => (col !== 'all' && familyStarts.has(col) ? 'py-0.5 pr-0.5 pl-2' : 'p-0.5')
  const rows = openable.toReversed()
  // newest series first, each with its expansions newest first
  const seriesGroups = [...new Set(rows.map((e) => seriesOf(e.id)))].map((series) => ({ series, sets: rows.filter((e) => seriesOf(e.id) === series) }))
  const [savedOpen, setOpenSeries] = useState(() => loadOpenSeries() ?? seriesGroups.slice(0, 1).map((g) => g.series))
  // a series of one expansion has no summary row (it would repeat the expansion's), so it's always open
  const openSeries = [...savedOpen, ...seriesGroups.filter((g) => g.sets.length === 1).map((g) => g.series)]
  const toggleSeries = (series: string) => {
    const next = savedOpen.includes(series) ? savedOpen.filter((s) => s !== series) : [...savedOpen, series]
    setOpenSeries(next)
    try {
      localStorage.setItem(openSeriesKey, JSON.stringify(next))
    } catch {
      // storage unavailable: the choice lasts for this visit
    }
  }
  // the rows on screen, top to bottom, for the cells' entrance wave
  const visibleRows = seriesGroups.flatMap((g) => [
    ...(g.sets.length > 1 ? [seriesRow(g.series)] : []),
    ...(openSeries.includes(g.series) ? g.sets.map((e) => e.id as string) : []),
  ])

  const mapSets = (): MapSet[] => rows.map((e) => ({ id: e.id, name: setName(e.id), packs: packGaps.get(e.id) ?? [] }))
  // the tiers the map has blocks for, for its key
  const mapTiers = [...new Set([...packGaps.values()].flat().flatMap((p) => p.byTier.map((t) => t.tier)))].toSorted((a, b) => a - b)

  const setName = (row: string) =>
    row === 'all'
      ? 'All expansions'
      : isSeriesRow(row)
        ? t(`series-${row.slice(2)}`, { ns: 'common/sets', defaultValue: `Series ${row.slice(2)}` })
        : t(getExpansionById(row as ExpansionId).name, { ns: 'common/sets' })
  const packName = (pack: Pack) => t(pack.name, { ns: 'common/packs' })

  const bestInRow = (row: ExpansionId) => bestChance(chances.get(row) ?? [])
  // a closed series still names its best pack, so collapsing never hides where to open
  const bestInSeries = (sets: { id: ExpansionId }[]) => {
    const best = bestChance(sets.flatMap((e) => chances.get(e.id) ?? []))
    const row = best && sets.find((e) => chances.get(e.id)?.includes(best))?.id
    return best && row && best.pct > 0 ? { row, chance: best } : undefined
  }

  // the missing cards behind a cell, on the page built for ticking them off (pages/gaps)
  const openCollection = (expansion: string, rarity: Rarity | 'all', pack?: string) => {
    const params = new URLSearchParams({ set: expansion })
    if (pack) {
      params.set('pack', pack)
    }
    if (rarity !== 'all') {
      params.set('rarity', rarity)
    }
    navigate(`/gaps?${params}`)
  }
  // Rankings has no pack filter, so a tier block opens the set's missing cards of that tier (like the Value tiers tile)
  const openTier = (expansion: ExpansionId, tier: number) => {
    const params = new URLSearchParams({ tab: 'wanted', missing: '1', set: expansion, tier: tiers[tier].name })
    if (rarity.length > 0) {
      params.set('rarity', rarity.join(','))
    }
    navigate(`/rankings?${params}`)
  }
  const openPack = (row: ExpansionId, c: PackChance) => openCollection(row, 'all', (chances.get(row)?.length ?? 0) > 1 ? c.pack.name : undefined)

  const isSelected = (row: string, col: Selection['col']) => selected?.row === row && selected.col === col
  const toggle = (sel: Selection) => setSelected(isSelected(sel.row, sel.col) ? null : sel)
  const selectedRing = 'outline-2 outline-offset-1 outline-neutral-100'

  const stickyCol = `sticky left-0 z-10 bg-neutral-800 transition-shadow ${scroll.start ? 'shadow-[6px_0_6px_-4px_rgb(0_0_0/0.7)]' : ''}`

  // Desktop: every pack's chance as a chip at the end of the row
  const renderChances = (row: ExpansionId) => {
    const packs = chances.get(row) ?? []
    const best = bestInRow(row)
    return (
      <td className="hidden pl-2 md:table-cell">
        <div className="flex gap-1">
          {packs.map((c) => {
            const owned = packs.length > 1 ? ` · ${c.collected} / ${c.available} owned` : ''
            // With a choice of packs, the best one glows in its pack colour and the rest step back
            const isBest = c === best && c.pct > 0
            const choice = packs.length > 1
            return (
              <button
                key={c.pack.name}
                type="button"
                className={`flex items-center gap-1 rounded bg-neutral-700/50 px-1.5 py-1.5 text-xs tabular-nums whitespace-nowrap hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-neutral-200 ${isBest ? 'font-semibold' : ''} ${choice && !isBest ? 'text-neutral-400' : ''}`}
                style={choice && isBest ? { boxShadow: `inset 0 0 0 1px ${c.pack.color}99, 0 0 10px -3px ${c.pack.color}` } : undefined}
                onClick={() => openPack(row, c)}
                data-tooltip-id="completion-heatmap"
                data-tooltip-content={`${packName(c.pack)}: ${formatChance(c.pct)} chance of a new card${owned}`}
                aria-label={`${packName(c.pack)}: ${formatChance(c.pct)} chance of a new card`}
              >
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: c.pack.color }} />
                <span>{formatChance(c.pct)}</span>
              </button>
            )
          })}
        </div>
      </td>
    )
  }

  // Mobile: only the best pack's chance, right next to the set code; tap for every pack
  const renderBestChance = (row: ExpansionId) => {
    const best = bestInRow(row)
    return (
      <td className="p-0.5 md:hidden">
        {best && (
          <button
            type="button"
            className={`flex min-h-8 w-full items-center justify-center gap-1 rounded bg-neutral-700/50 px-1.5 text-xs tabular-nums whitespace-nowrap ${isSelected(row, 'packs') ? selectedRing : ''}`}
            onClick={() => toggle({ row, col: 'packs' })}
            aria-label={`${setName(row)}: best pack ${formatChance(best.pct)} chance of a new card`}
          >
            <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: best.pack.color }} />
            <span>{formatChance(best.pct)}</span>
          </button>
        )}
      </td>
    )
  }

  const renderCell = (row: string, col: Rarity | 'all', isTotal = false) => {
    const c = cell(row, col)
    if (!c) {
      // No cards of this rarity in the set, which a blank would make look like missing data
      return (
        <td key={col} className={`${cellPad(col)} text-center text-neutral-600 text-xs`}>
          –
        </td>
      )
    }
    const missing = c.available - c.collected
    const label = col === 'all' ? setName(row) : `${setName(row)} ${col}`
    const effort = efforts?.get(`${row}|${col}`)
    const swatch = cellSwatch(c, cellMode, effort)
    const effortLine = missing > 0 ? effortText(row, col) : ''
    // Finished cells get the foil; its sweeps run as a wave from the top-left corner down to the totals
    const wave = (row === 'all' ? visibleRows.length : visibleRows.indexOf(row)) + (col === 'all' ? columns.length : columns.indexOf(col))
    const series = isSeriesRow(row) ? row.slice(2) : undefined
    return (
      <td key={col} className={cellPad(col)}>
        <button
          type="button"
          className={`relative min-h-8 w-full min-w-11 rounded text-xs tabular-nums transition-[filter] md:hover:brightness-125 focus-visible:outline-2 focus-visible:outline-neutral-200 md:min-h-0 md:py-1.5 ${isTotal ? 'font-semibold' : ''} ${isSelected(row, col) ? selectedRing : ''} ${swatch === 'done' ? 'heat-foil' : ''} heat-in`}
          style={{ ...swatches[swatch], ['--foil-delay' as string]: `${wave * 0.12}s`, ['--in-delay' as string]: `${wave * 0.02}s` }}
          // the collection can't filter by series, so a series' cells open or close it instead
          onClick={() => (series ? toggleSeries(series) : isMobile ? toggle({ row, col }) : openCollection(row, col))}
          onMouseEnter={isMobile ? undefined : () => setHovered({ row, col })}
          onMouseLeave={isMobile ? undefined : () => setHovered(null)}
          data-tooltip-id={isMobile ? undefined : 'completion-heatmap'}
          data-tooltip-content={`${label}: ${c.collected} / ${c.available}${missing > 0 ? ` · ${missing} missing` : ' · complete'}${effortLine ? ` · ${effortLine}` : ''}`}
          data-cell={`${row}|${col}`}
          aria-label={`${label}: ${c.collected} of ${c.available} collected`}
        >
          {effortMode ? formatEffort(c, effortMode, effort) : cellMode === 'left' ? formatLeft(c) : formatPct(c)}
          {isNearlyDone(col, c) && <span className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-400" />}
        </button>
      </td>
    )
  }

  const renderDetails = () => {
    if (!isMobile || !selected) {
      return null
    }
    const header = (title: string) => (
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="font-semibold text-sm">
          {selected.row !== 'all' && <span className="mr-1.5 text-neutral-400 tabular-nums">{selected.row}</span>}
          {title}
        </p>
        <button type="button" className="-m-1.5 p-1.5 text-neutral-400" onClick={() => setSelected(null)} aria-label="Close">
          <X className="size-4" />
        </button>
      </div>
    )

    let body: React.ReactNode
    if (selected.col === 'packs') {
      const row = selected.row
      const packs = chances.get(row) ?? []
      const best = bestInRow(row)
      body = (
        <>
          {header(`${setName(row)} · chance of a new card`)}
          <ul className="flex flex-col gap-1">
            {packs.map((c) => (
              <li key={c.pack.name}>
                <button
                  type="button"
                  className="flex min-h-10 w-full items-center gap-2 rounded bg-neutral-800 px-2 text-left text-sm"
                  onClick={() => openPack(row, c)}
                >
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: c.pack.color }} />
                  <span className={`grow truncate ${c === best && c.pct > 0 ? 'font-semibold' : ''}`}>{packName(c.pack)}</span>
                  {packs.length > 1 && (
                    <span className="text-neutral-400 text-xs tabular-nums">
                      {c.collected} / {c.available}
                    </span>
                  )}
                  <span className="w-12 text-right tabular-nums">{formatChance(c.pct)}</span>
                  <ChevronRight className="size-4 shrink-0 text-neutral-500" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )
    } else {
      const c = cell(selected.row, selected.col)
      if (!c) {
        return null
      }
      const missing = c.available - c.collected
      const { row, col } = selected
      const thumbs = missingCards.get(`${row}|${col}`) ?? []
      body = (
        <>
          {header(`${setName(row)} · ${rarityLabel(col)}`)}
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-neutral-300 text-sm tabular-nums">
                {c.collected} / {c.available} owned · {missing > 0 ? `${missing} missing` : 'complete'}
              </p>
              {missing > 0 && effortMode && <p className="mt-0.5 text-neutral-400 text-xs">{effortText(row, col)}</p>}
            </div>
            {missing > 0 && (
              <button
                type="button"
                className="flex min-h-10 shrink-0 items-center gap-1 rounded bg-neutral-100 px-3 font-semibold text-neutral-900 text-sm"
                onClick={() => openCollection(row, col)}
              >
                View missing
                <ChevronRight className="size-4" />
              </button>
            )}
          </div>
          {thumbs.length > 0 && <MissingThumbs cards={thumbs} missing={missing} className="mt-2" />}
        </>
      )
    }

    return (
      <div className="sticky bottom-19 z-20 lg:bottom-3 mt-3 rounded-lg border border-neutral-600 bg-neutral-900/95 p-3 shadow-lg backdrop-blur">{body}</div>
    )
  }

  if (columns.length === 0) {
    return null
  }

  const help = showMap
    ? `${
        mapSize === 'odds'
          ? 'Big = worth opening now: size is how many new cards one pack gives you on average. Rare cards barely count, since you seldom pull them; "1/50" means one in every 50 packs.'
          : "Big = lots left to collect: size is how many cards you're still missing from the pack."
      } Colours are value tiers. Click a block to open its tier on Rankings.`
    : `${
        cellMode === 'packs'
          ? `Packs until a 50% chance the cell is finished, opening whichever of the expansion's packs gives the most each time; ${rarity.length > 0 ? 'the last column counts the filtered rarities' : 'the last column counts ◊–◊◊◊◊ only, since ☆ and up would put every row in the thousands'}. Series rows add up their expansions. Trades and alt gifts aren't counted.`
          : cellMode === 'odds'
            ? "The best pack's chance of giving at least one card you're missing in the cell. Series rows show their best expansion."
            : ''
      } "New card" is the chance one pack gives a card you're missing. ${isMobile ? 'Tap a cell for details.' : 'Click a cell or a chance to see the cards.'} A series row opens its expansions.`

  return (
    <section className="mt-4 rounded-lg border border-neutral-700 bg-neutral-800 p-3 sm:p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <h2 className="font-semibold text-base sm:text-lg">{showMap ? "What's left, by pack" : 'Completion by rarity'}</h2>
          <ToggleGroup
            type="single"
            value={showMap ? 'map' : cellMode}
            onValueChange={(v) => {
              if (!v) {
                return
              }
              setMapOn(v === 'map')
              if (v !== 'map') {
                setCellMode(v as CellMode)
              }
            }}
            className="gap-0.5 rounded-md border-1 border-neutral-700 p-0.5"
            aria-label="Cells show"
          >
            <ToggleGroupItem value="pct" className="h-7 px-2 text-xs">
              %
            </ToggleGroupItem>
            <ToggleGroupItem value="left" className="h-7 px-2 text-xs">
              Cards left
            </ToggleGroupItem>
            <ToggleGroupItem value="packs" className="h-7 px-2 text-xs" title="Packs until a 50% chance it's finished">
              Packs to go
            </ToggleGroupItem>
            <ToggleGroupItem value="odds" className="h-7 px-2 text-xs" title="The best pack's chance of a card you're missing">
              Odds
            </ToggleGroupItem>
            {!isMobile && (
              <ToggleGroupItem value="map" className="h-7 px-2 text-xs" aria-label="Pack value map">
                Packs
              </ToggleGroupItem>
            )}
          </ToggleGroup>
          {showMap && (
            <ToggleGroup
              type="single"
              value={mapSize}
              onValueChange={(v) => v && setMapSize(v as MapSize)}
              className="gap-0.5 rounded-md border-1 border-neutral-700 p-0.5"
              aria-label="Pack size"
            >
              <span className="px-1.5 text-neutral-400 text-xs">Size by</span>
              <ToggleGroupItem value="missing" className="h-6 px-2 text-xs" title="How many cards you're still missing from each pack">
                Missing cards
              </ToggleGroupItem>
              <ToggleGroupItem value="odds" className="h-6 px-2 text-xs" title="How many new cards opening one pack gives you, on average">
                Per pack opened
              </ToggleGroupItem>
            </ToggleGroup>
          )}
          {/* the explanation, one hover or tap away, so the header stays one line above a table that's now a few rows */}
          <button
            type="button"
            className="-m-1.5 rounded p-1.5 text-neutral-400 hover:text-neutral-200 focus-visible:outline-2 focus-visible:outline-neutral-200"
            data-tooltip-id="completion-heatmap"
            data-tooltip-content={help}
            aria-label={help}
          >
            <CircleHelp className="size-4" />
          </button>
        </div>
        <ul className="flex flex-wrap items-center gap-x-3 gap-y-1 text-neutral-400 text-xs" aria-label="Colour key">
          {showMap ? (
            mapTiers.map((i) => (
              <li key={i}>
                <button
                  type="button"
                  className={`-mx-1 flex items-center gap-1 rounded px-1 py-0.5 transition-[opacity,background-color] hover:bg-neutral-700/60 ${pinnedTier === i ? 'bg-neutral-700 text-neutral-100' : ''} ${focusTier !== undefined && focusTier !== i ? 'opacity-50' : ''}`}
                  onMouseEnter={() => setHoverTier(i)}
                  onMouseLeave={() => setHoverTier(undefined)}
                  onFocus={() => setHoverTier(i)}
                  onBlur={() => setHoverTier(undefined)}
                  onClick={() => setPinnedTier(pinnedTier === i ? undefined : i)}
                  aria-pressed={pinnedTier === i}
                  aria-label={`Highlight ${tierOf(i).name} in every pack`}
                >
                  <span className="size-3 rounded-sm" style={{ backgroundColor: tierOf(i).color }} />
                  {tierOf(i).name}
                </button>
              </li>
            ))
          ) : (
            <>
              {legend[cellMode].map(([swatch, label]) => (
                <li key={swatch} className="flex items-center gap-1">
                  <span className="size-3 rounded-sm" style={{ backgroundColor: swatches[swatch].backgroundColor }} />
                  {label}
                </li>
              ))}
              <li className="flex items-center gap-1">
                <span className="size-1.5 rounded-full bg-amber-400" />
                1–2 tradable cards left
              </li>
            </>
          )}
        </ul>
      </div>
      {showMap && (
        <PackValueMap
          sets={mapSets()}
          chances={chances}
          best={bestChance([...chances.values()].flat())?.pack}
          focusTier={focusTier}
          fadeLow={!sortByValue}
          sizeBy={mapSize}
          value={value}
          rarity={rarity}
          packName={packName}
          onOpen={(expansion, pack) => openCollection(expansion, 'all', (chances.get(expansion)?.length ?? 0) > 1 ? pack.name : undefined)}
          onOpenTier={openTier}
        />
      )}
      {/* Hidden rather than unmounted under the map, so the scroll observer keeps watching the same element */}
      <div className={showMap ? 'hidden' : 'relative'}>
        <div ref={scrollRef} className="overflow-x-auto" onScroll={updateScroll}>
          <table className="w-full border-separate border-spacing-0">
            <thead>
              <tr>
                <th className={`${stickyCol} pr-2 text-left font-semibold text-neutral-400 text-xs uppercase tracking-wider`}>Expansion</th>
                <th className="px-0.5 pb-1 text-center font-semibold text-[10px] text-neutral-400 uppercase leading-tight md:hidden">New card</th>
                {columns.map((r) => (
                  <th
                    key={r}
                    className={`${familyStarts.has(r) ? 'pr-0.5 pl-2' : 'px-0.5'} pb-1 text-center font-normal text-neutral-300 text-xs whitespace-nowrap`}
                  >
                    {/* coloured like the rarity filter above, so ◊ / ☆ / ✵ read as groups */}
                    <span className={`px-1.5 py-0.5 transition-colors ${hovered?.col === r ? headerLit : ''}`}>{formatRarity(r)}</span>
                  </th>
                ))}
                <th />
                <th className="px-0.5 pb-1 text-center font-semibold text-neutral-400 text-xs uppercase tracking-wider">
                  <span className={`px-1.5 py-0.5 transition-colors ${hovered?.col === 'all' ? headerLit : ''}`}>All</span>
                </th>
                <th className="hidden pl-2 pb-1 text-left font-semibold text-neutral-400 text-xs uppercase tracking-wider whitespace-nowrap md:table-cell">
                  New card
                </th>
              </tr>
            </thead>
            <tbody>
              {seriesGroups.map(({ series, sets }, i) => {
                const key = seriesRow(series)
                const open = openSeries.includes(series)
                const Chevron = open ? ChevronDown : ChevronRight
                const best = open ? undefined : bestInSeries(sets)
                const bestLabel = best && `${setName(best.row)} · ${packName(best.chance.pack)}: ${formatChance(best.chance.pct)} chance of a new card`
                return (
                  <Fragment key={series}>
                    {i > 0 && (
                      <tr>
                        <td className="h-2" />
                      </tr>
                    )}
                    {/* The series' summary: its totals per rarity, and the toggle for its expansions */}
                    {sets.length > 1 && (
                      <tr>
                        <th scope="row" className={`${stickyCol} py-0.5 pr-2 text-left font-normal`}>
                          <button
                            type="button"
                            className={`-mx-1 flex min-h-8 w-full items-center gap-1 rounded px-1 text-left font-semibold text-neutral-200 text-xs transition-colors hover:bg-neutral-700/60 md:text-sm focus-visible:outline-2 focus-visible:outline-neutral-200 md:min-h-7 ${hovered?.row === key ? headerLit : ''}`}
                            onClick={() => toggleSeries(series)}
                            aria-expanded={open}
                          >
                            <Chevron className="size-4 shrink-0 text-neutral-400" />
                            <span className="whitespace-nowrap">{setName(key)}</span>
                            <span className="ml-1 font-normal text-neutral-500 text-xs tabular-nums max-md:hidden">{sets.length} expansions</span>
                          </button>
                        </th>
                        <td className="p-0.5 md:hidden">
                          {best && (
                            <button
                              type="button"
                              className="flex min-h-8 w-full items-center justify-center gap-1 rounded bg-neutral-700/50 px-1.5 text-xs tabular-nums whitespace-nowrap"
                              onClick={() => toggleSeries(series)}
                              aria-label={bestLabel}
                            >
                              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: best.chance.pack.color }} />
                              <span>{formatChance(best.chance.pct)}</span>
                            </button>
                          )}
                        </td>
                        {columns.map((r) => renderCell(key, r, true))}
                        <td className="w-2" />
                        {renderCell(key, 'all', true)}
                        <td className="hidden pl-2 md:table-cell">
                          {best && (
                            <button
                              type="button"
                              className="flex items-center gap-1 rounded bg-neutral-700/50 px-1.5 py-1.5 text-xs tabular-nums whitespace-nowrap hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-neutral-200"
                              onClick={() => openPack(best.row, best.chance)}
                              data-tooltip-id="completion-heatmap"
                              data-tooltip-content={bestLabel}
                              aria-label={bestLabel}
                            >
                              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: best.chance.pack.color }} />
                              <span>{formatChance(best.chance.pct)}</span>
                              <span className="text-neutral-400">{best.row}</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    )}
                    {open &&
                      sets.map((e) => {
                        const name = setName(e.id)
                        return (
                          <tr key={e.id}>
                            <th scope="row" className={`${stickyCol} py-0.5 pr-2 text-left font-normal text-sm`} title={name}>
                              {/* Mobile: set logo with the code beside it, so a row is one 32px cell tall and most of the table fits a
                              phone screen; desktop: logo, then code and full name */}
                              <span className="flex items-center gap-1 md:hidden">
                                <SetLogo expansionId={e.id} className="h-6 w-12" />
                                <span className="w-6 text-[11px] text-neutral-400 tabular-nums">{e.id}</span>
                              </span>
                              <span className={`-mx-1 hidden items-center gap-2 px-1 transition-colors md:flex ${hovered?.row === e.id ? headerLit : ''}`}>
                                <SetLogo expansionId={e.id} className="h-7 w-16 shrink-0" />
                                <span className="max-w-44 truncate lg:max-w-64">
                                  <span className="mr-1.5 text-neutral-500 text-xs tabular-nums">{e.id}</span>
                                  <span className="text-neutral-200">{name}</span>
                                </span>
                              </span>
                            </th>
                            {renderBestChance(e.id)}
                            {columns.map((r) => renderCell(e.id, r))}
                            <td className="w-2" />
                            {renderCell(e.id, 'all', true)}
                            {renderChances(e.id)}
                          </tr>
                        )
                      })}
                  </Fragment>
                )
              })}
              <tr>
                <th scope="row" className={`${stickyCol} pt-2 pr-2 text-left font-semibold text-neutral-400 text-xs uppercase tracking-wider`}>
                  <span className="md:hidden">All</span>
                  <span className={`-mx-1 hidden px-1 py-0.5 transition-colors md:inline ${hovered?.row === 'all' ? headerLit : ''}`}>All expansions</span>
                </th>
                <td className="md:hidden" />
                {columns.map((r) => renderCell('all', r, true))}
                <td />
                {renderCell('all', 'all', true)}
              </tr>
            </tbody>
          </table>
        </div>
        <div
          className={`pointer-events-none absolute inset-y-0 right-0 w-10 bg-linear-to-l from-neutral-800 to-transparent transition-opacity ${scroll.end ? 'opacity-100' : 'opacity-0'}`}
        />
      </div>
      {renderDetails()}
      <Tooltip
        id="completion-heatmap"
        className="z-30"
        opacity={1}
        // Cells add a preview of the cards they're missing under the text; the pack chips keep plain text
        render={({ content, activeAnchor }) => {
          const key = activeAnchor?.getAttribute('data-cell')
          const [row, col] = key?.split('|') ?? []
          const c = key ? cell(row, col) : undefined
          const thumbs = key ? (missingCards.get(key) ?? []) : []
          return (
            <div className={c && thumbs.length > 0 ? 'w-64' : 'max-w-72'}>
              <p>{content}</p>
              {c && thumbs.length > 0 && <MissingThumbs cards={thumbs} missing={c.available - c.collected} className="mt-1.5" />}
            </div>
          )
        }}
      />
    </section>
  )
}
