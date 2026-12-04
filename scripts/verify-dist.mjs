// Checks the output of `npm run dist` (runs automatically afterwards as "postdist").
// It cannot install the app, but it catches the usual packaging mistakes: missing ffmpeg, missing licenses, stray files.
// RELEASE_DIR overrides the folder to check (default: ./release).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkBinaries } from './check-ffmpeg.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const release = process.env.RELEASE_DIR || join(root, 'release')
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const MB = 1024 * 1024
const problems = [], warnings = []
const need = (p, what) => { if (!existsSync(p)) { problems.push(`missing ${what}: ${p}`); return false } return true }

// 1. The installer itself
const installer = join(release, `Cuebind-Setup-${version}.exe`)
if (need(installer, 'installer')) {
  const mb = statSync(installer).size / MB
  if (mb < 30) problems.push(`installer is only ${mb.toFixed(1)} MB: ffmpeg is probably not inside it`)
  if (mb > 500) warnings.push(`installer is ${mb.toFixed(0)} MB, which is larger than expected`)
  console.log(`[verify-dist] ${installer} (${mb.toFixed(1)} MB)`)
}

// 2. The unpacked app folder electron-builder assembled the installer from
const unpacked = join(release, 'win-unpacked')
if (need(unpacked, 'unpacked app folder')) {
  need(join(unpacked, 'Cuebind.exe'), 'app executable')
  const res = join(unpacked, 'resources')
  const asar = join(res, 'app.asar')
  if (need(asar, 'app code archive')) {
    const mb = statSync(asar).size / MB
    // React is bundled by Vite; a big asar usually means node_modules leaked into the package.
    if (mb > 20) warnings.push(`app.asar is ${mb.toFixed(1)} MB: check that node_modules is not being packaged`)
  }
  for (const f of ['ffmpeg.exe', 'ffprobe.exe', 'FFMPEG_LICENSE.txt']) need(join(res, 'bin', f), `bundled ${f}`)
  need(join(res, 'bin', 'FFMPEG_VERSION.txt'), 'FFmpeg build record')
  need(join(res, 'LICENSE'), 'GPL license text')
  need(join(res, 'THIRD_PARTY_NOTICES.txt'), 'third-party notices')
  if (existsSync(join(res, 'bin')) && readdirSync(join(res, 'bin')).includes('.gitkeep')) warnings.push('resources/bin/.gitkeep was packaged (harmless, but untidy)')

  // 3. The packaged copy of ffmpeg must still run and have every encoder (only possible on Windows).
  if (process.platform === 'win32' && existsSync(join(res, 'bin', 'ffmpeg.exe'))) {
    const r = checkBinaries(join(res, 'bin', 'ffmpeg.exe'), join(res, 'bin', 'ffprobe.exe'))
    if (r.ok) console.log(`[verify-dist] packaged FFmpeg OK: ${r.version}`)
    else problems.push(...r.problems.map((p) => `packaged ffmpeg: ${p}`))
  } else if (process.platform !== 'win32') warnings.push('not on Windows: skipped running the packaged ffmpeg.exe')
}

warnings.forEach((w) => console.warn(`[verify-dist] warning: ${w}`))
if (problems.length) {
  console.error('[verify-dist] PROBLEMS:\n - ' + problems.join('\n - '))
  process.exit(1)
}
console.log('[verify-dist] Package looks complete. Next: install it on a clean machine (see docs/INSTALLER_TEST.md).')
