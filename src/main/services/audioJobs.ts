import { basename, dirname, resolve } from 'node:path'
import { planAudioExtract } from '@shared/audioExtract'
import { AUDIO_TARGETS } from '@shared/formats'
import { DEFAULT_TEMPLATES, type NameTemplates } from '@shared/nameTemplate'
import type { AudioRequest, MergeResult } from '@shared/types'
import { buildAudioArgs } from '../builders/audio'
import { friendlyError } from './command'
import { probeFile } from './ffprobe'
import { outputPathFor } from './outputNames'
import type { JobQueue } from './queue'

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Probes each file, plans which audio track to use and whether to copy or convert it, and queues one job per file that has audio. */
export async function enqueueAudio(queue: JobQueue, ffprobePath: string, req: AudioRequest, templates: NameTemplates = DEFAULT_TEMPLATES): Promise<MergeResult> {
  const result: MergeResult = { queued: 0, warnings: [], errors: [] }
  const taken = new Set<string>()
  const target = AUDIO_TARGETS[req.target]
  for (const input of req.inputs) {
    const name = basename(input)
    // The new file is a different type, so it could never replace the original, but the tools share one rule: new files go to their own folder.
    if (samePath(dirname(input), req.outputDir)) { result.errors.push(`${name}: the output folder is the same as the original's folder. Choose a different one.`); continue }
    try {
      const info = await probeFile(ffprobePath, input)
      const plan = planAudioExtract(info, { target: req.target, kbps: req.kbps, track: req.track, reencode: req.reencode })
      if (plan.skip) { result.warnings.push(`${name}: ${plan.skip}. Skipped.`); continue }
      const output = await outputPathFor({ op: 'audio', templates, input, dir: req.outputDir, ext: target.extension, taken }) // {format} is the new file's type (mp3, m4a, flac, opus)
      queue.add({
        title: `Extract audio: ${name}`, inputPaths: [input], outputPath: output,
        args: buildAudioArgs(input, plan, req.target, output), durationSec: info.durationSec, showSavings: false
      })
      result.queued++
      result.warnings.push(...plan.warnings.map((w) => `${name}: ${w}`))
    } catch (e) {
      result.errors.push(`${name}: ${friendlyError(e instanceof Error ? e.message : '', 'This file could not be processed. It may be damaged or not a supported video.')}`)
    }
  }
  return result
}
