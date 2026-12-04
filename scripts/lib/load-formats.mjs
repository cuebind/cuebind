// Loads src/shared/formats.ts (output formats) and src/shared/inputFormats.ts (accepted input types) from plain Node scripts so
// the build checks read the SAME tables as the app. Neither file has imports, so they only need their types stripped: esbuild
// (installed with Vite) does that; on Node >= 22.18 the files can also be imported directly.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

const shared = (name) => join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'src', 'shared', name)

async function loadTs(file) {
  try {
    const { transformSync } = createRequire(import.meta.url)('esbuild')
    const js = transformSync(readFileSync(file, 'utf8'), { loader: 'ts', format: 'esm', target: 'es2022' }).code
    return await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'))
  } catch (e) {
    try { return await import(pathToFileURL(file).href) }
    catch { throw new Error(`Could not load ${file} (run npm install first, or use Node 22.18 or newer): ${e.message}`) }
  }
}

/** The output-format table. `.input` holds the accepted-input table (src/shared/inputFormats.ts). */
export async function loadFormats() {
  const [formats, input] = await Promise.all([loadTs(shared('formats.ts')), loadTs(shared('inputFormats.ts'))])
  return { ...formats, input }
}
