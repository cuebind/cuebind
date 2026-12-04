import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Settings } from '@shared/types'
import { DEFAULT_TEMPLATES, sanitizeTemplates } from '@shared/nameTemplate'
import { sanitizePresets } from '@shared/presets'

/** The queue is only tested with one job at a time, so the MVP pins this to 1 (the setting is stored for later). */
export const MAX_CONCURRENCY = 1

export const DEFAULT_SETTINGS: Settings = {
  defaultOutputDir: '',
  theme: 'system',
  concurrency: 1,
  openFolderWhenDone: false,
  notifyWhenDone: true,
  showThumbnails: true,
  showTechnicalDetails: false,
  nameTemplates: { ...DEFAULT_TEMPLATES },
  convertPresets: []
}

/** Accepts anything (missing file, old version, hand-edited JSON) and always returns a complete, valid Settings object. */
export function sanitizeSettings(raw: unknown): Settings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const d = DEFAULT_SETTINGS
  const theme = r['theme']
  const conc = r['concurrency']
  return {
    defaultOutputDir: typeof r['defaultOutputDir'] === 'string' ? r['defaultOutputDir'] : d.defaultOutputDir,
    theme: theme === 'light' || theme === 'dark' || theme === 'system' ? theme : d.theme,
    concurrency: typeof conc === 'number' && Number.isFinite(conc) ? Math.min(MAX_CONCURRENCY, Math.max(1, Math.floor(conc))) : d.concurrency,
    openFolderWhenDone: typeof r['openFolderWhenDone'] === 'boolean' ? r['openFolderWhenDone'] : d.openFolderWhenDone,
    notifyWhenDone: typeof r['notifyWhenDone'] === 'boolean' ? r['notifyWhenDone'] : d.notifyWhenDone,
    showThumbnails: typeof r['showThumbnails'] === 'boolean' ? r['showThumbnails'] : d.showThumbnails,
    showTechnicalDetails: typeof r['showTechnicalDetails'] === 'boolean' ? r['showTechnicalDetails'] : d.showTechnicalDetails,
    nameTemplates: sanitizeTemplates(r['nameTemplates']),
    convertPresets: sanitizePresets(r['convertPresets']) // missing in files from before presets = none
  }
}

/** Small JSON settings file in the app data folder. Never throws: a broken file just means defaults. */
export class SettingsStore {
  private value: Settings

  constructor(private file: string) {
    this.value = this.load()
  }

  get(): Settings { return { ...this.value } }

  update(patch: Partial<Settings>): Settings {
    // Unknown keys and bad values are dropped by sanitizeSettings.
    this.value = sanitizeSettings({ ...this.value, ...(patch && typeof patch === 'object' ? patch : {}) })
    this.save()
    return this.get()
  }

  private load(): Settings {
    try { return sanitizeSettings(JSON.parse(readFileSync(this.file, 'utf8'))) }
    catch { return { ...DEFAULT_SETTINGS } }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      // Write to a temp file and rename so a crash mid-write cannot leave a half-written settings.json.
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify(this.value, null, 2))
      renameSync(tmp, this.file)
    } catch {
      // Disk full or read-only profile: the settings still apply for this session.
    }
  }
}
