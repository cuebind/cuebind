// Prints which output formats the current FFmpeg build can really create, and which input types it can read.
// CLI:  node scripts/list-formats.mjs        (uses resources/bin/*.exe, or FFMPEG_PATH / FFPROBE_PATH)
//       node scripts/list-formats.mjs --json
import { pathToFileURL } from 'node:url'
import { defaultPaths, listNames } from './check-ffmpeg.mjs'
import { loadFormats } from './lib/load-formats.mjs'

/** Accepted input extensions and whether this build has the reader for each. */
export async function inputReport(ffmpeg) {
  const { input } = await loadFormats()
  const readers = listNames(ffmpeg, 'demuxers')
  return input.VIDEO_EXT.map((ext) => ({ ext, reader: input.INPUT_DEMUXER[ext], ok: readers.has(input.INPUT_DEMUXER[ext]) }))
}

export async function formatReport(ffmpeg) {
  const f = await loadFormats()
  const caps = { encoders: listNames(ffmpeg, 'encoders'), muxers: listNames(ffmpeg, 'muxers') }
  return f.FORMAT_IDS.map((id) => {
    const a = f.formatAvailability(id, caps)
    return { id, label: f.FORMATS[id].label, ok: a.ok, missing: a.missing, need: f.requiredFor(id) }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { ffmpeg } = defaultPaths()
  try {
    const rows = await formatReport(ffmpeg)
    const inputs = await inputReport(ffmpeg)
    if (process.argv.includes('--json')) console.log(JSON.stringify({ output: rows, input: inputs }, null, 2))
    else {
      console.log(`Output formats supported by ${ffmpeg}:\n`)
      for (const r of rows) console.log(`  ${r.ok ? 'yes' : 'NO '}  ${r.label.padEnd(5)} ${r.ok ? '' : `(missing: ${r.missing.join(', ')})`}`)
      const n = rows.filter((r) => r.ok).length
      console.log(`\n${n} of ${rows.length} formats available.`)
      console.log('\nInput types this build can read:\n')
      for (const r of inputs) console.log(`  ${r.ok ? 'yes' : 'NO '}  .${r.ext}${r.ok ? '' : `  (missing reader: ${r.reader})`}`)
      console.log(`\n${inputs.filter((r) => r.ok).length} of ${inputs.length} input types readable.`)
    }
  } catch (e) { console.error(`[list-formats] ${e.message.split('\n')[0]}`); process.exit(1) }
}
