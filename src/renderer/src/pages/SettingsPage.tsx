import { useEffect, useState } from 'react'
import type { AppInfo } from '@shared/types'
import { OutputFolderPicker } from '../components/OutputFolderPicker'
import { NameTemplatesPanel } from '../components/NameTemplates'
import { SavedPresetsPanel } from '../components/SavedPresetsPanel'
import { Toggle } from '../components/Toggle'
import { useSettings } from '../useSettings'

export function SettingsPage() {
  const { settings, update } = useSettings()
  const [info, setInfo] = useState<AppInfo | null>(null)
  useEffect(() => { void window.cuebind.getAppInfo().then(setInfo) }, [])

  return (
    <div className="page">
      <h1>Settings</h1>

      <section className="panel">
        <div className="row">
          <div>
            <strong>Appearance</strong>
            <p className="muted">Follow Windows, or pick a fixed theme.</p>
          </div>
          <div className="segmented" role="radiogroup" aria-label="Theme">
            {(['system', 'light', 'dark'] as const).map((t) => (
              <button key={t} role="radio" aria-checked={settings.theme === t}
                className={settings.theme === t ? 'active' : ''} onClick={() => void update({ theme: t })}>
                {t[0]!.toUpperCase() + t.slice(1)}
              </button>
            ))}
          </div>
        </div>
      </section>

      <section className="panel">
        <div>
          <strong>Output folder</strong>
          <p className="muted">New files are saved here by default. Cuebind never changes your originals, so pick a different folder from them.</p>
        </div>
        <div className="row">
          <OutputFolderPicker value={settings.defaultOutputDir} onChange={(d) => void update({ defaultOutputDir: d })} />
          {settings.defaultOutputDir && <button className="btn ghost" onClick={() => void update({ defaultOutputDir: '' })}>Clear</button>}
        </div>
      </section>

      <section className="panel">
        <Toggle checked={settings.notifyWhenDone} onChange={(v) => void update({ notifyWhenDone: v })}
          label="Notify me when the queue finishes" hint="Shows a Windows notification when every job has finished." />
        <Toggle checked={settings.openFolderWhenDone} onChange={(v) => void update({ openFolderWhenDone: v })}
          label="Open the output folder when done" hint="Opens Explorer when the queue finishes." />
        <Toggle checked={settings.showTechnicalDetails} onChange={(v) => void update({ showTechnicalDetails: v })}
          label="Show technical details" hint="Adds the exact command, the full log and component information. Useful when reporting a problem." />
        <Toggle checked={settings.showThumbnails} onChange={(v) => void update({ showThumbnails: v })}
          label="Show video previews" hint="Shows a small picture next to each video. Turn off if adding hundreds of files feels slow." />
        <div className="row">
          <span>
            <strong>Jobs at the same time</strong>
            <span className="muted small block-text">Cuebind runs one job at a time in this version, which keeps your PC responsive.</span>
          </span>
          <select value={settings.concurrency} disabled aria-label="Jobs at the same time"><option value={1}>1</option></select>
        </div>
      </section>

      <SavedPresetsPanel />

      <NameTemplatesPanel value={settings.nameTemplates} onSave={(t) => void update({ nameTemplates: t })} />

      <section className="panel">
        <strong>About</strong>
        <dl className="kv">
          <dt>Version</dt><dd>{info?.version ?? ''}</dd>
          <dt>License</dt><dd>GNU General Public License v3</dd>
          {settings.showTechnicalDetails && info && (
            <>
              <dt>Components</dt>
              <dd className={info.ffmpegFound ? 'ok' : 'bad'}>{info.ffmpegFound ? 'Found' : 'Missing. Reinstall Cuebind.'}</dd>
              <dt>Location</dt><dd className="mono">{info.ffmpegPath}</dd>
            </>
          )}
        </dl>
        <div className="actions"><button className="btn" onClick={() => void window.cuebind.openLicenses()}>Licenses…</button></div>
        <p className="muted small">Free software. Everything runs on your PC; nothing is uploaded.</p>
      </section>
    </div>
  )
}
