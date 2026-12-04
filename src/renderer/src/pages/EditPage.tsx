import { useState } from 'react'
import { AudioSection } from './AudioSection'
import { TracksSection } from './TracksSection'
import { TrimSection } from './TrimSection'

type Section = 'tracks' | 'trim' | 'audio'

/** Edit page: three tools on the same kind of files, switched by a segmented control. All stay mounted so lists survive switching. */
export function EditPage({ onQueued }: { onQueued: () => void }) {
  const [section, setSection] = useState<Section>('tracks')
  return (
    <div className="page">
      <div className="row">
        <h1>Edit</h1>
        <div className="segmented" role="radiogroup" aria-label="Edit tool">
          {([['tracks', 'Tracks'], ['trim', 'Trim'], ['audio', 'Audio']] as const).map(([id, label]) => (
            <button key={id} role="radio" aria-checked={section === id} className={section === id ? 'active' : ''} onClick={() => setSection(id)}>{label}</button>
          ))}
        </div>
      </div>
      <div hidden={section !== 'tracks'}><TracksSection onQueued={onQueued} /></div>
      <div hidden={section !== 'trim'}><TrimSection onQueued={onQueued} /></div>
      <div hidden={section !== 'audio'}><AudioSection onQueued={onQueued} /></div>
    </div>
  )
}
