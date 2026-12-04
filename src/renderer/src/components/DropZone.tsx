import { useState, type ReactNode } from 'react'

/** Wraps a page; dropping files or folders anywhere on it calls onPaths with their absolute paths. */
export function DropZone({ onPaths, children }: { onPaths: (paths: string[]) => void; children: ReactNode }) {
  const [over, setOver] = useState(false)
  return (
    <div
      className={over ? 'dropzone over' : 'dropzone'}
      onDragOver={(e) => { e.preventDefault(); setOver(true) }}
      onDragLeave={(e) => { if (e.currentTarget === e.target) setOver(false) }}
      onDrop={(e) => {
        e.preventDefault(); setOver(false)
        onPaths(window.cuebind.files.pathsForFiles(Array.from(e.dataTransfer.files)).filter(Boolean))
      }}
    >
      {children}
      {over && <div className="drop-hint">Drop to add</div>}
    </div>
  )
}
