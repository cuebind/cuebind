// Filename templates. Pure (no Node or DOM APIs) so the Settings page and the main process share one implementation.
//
//   renderName('{name} [{resolution}]', { operation: 'convert', name: 'Show', resolution: '' })  ->  'Show'
//
// The result never contains the file extension; callers add it.

export type TemplateOp = 'subtitlesSoft' | 'subtitlesBurned' | 'convert' | 'convertFormat' | 'tracks' | 'trim' | 'audio'
export type NameTemplates = Record<TemplateOp, string>

/** Defaults reproduce the file names Cuebind used before templates existed ("<name>_subbed", "<name>_h265", ...). */
export const DEFAULT_TEMPLATES: NameTemplates = {
  subtitlesSoft: '{name}_subbed',
  subtitlesBurned: '{name}_burned',
  convert: '{name}_{preset}', // {preset} is h265 / converted for this operation
  // "Same quality" into a different container (MKV -> AVI ...). Equals the old "_converted" name, so nothing changes by default.
  convertFormat: '{name}_converted',
  tracks: '{name}_tracks',
  trim: '{name}_trimmed',
  // Edit > Audio. The extension (.mp3, .m4a, .flac, .opus) already tells the type apart, so the default needs no format item.
  audio: '{name}_audio'
}

export const TEMPLATE_LABELS: Record<TemplateOp, string> = {
  subtitlesSoft: 'Subtitles (selectable track)',
  subtitlesBurned: 'Subtitles (burned in)',
  convert: 'Convert & Compress',
  convertFormat: 'Change format',
  tracks: 'Tracks',
  trim: 'Trim',
  audio: 'Extract audio'
}
/** One-line explanation under a pattern in Settings, for operations whose purpose is not obvious from the label. */
export const TEMPLATE_NOTES: Partial<Record<TemplateOp, string>> = {
  convertFormat: 'Used by the Same quality goal when the new file type differs from the original, for example MKV to AVI.',
  audio: 'Used by Edit > Audio. {format} is the new file type (mp3, m4a, flac or opus); picture items like {resolution} stay empty.'
}
export const TEMPLATE_OPS = Object.keys(DEFAULT_TEMPLATES) as TemplateOp[]

export const TOKENS = ['name', 'resolution', 'vcodec', 'format', 'episode', 'lang', 'mode', 'preset', 'crf', 'bitrate', 'date'] as const
export type TokenName = (typeof TOKENS)[number]

export const TOKEN_HELP: Record<TokenName, string> = {
  name: 'Original file name, without the extension',
  resolution: 'Height of the new video, like 1080p (empty if unknown)',
  vcodec: 'Video format of the new file, like h264 or hevc',
  format: 'File type of the new file, like mp4, mkv or avi',
  episode: 'Episode like S01E02, when found in the name',
  lang: 'Subtitle languages joined with + (subtitle jobs only)',
  mode: 'soft or burned (subtitle jobs only)',
  preset: 'The chosen preset (h265, converted, fast, exact)',
  crf: 'Quality value used (Convert & Compress, quality mode)',
  bitrate: 'Video bitrate like 2500k (Convert & Compress, target bitrate or target file size)',
  date: 'Today, as YYYY-MM-DD'
}

export interface NameContext {
  /** Which template this is; an empty result falls back to this operation's default. */
  operation: TemplateOp
  name: string
  resolution?: string
  vcodec?: string
  format?: string
  episode?: string
  lang?: string
  mode?: string
  preset?: string
  crf?: string
  bitrate?: string
  date?: string
  /** Longest allowed result (without extension). Callers derive it with maxStemLength(). Default 200. */
  maxLength?: number
}

const TOKEN_RE = /\{([^{}]*)\}/g
const EMPTY = '\uE000' // private-use marker for "this token had no value"; never appears in real names
const SEP = '[\\s._\\-+,]' // separators that become orphaned when a token is empty
const FORBIDDEN = /[<>:"/\\|?*\u0000-\u001f\u007f]/g
const RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MIN_LENGTH = 20

export class NameTemplateError extends Error {}

/** Names of tokens used in the template that do not exist (as written, without braces). */
export function unknownTokens(template: string): string[] {
  const bad: string[] = []
  for (const m of template.matchAll(TOKEN_RE)) {
    const t = m[1]!.trim().toLowerCase()
    if (!(TOKENS as readonly string[]).includes(t) && !bad.includes(m[1]!)) bad.push(m[1]!)
  }
  return bad
}

/** null when fine, else a plain-language message for the Settings page. */
export function validateTemplate(template: string): string | null {
  const bad = unknownTokens(template)
  if (bad.length === 0) return null
  return `Unknown ${bad.length === 1 ? 'item' : 'items'}: ${bad.map((b) => `{${b}}`).join(', ')}`
}

/** Longest file name (without extension) so that the full output path stays under 240 characters. Leaves room for " (99)". */
export function maxStemLength(dir: string, ext: string): number {
  return Math.max(MIN_LENGTH, 240 - (dir.length + 1) - ext.length - 6)
}

/** Windows-safe: strips forbidden and control characters. */
const clean = (s: string) => s.replace(FORBIDDEN, '').replace(new RegExp(EMPTY, 'g'), '')

/** Cuts at a code-point boundary (never splits an emoji or other surrogate pair). */
function cut(s: string, max: number): string {
  if (s.length <= max) return s
  let end = max
  const c = s.charCodeAt(end - 1)
  if (c >= 0xd800 && c <= 0xdbff) end-- // high surrogate at the cut: drop it
  return s.slice(0, end)
}

/** Substitutes the tokens; empty ones leave a marker that cleanOrphans() resolves. */
function substitute(template: string, ctx: NameContext, nameOverride?: string): string {
  return template.replace(TOKEN_RE, (_m, raw: string) => {
    const t = raw.trim().toLowerCase() as TokenName
    if (!(TOKENS as readonly string[]).includes(t)) throw new NameTemplateError(`Unknown item {${raw}}`)
    const v = t === 'name' ? (nameOverride ?? ctx.name) : ctx[t]
    const text = clean(v ?? '')
    return text === '' ? EMPTY : text
  })
}

/** Removes brackets that ended up empty and the separators next to an empty token. */
function cleanOrphans(s: string): string {
  // 1) "[<empty>]" or "( <empty> )" -> empty, repeated so nested leftovers disappear too
  const pair = new RegExp(`[\\[(](?:${SEP}|${EMPTY})*[\\])]`, 'g')
  for (let prev = ''; prev !== s;) { prev = s; s = s.replace(pair, (m) => (m.includes(EMPTY) ? EMPTY : m)) }
  // 2) each empty marker takes the separators before it (or after it, at the start or just after an opening bracket)
  for (;;) {
    const i = s.indexOf(EMPTY)
    if (i < 0) return s
    const left = s.slice(0, i), right = s.slice(i + 1)
    const trimmedLeft = left.replace(new RegExp(`${SEP}+$`), '')
    s = trimmedLeft.length === 0 || /[[(]$/.test(trimmedLeft)
      ? trimmedLeft + right.replace(new RegExp(`^${SEP}+`), '')
      : trimmedLeft + right
  }
}

/** Reserved device names (CON, NUL, COM1, ...) are not valid file names on Windows, even with an extension. */
function dodgeReserved(s: string): string {
  const dot = s.indexOf('.')
  const stem = dot < 0 ? s : s.slice(0, dot)
  return RESERVED.test(stem.trim()) ? `${stem}_${dot < 0 ? '' : s.slice(dot)}` : s
}

const stripTrailing = (s: string) => s.replace(/[. ]+$/, '')

/**
 * Turns a template into a file name (no extension).
 * - unknown tokens throw NameTemplateError (Settings never saves such a template, so jobs do not hit this)
 * - characters Windows forbids and control characters are removed, trailing dots/spaces stripped
 * - reserved names get an underscore; the result is capped to maxLength by shortening {name} first
 * - an empty result falls back to the operation's default template
 */
export function renderName(template: string, ctx: NameContext): string {
  const bad = unknownTokens(template)
  if (bad.length) throw new NameTemplateError(`Unknown ${bad.length === 1 ? 'item' : 'items'}: ${bad.map((b) => `{${b}}`).join(', ')}`)
  const max = Math.max(MIN_LENGTH, ctx.maxLength ?? 200)

  const build = (tpl: string): string => {
    const lit = tpl.replace(/\u0001/g, '').replace(/\{[^{}]*\}/g, (tok) => `\u0001${tok}\u0001`) // protect tokens while cleaning literal text
    const cleanedTpl = lit.split('\u0001').map((part, i) => (i % 2 ? part : clean(part))).join('')
    let out = cleanOrphans(substitute(cleanedTpl, ctx))
    // Too long: shorten {name} (the only unbounded part) so the suffixes that make names distinct survive.
    if (out.length > max && ctx.name.length > 0) {
      const excess = out.length - max
      const keep = Math.max(1, ctx.name.length - excess)
      out = cleanOrphans(substitute(cleanedTpl, ctx, cut(clean(ctx.name), keep)))
    }
    return out
  }

  let out = cut(build(template), max)
  out = stripTrailing(out)
  if (out === '') {
    out = cut(build(DEFAULT_TEMPLATES[ctx.operation]), max)
    out = stripTrailing(out)
  }
  if (out === '') out = 'output'
  out = dodgeReserved(out)
  return stripTrailing(cut(out, max))
}

/** Used by Settings: a stored template is kept only if it is a string, not absurdly long, and has no unknown tokens. */
export function sanitizeTemplates(raw: unknown): NameTemplates {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const out = { ...DEFAULT_TEMPLATES }
  for (const op of TEMPLATE_OPS) {
    const v = r[op]
    if (typeof v === 'string' && v.trim() !== '' && v.length <= 200 && validateTemplate(v) === null) out[op] = v
  }
  return out
}

/** "S01E02" / "E05" from an episode key, or ''. */
export function formatEpisode(ep: { season: number | null; episode: number } | null): string {
  if (!ep) return ''
  const e = `E${String(ep.episode).padStart(2, '0')}`
  return ep.season === null ? e : `S${String(ep.season).padStart(2, '0')}${e}`
}

/** Local date as YYYY-MM-DD. */
export function formatDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** Example values for the live preview in Settings (the sample file is "My Show S01E02.mkv"; the example's extension is its {format}). */
export function sampleContext(op: TemplateOp, now: Date = new Date()): NameContext {
  const base: NameContext = { operation: op, name: 'My Show S01E02', resolution: '1080p', vcodec: 'hevc', format: 'mkv', episode: 'S01E02', date: formatDate(now) }
  switch (op) {
    case 'subtitlesSoft': return { ...base, vcodec: 'h264', lang: 'eng+spa', mode: 'soft' }
    case 'subtitlesBurned': return { ...base, vcodec: 'h264', lang: 'eng', mode: 'burned' }
    case 'convert': return { ...base, preset: 'h265', crf: '24' }
    case 'convertFormat': return { ...base, vcodec: 'h264', format: 'avi', preset: 'converted' }
    case 'tracks': return { ...base, vcodec: 'h264' }
    case 'trim': return { ...base, vcodec: 'h264', preset: 'fast' }
    case 'audio': return { ...base, vcodec: '', resolution: '', format: 'mp3' }
  }
}
