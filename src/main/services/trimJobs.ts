import { basename, dirname, resolve } from 'node:path'
import { DEFAULT_TEMPLATES, type NameTemplates } from '@shared/nameTemplate'
import { checkTrim } from '@shared/trim'
import type { MergeResult, TrimRequest } from '@shared/types'
import { buildTrimArgs } from '../builders/trim'
import { friendlyError } from './command'
import { probeFile } from './ffprobe'
import { outputPathFor, resolutionLabel } from './outputNames'
import type { JobQueue } from './queue'

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Probes each file, checks the cut fits, and queues one trim job per file. Progress uses the TRIMMED length. */
export async function enqueueTrim(queue: JobQueue, ffprobePath: string, req: TrimRequest, templates: NameTemplates = DEFAULT_TEMPLATES): Promise<MergeResult> {
  const result: MergeResult = { queued: 0, warnings: [], errors: [] }
  const taken = new Set<string>()
  const start = Number.isFinite(req.startSec) ? Math.max(0, req.startSec) : 0, end = Number.isFinite(req.endSec) ? Math.max(0, req.endSec) : 0
  if (start === 0 && end === 0) { result.errors.push('Enter how much to cut from the start or the end.'); return result }
  const mode = req.mode === 'exact' ? 'exact' : 'fast'
  for (const input of req.inputs) {
    const name = basename(input)
    if (samePath(dirname(input), req.outputDir)) { result.errors.push(`${name}: the output folder is the same as the original's folder. Choose a different one.`); continue }
    try {
      const info = await probeFile(ffprobePath, input)
      const check = checkTrim(info.durationSec, start, end)
      if (!check.ok) { (check.reason === 'unknown-duration' ? result.errors : result.warnings).push(`${name}: ${check.message}`); continue }
      const built = buildTrimArgs(input, info, '', { startSec: start, newDurationSec: check.newDurationSec, mode })
      const output = await outputPathFor({
        op: 'trim', templates, input, dir: req.outputDir, ext: built.ext, taken,
        fields: { resolution: resolutionLabel(info.video?.height), vcodec: built.vcodec, preset: mode }
      })
      queue.add({
        title: `Trim: ${name}`, inputPaths: [input], outputPath: output,
        args: buildTrimArgs(input, info, output, { startSec: start, newDurationSec: check.newDurationSec, mode }).args,
        durationSec: check.newDurationSec, // progress is measured against the trimmed length
        showSavings: true
      })
      result.queued++
      result.warnings.push(...built.warnings)
    } catch (e) {
      result.errors.push(`${name}: ${friendlyError(e instanceof Error ? e.message : '', 'This file could not be processed. It may be damaged or not a supported video.')}`)
    }
  }
  return result
}
