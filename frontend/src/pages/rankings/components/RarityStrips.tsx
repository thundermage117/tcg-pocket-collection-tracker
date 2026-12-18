// Personal fork: the rankings page's "By rarity" view. One column per rarity, every ranked card a dot at its Most wanted
// demand score (log scale). Dots spread sideways in proportion to how many cards share their height (a sina plot), so each
// column's outline is the shape of its demand, and a thousand ◊ still fit a phone-width column. Colour is the card's
// Most wanted tier; owned cards are filled, missing ones are rings. Tier boundaries and the average run behind the dots.
// The dots go on a canvas like the demand map's; zoom is vertical only (the columns are categories), with the demand map's
// gestures: ⌘/Ctrl + scroll or pinch zooms, drag pans, one finger scrolls the page. A column's header focuses that rarity.
// Too many cards in view (tooDense) and each column is drawn as its filled outline, shaded by tier top to bottom, with only the
// no dots; a click on the shape zooms in there.
import { type MouseEvent, type PointerEvent, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useMediaQuery } from 'react-responsive'
import { formatRarity } from '@/components/utils'
import { type DemandPoint, type RankedCard, tiers } from '@/lib/rankings'
import { getCardNameByLang } from '@/lib/utils'
import { averageDemandRatio } from '@/lib/ValueDB'
import { type Card, type Rarity, rarities } from '@/types'
import { CardDetails, DEMAND_COLORS as COLORS, logDomain, slide, TAP_RADIUS, ticksFor, tooDense, zoomAxis } from './demandMapShared'

const MARGIN = { top: 8, right: 36, bottom: 8, left: 44 }
const HOVER_RADIUS = 10
const LABEL_AREA = 6000 // as on the demand map: names once the view holds at most one dot per this many px²
const ZOOM_STEP = 1.6
const BINS = 48 // density bins over the column's full height
const SPREAD = 0.42 // of a column's width, each side of its centre, at its densest

interface View {
  y0: number
  y1: number
}

interface Mark {
  entry: RankedCard
  col: number
  off: number // -1…1 across the column's spread
  ly: number
  owned: boolean
}

type Gesture = { kind: 'press'; y: number; x: number; view: View; touch: boolean; moved: boolean } | { kind: 'pinch'; view: View; d: number; my: number }

// van der Corput in base 2: 0.5, 0.25, 0.75, 0.125… fills an interval evenly from its middle out
const vdc = (k: number) => {
  let v = 0
  let denom = 1
  while (k > 0) {
    denom *= 2
    v += (k % 2) / denom
    k = Math.floor(k / 2)
  }
  return v
}

const toPoint = ({ card, value, score }: RankedCard): DemandPoint => ({ card, value, wish: value.wish ?? 0, offers: value.offers ?? 0, score })

interface Props {
  entries: RankedCard[] // the page's filtered Most wanted list
  ranking: RankedCard[] // the whole ranking, for the tier boundaries
  owned?: (card: Card) => boolean // left out when ownership isn't shown: every dot is filled
  onFocus: (rarity: Rarity) => void
  onSelect: (card: Card) => void
}

export function RarityStrips({ entries, ranking, owned, onFocus, onSelect }: Props) {
  const { i18n } = useTranslation()
  const coarse = useMediaQuery({ query: '(pointer: coarse)' })
  const chartRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [width, setWidth] = useState(0)
  const [hovered, setHovered] = useState<Mark>()
  const [picked, setPicked] = useState<RankedCard>()
  const [hint, setHint] = useState(false)
  const hintTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const pointers = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef<Gesture>(undefined)

  useEffect(() => {
    const el = chartRef.current
    if (!el) {
      return
    }
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width))
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  // tall on phones, where the columns are narrow
  const height = width < 600 ? Math.max(Math.round(width * 1.35), 420) : 560
  const pw = Math.max(width - MARGIN.left - MARGIN.right, 1)
  const ph = Math.max(height - MARGIN.top - MARGIN.bottom, 1)

  const columns = useMemo(() => rarities.filter((r) => entries.some((e) => e.card.rarity === r)), [entries])
  const colW = pw / Math.max(columns.length, 1)

  const full: View = useMemo(() => {
    const [y0, y1] = logDomain(entries.map((e) => e.score)).map(Math.log10)
    return { y0, y1 }
  }, [entries])

  // Layout in data space, so zoom only rescales it: each dot's sideways spread is its column's smoothed density at its height
  const { marks, stats } = useMemo(() => {
    const marks: Mark[] = []
    const stats = columns.map((rarity, col) => {
      const list = entries.filter((e) => e.card.rarity === rarity)
      const bin = (ly: number) => Math.min(BINS - 1, Math.max(0, Math.floor(((ly - full.y0) / (full.y1 - full.y0)) * BINS)))
      const counts = new Array<number>(BINS).fill(0)
      for (const e of list) {
        counts[bin(Math.log10(e.score))]++
      }
      const kernel = [1, 2, 3, 2, 1]
      const density = counts.map((_, i) => kernel.reduce((sum, w, k) => sum + w * (counts[i + k - 2] ?? 0), 0))
      const peak = Math.max(...density, 1)
      const placed = new Array<number>(BINS).fill(0)
      // in score order, so neighbours in a bin take alternating sides rather than clumping
      for (const entry of list.toSorted((a, b) => a.score - b.score)) {
        const ly = Math.log10(entry.score)
        const b = bin(ly)
        const width = Math.max(density[b] / peak, 0.08)
        // each bin starts at a different point of the sequence, so first dots don't line up into a spine down the middle
        marks.push({ entry, col, off: (vdc(++placed[b] + (b % 4)) * 2 - 1) * width, ly, owned: !!owned?.(entry.card) })
      }
      const sorted = list.map((e) => e.score).toSorted((a, b) => a - b)
      return {
        rarity,
        total: list.length,
        owned: owned ? list.filter((e) => owned(e.card)).length : undefined,
        median: sorted[Math.floor(sorted.length / 2)],
        peak: Math.max(...counts),
        shape: density.map((d) => d / peak), // the outline, 0…1 of the column's spread per bin
      }
    })
    // owned on top
    return { marks: [...marks.filter((m) => !m.owned), ...marks.filter((m) => m.owned)], stats }
  }, [entries, columns, full, owned])

  const [zoom, setZoom] = useState<{ view: View; full: View }>()
  const view = zoom?.full === full ? zoom.view : full
  const update = (next: (v: View) => View) => setZoom((z) => ({ full, view: next(z?.full === full ? z.view : full) }))
  const zoomLevel = (full.y1 - full.y0) / (view.y1 - view.y0)

  const sy = (ly: number, v = view) => MARGIN.top + (1 - (ly - v.y0) / (v.y1 - v.y0)) * ph
  const lyAt = (py: number, v: View) => v.y0 + (1 - (py - MARGIN.top) / ph) * (v.y1 - v.y0)
  const inPlot = (x: number, y: number, pad = 0) => x >= MARGIN.left - pad && x <= MARGIN.left + pw + pad && y >= MARGIN.top - pad && y <= MARGIN.top + ph + pad
  // a little bigger zoomed in and in wide columns, never so big that a dense column turns into a blob
  const radius = Math.min((colW < 60 ? 1.7 : colW < 160 ? 2.3 : 3) * zoomLevel ** 0.3, 5)
  // A column spreads as wide as its densest bin needs, about two rows of touching dots per bin, up to its share of the width:
  // so a focused rarity stays a compact swarm instead of a sparse diamond across the whole chart
  const halves = stats.map((s) => Math.min(colW * SPREAD, (s.peak * (2 * radius + 1.5)) / 4 + 4))
  const sx = (m: Mark) => MARGIN.left + colW * (m.col + 0.5) + m.off * halves[m.col]
  const inView = (ly: number) => ly >= view.y0 && ly <= view.y1
  const dense = tooDense(
    marks.reduce((n, m) => n + (inView(m.ly) ? 1 : 0), 0),
    pw * ph,
  )
  // the dense view has no dots to hover, pick or label
  const dots = dense ? [] : marks
  const binY = (i: number) => full.y0 + ((i + 0.5) / BINS) * (full.y1 - full.y0)
  const zoomAt = (v: View, factor: number, py: number): View => {
    const [y0, y1] = zoomAxis(v.y0, v.y1, factor, lyAt(py, v), full.y0, full.y1)
    return { y0, y1 }
  }
  const pan = (v: View, dy: number): View => {
    const [y0, y1] = slide(v.y0 + (dy / ph) * (v.y1 - v.y0), v.y1 - v.y0, full.y0, full.y1)
    return { y0, y1 }
  }

  const nearest = (px: number, py: number, r: number) => {
    let best: Mark | undefined
    let bestDist = r ** 2
    for (const m of dots) {
      const d = (sx(m) - px) ** 2 + (sy(m.ly) - py) ** 2
      if (d <= bestDist) {
        best = m
        bestDist = d
      }
    }
    return best
  }

  useEffect(() => {
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx || !width) {
      return
    }
    const dpr = window.devicePixelRatio || 1
    canvas.width = Math.round(width * dpr)
    canvas.height = Math.round(height * dpr)
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, width, height)
    ctx.save()
    ctx.beginPath()
    ctx.rect(MARGIN.left, MARGIN.top, pw, ph)
    ctx.clip()
    if (dense) {
      // one gradient down the plot, a hard stop at each tier boundary, so a shape takes its tier colours at each height
      const gradient = ctx.createLinearGradient(0, MARGIN.top, 0, MARGIN.top + ph)
      const at = (ly: number) => Math.min(1, Math.max(0, (sy(ly) - MARGIN.top) / ph))
      bands.forEach(({ tier, lo, hi }, i) => {
        const top = i === 0 ? hi : (hi + bands[i - 1].lo) / 2
        const bottom = i === bands.length - 1 ? lo : (lo + bands[i + 1].hi) / 2
        gradient.addColorStop(i === 0 ? 0 : at(top), tier.color)
        gradient.addColorStop(i === bands.length - 1 ? 1 : at(bottom), tier.color)
      })
      stats.forEach((s, col) => {
        const cx = MARGIN.left + colW * (col + 0.5)
        const w = halves[col]
        // one outline per stretch of bins that hold cards, closed to a point half a bin past each end; empty bins (between
        // the tails) would otherwise draw a hairline down the whole column
        const runs: { y: number; w: number }[][] = []
        s.shape.forEach((d, i) => {
          if (d <= 0) {
            return
          }
          if (i === 0 || s.shape[i - 1] <= 0) {
            runs.push([{ y: sy(binY(i - 0.5)), w: 0 }])
          }
          const run = runs[runs.length - 1]
          run.push({ y: sy(binY(i)), w: d * w })
          if (i === s.shape.length - 1 || s.shape[i + 1] <= 0) {
            run.push({ y: sy(binY(i + 0.5)), w: 0 })
          }
        })
        ctx.beginPath()
        for (const run of runs) {
          ctx.moveTo(cx, run[0].y)
          for (const { y, w } of run) {
            ctx.lineTo(cx - w, y)
          }
          for (const { y, w } of run.toReversed()) {
            ctx.lineTo(cx + w, y)
          }
          ctx.closePath()
        }
        ctx.globalAlpha = 0.5
        ctx.fillStyle = gradient
        ctx.fill()
        ctx.globalAlpha = 0.9
        ctx.strokeStyle = gradient
        ctx.lineWidth = 1
        ctx.stroke()
      })
    }
    for (const m of dots) {
      const [x, y] = [sx(m), sy(m.ly)]
      if (y < MARGIN.top - 6 || y > MARGIN.top + ph + 6) {
        continue
      }
      const color = tiers[m.entry.tier]?.color ?? COLORS.rest
      ctx.beginPath()
      ctx.arc(x, y, radius, 0, 2 * Math.PI)
      if (!owned || m.owned) {
        ctx.globalAlpha = 1
        ctx.fillStyle = color
        ctx.fill()
        ctx.strokeStyle = COLORS.surface
        ctx.lineWidth = 0.75
        ctx.stroke()
      } else {
        ctx.globalAlpha = 0.85
        ctx.fillStyle = COLORS.surface
        ctx.fill()
        ctx.strokeStyle = color
        ctx.lineWidth = 1
        ctx.stroke()
      }
    }
    ctx.restore()
  })

  const local = (e: { clientX: number; clientY: number }) => {
    const rect = chartRef.current?.getBoundingClientRect()
    return { x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) }
  }

  const onWheel = (e: WheelEvent) => {
    if (!(e.ctrlKey || e.metaKey)) {
      setHint(true)
      clearTimeout(hintTimer.current)
      hintTimer.current = setTimeout(() => setHint(false), 1200)
      return
    }
    e.preventDefault()
    setHint(false)
    const p = local(e)
    const delta = -e.deltaY * (e.deltaMode === 1 ? 0.05 : e.deltaMode ? 1 : 0.002) * (e.ctrlKey ? 10 : 1)
    update((v) => zoomAt(v, 2 ** Math.max(-0.5, Math.min(0.5, delta)), p.y))
  }
  const wheelRef = useRef(onWheel)
  wheelRef.current = onWheel
  useEffect(() => {
    const el = chartRef.current
    if (!el) {
      return
    }
    const wheel = (e: WheelEvent) => wheelRef.current(e)
    const touch = (e: TouchEvent) => e.touches.length > 1 && e.preventDefault()
    const gestureStart = (e: Event) => e.preventDefault()
    el.addEventListener('wheel', wheel, { passive: false })
    el.addEventListener('touchmove', touch, { passive: false })
    el.addEventListener('gesturestart', gestureStart)
    return () => {
      el.removeEventListener('wheel', wheel)
      el.removeEventListener('touchmove', touch)
      el.removeEventListener('gesturestart', gestureStart)
      clearTimeout(hintTimer.current)
    }
  }, [])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    const p = local(e)
    pointers.current.set(e.pointerId, p)
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()]
      gesture.current = { kind: 'pinch', view, d: Math.max(Math.abs(a.y - b.y), 24), my: (a.y + b.y) / 2 }
      return
    }
    if (pointers.current.size > 2 || (e.pointerType === 'mouse' && e.button !== 0)) {
      return
    }
    gesture.current = { kind: 'press', x: p.x, y: p.y, view, touch: e.pointerType !== 'mouse', moved: false }
    if (e.pointerType === 'mouse') {
      e.currentTarget.setPointerCapture(e.pointerId)
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const p = local(e)
    if (pointers.current.has(e.pointerId)) {
      pointers.current.set(e.pointerId, p)
    }
    const g = gesture.current
    if (g?.kind === 'pinch') {
      if (pointers.current.size >= 2) {
        const [a, b] = [...pointers.current.values()]
        // vertical spread only: the columns don't zoom
        const zoomed = zoomAt(g.view, Math.max(Math.abs(a.y - b.y), 24) / g.d, g.my)
        setZoom({ full, view: pan(zoomed, (a.y + b.y) / 2 - g.my) })
      }
      return
    }
    if (g?.kind === 'press') {
      if (!g.moved && Math.hypot(p.x - g.x, p.y - g.y) < 5) {
        return
      }
      g.moved = true
      if (!g.touch) {
        setHovered(undefined)
        setZoom({ full, view: pan(g.view, p.y - g.y) })
      }
      return
    }
    if (e.pointerType === 'mouse') {
      const m = inPlot(p.x, p.y) ? nearest(p.x, p.y, HOVER_RADIUS) : undefined
      setHovered((prev) => (prev?.entry === m?.entry ? prev : m))
    }
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const p = local(e)
    pointers.current.delete(e.pointerId)
    const g = gesture.current
    if (g?.kind === 'pinch') {
      if (pointers.current.size === 0) {
        gesture.current = undefined
      }
      return
    }
    gesture.current = undefined
    if (g?.kind !== 'press' || g.moved) {
      return
    }
    const m = nearest(p.x, p.y, g.touch ? (dense ? 16 : TAP_RADIUS) : HOVER_RADIUS)
    if (!m && dense && inPlot(p.x, p.y)) {
      // the crowd has no single card to pick: open it up instead
      update((v) => zoomAt(v, 2.5, p.y))
      return
    }
    if (g.touch) {
      setPicked(m?.entry)
    } else if (m) {
      onSelect(m.entry.card)
    }
  }

  const onPointerCancel = (e: PointerEvent<HTMLDivElement>) => {
    pointers.current.delete(e.pointerId)
    gesture.current = undefined
  }

  const onDoubleClick = (e: MouseEvent<HTMLDivElement>) => {
    const p = local(e)
    if (!coarse && inPlot(p.x, p.y)) {
      update((v) => zoomAt(v, 2, p.y))
    }
  }

  // Tier bands from the whole ranking, so a tier means the same as on Most wanted whatever the filters
  const bands = useMemo(
    () =>
      tiers.flatMap((tier, i) => {
        const scores = ranking.filter((e) => e.tier === i).map((e) => e.score)
        return scores.length === 0 ? [] : [{ tier, lo: Math.log10(Math.min(...scores)), hi: Math.log10(Math.max(...scores)) }]
      }),
    [ranking],
  )
  const average = sy(Math.log10(averageDemandRatio()))
  const yTicks = ticksFor(view.y0, view.y1, 6)

  // Names once few enough dots are in view, as on the demand map
  const visible = width ? dots.filter((m) => inPlot(sx(m), sy(m.ly))) : []
  const labelLimit = Math.round((pw * ph) / LABEL_AREA)
  const labels: { x: number; y: number; end: boolean; name: string; key: string }[] = []
  if (visible.length <= labelLimit) {
    const placed: [number, number, number, number][] = []
    for (const m of [...visible].reverse()) {
      const name = getCardNameByLang(m.entry.card, i18n.language)
      const [x, y] = [sx(m), sy(m.ly)]
      const w = name.length * 5.6 + 2
      const end = x + radius + 3 + w > MARGIN.left + pw
      const r: [number, number, number, number] = end ? [x - radius - 3 - w, y - 6, x - radius - 3, y + 6] : [x + radius + 3, y - 6, x + radius + 3 + w, y + 6]
      if (!placed.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) {
        placed.push(r)
        labels.push({ x: end ? r[2] : r[0], y: y + 3, end, name, key: m.entry.card.card_id })
      }
    }
  }

  const ring = coarse ? dots.find((m) => m.entry === picked) : hovered
  const pickedEntry = picked && entries.includes(picked) ? picked : undefined
  const tipLeft = hovered && sx(hovered) > width - 290 ? sx(hovered) - 268 : (hovered ? sx(hovered) : 0) + 12
  const tipTop = hovered ? Math.min(Math.max(sy(hovered.ly) - 50, 0), height - 150) : 0
  const ownedTotal = owned ? marks.filter((m) => m.owned).length : undefined
  const button = 'flex h-7 min-w-7 items-center justify-center rounded-md border border-neutral-700 bg-neutral-900/90 px-2 text-xs text-neutral-200'
  const focused = columns.length === 1

  const tierLine = (entry: RankedCard) => (
    <div className="mt-1 flex items-center gap-1.5 text-neutral-400">
      <span aria-hidden className="size-2 rounded-full" style={{ backgroundColor: tiers[entry.tier]?.color }} />
      {tiers[entry.tier]?.name} tier · #{entry.position.toLocaleString()} most wanted
    </div>
  )

  return (
    <section className="rounded-xl border border-neutral-800 bg-neutral-900/60 p-3">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-neutral-400">
        {dense ? (
          <>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="h-2.5 w-3 rounded-sm bg-gradient-to-b from-[#ff9f43]/60 to-[#3fd0c9]/60" />
              {marks.length.toLocaleString()} cards{ownedTotal !== undefined && ` · ${ownedTotal.toLocaleString()} owned`}
            </span>
            <span className="text-neutral-300">Too many to show one by one: zoom in, tap a rarity or filter for dots.</span>
          </>
        ) : owned && ownedTotal !== undefined ? (
          <>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full bg-neutral-300" />
              Owned · {ownedTotal.toLocaleString()}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2.5 rounded-full border border-neutral-300" />
              Missing · {(marks.length - ownedTotal).toLocaleString()}
            </span>
          </>
        ) : (
          <span>{marks.length.toLocaleString()} cards</span>
        )}
        <span className="flex items-center gap-1">
          {tiers.map((tier) => (
            <span key={tier.name} aria-hidden className="h-2.5 w-2 first:rounded-l-sm last:rounded-r-sm" style={{ backgroundColor: tier.color }} />
          ))}
          <span className="ml-1">Most wanted tier</span>
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden className="w-4 border-t border-dashed border-neutral-400" />
          Average · <span aria-hidden className="w-3 border-t-2 border-neutral-100" /> median
        </span>
      </div>

      {/* column headers: tap one to show only that rarity, tap again for all */}
      <div className="flex" style={{ paddingLeft: MARGIN.left, paddingRight: MARGIN.right }}>
        {stats.map((s) => (
          <button
            key={s.rarity}
            type="button"
            onClick={() => onFocus(s.rarity)}
            title={focused ? 'Show every rarity' : `Show only ${s.rarity}`}
            className="flex min-w-0 flex-1 flex-col items-center rounded-md px-0.5 py-1 text-neutral-200 hover:bg-neutral-800"
          >
            <span className="max-w-full truncate text-xs sm:text-sm">{formatRarity(s.rarity)}</span>
            <span className="text-[10px] text-neutral-500 tabular-nums">{s.owned === undefined ? s.total : `${s.owned}/${s.total}`}</span>
            {focused && <span className="text-[10px] text-neutral-400">← all rarities</span>}
          </button>
        ))}
      </div>

      <div
        ref={chartRef}
        role="img"
        aria-label={`${marks.length} cards in ${columns.length} rarity columns, placed by trade demand on a log scale and coloured by Most wanted tier.`}
        className={`relative w-full select-none ${zoomLevel > 1.01 && !coarse ? 'cursor-grab active:cursor-grabbing' : ''} ${hovered ? 'cursor-pointer' : dense && !coarse ? 'cursor-zoom-in' : ''}`}
        style={{ height: height || undefined, touchAction: 'pan-y' }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerCancel}
        onPointerLeave={() => setHovered(undefined)}
        onDoubleClick={onDoubleClick}
      >
        {width > 0 && (
          <svg aria-hidden width={width} height={height} className="pointer-events-none absolute inset-0 text-[11px]">
            <defs>
              <clipPath id="rarity-strips-plot">
                <rect x={MARGIN.left} y={MARGIN.top} width={pw} height={ph} />
              </clipPath>
            </defs>
            {/* tier bands: a faint wash per tier, its name at the right edge */}
            <g clipPath="url(#rarity-strips-plot)">
              {bands.map(({ tier, lo, hi }) => {
                const [top, bottom] = [sy(hi), sy(lo)]
                return <rect key={tier.name} x={MARGIN.left} width={pw} y={top} height={Math.max(bottom - top, 1)} fill={tier.color} opacity={0.06} />
              })}
            </g>
            {bands.map(({ tier, lo, hi }) => {
              const top = Math.max(sy(hi), MARGIN.top)
              const bottom = Math.min(sy(lo), MARGIN.top + ph)
              if (bottom - top < 11) {
                return null
              }
              return (
                <text key={tier.name} x={MARGIN.left + pw + 6} y={(top + bottom) / 2 + 4} style={{ fill: tier.color }} className="text-[10px] font-semibold">
                  {tier.name}
                </text>
              )
            })}
            {yTicks.map((tick) => {
              const y = sy(Math.log10(tick))
              return (
                <g key={tick}>
                  <line x1={MARGIN.left} x2={MARGIN.left + pw} y1={y} y2={y} stroke="#262626" />
                  <text x={MARGIN.left - 6} y={y + 4} textAnchor="end" className="fill-neutral-500">
                    ×{tick}
                  </text>
                </g>
              )
            })}
            {columns.slice(1).map((r, i) => (
              <line key={r} x1={MARGIN.left + colW * (i + 1)} x2={MARGIN.left + colW * (i + 1)} y1={MARGIN.top} y2={MARGIN.top + ph} stroke="#262626" />
            ))}
            {inPlot(MARGIN.left, average) && <line x1={MARGIN.left} x2={MARGIN.left + pw} y1={average} y2={average} stroke="#a3a3a3" strokeDasharray="4 4" />}
          </svg>
        )}
        <canvas ref={canvasRef} className="pointer-events-none absolute inset-0" style={{ width, height }} />
        {width > 0 && (
          <svg aria-hidden width={width} height={height} className="pointer-events-none absolute inset-0">
            {/* medians on top of the dots, so they read in a dense column */}
            {stats.map((s, col) => {
              const y = sy(Math.log10(s.median))
              const cx = MARGIN.left + colW * (col + 0.5)
              return inPlot(cx, y) ? (
                <line
                  key={s.rarity}
                  x1={cx - halves[col] - 3}
                  x2={cx + halves[col] + 3}
                  y1={y}
                  y2={y}
                  stroke="#f5f5f5"
                  strokeWidth={2}
                  strokeLinecap="round"
                  opacity={0.9}
                />
              ) : null
            })}
            {labels.map((l) => (
              <text
                key={l.key}
                x={l.x}
                y={l.y}
                textAnchor={l.end ? 'end' : 'start'}
                className="fill-neutral-200 text-[10px]"
                stroke={COLORS.surface}
                strokeWidth={3}
                paintOrder="stroke"
              >
                {l.name}
              </text>
            ))}
            {ring && inPlot(sx(ring), sy(ring.ly)) && <circle cx={sx(ring)} cy={sy(ring.ly)} r={radius + 5} fill="none" stroke="#f5f5f5" strokeWidth={1.5} />}
          </svg>
        )}
        {zoomLevel <= 1.01 && (
          <>
            <span className="pointer-events-none absolute text-[11px] text-neutral-500" style={{ top: MARGIN.top + 2, left: MARGIN.left + 4 }}>
              ↑ wanted
            </span>
            <span className="pointer-events-none absolute text-[11px] text-neutral-500" style={{ top: MARGIN.top + ph - 16, left: MARGIN.left + 4 }}>
              ↓ offered
            </span>
          </>
        )}
        <div
          className="absolute flex items-center gap-1"
          style={{ bottom: MARGIN.bottom + 6, right: MARGIN.right + 6 }}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {zoomLevel > 1.01 && <span className="mr-1 text-xs text-neutral-400 tabular-nums">{zoomLevel.toFixed(1)}×</span>}
          <button type="button" className={button} aria-label="Zoom in" onClick={() => update((v) => zoomAt(v, ZOOM_STEP, MARGIN.top + ph / 2))}>
            +
          </button>
          <button
            type="button"
            className={button}
            aria-label="Zoom out"
            disabled={zoomLevel <= 1.01}
            onClick={() => update((v) => zoomAt(v, 1 / ZOOM_STEP, MARGIN.top + ph / 2))}
          >
            −
          </button>
          {zoomLevel > 1.01 && (
            <button type="button" className={button} onClick={() => setZoom(undefined)}>
              Reset
            </button>
          )}
        </div>
        {hint && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span className="rounded-md bg-neutral-950/85 px-3 py-1.5 text-sm text-neutral-200">Use ⌘ or Ctrl + scroll to zoom</span>
          </div>
        )}
        {hovered && !coarse && (
          <div
            className="pointer-events-none absolute flex w-64 max-w-[75vw] flex-col rounded-lg border border-neutral-700 bg-neutral-900 p-2 text-xs shadow-xl"
            style={{ left: tipLeft, top: tipTop }}
          >
            <CardDetails point={toPoint(hovered.entry)} owned={owned} />
            {tierLine(hovered.entry)}
          </div>
        )}
      </div>
      {coarse && (
        <div className="mt-2 min-h-[5.5rem] rounded-lg border border-neutral-800 bg-neutral-900 p-2 text-xs">
          {pickedEntry ? (
            <div className="flex items-start gap-2">
              <div className="flex min-w-0 flex-1 flex-col">
                <CardDetails point={toPoint(pickedEntry)} owned={owned} />
                {tierLine(pickedEntry)}
              </div>
              <button
                type="button"
                className="shrink-0 rounded-md border border-neutral-700 px-2.5 py-1.5 text-neutral-200"
                onClick={() => onSelect(pickedEntry.card)}
              >
                Open card
              </button>
            </div>
          ) : (
            <p className="py-6 text-center text-neutral-500">
              {dense ? 'Tap a shape to zoom in there, or pinch with two fingers.' : 'Tap near a dot to see the card. Pinch with two fingers to zoom.'}
            </p>
          )}
        </div>
      )}
      <p className="mt-1 text-xs text-neutral-400">
        {coarse
          ? 'Pinch with two fingers to zoom and drag with two to move; one finger scrolls the page. '
          : '⌘/Ctrl + scroll or pinch to zoom, drag to move, double-click to zoom in. '}
        Each dot is a card at its Most wanted score (wishlists per offer, adjusted for how many are listed; log scale). A column is wider where more cards share
        a score. With too many cards in view to tell apart, a column is drawn as that outline instead: zoom in, click the shape or filter to see every card. Tap
        a rarity to show only it. {coarse ? 'Tap near a dot to pick the closest card.' : 'Click a dot to open the card.'}
      </p>
    </section>
  )
}
