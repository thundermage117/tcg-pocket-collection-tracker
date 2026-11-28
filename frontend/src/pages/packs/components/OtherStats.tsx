// Personal fork: a pack's numbers under the rankings that aren't selected, each kept whole when the line wraps.
import { cn } from '@/lib/utils'

export function OtherStats({ parts, className }: { parts: string[]; className?: string }) {
  return (
    <p className={cn('flex flex-wrap gap-x-1.5 text-xs tabular-nums', className)}>
      {parts.map((part, i) => (
        <span key={part} className="whitespace-nowrap">
          {i > 0 && <span className="mr-1.5 text-neutral-600">·</span>}
          {part}
        </span>
      ))}
    </p>
  )
}
