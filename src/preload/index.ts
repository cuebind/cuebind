import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { CuebindApi, Job } from '@shared/types'

const api: CuebindApi = {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openLicenses: () => ipcRenderer.invoke('app:open-licenses'),
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    update: (patch) => ipcRenderer.invoke('settings:update', patch)
  },
  probe: (path) => ipcRenderer.invoke('probe', path),
  thumbnail: (path, durationSec) => ipcRenderer.invoke('media:thumbnail', path, durationSec),
  files: {
    scan: (paths) => ipcRenderer.invoke('files:scan', paths),
    pick: (kind) => ipcRenderer.invoke('files:pick', kind),
    // Electron 32+ no longer exposes File.path; webUtils is the supported way to get a dropped file's path.
    pathsForFiles: (files) => files.map((f) => webUtils.getPathForFile(f))
  },
  subtitles: {
    enqueue: (plan) => ipcRenderer.invoke('subtitles:enqueue', plan),
    inspect: (path) => ipcRenderer.invoke('subtitles:inspect', path),
    preview: (path, fix) => ipcRenderer.invoke('subtitles:preview', path, fix)
  },
  convert: { enqueue: (plan) => ipcRenderer.invoke('convert:enqueue', plan) },
  formats: { capabilities: () => ipcRenderer.invoke('formats:capabilities') },
  tracks: { enqueue: (req) => ipcRenderer.invoke('tracks:enqueue', req) },
  trim: { enqueue: (req) => ipcRenderer.invoke('trim:enqueue', req) },
  audio: { enqueue: (req) => ipcRenderer.invoke('audio:enqueue', req) },
  preview: {
    start: (id, path, options, flags) => ipcRenderer.invoke('preview:start', id, path, options, flags),
    cancel: (id) => ipcRenderer.invoke('preview:cancel', id),
    onProgress: (cb) => {
      const handler = (_e: unknown, p: Parameters<typeof cb>[0]) => cb(p)
      ipcRenderer.on('preview:progress', handler)
      return () => { ipcRenderer.removeListener('preview:progress', handler) }
    }
  },
  queue: {
    list: () => ipcRenderer.invoke('queue:list'),
    cancel: (id) => ipcRenderer.invoke('queue:cancel', id),
    remove: (id) => ipcRenderer.invoke('queue:remove', id),
    clearFinished: () => ipcRenderer.invoke('queue:clear-finished'),
    getLog: (id) => ipcRenderer.invoke('queue:log', id),
    reveal: (id) => ipcRenderer.invoke('queue:reveal', id),
    addTestJob: () => ipcRenderer.invoke('queue:add-test'),
    onUpdate: (cb) => {
      const handler = (_e: unknown, jobs: Job[]) => cb(jobs)
      ipcRenderer.on('queue:update', handler)
      return () => { ipcRenderer.removeListener('queue:update', handler) }
    }
  }
}

contextBridge.exposeInMainWorld('cuebind', api)
