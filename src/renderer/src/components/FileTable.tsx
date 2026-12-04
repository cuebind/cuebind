import type { ReactNode } from 'react'
import { X } from 'lucide-react'
import { fileName } from '@shared/matcher'
import type { MediaInfo } from '@shared/types'
import { summarize } from '../useMediaInfo'
import { Thumb } from './Thumb'

export interface FileRow { path: string; info: MediaInfo | null | undefined; extra?: ReactNode; /** Shown under the media summary, e.g. a per-file warning. */ note?: ReactNode }

interface Props {
  rows: FileRow[]
  onRemove: (path: string) => void
  /** path -> preview. Omit to hide thumbnails entirely (setting turned off). */
  thumbs?: Record<string, string | null>
}

/** Simple list: file name, one-line media summary, optional per-row control, remove button. */
export function FileTable({ rows, onRemove, thumbs }: Props) {
  return (
    <div className="table">
      {rows.map((r) => (
        <div key={r.path} className="trow file-row">
          <div className="tvideo vrow">
            {thumbs && <Thumb src={r.info === null ? null : thumbs[r.path]} />}
            <div className="vtext">
              <div className="fname" title={r.path}>{fileName(r.path)}</div>
              <div className="muted small">{r.info ? summarize(r.info) : r.info === null ? 'Could not read this file' : 'Reading…'}</div>
              {r.note}
            </div>
          </div>
          <div className="tstatus">
            {r.extra}
            <button className="icon-btn" onClick={() => onRemove(r.path)} aria-label="Remove file"><X size={14} /></button>
          </div>
        </div>
      ))}
    </div>
  )
}
