import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, Notification, shell } from 'electron'
import { basename, extname, join } from 'node:path'
import type { AppInfo, Settings } from '@shared/types'
import { notificationText, type BatchSummary } from '@shared/summary'
import { trashConfirmText } from '@shared/originals'
import { SettingsStore } from './services/settings'
import { binariesExist, getFfmpegPath, getFfprobePath } from './services/paths'
import { probeFile } from './services/ffprobe'
import { JobQueue } from './services/queue'
import { isSubtitlePath, isVideoPath, pickerFilters } from '@shared/inputFormats'
import { scanPaths } from './services/files'
import { enqueueMerge } from './services/subtitleJobs'
import { enqueueConvert } from './services/convertJobs'
import { enqueueAudio } from './services/audioJobs'
import { enqueueTracks } from './services/tracksJobs'
import { BAD_REQUEST, sanitizeAudioRequest, sanitizeConvertOptions, sanitizeConvertPlan, sanitizePreviewFlags, sanitizeTracksRequest, sanitizeTrimRequest } from './services/requestGuards'
import { createCapabilities } from './services/capabilities'
import { enqueueTrim } from './services/trimJobs'
import { createThumbnailService } from './services/thumbnail'
import { sweepStaleTemp } from './services/tempFiles'
import { createPreviewService } from './services/preview'
import { inspectSubtitle, previewSubtitle } from './services/subtitlePrep'
import type { MergePlan, PickKind, SubtitleFix } from '@shared/types'
import { sanitizeTiming } from '@shared/subtitleTiming'

// Same id as electron-builder's appId, so Windows toasts show "Cuebind" with the right icon.
if (process.platform === 'win32') app.setAppUserModelId('app.cuebind.desktop')

const thumbnails = createThumbnailService({ ffmpegPath: getFfmpegPath })
const buildCapabilities = createCapabilities(getFfmpegPath) // what this installation can create; read once
const previews = createPreviewService({
  ffmpegPath: getFfmpegPath, ffprobePath: getFfprobePath, capabilities: buildCapabilities,
  onProgress: (p) => BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.send('preview:progress', p) })
})
const settings = new SettingsStore(join(app.getPath('userData'), 'settings.json'))

// Push the full job list to every window whenever anything changes (lists are small; logs are fetched on demand).
const queue = new JobQueue({
  ffmpegPath: getFfmpegPath,
  concurrency: () => settings.get().concurrency,
  onChange: (jobs) => BrowserWindow.getAllWindows().forEach((w) => { if (!w.isDestroyed()) w.webContents.send('queue:update', jobs) }),
  onIdle: (summary) => announceFinished(summary),
  ffprobePath: getFfprobePath,
  // The Recycle Bin only. shell.trashItem never deletes permanently; if it fails the original simply stays.
  trashItem: (path) => shell.trashItem(path)
})

function showMainWindow(): void {
  const [win] = BrowserWindow.getAllWindows()
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
}

// Held so a toast is not garbage-collected before the person clicks it.
const toasts = new Set<Notification>()

/** Runs when the whole queue has drained: Windows notification and/or open the output folder, per settings. */
function announceFinished(summary: BatchSummary): void {
  const prefs = settings.get()
  const text = notificationText(summary)
  if (text && prefs.notifyWhenDone && Notification.isSupported()) {
    const toast = new Notification({ title: text.title, body: text.body })
    toasts.add(toast)
    toast.on('click', showMainWindow)
    toast.on('close', () => toasts.delete(toast))
    toast.show()
  }
  // outputDirs only lists folders that received a finished file; cap it so a big mixed batch can't open a dozen windows.
  if (prefs.openFolderWhenDone) summary.outputDirs.slice(0, 3).forEach((dir) => void shell.openPath(dir))
}

function createWindow(): void {
  const win = new BrowserWindow({
    width: 1100,
    height: 720,
    minWidth: 860,
    minHeight: 560,
    show: false,
    title: 'Cuebind',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged // installed builds have no developer tools
    }
  })

  win.once('ready-to-show', () => win.show())

  // Closing the window ends the app and cancels running jobs, so ask first.
  win.on('close', (e) => {
    if (quitting || !queue.hasActive()) return // already shutting down: don't ask twice
    const choice = dialog.showMessageBoxSync(win, {
      type: 'question', buttons: ['Cancel jobs and quit', 'Keep working'], defaultId: 1, cancelId: 1,
      title: 'Cuebind', message: 'Jobs are still running.',
      detail: 'If you quit now, unfinished jobs are cancelled and their partial files are deleted.'
    })
    if (choice === 1) e.preventDefault()
  })

  // Never let the app window navigate away or open new windows; send links to the browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())

  const devUrl = process.env['ELECTRON_RENDERER_URL']
  if (!app.isPackaged && devUrl) void win.loadURL(devUrl)
  else void win.loadFile(join(__dirname, '../renderer/index.html'))
}

ipcMain.handle('app:info', (): AppInfo => ({
  version: app.getVersion(),
  isPackaged: app.isPackaged,
  ffmpegPath: getFfmpegPath(),
  ffprobePath: getFfprobePath(),
  ffmpegFound: binariesExist()
}))

// The licence notices ship as a plain .txt next to the app (resources folder when installed, project root in dev).
ipcMain.handle('app:open-licenses', async () => {
  const file = join(app.isPackaged ? process.resourcesPath : app.getAppPath(), 'THIRD_PARTY_NOTICES.txt')
  await shell.openPath(file)
})
ipcMain.handle('settings:get', (): Settings => settings.get())
ipcMain.handle('settings:update', (_e, patch: Partial<Settings>): Settings => {
  const next = settings.update(patch)
  nativeTheme.themeSource = next.theme // drives CSS prefers-color-scheme, so 'system' follows Windows
  return next
})

ipcMain.handle('probe', async (_e, path: string) => {
  try { return { ok: true as const, info: await probeFile(getFfprobePath(), path) } }
  catch (err) { return { ok: false as const, error: err instanceof Error ? err.message : String(err) } }
})
// Preview frame for the file lists. The renderer only sends a path, so refuse anything that is not a video file by extension.
ipcMain.handle('media:thumbnail', (_e, path: unknown, durationSec: unknown): Promise<string | null> | null => {
  if (!isVideoPath(path)) return null
  return thumbnails.get(path, typeof durationSec === 'number' ? durationSec : null)
})
ipcMain.handle('files:scan', (_e, paths: string[]) => scanPaths(paths))
ipcMain.handle('files:pick', async (e, kind: PickKind) => {
  const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
  const r = await dialog.showOpenDialog(win!, kind === 'media' || kind === 'subtitle'
    ? { properties: ['openFile', 'multiSelections'], filters: pickerFilters(kind) }
    : { properties: kind === 'output' ? ['openDirectory', 'createDirectory'] : ['openDirectory', 'multiSelections'] })
  return r.canceled ? [] : r.filePaths
})
ipcMain.handle('subtitles:enqueue', (_e, plan: MergePlan) => enqueueMerge(queue, getFfprobePath(), plan, settings.get().nameTemplates))
// The renderer only sends a path: refuse anything that is not a subtitle file by extension, and clamp the fix values.
const isSubPath = isSubtitlePath
ipcMain.handle('subtitles:inspect', (_e, path: unknown) => (isSubPath(path) ? inspectSubtitle(path) : null))
ipcMain.handle('subtitles:preview', (_e, path: unknown, fix: Partial<SubtitleFix> | undefined) => {
  if (!isSubPath(path)) return null
  const t = sanitizeTiming(fix)
  return previewSubtitle(path, { encoding: typeof fix?.encoding === 'string' ? fix.encoding : 'auto', ...t })
})
ipcMain.handle('convert:enqueue', async (e, raw: unknown) => {
  const plan = sanitizeConvertPlan(raw)
  if (!plan) return BAD_REQUEST
  if (plan.trashOriginals && plan.inputs.length > 0) {
    // One confirmation, same shape as the quit dialog. Cancel adds nothing to the queue.
    const win = BrowserWindow.fromWebContents(e.sender) ?? undefined
    const text = trashConfirmText(plan.inputs.length)
    const options = { type: 'question' as const, buttons: ['Move originals as they finish', 'Cancel'], defaultId: 1, cancelId: 1, title: 'Cuebind', message: text.message, detail: text.detail }
    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    if (response !== 0) return { queued: 0, warnings: [], errors: [] }
  }
  return enqueueConvert(queue, getFfprobePath(), plan, settings.get().nameTemplates, await buildCapabilities())
})
ipcMain.handle('formats:capabilities', async () => { const c = await buildCapabilities(); return c ? { encoders: [...c.encoders], muxers: [...c.muxers] } : null })
ipcMain.handle('tracks:enqueue', (_e, raw: unknown) => { const req = sanitizeTracksRequest(raw); return req ? enqueueTracks(queue, getFfprobePath(), req, settings.get().nameTemplates) : BAD_REQUEST })
ipcMain.handle('trim:enqueue', (_e, raw: unknown) => { const req = sanitizeTrimRequest(raw); return req ? enqueueTrim(queue, getFfprobePath(), req, settings.get().nameTemplates) : BAD_REQUEST })
ipcMain.handle('audio:enqueue', (_e, raw: unknown) => { const req = sanitizeAudioRequest(raw); return req ? enqueueAudio(queue, getFfprobePath(), req, settings.get().nameTemplates) : BAD_REQUEST })
// Preview: validate what the renderer sends, then run outside the queue.
ipcMain.handle('preview:start', (_e, id: unknown, path: unknown, raw: unknown, rawFlags: unknown) => {
  const options = sanitizeConvertOptions(raw)
  if (typeof id !== 'string' || typeof path !== 'string' || !options) return { ok: false, cancelled: false, message: 'The preview could not be started.' }
  return previews.start(id, path, options, sanitizePreviewFlags(rawFlags))
})
ipcMain.handle('preview:cancel', (_e, id: unknown) => { if (typeof id === 'string') previews.cancel(id) })
ipcMain.handle('queue:list', () => queue.list())
ipcMain.handle('queue:cancel', (_e, id: string) => queue.cancel(id))
ipcMain.handle('queue:remove', (_e, id: string) => queue.remove(id))
ipcMain.handle('queue:clear-finished', () => queue.clearFinished())
ipcMain.handle('queue:log', (_e, id: string) => queue.getLog(id))
// Only reveals a finished job's own output (looked up by id), never an arbitrary path from the renderer.
ipcMain.handle('queue:reveal', (_e, id: string) => {
  const job = queue.list().find((j) => j.id === id)
  if (job?.status === 'done') shell.showItemInFolder(job.outputPath)
})

// Dev-only helper: re-encode a picked video quickly, to try out probing, progress and cancel before the real pages exist.
ipcMain.handle('queue:add-test', async () => {
  if (app.isPackaged) return
  const pick = await dialog.showOpenDialog({ properties: ['openFile'], filters: pickerFilters('video') })
  const input = pick.filePaths[0]
  if (pick.canceled || !input) return
  const info = await probeFile(getFfprobePath(), input)
  const base = basename(input, extname(input))
  const output = join(app.getPath('temp'), 'cuebind-test', `${base}_test_${Date.now()}.mkv`)
  queue.add({
    title: `Test: ${basename(input)}`,
    inputPaths: [input],
    outputPath: output,
    // A slow preset keeps the job running long enough to try Cancel.
    args: ['-i', input, '-map', '0:v:0', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'slow', '-crf', '30', '-c:a', 'aac', output],
    durationSec: info.durationSec
  })
})

// On quit, cancel running jobs and wait (briefly) for ffmpeg to exit so its partial files get deleted first.
let quitting = false
app.on('before-quit', (e) => {
  if (quitting || (!queue.hasActive() && !previews.hasActive())) return
  e.preventDefault()
  quitting = true
  const giveUp = new Promise<void>((resolve) => setTimeout(resolve, 5000))
  void Promise.race([Promise.all([queue.shutdown(), previews.shutdown()]), giveUp]).finally(() => app.quit())
})

// Single instance: a second launch just focuses the existing window.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })
  void app.whenReady().then(() => {
    nativeTheme.themeSource = settings.get().theme // before the window exists, so there is no light/dark flash
    if (app.isPackaged) Menu.setApplicationMenu(null) // the default menu includes a Toggle Developer Tools entry
    void sweepStaleTemp() // leftovers older than 24 h from a crash or forced quit
    createWindow()
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow() })
  })
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit() })
}
