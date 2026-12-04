// Estimated savings for the whole batch on the Convert & Compress page. Pure: the page only draws what this returns.
//
//   Quality (CRF) mode  needs a test. One representative file is encoded for 15 s (the Preview service), and the ratio
//                       "estimated size / original size" it gives is applied to every file that will be re-encoded.
//   Bitrate and size    need no test: the per-file sums are plain maths, so they are worked out instantly.
//
// Files that are only copied (or skipped, or cannot be converted) count at their current size.
import { estimateBytes } from './bitrate'
import type { ConvertRow } from './convertView'
import { formatBytes } from './format'
import { fileName } from './matcher'
import type { ConvertOptions, RateMode } from './types'

/** A file shorter than this is not a good sample: the whole file is only a few seconds, so it says little about the rest. */
export const MIN_SAMPLE_FILE_SEC = 30
/** "Very mixed": the highest bitrate is more than this many times the lowest. */
export const ROUGH_BITRATE_SPREAD = 3

const knownPositive = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0

/** This file will be sent to the queue and its video will be re-encoded (a copied video does not change size in a way we can predict). */
export function willReencode(r: ConvertRow): boolean {
  return !r.skip && !r.blocked && r.info != null && r.plan !== null && !r.plan.error && r.plan.video?.action === 'encode'
}

const bitrateOf = (r: ConvertRow): number | null => (knownPositive(r.info?.sizeBytes) && knownPositive(r.info?.durationSec) ? (r.info!.sizeBytes! * 8) / r.info!.durationSec! : null)

function median(sorted: number[]): number {
  const mid = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/**
 * The file to run the test on: among files that will be re-encoded and have a known length of at least 30 s and a known size, the one
 * whose bitrate (size / length) is closest to the median. A tie goes to the longer file, then to the earlier one in the list.
 * null when no file qualifies.
 */
export function pickRepresentative(rows: ConvertRow[]): ConvertRow | null {
  const candidates = rows.flatMap((r) => {
    const bitrate = bitrateOf(r)
    return willReencode(r) && bitrate !== null && r.info!.durationSec! >= MIN_SAMPLE_FILE_SEC ? [{ r, bitrate }] : []
  })
  if (candidates.length === 0) return null
  const mid = median(candidates.map((c) => c.bitrate).sort((a, b) => a - b))
  let best = candidates[0]!
  for (const c of candidates.slice(1)) {
    const d = Math.abs(c.bitrate - mid), bd = Math.abs(best.bitrate - mid)
    if (d < bd || (d === bd && c.r.info!.durationSec! > best.r.info!.durationSec!)) best = c
  }
  return best.r
}

/** What the test says about size: sample estimate / original size. null when the original size is unknown or the numbers make no sense. */
export function sampleRatio(stats: { estimatedBytes: number; originalBytes: number }): number | null {
  if (!knownPositive(stats.originalBytes) || !Number.isFinite(stats.estimatedBytes) || stats.estimatedBytes < 0) return null
  return stats.estimatedBytes / stats.originalBytes
}

export interface BatchEstimateInput {
  rows: ConvertRow[]
  /** Result of the test (see sampleRatio). Only used in Quality (CRF) mode. */
  ratio: number | null
  mode: RateMode
  /** Bitrate mode: the chosen video and audio bitrates (kbit/s). */
  videoKbps?: number
  audioKbps?: number
  /** Quality mode: the file the ratio came from. */
  basedOn?: string | null
}
export interface BatchEstimate {
  beforeBytes: number
  afterBytes: number
  /** before - after. Negative when the result would be bigger. */
  savedBytes: number
  /** saved / before x 100. Negative when bigger. */
  percent: number
  /** The file the test was run on (Quality mode), else null. */
  basedOn: string | null
  mode: RateMode
  /** Files re-encoded whose size was estimated. */
  filesCovered: number
  /** Files whose video is only copied: counted unchanged. */
  filesCopied: number
  /** Files that are skipped or cannot be converted: counted unchanged. */
  filesSkipped: number
  /** Files that could not be counted properly (size or length unknown, or still being read). Counted unchanged when their size is known. */
  filesUnknown: number
  /** Quality mode only: the batch is very mixed (several video codecs, or bitrates more than 3x apart), so the ratio from one file fits badly. */
  rough: boolean
}

/**
 * Before and after for the whole batch. null when the answer is not known yet: Quality mode with files to re-encode but no test result.
 * `beforeBytes` is the size of every file whose size is known, so it is what the folder weighs now; the same files make up `afterBytes`.
 */
export function estimateBatch(i: BatchEstimateInput): BatchEstimate | null {
  const reencoded = i.rows.filter(willReencode)
  if (i.mode === 'crf' && reencoded.length > 0 && i.ratio === null) return null

  let before = 0, after = 0, covered = 0, copied = 0, skipped = 0, unknown = 0
  for (const r of i.rows) {
    const size = r.info?.sizeBytes
    const have = knownPositive(size) ? size : null
    if (r.info === undefined || r.info === null) { unknown++; continue } // still being read, or unreadable: nothing is known about it
    if (have !== null) before += have
    if (!willReencode(r)) {
      if (r.skip || r.blocked) skipped++
      else copied++
      if (have !== null) after += have
      continue
    }
    const est = reencodedSize(r, i)
    if (est === null || have === null) { unknown++; if (have !== null) after += have; continue }
    covered++
    after += est
  }

  const saved = before - after
  return {
    beforeBytes: before, afterBytes: after, savedBytes: saved, percent: before > 0 ? (saved / before) * 100 : 0,
    basedOn: i.mode === 'crf' ? (i.basedOn ?? null) : null, mode: i.mode,
    filesCovered: covered, filesCopied: copied, filesSkipped: skipped, filesUnknown: unknown,
    rough: i.mode === 'crf' && isVeryMixed(reencoded)
  }
}

/** One re-encoded file's expected size, or null when it cannot be worked out. */
function reencodedSize(r: ConvertRow, i: BatchEstimateInput): number | null {
  const size = r.info?.sizeBytes
  if (i.mode === 'crf') return i.ratio !== null && knownPositive(size) ? Math.round(size * i.ratio) : null
  if (i.mode === 'size') {
    // The same sum the job uses (including the bitrate floor, which is why a result can land above the target).
    return r.size?.kind === 'ok' || r.size?.kind === 'too-small' ? r.size.estimatedBytes : null
  }
  const duration = r.info?.durationSec
  return knownPositive(duration) && knownPositive(i.videoKbps) && knownPositive(i.audioKbps) ? estimateBytes(duration, i.videoKbps, i.audioKbps) : null
}

/** More than one source video codec among these files, or bitrates more than 3x apart. */
export function isVeryMixed(reencoded: ConvertRow[]): boolean {
  if (new Set(reencoded.map((r) => r.info?.video?.codec ?? '')).size > 1) return true
  const rates = reencoded.map(bitrateOf).filter((b): b is number => b !== null)
  return rates.length > 1 && Math.max(...rates) / Math.min(...rates) > ROUGH_BITRATE_SPREAD
}

// ---------- when a stored result stops being true ----------
/**
 * A key that changes whenever the answer could change: the files (in any order), which ones are skipped, and every option.
 * The page keeps a Quality-mode result under this key; a different key means the result is out of date.
 */
export function estimateKey(i: { files: string[]; skipEdits: Record<string, boolean>; options: ConvertOptions }): string {
  const skipEdits = Object.keys(i.skipEdits).sort().map((k) => [k, i.skipEdits[k]])
  return JSON.stringify({ files: [...i.files].sort(), skipEdits, options: Object.entries(i.options).sort(([a], [b]) => (a < b ? -1 : 1)) })
}

// ---------- words ----------
export const SAMPLE_HINT = 'Encodes a 15 second sample of one file'
export const ROUGH_NOTE = 'Your files differ a lot, so this is a rougher guess.'
export const STALE_NOTE = 'Out of date, settings or files changed'
export const NO_SAMPLE_FILE_MESSAGE = `To estimate by quality, at least one file that will be re-encoded must be ${MIN_SAMPLE_FILE_SEC} seconds or longer.`

export interface EstimateText {
  /** The headline: "About 41.2 GB → 18.0 GB, saving about 23.2 GB (56%)." */
  headline: string
  /** Further plain sentences (what it is based on, what counts as unchanged, how rough it is). */
  notes: string[]
  /** The result is bigger than the original. */
  larger: boolean
}

export function describeEstimate(e: BatchEstimate): EstimateText {
  const range = `${formatBytes(e.beforeBytes)} → ${formatBytes(e.afterBytes)}`
  const pct = Math.round(Math.abs(e.percent))
  const larger = e.savedBytes < 0 && pct >= 1
  const headline = e.filesCovered === 0
    ? 'No file would change size with these settings.'
    : larger ? `About ${range}. Likely to be about ${pct}% larger.`
    : pct < 1 ? `About ${range}. Likely to stay about the same size.`
    : `About ${range}, saving about ${formatBytes(e.savedBytes)} (${pct}%).`
  const notes: string[] = []
  if (e.filesCovered > 0) {
    notes.push(e.mode === 'crf' ? (e.basedOn ? `Based on a test of ${fileName(e.basedOn)}.` : 'Based on a test of one file.')
      : e.mode === 'bitrate' ? 'Worked out from the video and audio bitrates you chose.' : 'Worked out from the target file size you chose.')
  }
  if (e.filesCopied + e.filesSkipped > 0) notes.push('Files that are only copied or skipped count as unchanged.')
  if (e.filesUnknown > 0) notes.push(e.filesUnknown === 1 ? '1 file could not be counted because its size or length is not known.' : `${e.filesUnknown} files could not be counted because their size or length is not known.`)
  if (e.rough) notes.push(ROUGH_NOTE)
  return { headline, notes, larger }
}
