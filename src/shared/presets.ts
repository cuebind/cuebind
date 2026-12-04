// Saved presets for Convert & Compress: everything the page DECIDES about them, as pure functions (naming, validating, saving,
// renaming, deleting, applying with fallbacks, "changed"). The pages only draw. Presets are stored in Settings (convertPresets).
//
// A preset holds a ConvertOptions and nothing else: no output folder, no file list and no destructive choice (such as moving the
// originals to the Recycle Bin). sanitizeConvertOptions copies known fields only, so even a hand-edited file cannot sneak one in.
import { AUDIO_KBPS, CRF_RANGE, VIDEO_KBPS, clampKbps, nearestAudioKbps } from './bitrate'
import { sanitizeConvertOptions } from './convertOptions'
import { pickFormat } from './convertView'
import { FORMATS, formatAvailability, type BuildCapabilities } from './formats'
import type { ConvertOptions, SavedPreset } from './types'

export const MAX_PRESETS = 30
export const MAX_PRESET_NAME = 40

// ---------- names ----------
/** A name as it is stored: control characters and runs of spaces become one space, trimmed, at most 40 characters. null = nothing left. */
export function cleanPresetName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const spaced = raw.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  const name = Array.from(spaced).slice(0, MAX_PRESET_NAME).join('').trim() // by character, so an emoji is never cut in half
  return name === '' ? null : name
}
const nameKey = (name: string): string => name.toLocaleLowerCase()

/** The preset that already has this name (ignoring capitals), optionally leaving one out (the one being renamed). */
export function findByName(list: readonly SavedPreset[], name: string, exceptId?: string): SavedPreset | null {
  const clean = cleanPresetName(name)
  if (clean === null) return null
  return list.find((p) => p.id !== exceptId && nameKey(p.name) === nameKey(clean)) ?? null
}

// ---------- options that can always be shown ----------
/**
 * The same settings, limited to what the Convert page can actually show: the quality slider's range, the offered audio bitrates,
 * whole kbit/s. Idempotent. The page's own settings already satisfy it, so a saved preset compares equal to the page after applying it.
 */
export function normalizePresetOptions(o: ConvertOptions): ConvertOptions {
  return {
    ...o,
    crf: Math.min(CRF_RANGE.max, Math.max(CRF_RANGE.min, Math.round(o.crf))),
    videoKbps: clampKbps(o.videoKbps, VIDEO_KBPS),
    audioKbps: nearestAudioKbps(clampKbps(o.audioKbps, AUDIO_KBPS))
  }
}

// ---------- reading what is stored ----------
/**
 * Whatever is in settings.json (missing, wrong type, hand-edited) becomes a clean list: entries with a bad name or bad options are dropped,
 * ids are made unique (a missing or repeated id gets a new one, the entry is kept), and only the first 30 valid entries are kept.
 */
export function sanitizePresets(raw: unknown): SavedPreset[] {
  if (!Array.isArray(raw)) return []
  const out: SavedPreset[] = []
  const used = new Set<string>()
  for (const entry of raw) {
    if (out.length >= MAX_PRESETS) break
    if (!entry || typeof entry !== 'object') continue
    const e = entry as Record<string, unknown>
    const name = cleanPresetName(e['name'])
    const options = sanitizeConvertOptions(e['options'])
    if (name === null || options === null) continue
    const wanted = typeof e['id'] === 'string' ? e['id'].trim() : ''
    const id = wanted !== '' && wanted.length <= 64 && !used.has(wanted) ? wanted : freshId(used, `preset-${out.length + 1}`)
    used.add(id)
    out.push({ id, name, options: normalizePresetOptions(options) })
  }
  return out
}
function freshId(used: ReadonlySet<string>, base: string): string {
  if (!used.has(base)) return base
  for (let n = 2; ; n++) if (!used.has(`${base}-${n}`)) return `${base}-${n}`
}
/** An id no preset in the list has. `seed` is something unique-ish from the caller (time and a random bit); it is not trusted to be unused. */
export const newPresetId = (list: readonly SavedPreset[], seed: string): string => freshId(new Set(list.map((p) => p.id)), `p-${seed}`)

// ---------- changing the list ----------
export type PresetEdit =
  | { ok: true; list: SavedPreset[]; id: string; replaced: boolean }
  /** exists: the name is taken (ask before replacing). full: 30 already. name: nothing usable was typed. */
  | { ok: false; reason: 'exists'; existing: SavedPreset }
  | { ok: false; reason: 'full' | 'name'; message: string }

export const NAME_REQUIRED = 'Type a name for this preset.'
export const PRESETS_FULL = `You can keep up to ${MAX_PRESETS} presets. Delete one first.`

/** Saves the options under a name. A name that is already used is not touched unless `replace` is true (then that preset keeps its place and id). */
export function savePreset(list: readonly SavedPreset[], rawName: string, options: ConvertOptions, opts: { replace?: boolean; seed: string }): PresetEdit {
  const name = cleanPresetName(rawName)
  if (name === null) return { ok: false, reason: 'name', message: NAME_REQUIRED }
  const normalized = normalizePresetOptions(options)
  const existing = findByName(list, name)
  if (existing) {
    if (!opts.replace) return { ok: false, reason: 'exists', existing }
    return { ok: true, id: existing.id, replaced: true, list: list.map((p) => (p.id === existing.id ? { id: p.id, name, options: normalized } : p)) }
  }
  if (list.length >= MAX_PRESETS) return { ok: false, reason: 'full', message: PRESETS_FULL }
  const id = newPresetId(list, opts.seed)
  return { ok: true, id, replaced: false, list: [...list, { id, name, options: normalized }] }
}

export const RENAME_TAKEN = 'Another preset already has that name.'
/** Renames one preset. Another preset with the same name (ignoring capitals) blocks it; changing only the capitals of its own name is fine. */
export function renamePreset(list: readonly SavedPreset[], id: string, rawName: string): PresetEdit {
  const name = cleanPresetName(rawName)
  if (name === null) return { ok: false, reason: 'name', message: NAME_REQUIRED }
  const clash = findByName(list, name, id)
  if (clash) return { ok: false, reason: 'name', message: RENAME_TAKEN }
  return { ok: true, id, replaced: false, list: list.map((p) => (p.id === id ? { ...p, name } : p)) }
}

export const deletePreset = (list: readonly SavedPreset[], id: string): SavedPreset[] => list.filter((p) => p.id !== id)

// ---------- applying ----------
export interface AppliedPreset {
  /** The options with the format fallback applied: what the page is set to. */
  options: ConvertOptions
  /** One plain line when the format had to change, else null. */
  notice: string | null
}

/**
 * What the page should be set to for a preset. The format falls back (pickFormat: the same one the page uses) when this installation
 * cannot make it or the goal cannot use it, with one sentence saying so. Everything else is used as stored.
 */
export function applyPreset(saved: ConvertOptions, caps?: BuildCapabilities): AppliedPreset {
  const options = normalizePresetOptions(saved)
  const container = pickFormat(options.container, options.preset, caps)
  if (container === options.container) return { options, notice: null }
  const from = FORMATS[options.container].label, to = FORMATS[container].label
  const missing = caps ? formatAvailability(options.container, caps).reason : null
  const notice = missing ? `${from} is not available here, so ${to} was used.` : `${from} cannot hold H.265 video, so ${to} was used.`
  return { options: { ...options, container }, notice }
}

// ---------- comparing ----------
// Listing every field (typed as the full set) means adding a field to ConvertOptions will not compile until it is decided here whether it counts as a change.
const COMPARED: Record<keyof ConvertOptions, true> = { preset: true, container: true, rateMode: true, crf: true, videoKbps: true, targetMB: true, audioKbps: true, speed: true, audio: true, keepSubs: true, maxHeight: true }
export function sameOptions(a: ConvertOptions, b: ConvertOptions): boolean {
  return (Object.keys(COMPARED) as (keyof ConvertOptions)[]).every((k) => a[k] === b[k])
}

// ---------- describing ----------
/** One plain line of what a preset holds, e.g. "Smaller file, MKV, quality 28, up to 1080p, audio kept". */
export function describePreset(o: ConvertOptions): string {
  const parts = [o.preset === 'smaller' ? 'Smaller file' : 'Same quality', FORMATS[o.container].label]
  parts.push(o.rateMode === 'crf' ? `quality ${o.crf}` : o.rateMode === 'bitrate' ? `${o.videoKbps} kbps video` : `${o.targetMB} MB each`)
  if (o.maxHeight !== null) parts.push(`up to ${o.maxHeight}p`)
  if (o.audio === 'copy') parts.push('audio kept')
  else if (o.audio === 'aac') parts.push(`audio ${o.audioKbps} kbps`)
  return parts.join(', ')
}
