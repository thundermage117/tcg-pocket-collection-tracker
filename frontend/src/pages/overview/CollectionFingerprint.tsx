import { ArrowLeft, Fingerprint, Minus, Plus, RotateCcw } from 'lucide-react'
import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router'
import { TierChip } from '@/components/TierChip'
import { useUrlFilters } from '@/hooks/useUrlFilters'
import { allCards, expansions } from '@/lib/CardsDB'
import {
  baseFingerprintCamera as baseCamera,
  type FingerprintCamera,
  type FingerprintPoint,
  type FingerprintRing,
  fingerprintHit,
  fingerprintRings,
  fullTurn,
  moveFingerprintCamera,
  startingAngle,
} from '@/lib/collectionFingerprint'
import { getLocalizedImagePath } from '@/lib/imageLocales'
import { reserveFor } from '@/lib/packTrade'
import { tierFor, tiers } from '@/lib/rankings'
import { cn, getCardNameByLang } from '@/lib/utils'
import { useSelectedCard } from '@/services/collection/useCollection'
import { useProfileAccount } from '@/services/profile/useProfile'
import { useProfileCollection } from '@/services/profile/useProfileCollection'
import { type Card, type Collection, defaultRaritySettings, type RaritySettingsRow, rarities, tradableRarities } from '@/types'

const rings = fingerprintRings(allCards, expansions)
const catalog = new Set(allCards.map((entry) => entry.internal_id))
const expansionNameById = new Map(expansions.map((entry) => [entry.id, entry.name]))
const owned = (collection: Collection, id: number) => (collection.get(id)?.amount_owned ?? 0) > 0
const views = ['Main', 'Alt', 'Combined', 'Compare'] as const
const encodings = ['Value tier', 'Rarity', 'Ownership', 'Missing', 'Tradeable spares', 'Account overlap'] as const
const rarityColors = ['#94a6ab', '#60bbc5', '#74a9ff', '#a48bf5', '#f472d0', '#ff8c78', '#f5c46b', '#aee494', '#57d9a5', '#fff2bb', '#ccd1de']
const empty: Collection = new Map()
const control = 'rounded border border-[#374445] bg-[#172123] px-2 py-1.5 text-sm text-[#f2f2e6] disabled:cursor-not-allowed disabled:opacity-40'
const ownership = ['#344244', '#69cab0', '#e3b879', '#eef1de']
const muted = '#334246'

function values(cards: Collection, settings: RaritySettingsRow[] | undefined) {
  return new Map(
    rings.flatMap(({ expansion, cards: printings }) =>
      printings.map((card) => {
        const row = cards.get(card.internal_id)
        const count = row?.amount_owned ?? 0
        const tradeable = expansion.tradeable && (tradableRarities as readonly string[]).includes(card.rarity)
        const policy = settings?.find((entry) => entry.rarity === card.rarity) ?? defaultRaritySettings
        return [card.card_id, { count, spare: tradeable ? Math.max(0, count - reserveFor(row?.amount_wanted, policy)) : 0 }] as const
      }),
    ),
  )
}

function rgb(hex: string) {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16))
}

const palette = new Map([...tiers.map((tier) => tier.color), ...rarityColors, ...ownership, muted, '#eab374', '#a6c6d5'].map((color) => [color, rgb(color)]))
const amounts = new Map(rings.flatMap(({ cards }) => cards.map((card) => [card.card_id, tierFor(card)])))
const viewValue = <T extends string>(options: readonly T[], current: string | undefined) => options.find((option) => option === current) ?? options[0]

function clampCamera(camera: FingerprintCamera): FingerprintCamera {
  if (camera.zoom <= 1) {
    return baseCamera
  }
  const limit = 0.5 * camera.zoom
  return {
    zoom: camera.zoom,
    x: Math.max(-limit, Math.min(limit, camera.x)),
    y: Math.max(-limit, Math.min(limit, camera.y)),
  }
}

function cardMarker(card: Card, ring: FingerprintRing, x: number, y: number, scale: number) {
  const angle = startingAngle + ((ring.cards.indexOf(card) + 0.5) / ring.cards.length) * fullTurn
  const radius = ((ring.inner + ring.outer) / 2) * scale
  return { left: x + Math.cos(angle) * radius, top: y + Math.sin(angle) * radius }
}

function pointerAnchor(points: Map<number, FingerprintPoint>) {
  const [first, second] = points.values()
  if (!second) {
    return { centre: first ?? { x: 0, y: 0 }, spread: 0 }
  }
  return {
    centre: { x: (first.x + second.x) / 2, y: (first.y + second.y) / 2 },
    spread: Math.hypot(first.x - second.x, first.y - second.y),
  }
}

function normalizedPoint(node: HTMLCanvasElement, clientX: number, clientY: number) {
  const rect = node.getBoundingClientRect()
  return { x: (clientX - rect.left) / rect.width - 0.5, y: (clientY - rect.top) / rect.width - 0.5 }
}

function pctLabel(have: number, total: number) {
  return total > 0 ? `${Math.round((have / total) * 100)}%` : '0%'
}

function formatZoom(zoom: number) {
  return zoom < 1.05 ? '1×' : `${zoom >= 10 ? Math.round(zoom) : zoom.toFixed(1)}×`
}

export default function CollectionFingerprint() {
  const { t, i18n } = useTranslation('common/sets')
  const { data: main = empty, isLoading: mainLoading, isError: mainFailed } = useProfileCollection('main')
  const { data: alt = empty, isLoading: altLoading, isError: altFailed } = useProfileCollection('alt')
  const mainSettings = useProfileAccount('main').data?.trade_rarity_settings
  const altSettings = useProfileAccount('alt').data?.trade_rarity_settings
  const mainValues = useMemo(() => values(main, mainSettings), [main, mainSettings])
  const altValues = useMemo(() => values(alt, altSettings), [alt, altSettings])
  const { get, update } = useUrlFilters('fingerprint', ['account', 'colour'])
  const view = viewValue(views, get('account'))
  const encoding = viewValue(encodings, get('colour'))
  const overlapFocus = encoding === 'Account overlap' ? Number(get('focus') ?? 0) : 0
  const [size, setSize] = useState(0)
  const [camera, setCamera] = useState(baseCamera)
  const [divider, setDivider] = useState(50)
  const [hover, setHover] = useState<Card>()
  const [picked, setPicked] = useState<Card>()
  const [selected, setSelected] = useState('')
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(0)
  const canvas = useRef<HTMLCanvasElement>(null)
  const pointers = useRef(new Map<number, FingerprintPoint>())
  const gesture = useRef<(ReturnType<typeof pointerAnchor> & { camera: FingerprintCamera; moved: boolean }) | undefined>(undefined)
  const liveCamera = useRef(camera)
  const { setSelectedCardId } = useSelectedCard()
  const ring = rings.find((entry) => entry.expansion.id === selected)
  const card = hover ?? picked
  const unit = size * 0.46 * camera.zoom
  const originX = size * (0.5 + camera.x)
  const originY = size * (0.5 + camera.y)
  const cardRing = rings.find((entry) => entry.expansion.id === card?.expansion)
  const marker = card && cardRing ? cardMarker(card, cardRing, originX, originY, unit) : undefined
  const compare = view === 'Compare'
  const filtered = ring?.cards.filter((entry) => {
    const label = getCardNameByLang(entry, i18n.language)
    const matches = `${entry.card_id} ${entry.name} ${label}`.toLowerCase().includes(query.toLowerCase())
    const mask = Number(owned(main, entry.internal_id)) + Number(owned(alt, entry.internal_id)) * 2
    return matches && (!overlapFocus || overlapFocus === mask)
  })
  const counts = useMemo(() => {
    const overlap = { mainOnly: 0, altOnly: 0, both: 0 }
    for (const id of catalog) {
      const m = owned(main, id)
      const a = owned(alt, id)
      if (m && a) {
        overlap.both++
      } else if (m) {
        overlap.mainOnly++
      } else if (a) {
        overlap.altOnly++
      }
    }
    return overlap
  }, [main, alt])
  const totalMainOwned = counts.mainOnly + counts.both
  const totalAltOwned = counts.altOnly + counts.both
  const totalCombinedOwned = counts.mainOnly + counts.altOnly + counts.both
  const ringCounts = useMemo(
    () =>
      rings.map((entry) => {
        const unique = new Set(entry.cards.map((item) => item.internal_id))
        const mainCount = [...unique].filter((id) => owned(main, id)).length
        const altCount = [...unique].filter((id) => owned(alt, id)).length
        const combinedCount = [...unique].filter((id) => owned(main, id) || owned(alt, id)).length
        return { entry, total: unique.size, mainCount, altCount, combinedCount }
      }),
    [main, alt],
  )
  const activeRingStats = ring ? ringCounts.find((item) => item.entry.expansion.id === ring.expansion.id) : undefined
  const activeTotal = activeRingStats ? activeRingStats.total : catalog.size
  const activeMain = activeRingStats ? activeRingStats.mainCount : totalMainOwned
  const activeAlt = activeRingStats ? activeRingStats.altCount : totalAltOwned
  const activeCombined = activeRingStats ? activeRingStats.combinedCount : totalCombinedOwned
  const activeOwned = view === 'Alt' ? activeAlt : view === 'Combined' ? activeCombined : activeMain
  const incomplete =
    (view !== 'Alt' && (mainLoading || mainFailed)) ||
    (view !== 'Main' && (altLoading || altFailed)) ||
    (encoding === 'Account overlap' && (mainLoading || mainFailed || altLoading || altFailed))

  useEffect(() => {
    const node = canvas.current
    if (!node) {
      return
    }
    const observer = new ResizeObserver(([entry]) => setSize(entry.contentRect.width))
    observer.observe(node)
    function wheel(event: WheelEvent) {
      if (!node || !event.ctrlKey) {
        return
      }
      event.preventDefault()
      const anchor = normalizedPoint(node, event.clientX, event.clientY)
      const next = clampCamera(moveFingerprintCamera(liveCamera.current, Math.exp(-Math.max(-120, Math.min(120, event.deltaY)) * 0.012), anchor))
      liveCamera.current = next
      setCamera(next)
      setHover(undefined)
    }
    node.addEventListener('wheel', wheel, { passive: false })
    return () => {
      observer.disconnect()
      node.removeEventListener('wheel', wheel)
    }
  }, [])

  useEffect(() => {
    const node = canvas.current
    if (!node || size <= 0) {
      return
    }
    const context = node.getContext('2d')
    if (!context) {
      return
    }
    const frame = requestAnimationFrame(() => {
      const dpr = Math.min(window.devicePixelRatio || 1, 3)
      if (node.width !== Math.round(size * dpr) || node.height !== Math.round(size * dpr)) {
        node.width = Math.round(size * dpr)
        node.height = node.width
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0)
      context.clearRect(0, 0, size, size)
      if (incomplete) {
        return
      }
      const arc = (radius: number, from = 0, to = fullTurn) => {
        context.beginPath()
        context.arc(originX, originY, radius, from, to)
        context.stroke()
      }
      const sides = compare ? (['Main', 'Alt'] as const) : ([view] as const)
      for (const side of sides) {
        context.save()
        if (compare) {
          const split = (size * divider) / 100
          context.beginPath()
          context.rect(side === 'Main' ? 0 : split, 0, side === 'Main' ? split : size - split, size)
          context.clip()
        }
        for (const entry of rings) {
          const { cards, inner, outer, seriesStart, expansion } = entry
          const radius = ((inner + outer) * unit) / 2
          if (originX + outer * unit < 0 || originX - outer * unit > size || originY + outer * unit < 0 || originY - outer * unit > size) {
            continue
          }
          const thickness = (outer - inner) * unit
          const step = fullTurn / cards.length
          const perBin = Math.max(1, Math.ceil(2.3 / (radius * step)))
          const emphasis = selected === '' || selected === expansion.id ? 1 : 0.24
          context.globalAlpha = emphasis
          const line = Math.max(0.55, thickness - (seriesStart ? 2.6 : 1.2))
          for (let start = 0; start < cards.length; start += perBin) {
            const end = Math.min(cards.length, start + perBin)
            let red = 0
            let green = 0
            let blue = 0
            let spareCount = 0
            for (let i = start; i < end; i++) {
              const printing = cards[i]
              const m = mainValues.get(printing.card_id)
              const a = altValues.get(printing.card_id)
              const mask = Number(!!m?.count) + Number(!!a?.count) * 2
              const count = (side !== 'Alt' ? (m?.count ?? 0) : 0) + (side !== 'Main' ? (a?.count ?? 0) : 0)
              const spare = (side !== 'Alt' ? (m?.spare ?? 0) : 0) + (side !== 'Main' ? (a?.spare ?? 0) : 0)
              const tier = amounts.get(printing.card_id)
              const hue = encoding === 'Rarity' ? rarityColors[rarities.indexOf(printing.rarity)] : tier === undefined ? '#a6c6d5' : tiers[tier].color
              let fill = hue
              let brightness = count > 0 ? 1 : 0.24
              if (encoding === 'Ownership' || encoding === 'Account overlap') {
                fill = ownership[encoding === 'Account overlap' ? mask : Math.min(3, count)]
                brightness = overlapFocus && mask !== overlapFocus ? 0.19 : 1
              } else if (encoding === 'Missing' || encoding === 'Tradeable spares') {
                const lit = encoding === 'Missing' ? count === 0 : spare > 0
                fill = lit ? '#eab374' : muted
                brightness = 1
              }
              const [r, g, b] = palette.get(fill) ?? [120, 130, 130]
              red += r * brightness
              green += g * brightness
              blue += b * brightness
              if (spare > 0 && tier !== undefined && tier <= 3) {
                spareCount++
              }
            }
            const n = end - start
            const from = startingAngle + start * step
            const to = startingAngle + end * step
            const gap = perBin === 1 ? Math.min(step * 0.13, 0.8 / radius) : 0
            context.lineWidth = line
            context.strokeStyle = `rgb(${Math.round(red / n)} ${Math.round(green / n)} ${Math.round(blue / n)})`
            arc(radius, from + gap, to - gap)
            if (spareCount > 0 && thickness >= 3) {
              context.strokeStyle = `rgba(251, 221, 145, ${spareCount / n})`
              context.lineWidth = Math.min(1.35, line / 4)
              arc(radius + line * 0.38, from + gap, to - gap)
            }
          }
          if (selected === expansion.id) {
            context.globalAlpha = 1
            context.strokeStyle = 'rgba(239, 220, 173, 0.72)'
            context.lineWidth = 1.25
            arc(inner * unit)
            arc(outer * unit)
          }
        }
        context.restore()
      }
      if (compare) {
        const split = (size * divider) / 100
        const dx = split - originX
        const outer = Math.sqrt(Math.max(0, unit ** 2 - dx ** 2))
        const inner = Math.sqrt(Math.max(0, ((rings[0]?.inner ?? 0) * unit) ** 2 - dx ** 2))
        context.strokeStyle = '#f8e8ac'
        context.lineWidth = 1
        context.beginPath()
        context.moveTo(split, originY - outer)
        context.lineTo(split, originY - inner)
        context.moveTo(split, originY + inner)
        context.lineTo(split, originY + outer)
        context.stroke()
        context.font = '600 11px ui-sans-serif, system-ui, sans-serif'
        context.fillStyle = 'rgba(239, 220, 173, 0.9)'
        context.textBaseline = 'top'
        if (split > 48) {
          context.textAlign = 'right'
          context.fillText('Main', split - 8, 10)
        }
        if (size - split > 44) {
          context.textAlign = 'left'
          context.fillText('Alt', split + 8, 10)
        }
      }
    })
    return () => cancelAnimationFrame(frame)
  }, [size, compare, view, divider, mainValues, altValues, encoding, overlapFocus, selected, unit, originX, originY, incomplete])

  function position(next: FingerprintCamera) {
    const clamped = clampCamera(next)
    liveCamera.current = clamped
    setCamera(clamped)
  }

  function zoom(factor: number) {
    const previous = liveCamera.current
    const next = (() => {
      const nextZoom = Math.min(28, Math.max(1, previous.zoom * factor))
      if (nextZoom === 1) {
        return baseCamera
      }
      if (previous.zoom === 1) {
        const target = card && cardRing ? cardMarker(card, cardRing, 0, 0, 0.46 * nextZoom) : undefined
        return { zoom: nextZoom, x: -(target?.left ?? 0), y: -(target?.top ?? -0.34 * nextZoom) }
      }
      return moveFingerprintCamera(previous, factor, { x: 0, y: 0 })
    })()
    position(next)
  }

  function handleDoubleClick(event: MouseEvent<HTMLCanvasElement>) {
    if (incomplete) {
      return
    }
    const anchor = normalizedPoint(event.currentTarget, event.clientX, event.clientY)
    if (liveCamera.current.zoom >= 8) {
      position(baseCamera)
    } else {
      position(moveFingerprintCamera(liveCamera.current, 2.5, anchor))
    }
    setHover(undefined)
  }

  function endPointer(id: number) {
    const active = pointers.current
    if (!active.delete(id)) {
      return
    }
    gesture.current = active.size > 0 ? { ...pointerAnchor(active), camera: liveCamera.current, moved: true } : undefined
  }

  function hit(event: PointerEvent<HTMLCanvasElement>) {
    if (unit <= 0 || incomplete) {
      return
    }
    const rect = event.currentTarget.getBoundingClientRect()
    return fingerprintHit(rings, (event.clientX - rect.left - originX) / unit, (event.clientY - rect.top - originY) / unit)
  }

  function selectExpansion(id: string) {
    if (id !== selected) {
      setSelected(id)
      setQuery('')
      setPage(0)
    }
    setPicked(undefined)
    setHover(undefined)
  }

  function focusCard(entry: Card) {
    setPicked(entry)
    setHover(undefined)
    const active = rings.find((item) => item.expansion.id === entry.expansion)
    if (!active) {
      return
    }
    const angle = startingAngle + ((active.cards.indexOf(entry) + 0.5) / active.cards.length) * fullTurn
    const magnification = 8
    const radius = ((active.inner + active.outer) / 2) * 0.46 * magnification
    position({ zoom: magnification, x: -Math.cos(angle) * radius, y: -Math.sin(angle) * radius })
  }

  const cardTierIndex = card ? amounts.get(card.card_id) : undefined
  const cardTierInfo = cardTierIndex !== undefined ? tiers[cardTierIndex] : undefined
  const cardMain = card ? mainValues.get(card.card_id) : undefined
  const cardAlt = card ? altValues.get(card.card_id) : undefined
  const cardExpansionName = card ? t(expansionNameById.get(card.expansion) ?? card.expansion) : ''

  return (
    <main className="mx-auto max-w-7xl px-4 pb-10">
      <Link to="/" className="mb-4 inline-flex items-center gap-2 text-sm text-neutral-400 hover:text-white">
        <ArrowLeft size={16} /> Overview
      </Link>
      <section className="overflow-hidden rounded-xl border border-[#344243] bg-[#111a1b] text-[#f2f2e6]">
        <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#344243] px-5 py-4 sm:px-8">
          <div className="min-w-0">
            <h1 className="flex items-center gap-2.5 font-serif text-2xl tracking-tight sm:text-4xl">
              <Fingerprint className="size-7 shrink-0 text-[#dbbf83]" aria-hidden="true" />
              Collection fingerprint
            </h1>
            <p className="mt-1 text-xs text-[#bccac8] sm:text-sm">Every card in the catalog as concentric rings — older sets inside, newer sets outside.</p>
          </div>
          <div className="flex flex-wrap rounded-lg border border-[#344243] p-1" aria-label="Account view" role="toolbar">
            {views.map((item) => (
              <button
                key={item}
                type="button"
                aria-pressed={view === item}
                className="cursor-pointer rounded px-3 py-1.5 text-sm text-[#bccac8] aria-pressed:bg-[#273738] aria-pressed:text-white"
                onClick={() => update({ account: item, focus: undefined })}
              >
                {item}
              </button>
            ))}
          </div>
        </header>
        <div className="grid min-w-0 items-start lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="min-w-0 px-3 py-4 sm:px-6">
            <div className="relative mx-auto max-w-[700px] overflow-hidden">
              <canvas
                ref={canvas}
                role="img"
                aria-label="Circular collection map. A searchable card list follows the map."
                className={`block aspect-square w-full touch-none ${camera.zoom > 1 ? 'cursor-grab active:cursor-grabbing' : 'cursor-crosshair'}`}
                onDoubleClick={handleDoubleClick}
                onPointerDown={(event) => {
                  if (event.button !== 0 || pointers.current.size >= 2) {
                    return
                  }
                  const active = pointers.current
                  active.set(event.pointerId, normalizedPoint(event.currentTarget, event.clientX, event.clientY))
                  gesture.current = { ...pointerAnchor(active), camera: liveCamera.current, moved: active.size > 1 }
                  event.currentTarget.setPointerCapture(event.pointerId)
                }}
                onPointerMove={(event) => {
                  const active = pointers.current
                  const drag = gesture.current
                  if (drag && active.has(event.pointerId)) {
                    active.set(event.pointerId, normalizedPoint(event.currentTarget, event.clientX, event.clientY))
                    const { centre, spread } = pointerAnchor(active)
                    drag.moved ||= Math.hypot(centre.x - drag.centre.x, centre.y - drag.centre.y) * size > 4
                    if (drag.moved) {
                      setHover(undefined)
                      position(moveFingerprintCamera(drag.camera, drag.spread > 0 ? spread / drag.spread : 1, drag.centre, centre))
                    }
                  } else if (active.size === 0 && event.pointerType === 'mouse') {
                    const match = hit(event)
                    setHover(match?.ring.cards[match.index])
                  }
                }}
                onPointerUp={(event) => {
                  if (!pointers.current.has(event.pointerId)) {
                    return
                  }
                  if (gesture.current && !gesture.current.moved) {
                    const match = hit(event)
                    if (match) {
                      selectExpansion(match.ring.expansion.id)
                      setPicked(match.ring.cards[match.index])
                    } else if (selected) {
                      selectExpansion('')
                    }
                  }
                  endPointer(event.pointerId)
                }}
                onLostPointerCapture={(event) => endPointer(event.pointerId)}
                onPointerCancel={(event) => endPointer(event.pointerId)}
                onPointerLeave={() => setHover(undefined)}
              />
              {marker && !incomplete && (
                <span
                  aria-hidden="true"
                  className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border border-[#fff3ce] shadow-[0_0_5px_#111a1b]"
                  style={marker}
                />
              )}
              {camera.zoom === 1 && !incomplete && (
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-6 text-center">
                  {ring && <span className="max-w-[30%] truncate text-[10px] font-medium text-[#dbbf83] sm:text-xs">{ring.expansion.id}</span>}
                  {compare ? (
                    <>
                      <span className="font-serif text-sm leading-tight text-[#efdcad] tabular-nums sm:text-xl">
                        {activeMain.toLocaleString()}
                        <span className="text-[10px] text-[#b9c5c5] sm:text-xs"> / {activeTotal.toLocaleString()}</span>
                      </span>
                      <span className="font-serif text-sm leading-tight text-[#e3b879] tabular-nums sm:text-xl">
                        {activeAlt.toLocaleString()}
                        <span className="text-[10px] text-[#b9c5c5] sm:text-xs"> / {activeTotal.toLocaleString()}</span>
                      </span>
                      <span className="pt-0.5 text-[9px] text-[#b9c5c5] sm:text-xs">Main / Alt</span>
                    </>
                  ) : (
                    <>
                      <span className="font-serif text-lg leading-none text-[#efdcad] tabular-nums sm:text-3xl">{activeOwned.toLocaleString()}</span>
                      <span className="pt-1 text-[10px] text-[#b9c5c5] tabular-nums sm:text-xs">
                        / {activeTotal.toLocaleString()} · {pctLabel(activeOwned, activeTotal)}
                      </span>
                    </>
                  )}
                </div>
              )}
              {incomplete && (
                <p role="status" className="pointer-events-none absolute inset-0 grid place-content-center text-sm">
                  {mainFailed || altFailed ? 'Collection unavailable' : 'Reading collection…'}
                </p>
              )}
            </div>
            <div className="mx-auto mt-2 flex max-w-[700px] flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button type="button" aria-label="Zoom out" className={control} disabled={camera.zoom <= 1} onClick={() => zoom(0.65)}>
                  <Minus size={17} />
                </button>
                <button type="button" aria-label="Zoom in" className={control} onClick={() => zoom(1.55)}>
                  <Plus size={17} />
                </button>
                <button type="button" aria-label="Reset map" className={control} disabled={camera.zoom <= 1} onClick={() => position(baseCamera)}>
                  <RotateCcw size={17} />
                </button>
                <span className="pl-1.5 text-xs text-[#bccac8] tabular-nums">{formatZoom(camera.zoom)}</span>
              </div>
              {compare && (
                <label className="flex items-center gap-2 text-xs">
                  <span>Main</span>
                  <input
                    aria-label="Main and Alt divider"
                    type="range"
                    min="0"
                    max="100"
                    value={divider}
                    onChange={(event) => setDivider(Number(event.target.value))}
                    className="w-28 accent-[#dbbf83]"
                  />
                  <span>Alt</span>
                </label>
              )}
            </div>
          </div>
          <aside className="space-y-4 border-t border-[#344243] p-5 lg:border-t-0 lg:border-l">
            <label className="grid gap-1.5 text-xs text-[#bccac8]">
              Colour
              <select className={`${control} w-full`} value={encoding} onChange={(event) => update({ colour: event.target.value, focus: undefined })}>
                {encodings.map((item) => (
                  <option key={item}>{item}</option>
                ))}
              </select>
            </label>
            <FingerprintLegend encoding={encoding} />
            {encoding === 'Account overlap' && (
              <fieldset className="grid grid-cols-3 gap-2 border-y border-[#344243] py-3" aria-label="Highlight account overlap">
                {(
                  [
                    [counts.mainOnly, 'Main only', ownership[1]],
                    [counts.altOnly, 'Alt only', ownership[2]],
                    [counts.both, 'On both', ownership[3]],
                  ] as const
                ).map(([count, label, color], i) => (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={overlapFocus === i + 1}
                    className="cursor-pointer rounded border border-transparent px-1.5 py-1 text-left hover:bg-[#273738] aria-pressed:border-[#dbbf83]/70 aria-pressed:bg-[#273738]/70"
                    onClick={() => {
                      setPage(0)
                      setPicked(undefined)
                      update({ account: 'Combined', colour: 'Account overlap', focus: overlapFocus === i + 1 ? undefined : String(i + 1) })
                    }}
                  >
                    <span className="block font-serif text-xl tabular-nums" style={{ color }}>
                      {count.toLocaleString()}
                    </span>
                    <span className="text-[11px] text-[#bccac8]">{label}</span>
                  </button>
                ))}
              </fieldset>
            )}

            <div className="border-t border-[#344243] pt-4">
              <label className="grid gap-1.5 text-xs text-[#bccac8]">
                Find an expansion
                <select
                  value={selected}
                  className={`${control} w-full`}
                  onChange={(event) => {
                    selectExpansion(event.target.value)
                    position(baseCamera)
                  }}
                >
                  <option value="">All expansions</option>
                  {[...ringCounts].reverse().map(({ entry, total, mainCount, altCount, combinedCount }) => {
                    const count = view === 'Alt' ? altCount : view === 'Combined' ? combinedCount : mainCount
                    return (
                      <option key={entry.expansion.id} value={entry.expansion.id}>
                        {t(entry.expansion.name)} · {view === 'Compare' ? `${mainCount} Main, ${altCount} Alt` : `${count}/${total}`}
                      </option>
                    )
                  })}
                </select>
              </label>
            </div>

            {!card && !ring && (
              <p className="text-xs leading-relaxed text-[#bccac8]">Hover or tap a card on the map, double-click to zoom, or pick an expansion above.</p>
            )}

            {card && (
              <div className="flex min-h-24 gap-3 rounded-md border border-[#344243] bg-[#172123]/60 p-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedCardId(card.internal_id)}
                  className="shrink-0 cursor-pointer self-start rounded focus-visible:outline-2 focus-visible:outline-[#dbbf83]"
                  aria-label={`Open details for ${getCardNameByLang(card, i18n.language)}`}
                >
                  <img src={getLocalizedImagePath(card, i18n.language)} alt="" className="h-24 w-auto rounded" />
                </button>
                <div className="min-w-0 space-y-1 text-sm">
                  <h2 className="truncate font-medium">{getCardNameByLang(card, i18n.language)}</h2>
                  <p className="flex flex-wrap items-center gap-1.5 text-xs text-[#bccac8]">
                    <span>
                      {card.card_id} · {card.rarity}
                    </span>
                    {cardTierInfo && <TierChip tier={cardTierInfo} />}
                  </p>
                  <p className="truncate text-xs text-[#9cb0ae]">{cardExpansionName}</p>
                  <p className="text-xs text-[#e3e9e4] tabular-nums">
                    Main {cardMain?.count ?? 0}
                    {(cardMain?.spare ?? 0) > 0 && <span className="text-[#dbbf83]"> ({cardMain?.spare} spare)</span>}
                    {' · '}Alt {cardAlt?.count ?? 0}
                    {(cardAlt?.spare ?? 0) > 0 && <span className="text-[#dbbf83]"> ({cardAlt?.spare} spare)</span>}
                  </p>
                  <button
                    type="button"
                    className="cursor-pointer text-xs text-[#efdcad] underline underline-offset-2"
                    onClick={() => setSelectedCardId(card.internal_id)}
                  >
                    Card details
                  </button>
                </div>
              </div>
            )}

            {ring && activeRingStats && (
              <div className="space-y-2.5">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate font-medium text-[#efdcad]">{t(ring.expansion.name)}</span>
                    <button
                      type="button"
                      className="shrink-0 cursor-pointer text-[#bccac8] underline underline-offset-2 hover:text-white"
                      onClick={() => {
                        selectExpansion('')
                        position(baseCamera)
                      }}
                    >
                      All sets
                    </button>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-[#243234]">
                    <div
                      className="h-full rounded-full bg-[#69cab0]"
                      style={{ width: `${activeRingStats.total > 0 ? Math.min(100, (100 * activeOwned) / activeRingStats.total) : 0}%` }}
                    />
                  </div>
                  <p className="text-[11px] text-[#bccac8] tabular-nums">
                    {compare
                      ? `Main ${activeRingStats.mainCount}/${activeRingStats.total} · Alt ${activeRingStats.altCount}/${activeRingStats.total}`
                      : `${activeOwned} of ${activeRingStats.total} owned (${pctLabel(activeOwned, activeRingStats.total)})`}
                  </p>
                </div>

                <label className="grid gap-1 text-xs text-[#bccac8]">
                  Find a card in this expansion
                  <input
                    type="search"
                    placeholder="Name or number…"
                    className={control}
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value)
                      setPage(0)
                    }}
                  />
                </label>
                <ul className="grid max-h-56 gap-1 overflow-auto text-sm">
                  {(filtered ?? []).slice(page * 24, (page + 1) * 24).map((entry) => {
                    const mCount = mainValues.get(entry.card_id)?.count ?? 0
                    const aCount = altValues.get(entry.card_id)?.count ?? 0
                    const has = compare ? mCount > 0 || aCount > 0 : view === 'Alt' ? aCount > 0 : view === 'Combined' ? mCount + aCount > 0 : mCount > 0
                    const badge = compare ? `${mCount}/${aCount}` : has ? `×${view === 'Alt' ? aCount : view === 'Combined' ? mCount + aCount : mCount}` : '—'
                    return (
                      <li key={entry.card_id}>
                        <button
                          type="button"
                          aria-pressed={picked === entry}
                          className="flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-left hover:bg-[#273738] aria-pressed:bg-[#273738]"
                          onClick={() => focusCard(entry)}
                        >
                          <span className={cn('size-2 shrink-0 rounded-full', has ? 'bg-[#69cab0]' : 'bg-[#344244]')} aria-hidden="true" />
                          <span className="shrink-0 text-xs text-[#9cb0ae] tabular-nums">{entry.card_id}</span>
                          <span className="min-w-0 flex-1 truncate">{getCardNameByLang(entry, i18n.language)}</span>
                          <span className={cn('shrink-0 text-xs tabular-nums', has ? 'text-[#efdcad]' : 'text-[#6c7f81]')}>{badge}</span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
                {filtered?.length === 0 && <p className="text-sm text-[#bccac8]">No cards match.</p>}
                {(filtered?.length ?? 0) > 24 && (
                  <div className="flex gap-2">
                    <button type="button" className={control} disabled={page === 0} onClick={() => setPage(page - 1)}>
                      Previous
                    </button>
                    <button type="button" className={control} disabled={(page + 1) * 24 >= (filtered?.length ?? 0)} onClick={() => setPage(page + 1)}>
                      Next
                    </button>
                  </div>
                )}
              </div>
            )}

            <details className="border-t border-[#344243] pt-3 text-xs leading-relaxed text-[#bccac8]">
              <summary className="cursor-pointer text-[#efdcad]">How this works</summary>
              <p className="mt-2">
                Expansions run from the centre outward in release order, with card numbers starting at twelve o’clock. Every printing gets the same area on the
                map before spacing, and reprints share the same inventory count.
              </p>
              <p className="mt-2">
                In Value tier and Rarity views, bright segments are owned cards and dimmed ones are missing. Gold rim marks highlight A-tier or higher tradeable
                spares.
              </p>
            </details>
          </aside>
        </div>
      </section>
    </main>
  )
}

function FingerprintLegend({ encoding }: { encoding: (typeof encodings)[number] }) {
  const swatches = {
    'Value tier': [...tiers, { name: 'Unranked', color: '#a6c6d5' }],
    Rarity: rarities.map((name, index) => ({ name, color: rarityColors[index] })),
    Ownership: ['Missing', 'One', 'Two', 'Three or more'].map((name, index) => ({ name, color: ownership[index] })),
    Missing: [
      { name: 'Missing', color: '#eab374' },
      { name: 'Owned', color: muted },
    ],
    'Tradeable spares': [
      { name: 'Available to trade', color: '#eab374' },
      { name: 'No tradeable spare', color: muted },
    ],
    'Account overlap': ['Neither', 'Main only', 'Alt only', 'Both'].map((name, index) => ({ name, color: ownership[index] })),
  }
  return (
    <ul aria-label="Colour legend" className="flex flex-wrap gap-x-3 gap-y-2 text-xs text-[#bccac8]">
      {swatches[encoding].map(({ name, color }) => (
        <li className="flex items-center gap-1.5" key={name}>
          <span className="size-2.5 rounded-sm" style={{ background: color }} aria-hidden="true" />
          {name}
        </li>
      ))}
    </ul>
  )
}
