import { execFile } from 'node:child_process'
import { stat } from 'node:fs/promises'

export const THUMB_WIDTH = 160

/**
 * Where to grab the preview frame: 10% in (the first frames are often black), capped at 2 minutes.
 * Unknown duration falls back to 5 s.
 */
export function seekFor(durationSec: number | null): number {
  return durationSec !== null && Number.isFinite(durationSec) && durationSec > 0 ? Math.min(durationSec * 0.1, 120) : 5
}

/** ffmpeg args for one small PNG frame on stdout. PNG (not JPEG) because newer ffmpeg builds refuse MJPEG for normal-range video. */
export function thumbnailArgs(input: string, seekSec: number, width = THUMB_WIDTH): string[] {
  return ['-hide_banner', '-loglevel', 'error', '-ss', seekSec.toFixed(2), '-i', input,
    '-map', '0:V:0', '-an', '-sn', '-frames:v', '1', '-vf', `scale=${width}:-2`, '-f', 'image2pipe', '-c:v', 'png', 'pipe:1']
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47])

/** One PNG frame as bytes (null on any failure). `width` defaults to the small thumbnail size; the preview asks for 800. */
export function grabFrame(ffmpeg: string, input: string, seekSec: number, width = THUMB_WIDTH): Promise<Buffer | null> {
  return new Promise((resolve) => {
    execFile(ffmpeg, thumbnailArgs(input, seekSec, width), { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024, timeout: 20_000, windowsHide: true },
      (err, stdout) => resolve(!err && stdout.length > 8 && stdout.subarray(0, 4).equals(PNG_SIGNATURE) ? stdout : null))
  })
}

/**
 * Makes preview thumbnails, one small ffmpeg run each. Results are cached (by path, size and modified time), identical
 * requests share one run, and at most `maxParallel` run at once so previews never compete with a real job for the CPU.
 */
export function createThumbnailService(opts: { ffmpegPath: () => string; maxParallel?: number; cacheSize?: number }) {
  const maxParallel = opts.maxParallel ?? 2
  const cacheSize = opts.cacheSize ?? 300
  const cache = new Map<string, string | null>()
  const inFlight = new Map<string, Promise<string | null>>()
  const waiting: Array<() => void> = []
  let active = 0

  async function limited<T>(fn: () => Promise<T>): Promise<T> {
    if (active >= maxParallel) await new Promise<void>((r) => waiting.push(r))
    active++
    try { return await fn() } finally { active--; waiting.shift()?.() }
  }

  async function make(path: string, durationSec: number | null): Promise<string | null> {
    const ffmpeg = opts.ffmpegPath()
    const seek = seekFor(durationSec)
    let png = await grabFrame(ffmpeg, path, seek)
    // A wrong duration (or a very short clip) can put the seek past the end: that yields no frame, so try the start.
    if (!png && seek > 0) png = await grabFrame(ffmpeg, path, 0)
    return png ? `data:image/png;base64,${png.toString('base64')}` : null
  }

  return {
    /** Data URL of a small PNG preview, or null if the file is missing, unreadable or has no video. Never throws. */
    async get(path: string, durationSec: number | null): Promise<string | null> {
      let key: string
      try { const s = await stat(path); key = `${path}|${s.size}|${s.mtimeMs}` } catch { return null }
      if (cache.has(key)) return cache.get(key) ?? null
      let run = inFlight.get(key)
      if (!run) {
        run = limited(() => make(path, durationSec)).catch(() => null).then((url) => {
          cache.set(key, url)
          if (cache.size > cacheSize) cache.delete(cache.keys().next().value as string) // drop the oldest
          inFlight.delete(key)
          return url
        })
        inFlight.set(key, run)
      }
      return run
    }
  }
}
