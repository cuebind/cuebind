// Prepares a subtitle file for a job: converts its text to UTF-8 and applies a timing change when needed.
// The original file is never modified. If nothing needs doing, the ORIGINAL path is returned and nothing is created.
import { readFile, stat, writeFile } from 'node:fs/promises'
import { extname } from 'node:path'
import { detectLanguage } from '@shared/matcher'
import {
  decodeBytes, detectEncoding, encodingLabel, isEncodingId, type DetectedEncoding, type EncodingId
} from '@shared/subtitleEncoding'
import { isNoTiming, previewCues, retimeText, sanitizeTiming, subtitleFormat, type Timing } from '@shared/subtitleTiming'
import type { SubtitleFix, SubtitleInspect, SubtitlePreview } from '@shared/types'
import { tempPath, tempRoot } from './tempFiles'

const MAX_BYTES = 20 * 1024 * 1024 // subtitle files are tiny; anything bigger is not one

export interface PrepareOptions { encoding?: string; offsetMs?: number; speedFactor?: number }
export interface PreparedSubtitle {
  /** Path to give to the job: the original, or a UTF-8 temp copy. */
  path: string
  /** Temp files the job must delete when it ends (empty when the original is used). */
  cleanupPaths: string[]
  detected: DetectedEncoding
  /** Encoding the bytes were read with. */
  usedEncoding: EncodingId
  /** A converted copy was needed because the text was not UTF-8. */
  convertedToUtf8: boolean
  retimed: boolean
  /** Cues removed because they would end at or before 0. */
  dropped: number
}

async function readSubtitle(path: string): Promise<Uint8Array> {
  const s = await stat(path)
  if (s.size > MAX_BYTES) throw new Error('This subtitle file is too large to be a subtitle file.')
  return new Uint8Array(await readFile(path))
}

/** Language from the file name as a hint ("Show.es.srt" -> "spa"); undefined when there is none. */
const languageHint = (path: string): string | undefined => { const l = detectLanguage(path); return l === 'und' ? undefined : l }

/** The encoding the person chose, or the detected one for "auto" / anything unknown. */
export function pickEncoding(choice: string | undefined, detected: DetectedEncoding): EncodingId {
  return choice && choice !== 'auto' && isEncodingId(choice) ? choice : detected.encoding
}

export function timingOf(o: { offsetMs?: number; speedFactor?: number } | undefined): Timing {
  return sanitizeTiming({ offsetMs: o?.offsetMs, speedFactor: o?.speedFactor })
}

export async function prepareSubtitle(path: string, opts: PrepareOptions = {}, root: string = tempRoot()): Promise<PreparedSubtitle> {
  const bytes = await readSubtitle(path)
  const detected = detectEncoding(bytes, languageHint(path))
  const usedEncoding = pickEncoding(opts.encoding, detected)
  const timing = timingOf(opts)
  const format = subtitleFormat(path)
  const needsConversion = usedEncoding !== 'utf-8'
  const needsRetime = !isNoTiming(timing) && format !== null

  // Already UTF-8 and no timing change: use the original file as it is.
  if (!needsConversion && !needsRetime) {
    return { path, cleanupPaths: [], detected, usedEncoding, convertedToUtf8: false, retimed: false, dropped: 0 }
  }
  let text = decodeBytes(bytes, usedEncoding)
  let dropped = 0
  if (needsRetime) { const r = retimeText(text, format, timing); text = r.text; dropped = r.dropped }
  // UTF-8 without a byte order mark; line endings were kept by the retimer and by decoding.
  const out = await tempPath(extname(path).toLowerCase(), root)
  await writeFile(out, Buffer.from(text, 'utf8'))
  return { path: out, cleanupPaths: [out], detected, usedEncoding, convertedToUtf8: needsConversion, retimed: needsRetime, dropped }
}

/** For the "Converted to UTF-8" badge and the encoding dropdown's "Auto: detected X". */
export async function inspectSubtitle(path: string): Promise<SubtitleInspect | null> {
  try {
    const d = detectEncoding(await readSubtitle(path), languageHint(path))
    return { encoding: d.encoding, label: encodingLabel(d.encoding), confidence: d.confidence, needsConversion: d.encoding !== 'utf-8' }
  } catch { return null }
}

/** First cues, as they read today (old) and as the job will use them (new). */
export async function previewSubtitle(path: string, fix: SubtitleFix, limit = 5): Promise<SubtitlePreview | null> {
  try {
    const bytes = await readSubtitle(path)
    const detected = detectEncoding(bytes, languageHint(path))
    const used = pickEncoding(fix.encoding, detected)
    const format = subtitleFormat(path)
    const timing = timingOf(fix)
    // "Old" is what a player reads today: UTF-8 unless the file is UTF-16 (players handle that themselves).
    const oldText = decodeBytes(bytes, detected.encoding.startsWith('utf-16') ? detected.encoding : 'utf-8')
    const newText = decodeBytes(bytes, used)
    if (!format) return { encoding: used, label: encodingLabel(used), cues: [], dropped: 0, timingSupported: false }
    return {
      encoding: used, label: encodingLabel(used), timingSupported: true,
      cues: previewCues(oldText, newText, format, timing, limit),
      dropped: isNoTiming(timing) ? 0 : retimeText(newText, format, timing).dropped
    }
  } catch { return null }
}
