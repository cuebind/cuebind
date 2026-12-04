// "Move originals to the Recycle Bin after each file succeeds": every decision lives here, as pure functions, so the safety gates are
// unit-tested without Electron or ffmpeg. The queue (main/services/queue.ts) only gathers the facts, asks these functions and acts on the
// answer. Every gate defaults to KEEPING the original: when anything is unclear, nothing is moved.
import type { JobStatus } from './types'

/** How much shorter or longer than expected the new file may be (seconds) before it is not trusted. */
export const DURATION_TOLERANCE_SEC = 2

/** Why a file was kept, in plain words. Shown on the job card. */
export const KEPT = {
  notFinished: 'Kept the original because the job did not finish.',
  closing: 'Kept the original because Cuebind was closing.',
  samePath: 'Kept the original because the new file would have the same path.',
  network: 'Kept the original because it is on a network location, which may have no Recycle Bin.',
  noOutput: 'Kept the original because the new file is missing or empty.',
  notChecked: 'Kept the original because the new file could not be checked.',
  noVideo: 'Kept the original because the new file has no video.',
  wrongLength: 'Kept the original because the new file is not the same length as the original.',
  notSmaller: 'Kept the original because the new file is not smaller.'
} as const

export const TRASHED = 'Original moved to the Recycle Bin'
export const TRASH_FAILED = 'The original could not be moved to the Recycle Bin (it may be open in another program), so it was left where it is.'

/** Windows paths are case-insensitive and may use either slash. */
const norm = (p: string) => p.replace(/\//g, '\\').toLowerCase()

/** \\server\share paths (and //server/share). They may have no Recycle Bin, and a permanent delete is never acceptable. */
export const isNetworkPath = (p: string): boolean => p.startsWith('\\\\') || p.startsWith('//')

export interface OriginalsFacts {
  status: JobStatus
  closing: boolean
  inputPaths: string[]
  outputPath: string
  /** Bytes of the original(s) and of the new file, as measured by the queue. */
  inputSize: number | null
  outputSize: number | null
  /** Only for the Smaller file goal: the new file must be smaller than the original. */
  requireSmaller: boolean
}

/** Gates that need no file access: job state, paths, network locations. null = they all pass. */
export function gateBeforeCheck(f: OriginalsFacts): string | null {
  if (f.status !== 'done') return KEPT.notFinished
  if (f.closing) return KEPT.closing
  if (f.inputPaths.length === 0) return KEPT.notChecked
  const out = norm(f.outputPath)
  if (f.inputPaths.some((p) => norm(p) === out)) return KEPT.samePath
  if (f.inputPaths.some(isNetworkPath) || isNetworkPath(f.outputPath)) return KEPT.network
  if (f.outputSize === null || f.outputSize <= 0) return KEPT.noOutput
  return null
}

/** What a quick look at the finished output file found. null = it could not be read at all. */
export interface OutputCheck { hasVideo: boolean; durationSec: number | null }

/** Gates that need the output file looked at, and the size comparison. null = every gate passes and the original may be moved. */
export function gateAfterCheck(f: OriginalsFacts, check: OutputCheck | null, expectedDurationSec: number | null): string | null {
  if (!check) return KEPT.notChecked
  if (!check.hasVideo) return KEPT.noVideo
  // An unknown length on either side cannot be compared, so the original stays.
  if (check.durationSec === null || expectedDurationSec === null) return KEPT.notChecked
  if (Math.abs(check.durationSec - expectedDurationSec) > DURATION_TOLERANCE_SEC) return KEPT.wrongLength
  if (f.requireSmaller && (f.inputSize === null || f.outputSize === null || f.outputSize >= f.inputSize)) return KEPT.notSmaller
  return null
}

/** Text of the one confirmation shown when Start is pressed with the option ticked. */
export function trashConfirmText(count: number): { message: string; detail: string } {
  return {
    message: `Move ${count} original ${count === 1 ? 'file' : 'files'} to the Recycle Bin as each one finishes?`,
    detail: 'Each original is only moved after its new file has been checked, and you can restore it from the Recycle Bin. Originals are kept when a job fails, when the new file is not smaller (with the Smaller file goal), and when they are on a network location.'
  }
}
