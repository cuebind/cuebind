import { stat } from 'node:fs/promises'
import { join } from 'node:path'

const exists = (p: string) => stat(p).then(() => true, () => false)

/** "<base><suffix><ext>", or "<base><suffix> (2)<ext>" if the name exists on disk or was already used in this batch. */
export async function uniqueOutput(dir: string, base: string, suffix: string, ext: string, taken: Set<string>): Promise<string> {
  for (let n = 1; ; n++) {
    const p = join(dir, `${base}${suffix}${n === 1 ? '' : ` (${n})`}${ext}`)
    if (!taken.has(p.toLowerCase()) && !(await exists(p))) { taken.add(p.toLowerCase()); return p }
  }
}
