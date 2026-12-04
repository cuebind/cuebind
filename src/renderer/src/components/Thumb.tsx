import { Film } from 'lucide-react'

/**
 * Fixed 16:9 preview box. `src` undefined = still loading, null = no preview available (shows a film icon),
 * so rows never jump around when images arrive.
 */
export function Thumb({ src }: { src: string | null | undefined }) {
  return (
    <div className={src ? 'thumb' : 'thumb placeholder'} aria-hidden="true">
      {src ? <img src={src} alt="" draggable={false} /> : <Film size={18} />}
    </div>
  )
}
