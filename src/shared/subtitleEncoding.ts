// Guesses the text encoding of a subtitle file and decodes it. Pure: only TextDecoder (built into Node and Chromium),
// no network and no native dependencies.

export type EncodingId =
  | 'utf-8' | 'utf-16le' | 'utf-16be'
  | 'windows-1250' | 'windows-1251' | 'windows-1252' | 'windows-1253' | 'windows-1254' | 'windows-1255' | 'windows-1256'
  | 'shift_jis' | 'gbk' | 'big5' | 'euc-kr'

/** What the "Encoding" dropdown offers besides "Auto" and UTF-8. */
export const LEGACY_ENCODINGS: { id: EncodingId; label: string }[] = [
  { id: 'windows-1252', label: 'Western European (Windows-1252)' },
  { id: 'windows-1250', label: 'Central European (Windows-1250)' },
  { id: 'windows-1251', label: 'Cyrillic (Windows-1251)' },
  { id: 'windows-1253', label: 'Greek (Windows-1253)' },
  { id: 'windows-1254', label: 'Turkish (Windows-1254)' },
  { id: 'windows-1255', label: 'Hebrew (Windows-1255)' },
  { id: 'windows-1256', label: 'Arabic (Windows-1256)' },
  { id: 'shift_jis', label: 'Japanese (Shift-JIS)' },
  { id: 'gbk', label: 'Chinese, Simplified (GBK)' },
  { id: 'big5', label: 'Chinese, Traditional (Big5)' },
  { id: 'euc-kr', label: 'Korean (EUC-KR)' }
]
const UNICODE_LABELS: Record<'utf-8' | 'utf-16le' | 'utf-16be', string> = { 'utf-8': 'UTF-8', 'utf-16le': 'UTF-16 (little-endian)', 'utf-16be': 'UTF-16 (big-endian)' }
export const ALL_ENCODING_IDS: readonly string[] = ['utf-8', 'utf-16le', 'utf-16be', ...LEGACY_ENCODINGS.map((e) => e.id)]

export const encodingLabel = (id: EncodingId): string =>
  id in UNICODE_LABELS ? UNICODE_LABELS[id as keyof typeof UNICODE_LABELS] : LEGACY_ENCODINGS.find((e) => e.id === id)?.label ?? id
export const isEncodingId = (s: unknown): s is EncodingId => typeof s === 'string' && ALL_ENCODING_IDS.includes(s)

export type EncodingConfidence = 'certain' | 'high' | 'medium' | 'low'
export interface DetectedEncoding {
  encoding: EncodingId
  confidence: EncodingConfidence
  /** Bytes to skip at the start (the byte order mark). */
  bomLength: number
}

/** Language (ISO 639-2 code from the file name, or the 2-letter code) -> encodings that language is usually saved in. */
const HINTS: Record<string, EncodingId[]> = {}
const hint = (codes: string[], enc: EncodingId[]) => codes.forEach((c) => { HINTS[c] = enc })
hint(['spa', 'es', 'fre', 'fra', 'fr', 'ger', 'deu', 'de', 'por', 'pt', 'ita', 'it', 'dut', 'nld', 'nl', 'swe', 'sv', 'dan', 'da', 'nor', 'no', 'fin', 'fi'], ['windows-1252'])
hint(['rus', 'ru', 'ukr', 'uk', 'bul', 'bg'], ['windows-1251'])
hint(['pol', 'pl', 'cze', 'ces', 'cs', 'hun', 'hu', 'hrv', 'hr', 'rum', 'ron', 'ro'], ['windows-1250'])
hint(['gre', 'ell', 'el'], ['windows-1253'])
hint(['tur', 'tr'], ['windows-1254'])
hint(['heb', 'he'], ['windows-1255'])
hint(['ara', 'ar', 'per', 'fas', 'fa'], ['windows-1256'])
hint(['jpn', 'ja', 'jp'], ['shift_jis'])
hint(['chi', 'zho', 'zh', 'chs', 'cht'], ['gbk', 'big5'])
hint(['kor', 'ko'], ['euc-kr'])

const CANDIDATES: EncodingId[] = ['windows-1252', 'windows-1250', 'windows-1251', 'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256', 'shift_jis', 'gbk', 'big5', 'euc-kr']
const MULTI_BYTE = new Set<EncodingId>(['shift_jis', 'gbk', 'big5', 'euc-kr'])

function decoder(enc: EncodingId, fatal: boolean): TextDecoder { return new TextDecoder(enc, { fatal, ignoreBOM: true }) }

/** Strict UTF-8: true only if every byte sequence is valid. */
function isValidUtf8(b: Uint8Array): boolean {
  try { decoder('utf-8', true).decode(b); return true } catch { return false }
}
const isAscii = (b: Uint8Array): boolean => { for (const x of b) if (x > 0x7f) return false; return true }

/** UTF-16 without a byte order mark: English text has a zero byte next to every letter. */
function sniffUtf16(b: Uint8Array): 'utf-16le' | 'utf-16be' | null {
  const n = Math.min(b.length, 4000) & ~1
  if (n < 8) return null
  let evenZero = 0, oddZero = 0
  for (let i = 0; i < n; i += 2) { if (b[i] === 0) evenZero++; if (b[i + 1] === 0) oddZero++ }
  const pairs = n / 2
  if (oddZero > pairs * 0.3 && evenZero < pairs * 0.05) return 'utf-16le'
  if (evenZero > pairs * 0.3 && oddZero < pairs * 0.05) return 'utf-16be'
  return null
}

// ---------- plausibility scoring for legacy candidates ----------
const LATIN_SCRIPT: ReadonlySet<EncodingId> = new Set(['windows-1250', 'windows-1252', 'windows-1254'])
const SCRIPT_RE: Partial<Record<EncodingId, RegExp>> = {
  'windows-1251': /\p{Script=Cyrillic}/u, 'windows-1253': /\p{Script=Greek}/u, 'windows-1255': /\p{Script=Hebrew}/u,
  'windows-1256': /\p{Script=Arabic}/u, 'euc-kr': /\p{Script=Hangul}/u
}
const LETTER = /\p{L}/u
const HAN = /\p{Script=Han}/u
const KANA = /[\p{Script=Hiragana}\p{Script=Katakana}]/u
const RARE_HAN = /[\u3400-\u4dbf\ue000-\uf8ff\uf900-\ufaff\u3100-\u312f]/u // extension A, private use, compatibility, bopomofo: wrong decodings land here
/** Very common Chinese characters (simplified and traditional). Real Chinese text is full of them; a Korean or Japanese file misread as Chinese is not. */
const COMMON_HAN = new Set([...'的一是不了人我在有他这中大来上国个到说们为子和你地出道也时年得就那要下以生会自着去之过家学对可她里后小么心多天而能好都然没日于起还发成事只作当想看文无开手十用主行方又如前所本见经头面公同三已老从动两长知民样现分将外但身些与高意进把法此实回二理美点月明其种声全工话儿者向情部正名定女问力机给等几很业最间新什写相关政這來國個說們為時會對後麼發開無見經頭現樣從動兩長與進實點種聲話兒問機給幾業間寫關'])
const VOWELS: Partial<Record<EncodingId, RegExp>> = { 'windows-1251': /[аеёиоуыэюяАЕЁИОУЫЭЮЯіїє]/u, 'windows-1253': /[αεηιουωάέήίόύώΑΕΗΙΟΥΩ]/u }
const CJK_PUNCT = /[\s\u2010-\u2027\u00ab\u00bb\u00bf\u00a1\u00b0\u2026\u266a\u00a0\u3000-\u303f\uff00-\uffef]/u

/** 0..1: how much the decoded text looks like real writing in the language this encoding is for. */
function plausibility(text: string, enc: EncodingId): number {
  let letters = 0, nonAsciiLetters = 0, script = 0, control = 0, replacement = 0, symbols = 0, nonAscii = 0
  let han = 0, commonHan = 0, kana = 0, halfKana = 0, rare = 0, midUpper = 0, vowels = 0
  let prevLower = false
  const scriptRe = SCRIPT_RE[enc], vowelRe = VOWELS[enc]
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (cp === 0xfffd) { replacement++; prevLower = false; continue }
    if ((cp < 0x20 && cp !== 9 && cp !== 10 && cp !== 13) || (cp >= 0x7f && cp < 0xa0)) { control++; prevLower = false; continue }
    if (cp > 0x7f) nonAscii++
    if (LETTER.test(ch)) {
      letters++
      if (cp > 0x7f) nonAsciiLetters++
      if (scriptRe?.test(ch)) script++
      if (vowelRe?.test(ch)) vowels++
      if (HAN.test(ch)) { han++; if (COMMON_HAN.has(ch)) commonHan++ }
      if (KANA.test(ch)) { kana++; if (cp >= 0xff61 && cp <= 0xff9f) halfKana++ }
      const lower = ch !== ch.toUpperCase(), upper = ch !== ch.toLowerCase()
      if (upper && prevLower) midUpper++ // "КблзмЭсб": a capital in the middle of a word is what a wrong code page produces
      prevLower = lower
    } else {
      prevLower = false
      if (cp > 0x7f && !CJK_PUNCT.test(ch)) symbols++
    }
    if (RARE_HAN.test(ch)) rare++
  }
  const total = Math.max(1, text.length)
  if (letters === 0) return nonAscii === 0 ? 0.5 : 0
  let score = 1 - Math.min(1, ((control + replacement) * 8) / total * 10)
  score -= Math.min(0.6, (symbols / Math.max(1, nonAscii)) * 0.8) // stray symbols inside words: a sign of the wrong code page
  score -= Math.min(0.8, (midUpper / letters) * 5)

  if (LATIN_SCRIPT.has(enc)) {
    // Western/Central European text is mostly plain letters with a few accents. Mostly-accented text is another script read wrongly.
    const r = nonAsciiLetters / letters
    if (r > 0.3) score -= Math.min(0.9, (r - 0.3) * 2.5)
  } else if (enc === 'shift_jis') {
    score *= (han + kana) / letters
    if (kana === 0) score *= 0.6 // Japanese nearly always has kana; kanji-only text is more likely Chinese
    else if (halfKana / letters > 0.2) score *= 0.3 // half-width katakana soup is what Chinese bytes look like read as Shift-JIS
    else score = Math.min(1, score + 0.1) // real kana is strong evidence
  } else if (enc === 'gbk' || enc === 'big5') {
    score *= han / letters
    score -= Math.min(0.6, (rare / Math.max(1, han)) * 3)
    if (kana > 0) score *= 0.5
    if (han >= 8 && commonHan / han < 0.08) score *= 0.4
  } else if (scriptRe) {
    // Cyrillic, Greek, Hebrew, Arabic, Hangul: real text is mostly that script.
    const f = script / letters
    score *= f > 0.6 ? f : f * 0.3
    // Cyrillic and Greek text has a typical share of vowels; other scripts read as these do not.
    if (vowelRe && letters >= 15) {
      const v = vowels / letters
      if (v < 0.33 || v > 0.62) score -= Math.min(0.4, Math.min(Math.abs(v - 0.33), Math.abs(v - 0.62)) * 2)
    }
  }
  return Math.max(0, Math.min(1, score))
}

function hintsFor(lang: string | undefined): EncodingId[] {
  return lang ? HINTS[lang.toLowerCase()] ?? [] : []
}

/**
 * Best guess for the encoding of a subtitle file.
 * Order: byte order marks -> UTF-16 without BOM -> plain ASCII -> strict UTF-8 -> scored legacy code pages.
 * `languageHint` is the language already detected from the file name ("spa", "es", "rus", ...).
 */
export function detectEncoding(bytes: Uint8Array, languageHint?: string): DetectedEncoding {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { encoding: 'utf-8', confidence: 'certain', bomLength: 3 }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return { encoding: 'utf-16le', confidence: 'certain', bomLength: 2 }
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return { encoding: 'utf-16be', confidence: 'certain', bomLength: 2 }
  const u16 = sniffUtf16(bytes)
  if (u16) return { encoding: u16, confidence: 'high', bomLength: 0 }
  if (isAscii(bytes)) return { encoding: 'utf-8', confidence: 'certain', bomLength: 0 } // identical in every encoding
  if (isValidUtf8(bytes)) return { encoding: 'utf-8', confidence: 'high', bomLength: 0 } // legacy text is almost never valid UTF-8

  const hinted = new Set(hintsFor(languageHint))
  const scored: { enc: EncodingId; text: string; score: number }[] = []
  for (const enc of CANDIDATES) {
    let text: string
    try { text = decoder(enc, MULTI_BYTE.has(enc)).decode(bytes) } catch { continue } // multi-byte: invalid sequences rule it out
    scored.push({ enc, text, score: plausibility(text, enc) + (hinted.has(enc) ? 0.12 : 0) })
  }
  if (scored.length === 0) return { encoding: 'windows-1252', confidence: 'low', bomLength: 0 } // every byte is valid in 1252
  scored.sort((a, b) => b.score - a.score) // stable: ties keep the CANDIDATES order (Western first)
  const best = scored[0]!
  const rival = scored.find((s) => s !== best && s.text !== best.text) // a candidate that decodes the same text is not a rival
  const margin = best.score - (rival?.score ?? 0)
  const confidence: EncodingConfidence = best.score < 0.5 ? 'low' : margin >= 0.15 ? 'high' : 'medium'
  return { encoding: best.enc, confidence, bomLength: 0 }
}

/** Decodes bytes with the given encoding. Skips a matching byte order mark; never throws (bad bytes become U+FFFD). */
export function decodeBytes(bytes: Uint8Array, encoding: EncodingId): string {
  let start = 0
  if (encoding === 'utf-8' && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) start = 3
  else if (encoding === 'utf-16le' && bytes[0] === 0xff && bytes[1] === 0xfe) start = 2
  else if (encoding === 'utf-16be' && bytes[0] === 0xfe && bytes[1] === 0xff) start = 2
  return decoder(encoding, false).decode(start ? bytes.subarray(start) : bytes)
}
