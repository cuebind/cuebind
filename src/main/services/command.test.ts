import { describe, expect, it } from 'vitest'
import { buildFullArgs, formatCommand, friendlyError } from './command'

describe('command helpers', () => {
  it('always adds the safety/progress flags first', () => {
    const a = buildFullArgs(['-i', 'in.mkv', 'out.mkv'])
    expect(a.slice(0, 6)).toEqual(['-hide_banner', '-nostdin', '-n', '-progress', 'pipe:1', '-nostats'])
    expect(a.slice(6)).toEqual(['-i', 'in.mkv', 'out.mkv'])
  })
  it('quotes paths with spaces and quotes for display', () => {
    expect(formatCommand('ffmpeg', ['-i', 'C:\\My Videos\\a "b".mkv'])).toBe('ffmpeg -i "C:\\My Videos\\a \\"b\\".mkv"')
    expect(formatCommand('ffmpeg', ['-c', 'copy'])).toBe('ffmpeg -c copy')
  })
  it('maps common ffmpeg errors to friendly text', () => {
    expect(friendlyError('av_interleaved_write_frame(): No space left on device')).toMatch(/drive is full/)
    expect(friendlyError('x: Invalid data found when processing input')).toMatch(/damaged/)
    expect(friendlyError('something odd')).toMatch(/could not be completed/)
    expect(friendlyError('something odd', 'Custom.')).toBe('Custom.')
    // A progress line ("fps=") next to an unrelated failure must not be read as a frame-rate problem.
    expect(friendlyError('frame=  10 fps=0.0 q=-1.0 size=0kB\n[matroska] Can\'t write packet with unknown timestamp\nInvalid argument')).toMatch(/timing information/)
    expect(friendlyError('frame=  10 fps=0.0 q=-1.0 size=0kB\nInvalid argument')).not.toMatch(/frame rates/)
    expect(friendlyError('[mpeg @ 0x1] Specified frame rate is not supported')).toMatch(/frame rates/)
    expect(friendlyError('This subtitle file is too large to be a subtitle file.')).toMatch(/too large/)
    // Typical failures when probing a damaged or unusual input: always a plain sentence, never tool output.
    for (const raw of ['C:\\v\\a.flv: Invalid data found when processing input', 'a.vob: Invalid data found when processing input', 'a.mxf: Error opening input: Invalid data found', 'could not find codec parameters for stream 0', 'a.wmv: moov atom not found'])
      expect(friendlyError(raw)).not.toMatch(/ffmpeg|ffprobe|invalid data|stream 0|atom/i)
  })
  it('recognises more failure causes', () => {
    expect(friendlyError('out.mkv: Permission denied')).toMatch(/write to that folder/)
    expect(friendlyError('Error opening input file x.mp4.')).toMatch(/could not be opened/)
    expect(friendlyError('[mov,mp4] moov atom not found')).toMatch(/incomplete/)
    expect(friendlyError('x: File name too long')).toMatch(/too long/)
    expect(friendlyError('Could not write header for output file #0')).toMatch(/MKV/)
    expect(friendlyError('read: Input/output error')).toMatch(/disconnected/)
  })
  it('checks the specific cause before the generic one', () => {
    // A missing file prints both lines; "could not be found" is the useful one, not the generic "could not be opened".
    expect(friendlyError('Error opening input file a.mkv.\nError opening input files: No such file or directory')).toMatch(/could not be found/)
    expect(friendlyError('a.mkv: Invalid data found when processing input\nError opening input file a.mkv')).toMatch(/damaged/)
  })

  it('explains subtitle and track problems from the newer tools in plain language', () => {
    expect(friendlyError("[AVFilterGraph @ 0x1] Error initializing filter 'subtitles' with args 'C\\x.srt'")).toMatch(/subtitle file could not be used.*Fix/)
    expect(friendlyError("Error reinitializing filters! subtitles")).toMatch(/subtitle file could not be used/)
    expect(friendlyError("Stream map '0:5' matches no streams.")).toMatch(/track that was expected/)
    expect(friendlyError('Output file does not contain any stream')).toMatch(/track that was expected/)
  })
  it('explains the limits of the other output formats in plain language', () => {
    expect(friendlyError('[mpeg1video @ 0x1] MPEG-1/2 does not support 10/1 fps')).toMatch(/certain frame rates.*another format/)
    expect(friendlyError('[libx264 @ 0x1] width not divisible by 2 (161x91)')).toMatch(/picture size.*not supported/)
    expect(friendlyError('The specified picture size of 161x91 is not valid for the H.263 codec.')).toMatch(/picture size/)
    expect(friendlyError('Specified channel layout 5.1 is not supported')).toMatch(/more channels.*MKV or MP4/)
    expect(friendlyError('Sample rate 96000 is not supported')).toMatch(/sample rate.*not supported/)
    expect(friendlyError('Could not find tag for codec hevc in stream #0, codec not currently supported in container')).toMatch(/cannot be stored.*MKV/)
    expect(friendlyError('Tag hvc1 incompatible with output codec id 173')).toMatch(/cannot be stored/)
    expect(friendlyError('Too many packets buffered for output stream 0:2.')).toMatch(/out of step/)
  })
  it('explains files that cannot be read, without blaming the person', () => {
    expect(friendlyError('Could not read this file')).toMatch(/could not read this file.*damaged or not a video/)
    expect(friendlyError('Could not find codec parameters for stream 0 (Video: none)')).toMatch(/work out what is inside/)
    expect(friendlyError('Decoder (codec vc1) not found for input stream #0:0')).toMatch(/cannot read the video or audio/)
    expect(friendlyError("Unknown decoder 'xyz'")).toMatch(/cannot read the video or audio/)
  })
  it('recognises protected files first, since they otherwise look like damaged ones, and does not bypass anything', () => {
    expect(friendlyError('a.vob: Invalid data found when processing input (encrypted)')).toMatch(/copy-protected or encrypted/)
    expect(friendlyError('DRM protected stream')).toMatch(/copy-protected/)
  })
  it('keeps the older causes working when the new rules are present', () => {
    expect(friendlyError('Unknown encoder libx265')).toMatch(/component is missing/) // writing, not reading
    expect(friendlyError('Invalid data found when processing input')).toMatch(/damaged/)
  })
  it('never names the processing engine in any message', () => {
    const samples = ['No space left', 'Permission denied', 'moov atom not found', 'Invalid data found', 'No such file or directory', 'Error opening input', 'Unknown encoder x',
      'Could not write header', 'Input/output error', "Error initializing filter 'subtitles'", "matches no streams", 'whatever',
      'MPEG-1/2 does not support 10/1 fps', 'width not divisible by 2', 'channel layout not supported', 'Sample rate 1 is not supported', 'Tag x incompatible with output codec id', 'Too many packets buffered',
      'Could not read this file', 'Could not find codec parameters', 'Decoder (codec vc1) not found', 'encrypted']
    for (const s of samples) expect(friendlyError(s)).not.toMatch(/ffmpeg|ffprobe|x265|x264|libx|libass|remux|stream copy/i)
  })
})
