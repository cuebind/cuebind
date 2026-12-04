import { describe, expect, it } from 'vitest'
import { formatBytes, formatDuration } from './format'
import { dirOfPath, notificationText, summarizeBatch, type BatchSummary } from './summary'

const job = (o: Partial<Parameters<typeof summarizeBatch>[0][number]> = {}) =>
  ({ status: 'done' as const, outputPath: 'C:\\Out\\a.mkv', showSavings: false, inputSize: null, outputSize: null, ...o })

describe('summarizeBatch', () => {
  it('counts statuses and lists each output folder once', () => {
    const s = summarizeBatch([
      job(), job({ outputPath: 'C:\\Out\\b.mkv' }), job({ outputPath: 'D:\\Other\\c.mkv' }),
      job({ status: 'failed' }), job({ status: 'cancelled', outputPath: 'E:\\Nope\\d.mkv' })
    ])
    expect([s.done, s.failed, s.cancelled]).toEqual([3, 1, 1])
    expect(s.outputDirs).toEqual(['C:\\Out', 'D:\\Other']) // failed/cancelled folders are not listed
  })
  it('adds up savings from compress jobs only, never negative', () => {
    const saved = summarizeBatch([
      job({ showSavings: true, inputSize: 1000, outputSize: 400 }),
      job({ showSavings: true, inputSize: 500, outputSize: 300 }),
      job({ showSavings: false, inputSize: 9999, outputSize: 1 }) // subtitle merge: ignored
    ])
    expect(saved.savedBytes).toBe(800)
    expect(summarizeBatch([job({ showSavings: true, inputSize: 100, outputSize: 300 })]).savedBytes).toBe(0)
  })
})

describe('originals moved to the Recycle Bin', () => {
  it('counts only finished jobs whose original was moved', () => {
    const s = summarizeBatch([job({ originalStatus: 'trashed' }), job({ originalStatus: 'kept' }), job({ originalStatus: 'failed' }), job(), job({ status: 'failed', originalStatus: 'kept' })])
    expect(s.originalsMoved).toBe(1)
  })
  it('is mentioned in the notification', () => {
    const base: BatchSummary = { done: 2, failed: 0, cancelled: 0, outputDirs: [], savedBytes: 0, originalsMoved: 2 }
    expect(notificationText(base)?.body).toBe('2 files finished. 2 originals moved to the Recycle Bin.')
    expect(notificationText({ ...base, originalsMoved: 1 })?.body).toBe('2 files finished. 1 original moved to the Recycle Bin.')
    expect(notificationText({ ...base, originalsMoved: 0 })?.body).toBe('2 files finished.')
  })
})

describe('notificationText', () => {
  const base: BatchSummary = { done: 0, failed: 0, cancelled: 0, outputDirs: [], savedBytes: 0, originalsMoved: 0 }
  it('announces success, with savings when there are any', () => {
    expect(notificationText({ ...base, done: 1 })).toEqual({ title: 'Cuebind: all done', body: '1 file finished.' })
    expect(notificationText({ ...base, done: 3, savedBytes: 1536 })?.body).toBe('3 files finished. Saved 1.5 KB.')
  })
  it('mentions failures', () => {
    expect(notificationText({ ...base, done: 2, failed: 1 })?.title).toMatch(/problems/)
    expect(notificationText({ ...base, failed: 2 })?.body).toMatch(/2 jobs failed/)
    expect(notificationText({ ...base, failed: 1 })?.body).toMatch(/1 job failed/)
  })
  it('stays quiet when everything was cancelled or nothing ran', () => {
    expect(notificationText({ ...base, cancelled: 4 })).toBeNull()
    expect(notificationText(base)).toBeNull()
  })
})

describe('helpers', () => {
  it('finds the folder of Windows and POSIX paths', () => {
    expect(dirOfPath('C:\\My Videos\\a.mkv')).toBe('C:\\My Videos')
    expect(dirOfPath('/home/me/a.mkv')).toBe('/home/me')
  })
  it('formats sizes and durations', () => {
    expect(formatBytes(null)).toBe('–')
    expect(formatBytes(512)).toBe('512 B')
    expect(formatBytes(1024 * 1024 * 1.5)).toBe('1.5 MB')
    expect(formatDuration(65)).toBe('1:05')
    expect(formatDuration(3725)).toBe('1:02:05')
  })
})
