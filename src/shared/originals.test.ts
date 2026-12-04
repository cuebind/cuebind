import { describe, expect, it } from 'vitest'
import { DURATION_TOLERANCE_SEC, KEPT, gateAfterCheck, gateBeforeCheck, isNetworkPath, trashConfirmText, type OriginalsFacts } from './originals'

const facts = (o: Partial<OriginalsFacts> = {}): OriginalsFacts => ({
  status: 'done', closing: false, inputPaths: ['C:\\Videos\\a.mkv'], outputPath: 'C:\\Out\\a_h265.mkv',
  inputSize: 1000, outputSize: 400, requireSmaller: true, ...o
})
const ok = { hasVideo: true, durationSec: 60 }

describe('gateBeforeCheck', () => {
  it('passes a finished job with its own output', () => { expect(gateBeforeCheck(facts())).toBeNull() })
  it('keeps the original unless the job is exactly done', () => {
    for (const status of ['queued', 'running', 'failed', 'cancelled'] as const) expect(gateBeforeCheck(facts({ status })), status).toBe(KEPT.notFinished)
  })
  it('keeps the original while the queue is closing', () => { expect(gateBeforeCheck(facts({ closing: true }))).toBe(KEPT.closing) })
  it('keeps the original when the output path is the input path, ignoring case and slash direction', () => {
    expect(gateBeforeCheck(facts({ outputPath: 'C:\\Videos\\a.mkv' }))).toBe(KEPT.samePath)
    expect(gateBeforeCheck(facts({ outputPath: 'c:/videos/A.MKV' }))).toBe(KEPT.samePath)
  })
  it('keeps originals on network locations (and never when only the output is there either)', () => {
    expect(gateBeforeCheck(facts({ inputPaths: ['\\\\nas\\media\\a.mkv'] }))).toBe(KEPT.network)
    expect(gateBeforeCheck(facts({ inputPaths: ['//nas/media/a.mkv'] }))).toBe(KEPT.network)
    expect(gateBeforeCheck(facts({ outputPath: '\\\\nas\\out\\a.mkv' }))).toBe(KEPT.network)
    expect(isNetworkPath('D:\\local\\a.mkv')).toBe(false)
  })
  it('keeps the original when the output is missing or empty', () => {
    expect(gateBeforeCheck(facts({ outputSize: null }))).toBe(KEPT.noOutput)
    expect(gateBeforeCheck(facts({ outputSize: 0 }))).toBe(KEPT.noOutput)
  })
  it('keeps the original when there is nothing to move', () => { expect(gateBeforeCheck(facts({ inputPaths: [] }))).toBe(KEPT.notChecked) })
})

describe('gateAfterCheck', () => {
  it('passes a new file with video and the expected length', () => { expect(gateAfterCheck(facts(), ok, 60)).toBeNull() })
  it('allows a length difference up to the tolerance, not beyond', () => {
    expect(gateAfterCheck(facts(), { ...ok, durationSec: 60 + DURATION_TOLERANCE_SEC }, 60)).toBeNull()
    expect(gateAfterCheck(facts(), { ...ok, durationSec: 60 - DURATION_TOLERANCE_SEC }, 60)).toBeNull()
    expect(gateAfterCheck(facts(), { ...ok, durationSec: 62.1 }, 60)).toBe(KEPT.wrongLength)
    expect(gateAfterCheck(facts(), { ...ok, durationSec: 30 }, 60)).toBe(KEPT.wrongLength)
  })
  it('keeps the original when the new file cannot be read, has no video or its length is unknown', () => {
    expect(gateAfterCheck(facts(), null, 60)).toBe(KEPT.notChecked)
    expect(gateAfterCheck(facts(), { hasVideo: false, durationSec: 60 }, 60)).toBe(KEPT.noVideo)
    expect(gateAfterCheck(facts(), { hasVideo: true, durationSec: null }, 60)).toBe(KEPT.notChecked)
    expect(gateAfterCheck(facts(), ok, null)).toBe(KEPT.notChecked)
  })
  it('Smaller file: the new file must be smaller, equal or bigger keeps the original', () => {
    expect(gateAfterCheck(facts({ outputSize: 1000 }), ok, 60)).toBe(KEPT.notSmaller)
    expect(gateAfterCheck(facts({ outputSize: 1500 }), ok, 60)).toBe(KEPT.notSmaller)
    expect(gateAfterCheck(facts({ inputSize: null }), ok, 60)).toBe(KEPT.notSmaller)
    expect(KEPT.notSmaller).toBe('Kept the original because the new file is not smaller.')
  })
  it('Same quality: size does not matter', () => { expect(gateAfterCheck(facts({ requireSmaller: false, outputSize: 5000 }), ok, 60)).toBeNull() })
})

describe('trashConfirmText', () => {
  it('names the number of files', () => {
    expect(trashConfirmText(3).message).toBe('Move 3 original files to the Recycle Bin as each one finishes?')
    expect(trashConfirmText(1).message).toBe('Move 1 original file to the Recycle Bin as each one finishes?')
  })
  it('uses plain words', () => { expect(trashConfirmText(2).detail).not.toMatch(/ffmpeg|encoder|codec/i) })
})
