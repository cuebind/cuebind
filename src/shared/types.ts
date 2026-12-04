import type { AudioTargetId, FormatId } from './formats'
import type { NameTemplates } from './nameTemplate'

export type ThemeChoice = 'system' | 'light' | 'dark'

export interface AppInfo {
  version: string
  isPackaged: boolean
  ffmpegPath: string
  ffprobePath: string
  /** true only if both binaries exist on disk */
  ffmpegFound: boolean
}

export interface Settings {
  /** Where new files go unless the person picks another folder. Empty = not chosen yet. */
  defaultOutputDir: string
  theme: ThemeChoice
  /** Jobs running at once. Fixed at 1 in this version. */
  concurrency: number
  openFolderWhenDone: boolean
  notifyWhenDone: boolean
  /** Show a preview frame next to each video. Costs a little CPU while files are added. */
  showThumbnails: boolean
  /** Show the exact command, the full log and component details on job cards and in Settings. Off by default; meant for bug reports. */
  showTechnicalDetails: boolean
  /** File name pattern per operation, e.g. "{name}_subbed". See shared/nameTemplate.ts. */
  nameTemplates: NameTemplates
  /** Convert & Compress settings the person saved under a name. At most 30. See shared/presets.ts. Missing in older files = none. */
  convertPresets: SavedPreset[]
}

/** The only surface the renderer can use to talk to the main process. */
export interface CuebindApi {
  getAppInfo(): Promise<AppInfo>
  /** Opens the licence notices file (a plain .txt) in the default viewer. */
  openLicenses(): Promise<void>
  settings: {
    get(): Promise<Settings>
    /** Saves the changes and returns the full, validated settings. Changing the theme applies it immediately. */
    update(patch: Partial<Settings>): Promise<Settings>
  }
  probe(path: string): Promise<{ ok: true; info: MediaInfo } | { ok: false; error: string }>
  /** Small preview frame of a video as a data: URL, or null if one could not be made. durationSec picks where to grab it. */
  thumbnail(path: string, durationSec: number | null): Promise<string | null>
  files: {
    /** Expands files/folders (recursively) into video and subtitle paths. */
    scan(paths: string[]): Promise<ScanResult>
    pick(kind: PickKind): Promise<string[]>
    /** Absolute paths of files dropped onto the window. */
    pathsForFiles(files: File[]): string[]
  }
  subtitles: {
    enqueue(plan: MergePlan): Promise<MergeResult>
    /** Detects the text encoding of a subtitle file (reads the file; main process). Null if it cannot be read. */
    inspect(path: string): Promise<SubtitleInspect | null>
    /** First cues with old and new text/times for the given fix. Null if the file cannot be read. */
    preview(path: string, fix: SubtitleFix): Promise<SubtitlePreview | null>
  }
  convert: { enqueue(plan: ConvertPlan): Promise<MergeResult> }
  formats: {
    /** What this installation can create (encoder and output-format names), or null when that could not be read (then nothing is blocked up front). */
    capabilities(): Promise<{ encoders: string[]; muxers: string[] } | null>
  }
  tracks: { enqueue(req: TracksRequest): Promise<MergeResult> }
  trim: { enqueue(req: TrimRequest): Promise<MergeResult> }
  audio: { enqueue(req: AudioRequest): Promise<MergeResult> }
  preview: {
    /** Encodes a short sample with the given settings. `id` lets the caller cancel it and match progress events. */
    start(id: string, path: string, options: ConvertOptions, flags?: PreviewFlags): Promise<PreviewResult>
    cancel(id: string): Promise<void>
    onProgress(cb: (p: PreviewProgress) => void): () => void
  }
  queue: {
    list(): Promise<Job[]>
    cancel(id: string): Promise<void>
    remove(id: string): Promise<void>
    clearFinished(): Promise<void>
    getLog(id: string): Promise<string>
    /** Opens Explorer with a finished job's output file selected. */
    reveal(id: string): Promise<void>
    /** Subscribe to queue changes; returns an unsubscribe function. */
    onUpdate(cb: (jobs: Job[]) => void): () => void
    /** Dev only: pick a video and queue a quick low-quality re-encode to exercise probe/progress/cancel. */
    addTestJob(): Promise<void>
  }
}

// ---------- Media info (ffprobe) ----------
export interface VideoStreamInfo { codec: string; width: number | null; height: number | null; fps: number | null }
export interface AudioStreamInfo {
  codec: string; language: string | null; channels: number | null
  /** The stream's own bit rate in bits per second, exactly as the probe reports it. null when the file does not say (common in MKV): see estimateAudioKbps. */
  bitrate: number | null
}
export interface SubtitleStreamInfo { index: number; codec: string; language: string | null; title: string | null }

/** One stream of a file, with the details the track tools need (stream index, language, default flag). */
export interface StreamDetail {
  index: number
  type: 'video' | 'audio' | 'subtitle' | 'attachment' | 'data'
  codec: string
  language: string | null
  title: string | null
  isDefault: boolean
}

/**
 * Extra facts the conversion planner needs. Kept apart from `video`/`audio` so those stay small; absent for files that were
 * not probed by this version (the planner then assumes plain 8-bit progressive video).
 */
export interface MediaDetail {
  video: { pixFmt: string | null; bitDepth: number | null; fieldOrder: string | null; colorTransfer: string | null } | null
  /** Same order as MediaInfo.audio. */
  audio: { sampleRate: number | null; channelLayout: string | null; isDefault: boolean }[]
  chapters: number
  /** Cover-art style pictures (not the main video). */
  attachedPics: number
  /** Attached files such as fonts. */
  attachments: number
}

export interface MediaInfo {
  path: string
  container: string // e.g. "matroska,webm" as reported by ffprobe
  durationSec: number | null
  sizeBytes: number | null
  bitrate: number | null
  video: VideoStreamInfo | null
  audio: AudioStreamInfo[]
  subtitles: SubtitleStreamInfo[]
  /** Every stream in file order. Present for files probed by this version. */
  streams?: StreamDetail[]
  detail?: MediaDetail
}

// ---------- Jobs / queue ----------
export type JobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled'

export interface JobProgress {
  percent: number | null // null when total duration is unknown
  speed: number | null // 1.0 = realtime
  etaSec: number | null
  outTimeSec: number
}

export interface Job {
  id: string
  title: string
  inputPaths: string[]
  outputPath: string
  durationSec: number | null
  /** Show before/after size and percent saved when done (compress jobs). */
  showSavings: boolean
  status: JobStatus
  progress: JobProgress
  /** Display-only command line (never executed as a string). */
  command: string
  /** Friendly message when failed; raw output is fetched on demand via getJobLog. */
  error: string | null
  inputSize: number | null
  outputSize: number | null
  /** Set only for jobs that aim at a file size (Convert & Compress, Target file size). The size is in bytes, 1 MB = 1,000,000 bytes. */
  targetBytes?: number
  /** What happened to the original file when "Move originals to the Recycle Bin" was on for this job; null when it was off. */
  originalStatus: 'trashed' | 'kept' | 'failed' | null
  /** Plain-language line for originalStatus (why the original was kept, or that it was moved). null when originalStatus is null. */
  originalNote: string | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

/** What the page-specific builders hand to the queue. `args` excludes the global flags and the ffmpeg path. */
export interface JobSpec {
  title: string
  inputPaths: string[]
  outputPath: string
  args: string[]
  durationSec: number | null
  showSavings?: boolean
  /** The file size this job aims at, in bytes. Only for Target file size jobs; the job card shows it next to the real result. */
  targetBytes?: number
  /** Move the input file(s) to the Recycle Bin once the job is done and the new file passes the safety checks (see shared/originals.ts). Only Convert & Compress sets it. */
  trashOriginals?: boolean
  /** With trashOriginals: keep the original unless the new file is smaller (the Smaller file goal). */
  requireSmaller?: boolean
  /** Temp files made for this job. The queue deletes them when the job ends (done, failed or cancelled) and on shutdown. Only paths inside Cuebind's temp folder are ever deleted. */
  cleanupPaths?: string[]
}

// ---------- Files / subtitle merging ----------
export interface ScanResult { videos: string[]; subtitles: string[] }
/** media = videos + subtitles, subtitle = subtitles only, folder = scan a folder, output = choose output folder */
export type PickKind = 'media' | 'subtitle' | 'folder' | 'output'

/** How to prepare one subtitle file before it is used: its text encoding and a timing change. */
export interface SubtitleFix {
  /** 'auto' (detect), or an encoding id such as 'utf-8' or 'windows-1251' (see shared/subtitleEncoding.ts). */
  encoding: string
  /** newTime = oldTime x speedFactor + offsetMs */
  offsetMs: number
  speedFactor: number
}
export interface SubtitleInspect {
  /** Detected encoding id and its display name. */
  encoding: string
  label: string
  confidence: 'certain' | 'high' | 'medium' | 'low'
  /** true when the file is not UTF-8, so a converted copy will be used. */
  needsConversion: boolean
}
export interface SubtitlePreview {
  /** Encoding that was applied (the chosen one, or the detected one for "auto"). */
  encoding: string
  label: string
  cues: import('./subtitleTiming').PreviewCue[]
  /** Number of cues that the timing change would remove. */
  dropped: number
  /** false when the timing cannot be applied to this file type */
  timingSupported: boolean
}

export interface MergePlan {
  /** soft = selectable subtitle tracks, no re-encoding (default). burn = drawn onto the picture, re-encodes the video. */
  mode?: 'soft' | 'burn'
  format: 'mkv' | 'mp4'
  outputDir: string
  items: { video: string; subs: { path: string; language: string; isDefault: boolean; fix?: SubtitleFix }[] }[]
}
/** Bulk track stripper: which languages to keep, for every file in the list. */
export interface TracksRequest {
  outputDir: string
  inputs: string[]
  /** Canonical language codes to keep ('und' = unknown). */
  keepAudio: string[]
  keepSubs: string[]
  /** Language that should play by default, or null to leave the flags as they are. */
  preferredAudio: string | null
  /** Language, 'none' (no subtitle on by default) or null (leave as is). */
  preferredSub: string | null
}
/** Batch trim: cut the same amount from the start and the end of every file. */
export interface TrimRequest {
  outputDir: string
  inputs: string[]
  startSec: number
  endSec: number
  /** fast = no re-encoding, cuts at the nearest keyframe. exact = re-encodes the video for a frame-accurate cut. */
  mode: 'fast' | 'exact'
}
/** Extract the sound of every file as its own audio file (Edit > Audio). One audio track per file. */
export interface AudioRequest {
  outputDir: string
  inputs: string[]
  target: AudioTargetId
  /** kbit/s for MP3, AAC and Opus. null = the format's own default. Not used for FLAC. */
  kbps: number | null
  /** Canonical language code of the track to use, or null = each file's default track. */
  track: string | null
  /** Convert even when the track is already in the wanted codec (copying is the default then). */
  reencode: boolean
}
/** Test-encode preview of one file (does not use the queue). */
export interface PreviewStats {
  /** Where the 15 s sample was taken from, and its length. */
  startSec: number
  sampleSec: number
  durationSec: number
  originalBytes: number
  sampleOutBytes: number
  /** All "estimated" values are about: sample output x duration / sample length. */
  originalSampleBytes: number
  estimatedBytes: number
  percentSaved: number | null
  speedX: number | null
  estimatedEncodeSec: number | null
}
/** Options of a test encode. Missing = the default. */
export interface PreviewFlags {
  /** false = skip grabbing the two pictures (faster). Used by the batch savings estimate, which only needs the size. Default true. */
  frames?: boolean
}
export type PreviewResult =
  /** The two frames are null when they were not asked for (flags.frames === false). */
  | { ok: true; stats: PreviewStats; originalFrame: string | null; compressedFrame: string | null; warnings: string[] }
  | { ok: false; cancelled: boolean; message: string }
export interface PreviewProgress { id: string; percent: number | null }

export interface MergeResult { queued: number; warnings: string[]; errors: string[] }

// ---------- Convert & Compress ----------
export type X265Speed = 'ultrafast' | 'superfast' | 'veryfast' | 'faster' | 'fast' | 'medium' | 'slow'
export type AudioMode = 'auto' | 'copy' | 'aac'

export type RateMode = 'crf' | 'bitrate' | 'size'
/** Longest allowed length of the SHORTER side of the picture ("1080p"), or null = keep the original size. Never enlarges. */
export type MaxHeight = null | 1080 | 720 | 480

export interface ConvertOptions {
  preset: 'smaller' | 'same'
  /** Output format. */
  container: FormatId
  /** crf = constant quality (default). bitrate = aim for an average video bitrate (predictable file size). size = aim for a file size: each file's bitrate is worked out from its length (see shared/targetSize.ts). */
  rateMode: RateMode
  crf: number
  /** Target video bitrate in kbit/s, used when rateMode is 'bitrate' and the video is re-encoded. */
  videoKbps: number
  /** Wanted file size in MB (1 MB = 1,000,000 bytes), used when rateMode is 'size' and the video is re-encoded. Whole MB, 1 to 100000. */
  targetMB: number
  /** Audio bitrate in kbit/s whenever audio is converted to AAC/Opus. */
  audioKbps: number
  speed: X265Speed
  audio: AudioMode
  keepSubs: boolean
  /** Resolution limit. null = Keep original. Only videos taller than this (short side) are shrunk. */
  maxHeight: MaxHeight
}
/**
 * A named set of Convert & Compress settings. `options` is a ConvertOptions, which by design holds no output folder, no file list
 * and nothing destructive, so applying a preset can never change where files go or what happens to the originals.
 */
export interface SavedPreset { id: string; name: string; options: ConvertOptions }
export interface ConvertPlan extends ConvertOptions {
  outputDir: string
  inputs: string[]
  /**
   * Move each original to the Recycle Bin after its file succeeds. Deliberately NOT part of ConvertOptions: never saved, never in a preset,
   * never seen by the preview. Off unless the request says exactly true.
   */
  trashOriginals?: boolean
}
