import type { ReactNode } from 'react'

interface Props {
  icon: ReactNode
  title: string
  hint?: string
  /** Optional buttons shown under the hint, e.g. shortcuts to other pages. */
  children?: ReactNode
}

/** Friendly placeholder shown when a page has nothing to display yet. */
export function EmptyState({ icon, title, hint, children }: Props) {
  return (
    <div className="empty">
      <div className="empty-icon">{icon}</div>
      <h2>{title}</h2>
      {hint && <p>{hint}</p>}
      {children && <div className="actions empty-actions">{children}</div>}
    </div>
  )
}
