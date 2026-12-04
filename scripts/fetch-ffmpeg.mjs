// Downloads a GPL FFmpeg build (includes libx265) and extracts ffmpeg.exe + ffprobe.exe
// into resources/bin. Safe to re-run: it skips if both binaries already exist.
// Override the source with FFMPEG_URL=<zip url>. Uses Windows' built-in `tar` (bsdtar) to unzip.
// The download is checked against the publisher's SHA-256 (or FFMPEG_SHA256 if you pin one), and the extracted
// binaries are sanity-checked (GPL build, libx265 and every encoder the app uses) before anything is kept.
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, copyFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { checkBinaries } from './check-ffmpeg.mjs'
import { loadFormats } from './lib/load-formats.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
// Output format table (src/shared/formats.ts): the core formats must work in the downloaded build, the others are only reported.
const formats = await loadFormats().catch(() => null)
const binDir = join(root, 'resources', 'bin')
const URL_DEFAULT = 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip'
const url = process.env.FFMPEG_URL || URL_DEFAULT

if (process.platform !== 'win32') {
  console.warn('[fetch-ffmpeg] Not on Windows: this script fetches Windows binaries. Skipping.')
  process.exit(0)
}
const ffmpegExe = join(binDir, 'ffmpeg.exe'), ffprobeExe = join(binDir, 'ffprobe.exe')
if (existsSync(ffmpegExe) && existsSync(ffprobeExe)) {
  // Already downloaded: still make sure they are usable, so a broken or partial copy is never packaged silently.
  const r = checkBinaries(ffmpegExe, ffprobeExe, formats)
  if (r.ok) { console.log(`[fetch-ffmpeg] Already present and OK (${r.version}), skipping download.`); process.exit(0) }
  console.error('[fetch-ffmpeg] Existing binaries failed the check:\n - ' + r.problems.join('\n - '))
  console.error('Delete resources/bin/*.exe and run again, or replace them with a GPL build that includes libx265.')
  process.exit(1)
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = createHash('sha256')
  createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')))
})

/** Expected hash: FFMPEG_SHA256, else the publisher's "<zip url>.sha256" file. null if neither is available. */
async function expectedHash() {
  if (process.env.FFMPEG_SHA256) return process.env.FFMPEG_SHA256.trim().toLowerCase()
  try {
    const r = await fetch(`${url}.sha256`)
    if (!r.ok) return null
    return ((await r.text()).trim().split(/\s+/)[0] ?? '').toLowerCase() || null
  } catch { return null }
}

// Recursively find a file by name.
function find(dir, name) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry)
    if (statSync(p).isDirectory()) { const r = find(p, name); if (r) return r }
    else if (entry.toLowerCase() === name) return p
  }
  return null
}

const work = join(tmpdir(), `cuebind-ffmpeg-${Date.now()}`)
mkdirSync(work, { recursive: true })
mkdirSync(binDir, { recursive: true })
try {
  const zip = join(work, 'ffmpeg.zip')
  console.log(`[fetch-ffmpeg] Downloading ${url}`)
  const res = await fetch(url)
  if (!res.ok || !res.body) throw new Error(`Download failed: HTTP ${res.status}`)
  await pipeline(Readable.fromWeb(res.body), createWriteStream(zip))

  const want = await expectedHash()
  const got = await sha256(zip)
  if (!want) console.warn('[fetch-ffmpeg] No published SHA-256 found, so the download could not be verified. Set FFMPEG_SHA256 to pin one.')
  else if (want !== got) throw new Error(`SHA-256 mismatch (expected ${want}, got ${got}). The download is corrupt or has been tampered with.`)
  else console.log('[fetch-ffmpeg] SHA-256 verified.')

  console.log('[fetch-ffmpeg] Extracting...')
  execFileSync('tar', ['-xf', zip, '-C', work], { stdio: 'inherit' })

  for (const exe of ['ffmpeg.exe', 'ffprobe.exe']) {
    const src = find(work, exe)
    if (!src) throw new Error(`${exe} not found in archive`)
    copyFileSync(src, join(binDir, exe))
  }
  const lic = find(work, 'license')
  if (lic) copyFileSync(lic, join(binDir, 'FFMPEG_LICENSE.txt'))

  const r = checkBinaries(ffmpegExe, ffprobeExe, formats)
  if (!r.ok) throw new Error('the downloaded build is not usable:\n - ' + r.problems.join('\n - '))
  // Records exactly which build is shipped (for the GPL source offer in THIRD_PARTY_NOTICES.txt).
  writeFileSync(join(binDir, 'FFMPEG_VERSION.txt'), `${r.version}\nSource: ${url}\nSHA-256 of archive: ${got}\n`)
  console.log(`[fetch-ffmpeg] Done -> ${binDir} (${r.version})`)
} catch (err) {
  console.error('[fetch-ffmpeg] FAILED:', err.message)
  // Never leave half-installed binaries behind: the next run would otherwise treat them as present.
  for (const f of [ffmpegExe, ffprobeExe]) rmSync(f, { force: true })
  console.error('Download a GPL build with libx265 manually and place ffmpeg.exe + ffprobe.exe in resources/bin.')
  process.exit(1)
} finally {
  rmSync(work, { recursive: true, force: true })
}
