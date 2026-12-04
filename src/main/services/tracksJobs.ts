import { basename, dirname, resolve } from 'node:path'
import { DEFAULT_TEMPLATES, type NameTemplates } from '@shared/nameTemplate'
import { planTracks } from '@shared/tracks'
import type { MergeResult, TracksRequest } from '@shared/types'
import { buildTracksArgs } from '../builders/tracks'
import { friendlyError } from './command'
import { probeFile } from './ffprobe'
import { outputPathFor, resolutionLabel } from './outputNames'
import type { JobQueue } from './queue'

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Probes each file, plans which tracks stay and queues a copy job (no re-encoding) per file that needs one. */
export async function enqueueTracks(queue: JobQueue, ffprobePath: string, req: TracksRequest, templates: NameTemplates = DEFAULT_TEMPLATES): Promise<MergeResult> {
  const result: MergeResult = { queued: 0, warnings: [], errors: [] }
  const taken = new Set<string>()
  for (const input of req.inputs) {
    const name = basename(input)
    if (samePath(dirname(input), req.outputDir)) { result.errors.push(`${name}: the output folder is the same as the original's folder. Choose a different one.`); continue }
    try {
      const info = await probeFile(ffprobePath, input)
      const plan = planTracks(info, { keepAudio: req.keepAudio, keepSubs: req.keepSubs, preferredAudio: req.preferredAudio, preferredSub: req.preferredSub })
      if (plan.skip) { result.warnings.push(`${name}: ${plan.skip} Skipped.`); continue }
      if (plan.video.length === 0 && plan.audio.length === 0) { result.errors.push(`${name}: no video or audio found in this file.`); continue }
      const output = await outputPathFor({ op: 'tracks', templates, input, dir: req.outputDir, ext: plan.ext, taken, fields: { resolution: resolutionLabel(info.video?.height), vcodec: info.video?.codec ?? '' } })
      queue.add({
        title: `Remove tracks: ${name}`, inputPaths: [input], outputPath: output,
        args: buildTracksArgs(input, plan, output), durationSec: info.durationSec, showSavings: true
      })
      result.queued++
      result.warnings.push(...plan.warnings)
    } catch (e) {
      result.errors.push(`${name}: ${friendlyError(e instanceof Error ? e.message : '', 'This file could not be processed. It may be damaged or not a supported video.')}`)
    }
  }
  return result
}
