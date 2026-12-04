// Everything the Convert & Compress page DECIDES, as pure functions, so it is unit-tested and the page itself only draws.
// All per-file decisions come from planConversion (the same plan buildConvertArgs turns into the real command), so what the
// file list promises and what the job does cannot disagree.
import { skipReason, type ConvertPreset } from './compat'
import {
  AUDIO_ENCODERS, FORMATS, FORMAT_IDS, audioCodecLabel, formatAvailability, formatHoldsVideo, type BuildCapabilities, type FormatId
} from './formats'
import { convertAllAudioEncoder, describePlan, planConversion, summarizePlans, type ConversionPlan } from './planner'
import { AUDIO_KBPS } from './bitrate'
import { TARGET_MB, clampTargetMB, planTargetSize, sizeNote, type SizeNote, type TargetSizeResult } from './targetSize'
import type { AudioMode, MaxHeight, MediaInfo, RateMode } from './types'

// ---------- the "Convert to" list ----------
export interface FormatChoice {
  id: FormatId
  label: string
  hint: string
  group: 'common' | 'other'
  disabled: boolean
  /** Plain sentence shown next to a disabled format (never a tooltip), null when enabled. */
  reason: string | null
}

/** All formats in display order (Common first, then Other), each enabled or disabled with a reason for the chosen goal. */
export function formatChoices(preset: ConvertPreset, caps?: BuildCapabilities): FormatChoice[] {
  const order = [...FORMAT_IDS].sort((a, b) => Number(FORMATS[a].group === 'other') - Number(FORMATS[b].group === 'other')) // stable: keeps table order inside a group
  return order.map((id) => {
    const f = FORMATS[id]
    let reason: string | null = null
    if (caps) reason = formatAvailability(id, caps).reason // this installation cannot make it: the most basic reason
    if (!reason && preset === 'smaller' && !formatHoldsVideo(id, 'hevc')) reason = `${f.label} cannot hold H.265 video. Choose Same quality for this format.`
    return { id, label: f.label, hint: f.hint, group: f.group, disabled: reason !== null, reason }
  })
}

/** The format to use after the goal or the available list changed: keep the current one if it is allowed, else MKV, else the first allowed. */
export function pickFormat(current: FormatId, preset: ConvertPreset, caps?: BuildCapabilities): FormatId {
  const choices = formatChoices(preset, caps)
  if (choices.some((c) => c.id === current && !c.disabled)) return current
  return choices.find((c) => c.id === 'mkv' && !c.disabled)?.id ?? choices.find((c) => !c.disabled)?.id ?? current
}

// ---------- one row per file ----------
export interface RowSettings {
  preset: ConvertPreset; format: FormatId; audio: AudioMode; keepSubs: boolean; maxHeight?: MaxHeight; build?: BuildCapabilities
  /** Missing = 'crf'. In 'size' mode every file gets its own bitrate, and the rows say what that means for it. */
  rateMode?: RateMode
  /** Wanted size in MB (size mode). Missing = the default. */
  targetMB?: number
  /** Audio bitrate for converted tracks (size mode needs it to work out what is left for the video). */
  audioKbps?: number
}
export interface ConvertRow {
  path: string
  /** undefined = still being read, null = could not be read. */
  info: MediaInfo | null | undefined
  /** null until the file has been read. */
  plan: ConversionPlan | null
  /** Why this file could be skipped (the person can override), or null. */
  reason: string | null
  skip: boolean
  /** This file cannot be converted with these settings: the format is impossible for it (plan.error), or size mode cannot work out a bitrate (unknown length). It is not sent to the queue. */
  blocked: boolean
  /** Plain sentence for why `blocked` is set, or null. */
  blockReason: string | null
  /** Target file size: this file's bitrate and expected size. null outside size mode or before the file has been read. */
  size: TargetSizeResult | null
  /** What size mode means for this file (too long for the target, only copied, length unknown), or null. */
  sizeNote: SizeNote | null
}

export function convertRows(files: string[], media: Record<string, MediaInfo | null | undefined>, skipEdits: Record<string, boolean>, s: RowSettings): ConvertRow[] {
  const sizeMode = s.rateMode === 'size'
  const targetMB = clampTargetMB(s.targetMB ?? TARGET_MB.default)
  return files.map((path) => {
    const info = media[path]
    const plan = info ? planConversion(info, s.format, { preset: s.preset, audio: s.audio, keepSubs: s.keepSubs, maxHeight: s.maxHeight ?? null, ...(s.build ? { build: s.build } : {}) }) : null
    const reason = info ? skipReason(info, s.preset, s.format, { audio: s.audio, keepSubs: s.keepSubs, maxHeight: s.maxHeight ?? null, ...(sizeMode ? { rateMode: 'size' as const, targetMB } : {}) }) : null
    // The same sum buildConvertArgs does, so the note, the estimate and the real job agree.
    const size = sizeMode && info && plan ? planTargetSize(info, plan, { rateMode: 'size', targetMB, audioKbps: s.audioKbps ?? AUDIO_KBPS.default }) : null
    const note = size && plan && !plan.error ? sizeNote(size, targetMB, plan.video?.action === 'copy') : null
    const blockReason = plan?.error ?? (note?.kind === 'block' ? note.text : null)
    return { path, info, plan, reason, skip: skipEdits[path] ?? reason !== null, blocked: blockReason !== null, blockReason, size, sizeNote: note }
  })
}
/** Rows that will be sent to the queue. Unreadable files stay in (as before): that one job then fails with a plain message. */
export const rowsToRun = (rows: ConvertRow[]): ConvertRow[] => rows.filter((r) => !r.skip && !r.blocked)

// ---------- text above the Start button ----------
/** "6 files: 4 fast, 2 re-encoded", plus what is not part of the run. */
export function runSummary(rows: ConvertRow[]): string {
  const run = rowsToRun(rows)
  const planned = run.flatMap((r) => (r.plan ? [r.plan] : []))
  const pieces: string[] = []
  if (planned.length) pieces.push(summarizePlans(planned))
  const unread = run.filter((r) => r.info === null).length
  const reading = run.filter((r) => r.info === undefined).length
  const skipped = rows.filter((r) => r.skip && !r.blocked).length
  const blocked = rows.filter((r) => r.blocked && !r.skip).length
  if (unread) pieces.push(`${unread} could not be read`)
  if (reading) pieces.push(`${reading} still being read`)
  if (skipped) pieces.push(`${skipped} skipped`)
  if (blocked) pieces.push(`${blocked} cannot be converted`)
  return pieces.length ? pieces.join(' · ') : 'No files will be processed'
}

export interface StartHintInput { rows: ConvertRow[]; outputDir: string; busy?: boolean; format: FormatId; preset: ConvertPreset; caps?: BuildCapabilities }
/** Why Start is greyed out, in plain words, or null when it can be used. */
export function startHint(i: StartHintInput): string | null {
  if (i.rows.length === 0) return 'Add some videos first.'
  const choice = formatChoices(i.preset, i.caps).find((c) => c.id === i.format)
  if (choice?.reason) return choice.reason
  if (rowsToRun(i.rows).length === 0) {
    const open = i.rows.filter((r) => !r.skip)
    if (open.length > 0 && open.every((r) => r.blocked)) return `No file can be converted with these settings. ${open[0]!.blockReason ?? ''}`.trim()
    if (i.rows.every((r) => r.reason)) return 'Every file is being skipped. Untick "skipping" next to a file to process it anyway.'
    return 'No files are selected to process.'
  }
  if (!i.outputDir) return 'Choose an output folder first.'
  return null
}

/** About how big the files that will run come out in size mode, and how many of them that covers. null when no running file is aimed at a size. Same numbers the jobs use. */
export function sizeEstimate(rows: ConvertRow[]): { bytes: number; files: number } | null {
  const sized = rowsToRun(rows).flatMap((r) => (r.size?.kind === 'ok' || r.size?.kind === 'too-small' ? [r.size.estimatedBytes] : []))
  return sized.length ? { bytes: sized.reduce((a, b) => a + b, 0), files: sized.length } : null
}

// ---------- the line under each file ----------
export interface PlanLine {
  kind: 'fast' | 'slow' | 'error'
  /** Bold lead word: "Fast", "Slower" or "Not possible". */
  head: string
  /** The rest of the sentence, e.g. "no re-encoding" or "re-encodes video to H.264 and audio to AAC". */
  text: string
  /** Warnings from the planner (what is left out, what changes). The page collapses them when there is more than one. */
  notes: string[]
}
export function planLine(plan: ConversionPlan): PlanLine {
  if (plan.error) return { kind: 'error', head: 'Not possible', text: plan.error, notes: [] }
  const [head, ...rest] = describePlan(plan).split(': ')
  return { kind: plan.speed === 'fast' ? 'fast' : 'slow', head: head!, text: rest.join(': '), notes: plan.warnings }
}

// ---------- which Advanced options apply ----------
export interface AdvancedVisibility {
  /** CRF / bitrate: only when some video is actually re-encoded. */
  videoQuality: boolean
  /** The speed choice: only for encoders that have one (H.264, H.265, VP9). */
  speed: boolean
  /** Audio bitrate: only when some audio is converted to a codec that has one (not PCM). */
  audioBitrate: boolean
  subtitles: boolean
  /** The Resolution choice: whenever the format can hold video at all. */
  resolution: boolean
  /** Option labels that name the audio codec the chosen format really uses. */
  audioAutoLabel: string
  audioAllLabel: string
}
const SPEED_ENCODERS = new Set(['libx264', 'libx265', 'libvpx-vp9'])
const audioName = (encoder: string) => audioCodecLabel(AUDIO_ENCODERS[encoder]!.codec)

/** Looks at the plans of the files that will run; with none known yet it assumes the format's usual re-encode, so the panel is never empty. */
export function advancedVisibility(rows: ConvertRow[], format: FormatId, preset: ConvertPreset): AdvancedVisibility {
  const target: FormatId = format
  const fmt = FORMATS[target]
  const plans = rowsToRun(rows).flatMap((r) => (r.plan && !r.plan.error ? [r.plan] : []))
  const unknown = plans.length === 0
  const encoders = plans.flatMap((p) => (p.video?.action === 'encode' && p.video.encoder ? [p.video.encoder] : []))
  const fallbackEncoder = preset === 'smaller' ? 'libx265' : fmt.defaultVideoEncoder
  return {
    videoQuality: unknown || encoders.length > 0,
    speed: unknown ? SPEED_ENCODERS.has(fallbackEncoder) : encoders.some((e) => SPEED_ENCODERS.has(e)),
    audioBitrate: unknown ? !fmt.defaultAudioEncoder.startsWith('pcm_') : plans.some((p) => p.audio.some((a) => a.action === 'encode' && !a.encoder!.startsWith('pcm_'))),
    subtitles: fmt.subtitles.kind !== 'none',
    resolution: fmt.video === null || fmt.video.length > 0,
    audioAutoLabel: `Keep when compatible, otherwise ${audioName(fmt.defaultAudioEncoder)}`,
    audioAllLabel: `Convert to ${audioName(convertAllAudioEncoder(target))}`
  }
}
