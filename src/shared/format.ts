// Display formatting shared by the renderer (job cards, tables) and the main process (notifications).

export function formatBytes(n: number | null): string {
  if (n === null) return '–'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++ }
  return `${n.toFixed(i === 0 ? 0 : 1)} ${u[i]}`
}

/**
 * Sizes the way the Target file size option counts them: 1 KB = 1,000 bytes, 1 MB = 1,000,000 bytes (not 1,024-based like formatBytes).
 * Whole numbers lose a trailing ".0", so a 25 MB target reads "25 MB".
 */
export function formatBytesDecimal(n: number | null): string {
  if (n === null || !Number.isFinite(n)) return '–'
  const u = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  while (n >= 1000 && i < u.length - 1) { n /= 1000; i++ }
  return `${i === 0 ? Math.round(n) : String(Math.round(n * 10) / 10)} ${u[i]}`
}

export function formatDuration(sec: number | null): string {
  if (sec === null) return '–'
  const s = Math.round(sec)
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`
}
