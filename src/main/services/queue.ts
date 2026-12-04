import { randomUUID } from 'node:crypto'
import { mkdir, rm, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { Job, JobSpec, MediaInfo } from '@shared/types'
import { KEPT, TRASHED, TRASH_FAILED, gateAfterCheck, gateBeforeCheck, type OriginalsFacts, type OutputCheck } from '@shared/originals'
import { summarizeBatch, type BatchSummary } from '@shared/summary'
import { buildFullArgs, formatCommand, friendlyError } from './command'
import { probeFile } from './ffprobe'
import { runFfmpeg, type RunHandle } from './runner'
import { removeOwned, tempRoot } from './tempFiles'

interface Entry {
  job: Job
  args: string[]
  log: string
  handle: RunHandle | null
  /** True once we verified the output path was free, so deleting it on cancel/failure can never hit a user's file. */
  owned: boolean
  /** Cancel was requested; honoured even if it arrives before ffmpeg has been spawned. */
  cancelRequested: boolean
  /** Temp files to delete when the job ends. */
  cleanupPaths: string[]
  /** Move the input to the Recycle Bin after success, and whether the new file must also be smaller for that. */
  trashOriginals: boolean
  requireSmaller: boolean
}

const same = (a: string, b: string) => resolve(a).toLowerCase() === resolve(b).toLowerCase() // Windows paths are case-insensitive
const exists = (p: string) => stat(p).then(() => true, () => false)
const sizeOf = (p: string) => stat(p).then((s) => s.size, () => null)
const isActive = (e: Entry) => e.job.status === 'queued' || e.job.status === 'running'
const isFinished = (e: Entry) => !isActive(e)

/** One shared queue for every page. Runs jobs one after another (concurrency 1 for the MVP). */
export class JobQueue {
  private entries: Entry[] = []
  private runs = new Set<Promise<void>>()
  /** Jobs already included in an onIdle summary, so each finished job is announced once. */
  private reported = new Set<string>()
  private closing = false
  /** Temp-file deletions in progress, so shutdown() can wait for them. */
  private cleanups = new Set<Promise<void>>()

  constructor(
    private opts: {
      ffmpegPath: () => string
      concurrency: () => number
      onChange: (jobs: Job[]) => void
      /** Fires when the queue has drained, with what finished since the last time it drained. */
      onIdle?: (summary: BatchSummary) => void
      /** Folder temp files may be deleted from (anything outside it is never touched). Default: <OS temp>/Cuebind. */
      tempRoot?: string
      /** Moves a file to the Recycle Bin (Electron's shell.trashItem). Injected so this module never imports Electron and tests can fake it.
       *  Without it nothing is ever moved. It must never delete permanently. */
      trashItem?: (path: string) => Promise<void>
      /** Path of the probe program, used to look at a finished file before its original is moved. */
      ffprobePath?: () => string
      /** Replaces the probe in tests. */
      probe?: (path: string) => Promise<MediaInfo>
      /** Wait before the single retry when the Recycle Bin move fails (antivirus often holds a file for a moment). Default 1500 ms. */
      trashRetryMs?: number
    }
  ) {}

  list(): Job[] { return this.entries.map((e) => e.job) }
  getLog(id: string): string { return this.entries.find((e) => e.job.id === id)?.log ?? '' }
  hasActive(): boolean { return this.entries.some(isActive) }

  add(spec: JobSpec): Job {
    const args = buildFullArgs(spec.args)
    const job: Job = {
      id: randomUUID(), title: spec.title, inputPaths: spec.inputPaths, outputPath: spec.outputPath,
      durationSec: spec.durationSec, showSavings: spec.showSavings ?? false, status: 'queued',
      progress: { percent: 0, speed: null, etaSec: null, outTimeSec: 0 },
      command: formatCommand('ffmpeg', args), error: null, inputSize: null, outputSize: null,
      ...(spec.targetBytes !== undefined ? { targetBytes: spec.targetBytes } : {}),
      originalStatus: null, originalNote: null,
      createdAt: Date.now(), startedAt: null, finishedAt: null
    }
    this.entries.push({ job, args, log: '', handle: null, owned: false, cancelRequested: false, cleanupPaths: spec.cleanupPaths ?? [], trashOriginals: spec.trashOriginals === true, requireSmaller: spec.requireSmaller === true })
    this.emit()
    void this.pump()
    return job
  }

  cancel(id: string): void {
    const e = this.entries.find((x) => x.job.id === id)
    if (!e) return
    if (e.job.status === 'queued') {
      this.finish(e, 'cancelled')
      // A queue made only of cancelled jobs is "idle" too; keeps the bookkeeping consistent.
      if (!this.hasActive()) this.reportIdle()
    } else if (e.job.status === 'running') {
      e.cancelRequested = true
      e.handle?.cancel() // run() finalizes after the process exits
    }
  }

  remove(id: string): void {
    const e = this.entries.find((x) => x.job.id === id)
    if (!e || e.job.status === 'running') return
    this.entries = this.entries.filter((x) => x !== e)
    this.emit()
  }

  clearFinished(): void {
    this.entries = this.entries.filter(isActive)
    this.emit()
  }

  /**
   * Called on app quit: cancel everything and wait until ffmpeg has exited and partial files are deleted,
   * so quitting mid-job never leaves a half-written output behind.
   */
  async shutdown(): Promise<void> {
    this.closing = true
    for (const e of this.entries) {
      if (e.job.status === 'queued') { e.job.status = 'cancelled'; e.job.finishedAt = Date.now(); this.cleanup(e) }
      else if (e.job.status === 'running') { e.cancelRequested = true; e.handle?.cancel() }
    }
    await Promise.allSettled([...this.runs])
    await Promise.allSettled([...this.cleanups])
  }

  private emit(): void { this.opts.onChange(this.list()) }

  private pump(): void {
    if (this.closing) return
    while (this.entries.filter((e) => e.job.status === 'running').length < this.opts.concurrency()) {
      const next = this.entries.find((e) => e.job.status === 'queued')
      if (!next) break
      next.job.status = 'running' // claim synchronously so the loop can't double-start it
      const p = this.run(next)
      this.runs.add(p)
      void p.finally(() => this.runs.delete(p))
    }
  }

  private finish(e: Entry, status: Job['status'], error: string | null = null): void {
    e.job.status = status
    e.job.error = error
    e.job.finishedAt = Date.now()
    e.handle = null
    // A job that did not succeed never touches its original; say so on the card when the person asked for originals to be moved.
    if (status !== 'done' && e.trashOriginals) this.keep(e, KEPT.notFinished)
    this.cleanup(e)
    this.emit()
  }

  private keep(e: Entry, note: string): void {
    e.job.originalStatus = 'kept'
    e.job.originalNote = note
  }

  private async lookAt(path: string): Promise<OutputCheck | null> {
    try {
      const info = this.opts.probe ? await this.opts.probe(path) : await probeFile(this.opts.ffprobePath?.() ?? '', path)
      return { hasVideo: info.video !== null, durationSec: info.durationSec }
    } catch { return null }
  }

  /**
   * After a job is 'done': move its original(s) to the Recycle Bin, but only when every safety gate passes (shared/originals.ts).
   * Only the job's own inputPaths are ever used. A failure here never changes the job's status, and there is no permanent-delete fallback.
   */
  private async trashOriginals(e: Entry): Promise<void> {
    const { job } = e
    const trash = this.opts.trashItem
    if (!trash) return this.keep(e, KEPT.notChecked)
    const facts: OriginalsFacts = {
      status: job.status, closing: this.closing, inputPaths: [...job.inputPaths], outputPath: job.outputPath,
      inputSize: job.inputSize, outputSize: job.outputSize, requireSmaller: e.requireSmaller
    }
    const early = gateBeforeCheck(facts)
    if (early) return this.keep(e, early)
    const late = gateAfterCheck(facts, await this.lookAt(job.outputPath), job.durationSec)
    if (late) return this.keep(e, late)
    if (this.closing) return this.keep(e, KEPT.closing) // re-checked: the probe takes a moment

    let failed = false
    for (const p of facts.inputPaths) {
      try { await trash(p) }
      catch {
        await new Promise((r) => setTimeout(r, this.opts.trashRetryMs ?? 1500))
        try { await trash(p) } catch { failed = true }
      }
    }
    if (failed) { job.originalStatus = 'failed'; job.originalNote = TRASH_FAILED }
    else { job.originalStatus = 'trashed'; job.originalNote = TRASHED }
  }

  /** Deletes the job's temp files once (idempotent). Runs after the process has exited, so nothing is still reading them. */
  private cleanup(e: Entry): void {
    if (e.cleanupPaths.length === 0) return
    const paths = e.cleanupPaths
    e.cleanupPaths = []
    const p = removeOwned(paths, this.opts.tempRoot ?? tempRoot()).finally(() => this.cleanups.delete(p))
    this.cleanups.add(p)
  }

  private reportIdle(): void {
    if (this.closing) return
    const fresh = this.entries.filter((e) => isFinished(e) && !this.reported.has(e.job.id))
    if (fresh.length === 0) return
    fresh.forEach((e) => this.reported.add(e.job.id))
    this.opts.onIdle?.(summarizeBatch(fresh.map((e) => e.job)))
  }

  /** Runs one job, then starts the next. Never rejects: an unexpected error just fails this job. */
  private async run(e: Entry): Promise<void> {
    try {
      await this.runJob(e)
    } catch (err) {
      e.log += `\nInternal error: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`
      if (e.owned) await rm(e.job.outputPath, { force: true }).catch(() => {})
      this.finish(e, 'failed', 'Something unexpected went wrong with this job. Open Details for more information.')
    }
    this.pump()
    if (!this.hasActive()) this.reportIdle()
  }

  private async runJob(e: Entry): Promise<void> {
    const { job } = e
    job.startedAt = Date.now()
    this.emit()

    // Pre-flight safety: never touch originals, never overwrite anything.
    if (job.inputPaths.some((p) => same(p, job.outputPath))) {
      return this.finish(e, 'failed', 'The output file would replace an original. Choose a different output folder.')
    }
    if (await exists(job.outputPath)) {
      return this.finish(e, 'failed', 'A file with this name already exists in the output folder, so Cuebind left it alone.')
    }
    job.inputSize = (await Promise.all(job.inputPaths.map(sizeOf))).reduce<number>((a, b) => a + (b ?? 0), 0)

    try { await mkdir(dirname(job.outputPath), { recursive: true }) }
    catch { return this.finish(e, 'failed', 'Cuebind could not create the output folder.') }

    // Cancel clicked while we were doing the checks above: nothing has been written yet, so just stop.
    if (e.cancelRequested) return this.finish(e, 'cancelled')

    // From here the output file is ours (we verified it did not exist), so it is safe to delete on cancel/failure.
    e.owned = true
    e.handle = runFfmpeg({
      ffmpegPath: this.opts.ffmpegPath(), args: e.args, durationSec: job.durationSec,
      onProgress: (p) => { job.progress = p; this.emit() }
    })
    const res = await e.handle.promise
    e.log = res.log

    if (res.cancelled) {
      await rm(job.outputPath, { force: true })
      this.finish(e, 'cancelled')
    } else if (res.spawnError || res.exitCode !== 0) {
      await rm(job.outputPath, { force: true })
      const msg = res.spawnError ? 'Cuebind could not start its processing component. Reinstall Cuebind.' : friendlyError(res.log)
      this.finish(e, 'failed', msg)
    } else {
      job.outputSize = await sizeOf(job.outputPath)
      job.progress = { ...job.progress, percent: 100, etaSec: 0 }
      this.finish(e, 'done')
      if (e.trashOriginals) {
        // The job stays done whatever happens here. The next job only starts after this returns, so the idle summary sees the result.
        try { await this.trashOriginals(e) }
        catch (err) { e.log += `\nOriginal not moved: ${err instanceof Error ? err.message : String(err)}\n`; job.originalStatus = 'failed'; job.originalNote = TRASH_FAILED }
        this.emit()
      }
    }
  }
}
