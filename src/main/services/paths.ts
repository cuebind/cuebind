import { app } from 'electron'
import { join } from 'node:path'
import { existsSync } from 'node:fs'

/** Folder holding ffmpeg.exe / ffprobe.exe. Dev: <repo>/resources/bin. Packaged: <install>/resources/bin. */
export function getBinDir(): string {
  return app.isPackaged ? join(process.resourcesPath, 'bin') : join(app.getAppPath(), 'resources', 'bin')
}

export function getFfmpegPath(): string {
  return join(getBinDir(), 'ffmpeg.exe')
}

export function getFfprobePath(): string {
  return join(getBinDir(), 'ffprobe.exe')
}

export function binariesExist(): boolean {
  return existsSync(getFfmpegPath()) && existsSync(getFfprobePath())
}
