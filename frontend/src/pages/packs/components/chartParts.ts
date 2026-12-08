// Personal fork: pieces the packs page's "how many packs until…" charts share (PackOdds, PackFinish).
import type { ChartConfig } from '@/components/ui/chart'

export const chartConfig = {
  best: { label: 'Best pick', theme: { light: '#2a78d6', dark: '#3987e5' } },
  rest: { label: 'Other packs', theme: { light: '#a3a3a3', dark: '#737373' } },
} satisfies ChartConfig

export const pct = (x: number) => `${x >= 0.995 && x < 1 ? '>99' : Math.round(100 * x)}%`

// Rounds the x-axis end up to 1, 2, 2.5 or 5 × 10^k, so the ticks land on round pack counts
export function niceCeil(x: number) {
  const magnitude = 10 ** Math.floor(Math.log10(x))
  return ([1, 2, 2.5, 5, 10].find((m) => m * magnitude >= x) ?? 10) * magnitude
}

export const dayWord = (d: number) => (d === 1 ? 'day' : 'days')
