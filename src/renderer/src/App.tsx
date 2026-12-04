import { useEffect, useState } from 'react'
import { Captions, FileVideo, ListChecks, Scissors, Settings as SettingsIcon, TriangleAlert } from 'lucide-react'
import type { AppInfo } from '@shared/types'
import { SettingsPage } from './pages/SettingsPage'
import { SubtitlesPage } from './pages/SubtitlesPage'
import { ConvertPage } from './pages/ConvertPage'
import { EditPage } from './pages/EditPage'
import { QueuePage } from './pages/QueuePage'
import { useQueue } from './useQueue'

type Page = 'subtitles' | 'convert' | 'edit' | 'queue' | 'settings'

const NAV: { id: Exclude<Page, 'settings'>; label: string; icon: typeof Captions }[] = [
  { id: 'subtitles', label: 'Subtitles', icon: Captions },
  { id: 'convert', label: 'Convert & Compress', icon: FileVideo },
  { id: 'edit', label: 'Edit', icon: Scissors },
  { id: 'queue', label: 'Queue', icon: ListChecks }
]

export default function App() {
  const [page, setPage] = useState<Page>('subtitles') // Subtitles is the default page
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null)
  const jobs = useQueue()
  const activeCount = jobs.filter((j) => j.status === 'queued' || j.status === 'running').length
  useEffect(() => { void window.cuebind.getAppInfo().then(setAppInfo) }, [])

  const navClass = (id: Page) => (page === id ? 'nav-item active' : 'nav-item')

  return (
    <div className="shell">
      <nav className="sidebar" aria-label="Main">
        <div className="brand">Cuebind</div>
        <div className="nav">
          {NAV.map(({ id, label, icon: Icon }) => (
            <button key={id} className={navClass(id)} aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>
              <Icon size={18} /> {label}
              {id === 'queue' && activeCount > 0 && <span className="count" aria-label={`${activeCount} active`}>{activeCount}</span>}
            </button>
          ))}
        </div>
        <div className="sidebar-footer">
          <button className={navClass('settings')} aria-current={page === 'settings' ? 'page' : undefined} onClick={() => setPage('settings')}>
            <SettingsIcon size={18} /> Settings
          </button>
        </div>
      </nav>
      <main className="content">
        {appInfo && !appInfo.ffmpegFound && (
          <div className="banner" role="alert">
            <TriangleAlert size={18} />
            <div>
              <strong>A required component is missing, so Cuebind can't process files.</strong>
              <div className="small">
                {appInfo.isPackaged
                  ? 'Reinstall Cuebind to restore it. Security software can sometimes quarantine program files.'
                  : 'Run the component download step described in the README, then restart.'}
              </div>
            </div>
          </div>
        )}
        {/* Kept mounted so files and edits survive switching pages */}
        <div hidden={page !== 'subtitles'}><SubtitlesPage onQueued={() => setPage('queue')} /></div>
        <div hidden={page !== 'convert'}><ConvertPage onQueued={() => setPage('queue')} /></div>
        <div hidden={page !== 'edit'}><EditPage onQueued={() => setPage('queue')} /></div>
        {page === 'queue' && <QueuePage jobs={jobs} onGo={(p) => setPage(p)} />}
        {page === 'settings' && <SettingsPage />}
      </main>
    </div>
  )
}
