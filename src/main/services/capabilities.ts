// Asks the bundled processing component what it can create (encoders and output formats), once, and remembers the answer.
// Used to refuse a format this installation cannot make with a plain message instead of failing halfway through a job.
import { execFile } from 'node:child_process'
import { parseEncoderNames, parseMuxerNames, type BuildCapabilities } from '@shared/formats'

const list = (exe: string, what: 'encoders' | 'muxers'): Promise<string> => new Promise((resolve, reject) => {
  execFile(exe, ['-hide_banner', `-${what}`], { maxBuffer: 16 * 1024 * 1024, windowsHide: true }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
})

/** Reads both lists. Undefined when they cannot be read (then nothing is blocked: the job itself reports any real problem). */
export async function readCapabilities(ffmpegPath: string): Promise<BuildCapabilities | undefined> {
  try {
    const [enc, mux] = await Promise.all([list(ffmpegPath, 'encoders'), list(ffmpegPath, 'muxers')])
    const encoders = parseEncoderNames(enc), muxers = parseMuxerNames(mux)
    return encoders.size > 0 && muxers.size > 0 ? { encoders, muxers } : undefined
  } catch { return undefined }
}

/** Cached per ffmpeg path, so the lists are read once per run of the app. */
export function createCapabilities(ffmpegPath: () => string): () => Promise<BuildCapabilities | undefined> {
  let cache: { path: string; value: Promise<BuildCapabilities | undefined> } | null = null
  return () => {
    const path = ffmpegPath()
    if (!cache || cache.path !== path) cache = { path, value: readCapabilities(path) }
    return cache.value
  }
}
