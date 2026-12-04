import { basename } from 'node:path'
import { FORMATS, formatOfPath, type BuildCapabilities } from '@shared/formats'
import { DEFAULT_TEMPLATES, type NameTemplates } from '@shared/nameTemplate'
import type { ConvertPlan, MaxHeight, MediaInfo, MergeResult } from '@shared/types'
import { resizedSize } from '@shared/planner'
import { mbToBytes } from '@shared/targetSize'
import { ConvertPlanError, buildConvertArgs } from '../builders/convert'
import { friendlyError } from './command'
import { probeFile } from './ffprobe'
import { outputPathFor, resolutionLabel } from './outputNames'
import type { JobQueue } from './queue'

/** What the output will be, for {resolution}, {vcodec}, {crf} and {bitrate}. */
function convertNameFields(plan: ConvertPlan, info: MediaInfo, mode: 'copy' | 'encode', outCodec?: string, resizedTo: number | null = null, videoKbps: number | null = null) {
  const v = info.video
  const copied = mode === 'copy'
  const vcodec = outCodec ?? (plan.preset === 'smaller' ? 'hevc' : copied ? v?.codec ?? '' : 'h264')
  // {resolution} is the OUTPUT height: a resized video is named after its new size, not the old one.
  const height = v?.width && v.height && resizedTo ? resizedSize(v.width, v.height, resizedTo as MaxHeight).height : v?.height ?? null
  return {
    resolution: resolutionLabel(height), vcodec,
    crf: !copied && plan.rateMode === 'crf' ? String(plan.crf) : '',
    // The bitrate this file is really encoded at: the chosen one in Target bitrate mode, the one worked out from its length in Target file size mode.
    bitrate: !copied && videoKbps !== null ? `${videoKbps}k` : ''
  }
}

/**
 * Probes each file, builds its convert/compress command and puts it on the shared queue. One file that cannot be read or converted
 * only fails itself (with a plain message); the rest of the batch carries on. `caps` lists what this installation can encode.
 */
export async function enqueueConvert(queue: JobQueue, ffprobePath: string, plan: ConvertPlan, templates: NameTemplates = DEFAULT_TEMPLATES, caps?: BuildCapabilities): Promise<MergeResult> {
  const result: MergeResult = { queued: 0, warnings: [], errors: [] }
  const taken = new Set<string>()
  for (const input of plan.inputs) {
    const name = basename(input)
    try {
      const info = await probeFile(ffprobePath, input)
      // Build once to learn the format and suffix (and to refuse files that cannot be converted), then again with the real unique output path.
      const probeBuild = buildConvertArgs(input, info, '', plan, undefined, caps)
      // "Same quality" into another container is a format change and has its own name pattern (Settings > File names > Change format).
      // Same rule as the planner's "Already in this format": the container is judged by the file extension.
      const op = plan.preset === 'same' && formatOfPath(input) !== probeBuild.container ? 'convertFormat' : 'convert'
      const output = await outputPathFor({
        op, templates, input, dir: plan.outputDir, ext: FORMATS[probeBuild.container].extension, taken,
        // {preset} is the old suffix without its underscore ("h265", "converted"), so the default template gives the old names.
        fields: { ...convertNameFields(plan, info, probeBuild.mode, probeBuild.plan.video?.codec, probeBuild.plan.video?.resizeTo ?? null, probeBuild.videoKbps), format: probeBuild.container, preset: probeBuild.suffix.replace(/^_/, '') }
      })
      const { args, warnings, mode } = buildConvertArgs(input, info, output, plan, undefined, caps)
      // Size mode only aims at a size when the video is re-encoded; a copied file is not about size, so its card shows no target.
      const targetBytes = plan.rateMode === 'size' && mode === 'encode' ? mbToBytes(plan.targetMB) : undefined
      queue.add({
        title: `${mode === 'copy' ? 'Convert' : plan.preset === 'smaller' ? 'Compress' : 'Convert'}: ${name}`,
        inputPaths: [input], outputPath: output, args, durationSec: info.durationSec,
        showSavings: true, ...(targetBytes !== undefined ? { targetBytes } : {}),
        // Only an explicit true moves anything. With Smaller file the original is also kept unless the new file is smaller.
        ...(plan.trashOriginals === true ? { trashOriginals: true, requireSmaller: plan.preset === 'smaller' } : {})
      })
      result.queued++
      result.warnings.push(...warnings)
    } catch (e) {
      // A plan error is already a plain sentence. Anything else (an unreadable or damaged file) is translated; raw tool output is never shown.
      const reason = e instanceof ConvertPlanError ? e.message : friendlyError(e instanceof Error ? e.message : '')
      result.errors.push(`${name}: ${reason}`)
    }
  }
  return result
}
