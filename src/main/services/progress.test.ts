import { describe, expect, it } from 'vitest'
import { ProgressParser, parseClock } from './progress'

const block = (us: number, speed: string, end = false) =>
  `frame=10\nfps=25\nout_time_us=${us}\nout_time_ms=${us}\nout_time=00:00:00.000000\nspeed=${speed}\nprogress=${end ? 'end' : 'continue'}\n`

describe('ProgressParser', () => {
  it('computes percent, speed and ETA from out_time_us', () => {
    const [p] = new ProgressParser(100).push(block(25_000_000, ' 2.5x'))
    expect(p!.percent).toBeCloseTo(25)
    expect(p!.speed).toBeCloseTo(2.5)
    expect(p!.etaSec).toBeCloseTo(30) // 75s left at 2.5x
  })
  it('handles chunks split mid-line', () => {
    const parser = new ProgressParser(10)
    const text = block(5_000_000, '1.0x')
    expect(parser.push(text.slice(0, 20))).toHaveLength(0)
    const out = parser.push(text.slice(20))
    expect(out).toHaveLength(1)
    expect(out[0]!.percent).toBeCloseTo(50)
  })
  it('returns several snapshots from one chunk and forces 100% on end', () => {
    const out = new ProgressParser(10).push(block(4_000_000, '1x') + block(9_900_000, '1x', true))
    expect(out).toHaveLength(2)
    expect(out[1]!.percent).toBe(100)
    expect(out[1]!.etaSec).toBe(0)
  })
  it('treats N/A speed as unknown and unknown duration as null percent', () => {
    const [p] = new ProgressParser(null).push(block(1_000_000, 'N/A'))
    expect(p!.speed).toBeNull()
    expect(p!.percent).toBeNull()
    expect(p!.etaSec).toBeNull()
  })
  it('falls back to out_time clock string and never exceeds 100%', () => {
    const [p] = new ProgressParser(10).push('out_time=00:00:20.000000\nspeed=1x\nprogress=continue\n')
    expect(p!.outTimeSec).toBe(20)
    expect(p!.percent).toBe(100)
  })
  it('parses clock strings', () => {
    expect(parseClock('01:02:03.5')).toBeCloseTo(3723.5)
    expect(parseClock('N/A')).toBeNull()
  })
})
