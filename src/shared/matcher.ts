// Pure filename matching: no Node or DOM APIs, so it runs in the renderer and in unit tests.

export type Confidence = 'exact' | 'episode' | 'low' | 'manual'

/** [ISO 639-2 code, display name, aliases found in filenames]. Codes follow the bibliographic (B) form that Matroska uses. */
export const LANGUAGES: [string, string, string[]][] = [
  ['eng', 'English', ['en', 'eng', 'english']], ['spa', 'Spanish', ['es', 'spa', 'spanish', 'espanol', 'español', 'esp']],
  ['fre', 'French', ['fr', 'fre', 'fra', 'french']], ['ger', 'German', ['de', 'ger', 'deu', 'german']],
  ['ita', 'Italian', ['it', 'ita', 'italian']], ['por', 'Portuguese', ['pt', 'por', 'portuguese', 'pt-br', 'ptbr', 'pob']],
  ['rus', 'Russian', ['ru', 'rus', 'russian']], ['jpn', 'Japanese', ['ja', 'jp', 'jpn', 'japanese']],
  ['kor', 'Korean', ['ko', 'kor', 'korean']], ['chi', 'Chinese', ['zh', 'chi', 'zho', 'chs', 'cht', 'zh-cn', 'zh-tw', 'chinese']],
  ['ara', 'Arabic', ['ar', 'ara', 'arabic']], ['hin', 'Hindi', ['hi', 'hin', 'hindi']],
  ['tur', 'Turkish', ['tr', 'tur', 'turkish']], ['dut', 'Dutch', ['nl', 'dut', 'nld', 'dutch']],
  ['pol', 'Polish', ['pl', 'pol', 'polish']], ['swe', 'Swedish', ['sv', 'swe', 'swedish']],
  ['dan', 'Danish', ['da', 'dan', 'danish']], ['nor', 'Norwegian', ['no', 'nor', 'norwegian']],
  ['fin', 'Finnish', ['fi', 'fin', 'finnish']], ['cze', 'Czech', ['cs', 'cze', 'ces', 'czech']],
  ['gre', 'Greek', ['el', 'gre', 'ell', 'greek']], ['heb', 'Hebrew', ['he', 'heb', 'hebrew']],
  ['hun', 'Hungarian', ['hu', 'hun', 'hungarian']], ['ind', 'Indonesian', ['id', 'ind', 'indonesian']],
  ['tha', 'Thai', ['th', 'tha', 'thai']], ['vie', 'Vietnamese', ['vi', 'vie', 'vietnamese']],
  ['ukr', 'Ukrainian', ['uk', 'ukr', 'ukrainian']], ['rum', 'Romanian', ['ro', 'rum', 'ron', 'romanian']],
  ['bul', 'Bulgarian', ['bg', 'bul', 'bulgarian']], ['hrv', 'Croatian', ['hr', 'hrv', 'croatian']],
  ['per', 'Persian', ['fa', 'per', 'fas', 'persian']], ['may', 'Malay', ['ms', 'may', 'msa', 'malay']],
  ['tam', 'Tamil', ['ta', 'tam', 'tamil']], ['tel', 'Telugu', ['te', 'tel', 'telugu']], ['ben', 'Bengali', ['bn', 'ben', 'bengali']]
]
const ALIAS = new Map<string, string>(LANGUAGES.flatMap(([code, , al]) => al.map((a) => [a, code] as [string, string])))
const FLAGS = new Set(['forced', 'sdh', 'cc', 'hi', 'default'])

export const fileName = (p: string): string => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1)
export const dirOf = (p: string): string => p.slice(0, Math.max(0, Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\'))))
export const stripExt = (n: string): string => n.replace(/\.[^.\\/]{1,5}$/, '')
const sameDir = (a: string, b: string): boolean => dirOf(a).toLowerCase() === dirOf(b).toLowerCase()
/** Lowercase, punctuation collapsed to single spaces. */
const norm = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Splits "Show.S01E02.en.forced.srt" into the stem without language/flag suffixes and the detected language. */
export function parseSubtitleName(path: string): { stem: string; language: string } {
  let stem = stripExt(fileName(path))
  let language = 'und'
  for (let i = 0; i < 3; i++) {
    const m = /^(.+?)[._ ]([A-Za-z\u00C0-\u024F-]{2,10})$/.exec(stem)
    if (!m) break
    const tok = m[2]!.toLowerCase()
    if (FLAGS.has(tok)) { stem = m[1]!; continue }
    const code = ALIAS.get(tok)
    if (!code) break
    if (language === 'und') language = code
    stem = m[1]!
  }
  return { stem, language }
}
export const detectLanguage = (path: string): string => parseSubtitleName(path).language

export interface EpisodeKey { season: number | null; episode: number }

/** Finds S01E02, 1x02, "Season 1 Episode 2", "Ep 02", "E02" or "Title - 02". */
export function episodeKey(name: string): EpisodeKey | null {
  let m = /s(\d{1,2})\s*[ex]\s*(\d{1,3})/i.exec(name) // S01E02, s1e2
  if (m) return { season: +m[1]!, episode: +m[2]! }
  m = /(?<!\d)(\d{1,2})x(\d{2,3})(?!\d)/i.exec(name) // 1x02 (not 1920x1080)
  if (m) return { season: +m[1]!, episode: +m[2]! }
  m = /\b(?:episode|ep|e)[\s._-]*(\d{1,3})\b/i.exec(name)
  if (m) {
    const s = /season[\s._-]*(\d{1,2})/i.exec(name)
    return { season: s ? +s[1]! : null, episode: +m[1]! }
  }
  m = /\s-\s(\d{1,3})(?:v\d)?(?=[\s.[(]|$)/.exec(name) // fansub style: "Title - 02 [1080p]"
  if (m) return { season: null, episode: +m[1]! }
  return null
}
const epEqual = (a: EpisodeKey, b: EpisodeKey): boolean =>
  a.episode === b.episode && (a.season === null || b.season === null || a.season === b.season)

/** Dice coefficient over character bigrams, 0..1. */
export function similarity(a: string, b: string): number {
  if (a === b) return 1
  if (a.length < 2 || b.length < 2) return 0
  const grams = (s: string) => { const m = new Map<string, number>(); for (let i = 0; i < s.length - 1; i++) { const g = s.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1) } return m }
  const ga = grams(a), gb = grams(b)
  let hit = 0
  for (const [g, n] of ga) hit += Math.min(n, gb.get(g) ?? 0)
  return (2 * hit) / (a.length - 1 + (b.length - 1))
}

const FUZZY_MIN = 0.6

/** Auto-match: returns subtitle path -> { video, confidence }. Each subtitle goes to at most one video. */
export function autoMatch(videos: string[], subs: string[]): Map<string, { video: string; confidence: Exclude<Confidence, 'manual'> }> {
  const V = videos.map((p) => ({ path: p, key: norm(stripExt(fileName(p))), ep: episodeKey(fileName(p)) }))
  const S = subs.map((p) => { const { stem } = parseSubtitleName(p); return { path: p, key: norm(stem), ep: episodeKey(stem) } })
  const out = new Map<string, { video: string; confidence: Exclude<Confidence, 'manual'> }>()
  const preferDir = <T extends { path: string }>(c: T[], sub: string): T[] => { const d = c.filter((x) => sameDir(x.path, sub)); return d.length ? d : c }

  // 1) identical base filename
  for (const s of S) {
    const c = preferDir(V.filter((v) => v.key === s.key), s.path)
    if (c[0]) out.set(s.path, { video: c[0].path, confidence: 'exact' })
  }
  // 2) same season/episode (only when it points to exactly one video)
  for (const s of S) {
    if (out.has(s.path) || !s.ep) continue
    const c = preferDir(V.filter((v) => v.ep && epEqual(v.ep, s.ep!)), s.path)
    if (c.length === 1) out.set(s.path, { video: c[0]!.path, confidence: 'episode' })
  }
  // 3) fuzzy similarity, flagged low confidence. Never pairs two different episodes.
  for (const s of S) {
    if (out.has(s.path)) continue
    let best: { path: string; score: number } | null = null
    for (const v of V) {
      if (v.ep && s.ep && !epEqual(v.ep, s.ep)) continue
      const score = similarity(v.key, s.key) + (sameDir(v.path, s.path) ? 0.05 : 0)
      if (score >= FUZZY_MIN && (!best || score > best.score)) best = { path: v.path, score }
    }
    if (best) out.set(s.path, { video: best.path, confidence: 'low' })
  }
  return out
}

// ---------- editable result: auto matches + the user's manual edits ----------
export interface Edits {
  /** subtitle path -> video path (move/add) or null (explicitly unassigned) */
  assign: Record<string, string | null>
  /** subtitle path -> ISO 639-2 code */
  language: Record<string, string>
  /** video path -> subtitle path chosen as default track */
  defaults: Record<string, string>
}
export const emptyEdits = (): Edits => ({ assign: {}, language: {}, defaults: {} })

export interface RowSub { path: string; language: string; confidence: Confidence }
export interface Row { video: string; subs: RowSub[]; defaultSub: string | null }
export interface BuildResult { rows: Row[]; unmatchedSubs: string[]; assignment: Record<string, string> }

export function buildRows(videos: string[], subs: string[], edits: Edits): BuildResult {
  const auto = autoMatch(videos, subs)
  const vset = new Set(videos)
  const assignment: Record<string, string> = {}
  const conf: Record<string, Confidence> = {}
  for (const s of subs) {
    const edit = edits.assign[s]
    if (edit !== undefined) {
      if (edit !== null && vset.has(edit)) { assignment[s] = edit; conf[s] = 'manual' }
    } else {
      const a = auto.get(s)
      if (a) { assignment[s] = a.video; conf[s] = a.confidence }
    }
  }
  const rows: Row[] = videos.map((video) => {
    const rs: RowSub[] = subs.filter((s) => assignment[s] === video)
      .map((s) => ({ path: s, language: edits.language[s] ?? detectLanguage(s), confidence: conf[s]! }))
    const chosen = edits.defaults[video]
    const defaultSub = rs.find((x) => x.path === chosen)?.path ?? rs[0]?.path ?? null
    return { video, subs: rs, defaultSub }
  })
  return { rows, unmatchedSubs: subs.filter((s) => !assignment[s]), assignment }
}
