// Test-encode preview: encodes a 15 s sample with EXACTLY the settings of a real job and reports what it says about the whole file.
// It never touches the job queue, so it does not appear on the Queue page. Temp files live in Cuebind's temp folder and are always removed.
import { stat } from 'node:fs/promises'
import { buildConvertArgs } from '../builders/convert'
import { FORMATS, type BuildCapabilities } from '@shared/formats'
import { estimatePreview, sampleWindow } from '@shared/preview'
import type { ConvertOptions, PreviewFlags, PreviewProgress, PreviewResult } from '@shared/types'
import { buildFullArgs, friendlyError } from './command'
import { probeFile } from './ffprobe'
import { runFfmpeg, type RunHandle } from './runner'
import { removeOwned, tempPath, tempRoot } from './tempFiles'
import { grabFrame } from './thumbnail'

const FRAME_WIDTH = 800
const fail = (message: string, cancelled = false): PreviewResult => ({ ok: false, cancelled, message })
const dataUrl = (png: Buffer) => `data:image/png;base64,${png.toString('base64')}`

export function createPreviewService(opts: {
  ffmpegPath: () => string
  ffprobePath: () => string
  onProgress: (p: PreviewProgress) => void
  /** What this installation can encode (see capabilities.ts). Optional: without it nothing is blocked up front. */
  capabilities?: () => Promise<BuildCapabilities | undefined>
  tempRoot?: string
}) {
  const root = opts.tempRoot ?? tempRoot()
  const active = new Map<string, { handle: RunHandle | null; cancelled: boolean }>()
  const runs = new Set<Promise<PreviewResult>>()

  async function run(id: string, path: string, options: ConvertOptions, wantFrames: boolean): Promise<PreviewResult> {
    const state = active.get(id)!
    const out = await tempPath(FORMATS[options.container].extension, root)
    try {
      const info = await probeFile(opts.ffprobePath(), path)
      const window = sampleWindow(info.durationSec)
      if (!window) return fail('Cuebind could not find the length of this video, so it cannot make a preview.')

      let build
      try { build = buildConvertArgs(path, info, out, options, window, await opts.capabilities?.()) } catch (e) { return fail(e instanceof Error ? e.message : 'These settings cannot be used for this file.') }
      if (build.mode === 'copy') return fail('These settings do not re-encode this file, so there is nothing to preview.')
      if (state.cancelled) return fail('Cancelled.', true)

      const startedAt = Date.now()
      const handle = runFfmpeg({
        ffmpegPath: opts.ffmpegPath(), args: buildFullArgs(build.args), durationSec: window.durationSec,
        onProgress: (p) => opts.onProgress({ id, percent: p.percent })
      })
      state.handle = handle
      if (state.cancelled) handle.cancel() // cancel arrived between the check above and the spawn
      const r = await handle.promise
      const elapsedMs = Date.now() - startedAt
      if (r.cancelled || state.cancelled) return fail('Cancelled.', true)
      if (r.spawnError) return fail('A required component could not be started. Reinstall Cuebind.')
      if (r.exitCode !== 0) return fail(friendlyError(r.log))

      const sampleOutBytes = (await stat(out)).size
      // The same moment in both files: the middle of the sample. Skipped when only the size is wanted (the batch estimate).
      let originalFrame: string | null = null, compressedFrame: string | null = null
      if (wantFrames) {
        const mid = window.durationSec / 2
        const [orig, comp] = await Promise.all([
          grabFrame(opts.ffmpegPath(), path, window.startSec + mid, FRAME_WIDTH),
          grabFrame(opts.ffmpegPath(), out, mid, FRAME_WIDTH)
        ])
        if (state.cancelled) return fail('Cancelled.', true)
        if (!orig || !comp) return fail('The preview was made, but Cuebind could not take a picture from it.')
        originalFrame = dataUrl(orig); compressedFrame = dataUrl(comp)
      }

      const originalBytes = info.sizeBytes ?? 0
      const est = estimatePreview({ sampleOutBytes, sampleSec: window.durationSec, durationSec: info.durationSec!, originalBytes, elapsedMs })
      return {
        ok: true, originalFrame, compressedFrame, warnings: build.warnings,
        stats: { startSec: window.startSec, sampleSec: window.durationSec, durationSec: info.durationSec!, originalBytes, sampleOutBytes, ...est }
      }
    } catch (e) {
      return fail(e instanceof Error && e.message ? friendlyError(e.message) : 'The preview could not be made.')
    } finally {
      await removeOwned([out], root) // the sample file is only needed for the pictures and the size
    }
  }

  return {
    hasActive: () => active.size > 0,
    async start(id: string, path: string, options: ConvertOptions, flags: PreviewFlags = {}): Promise<PreviewResult> {
      // A run that was just cancelled may still be winding down (killing the process, deleting its files): wait for it.
      if (active.size > 0 && [...active.values()].every((a) => a.cancelled)) await Promise.allSettled([...runs])
      if (active.size > 0) return fail('A preview is already running. Wait for it or cancel it first.')
      active.set(id, { handle: null, cancelled: false })
      const p = run(id, path, options, flags.frames !== false).finally(() => { active.delete(id); runs.delete(p) })
      runs.add(p)
      return p
    },
    /** Stops the encode (the whole process tree) and removes the temp files. */
    cancel(id: string): void {
      const s = active.get(id)
      if (!s) return
      s.cancelled = true
      s.handle?.cancel()
    },
    /** App is quitting: stop everything and wait until the temp files are gone. */
    async shutdown(): Promise<void> {
      for (const id of active.keys()) this.cancel(id)
      await Promise.allSettled([...runs])
    }
  }
}
export type PreviewService = ReturnType<typeof createPreviewService>
