import { basename, dirname, resolve } from 'node:path'
import { DEFAULT_TEMPLATES, type NameTemplates } from '@shared/nameTemplate'
import type { MergePlan, MergeResult } from '@shared/types'
import { buildBurnArgs } from '../builders/burn'
import { buildMergeArgs } from '../builders/merge'
import { friendlyError } from './command'
import { probeFile } from './ffprobe'
import { prepareSubtitle, type PreparedSubtitle } from './subtitlePrep'
import { removeOwned, tempRoot } from './tempFiles'
import { outputPathFor, resolutionLabel } from './outputNames'
import type { JobQueue } from './queue'

const samePath = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase()

/** Tells the person when a timing change removed lines that would have started before the beginning. */
function noteDropped(path: string, prep: PreparedSubtitle, warnings: string[]): void {
  if (prep.dropped > 0) warnings.push(`${basename(path)}: ${prep.dropped} subtitle line(s) would end before the start of the video and were removed.`)
}

/** Probes each video, builds its merge command and puts it on the shared queue. */
export async function enqueueMerge(queue: JobQueue, ffprobePath: string, plan: MergePlan, templates: NameTemplates = DEFAULT_TEMPLATES, opts: { tempRoot?: string } = {}): Promise<MergeResult> {
  const root = opts.tempRoot ?? tempRoot()
  const result: MergeResult = { queued: 0, warnings: [], errors: [] }
  const taken = new Set<string>()
  const ext = plan.format === 'mp4' ? '.mp4' : '.mkv'
  const burn = plan.mode === 'burn'
  for (const item of plan.items) {
    const name = basename(item.video)
    if (item.subs.length === 0) continue
    if (samePath(dirname(item.video), plan.outputDir)) {
      result.errors.push(`${name}: the output folder is the same as the original's folder. Choose a different one.`)
      continue
    }
    const temps: string[] = [] // temp subtitle copies made for this video; deleted below if the job is never queued
    try {
      const info = await probeFile(ffprobePath, item.video)
      const output = await outputPathFor({
        op: burn ? 'subtitlesBurned' : 'subtitlesSoft', templates, input: item.video, dir: plan.outputDir, ext, taken,
        fields: {
          resolution: resolutionLabel(info.video?.height), vcodec: burn ? 'h264' : info.video?.codec ?? '', mode: burn ? 'burned' : 'soft',
          // Languages of the subtitles that end up in the file (burn-in uses only one), each once, in order.
          lang: [...new Set((burn ? [item.subs.find((x) => x.isDefault) ?? item.subs[0]!] : item.subs).map((x) => x.language))].filter((l) => l !== 'und').join('+')
        }
      })
      const existingSubs = info.subtitles.map((s) => ({ index: s.index, codec: s.codec }))
      const existingAudio = info.audio.map((a) => a.codec)
      if (burn) {
        // Only one subtitle can be drawn onto the picture: the one marked default, else the first.
        const chosen = item.subs.find((s) => s.isDefault) ?? item.subs[0]!
        if (item.subs.length > 1) result.warnings.push(`${name}: only the default subtitle (${basename(chosen.path)}) is burned in.`)
        // Encoding fix and timing change are applied to a UTF-8 temp copy; the original is used as it is when nothing changes.
        const prep = await prepareSubtitle(chosen.path, chosen.fix, root)
        temps.push(...prep.cleanupPaths); noteDropped(chosen.path, prep, result.warnings)
        const built = buildBurnArgs({ video: item.video, subtitle: prep.path, outputPath: output, format: plan.format, existingSubs, existingAudio })
        queue.add({
          title: `Burn in subtitles: ${name}`,
          inputPaths: [item.video, chosen.path], outputPath: output, args: built.args, durationSec: info.durationSec,
          cleanupPaths: prep.cleanupPaths
        })
        result.warnings.push(...built.warnings)
      } else {
        const preps: PreparedSubtitle[] = []
        for (const sub of item.subs) { const p = await prepareSubtitle(sub.path, sub.fix, root); preps.push(p); temps.push(...p.cleanupPaths) }
        item.subs.forEach((sub, i) => noteDropped(sub.path, preps[i]!, result.warnings))
        const { args, warnings } = buildMergeArgs({
          video: item.video, subs: item.subs.map((sub, i) => ({ path: preps[i]!.path, language: sub.language, isDefault: sub.isDefault })),
          outputPath: output, format: plan.format, existingSubs, existingAudio
        })
        queue.add({
          title: `Add subtitles: ${name}`,
          inputPaths: [item.video, ...item.subs.map((s) => s.path)],
          outputPath: output, args, durationSec: info.durationSec,
          cleanupPaths: preps.flatMap((p) => p.cleanupPaths)
        })
        result.warnings.push(...warnings)
      }
      result.queued++
    } catch (e) {
      await removeOwned(temps, root)
      result.errors.push(`${name}: ${friendlyError(e instanceof Error ? e.message : '', 'Cuebind could not read this video or its subtitle.')}`)
    }
  }
  return result
}
