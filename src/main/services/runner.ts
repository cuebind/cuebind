import { spawn, execFile } from 'node:child_process'
import type { JobProgress } from '@shared/types'
import { ProgressParser } from './progress'

export interface RunResult { exitCode: number | null; cancelled: boolean; log: string; spawnError: string | null }
export interface RunHandle { promise: Promise<RunResult>; cancel: () => void }

const MAX_LOG = 200_000 // keep the tail of stderr only

/** Spawns ffmpeg with an args array (no shell). Resolves once the process has fully exited. */
export function runFfmpeg(opts: {
  ffmpegPath: string
  args: string[]
  durationSec: number | null
  onProgress: (p: JobProgress) => void
}): RunHandle {
  let cancelled = false
  let log = ''
  const parser = new ProgressParser(opts.durationSec)
  const child = spawn(opts.ffmpegPath, opts.args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })

  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (d: string) => parser.push(d).forEach(opts.onProgress))
  child.stderr.setEncoding('utf8')
  child.stderr.on('data', (d: string) => { log = (log + d).slice(-MAX_LOG) })

  const promise = new Promise<RunResult>((resolve) => {
    child.on('error', (e) => resolve({ exitCode: null, cancelled, log, spawnError: e.message }))
    child.on('close', (code) => resolve({ exitCode: code, cancelled, log, spawnError: null }))
  })

  const cancel = () => {
    if (cancelled || child.exitCode !== null || child.pid === undefined) return
    cancelled = true
    if (process.platform === 'win32') {
      // /T kills the whole process tree, /F forces it. Args array, so no shell involved.
      execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
    } else {
      child.kill('SIGKILL')
    }
  }
  return { promise, cancel }
}
