// Which files Cuebind accepts as input. ONE list, used by drop, the file picker, the folder scan, thumbnails, the request
// guards and the on-screen "Supported: ..." text, so they can never disagree. Pure (no Node or DOM), shared by main and renderer.
//
// Every video extension below was verified to open (probe, thumbnail, convert) against a real FFmpeg build with generated clips:
// see src/main/services/inputs.e2e.test.ts. MXF is accepted because simple MXF files (MPEG-2 or PCM audio) open; exotic
// professional MXF variants can still fail, and then that file shows "Could not read this file" like any damaged file.

/** The original seven extensions: their readers (see INPUT_DEMUXER) are REQUIRED in a shipped build. */
export const CORE_VIDEO_EXT: readonly string[] = ['mkv', 'mp4', 'avi', 'mov', 'webm', 'm4v', 'ts']

/** Every accepted video extension, lower case without the dot. The first seven are the original list, in the original order. */
export const VIDEO_EXT: readonly string[] = [
  ...CORE_VIDEO_EXT,
  'flv', 'wmv', 'asf', '3gp', '3g2', 'mpg', 'mpeg', 'm2ts', 'mts', 'vob', 'ogv', 'mxf'
]

export const SUB_EXT: readonly string[] = ['srt', 'ass', 'ssa', 'vtt']

/**
 * The reader (demuxer) each extension needs, by the name `ffmpeg -demuxers` lists. Used only by the build checks
 * (scripts/check-ffmpeg.mjs, scripts/list-formats.mjs), which report a build that cannot read an accepted type.
 */
export const INPUT_DEMUXER: Readonly<Record<string, string>> = {
  mkv: 'matroska', webm: 'matroska', mp4: 'mov', m4v: 'mov', mov: 'mov', '3gp': 'mov', '3g2': 'mov', avi: 'avi',
  ts: 'mpegts', m2ts: 'mpegts', mts: 'mpegts', flv: 'flv', wmv: 'asf', asf: 'asf',
  mpg: 'mpeg', mpeg: 'mpeg', vob: 'mpeg', ogv: 'ogg', mxf: 'mxf'
}

/** Lower-case extension of a file path without the dot ('' when there is none). A leading dot alone (".mkv") is a name, not an extension. */
export function extensionOf(path: string): string {
  const name = path.slice(Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
}

export const isVideoPath = (p: unknown): p is string => typeof p === 'string' && VIDEO_EXT.includes(extensionOf(p))
export const isSubtitlePath = (p: unknown): p is string => typeof p === 'string' && SUB_EXT.includes(extensionOf(p))

/**
 * Options to put in front of `-i` for a video file. MPEG program streams (.mpg, .mpeg, .vob; DVD rips are typically
 * these) often carry packets without presentation timestamps, which makes copying them into MKV or MP4 fail
 * ("unknown timestamp"). Asking the reader to generate them fixes it and changes nothing for files that already have them.
 * Every other type gets no extra options, so existing command lines are unchanged.
 */
export function readFlags(path: string): string[] {
  return isProgramStreamPath(path) ? ['-fflags', '+genpts'] : []
}

/** MPEG program streams: .mpg, .mpeg, .vob. Jumping into the middle of one starts the audio mid-frame, so cuts read from the start instead. */
export const isProgramStreamPath = (path: string): boolean => ['mpg', 'mpeg', 'vob'].includes(extensionOf(path))

/** "mkv, mp4, avi, ..." for messages. */
export const videoExtList = (): string => VIDEO_EXT.join(', ')

/** The line shown when a drop or pick contained nothing usable. `withSubtitles` is for the Subtitles page, which also takes subtitle files. */
export function noFilesMessage(withSubtitles = false): string {
  return withSubtitles
    ? `No videos or subtitle files found in what you added. Supported: ${videoExtList()} and ${SUB_EXT.join(', ')}.`
    : `No videos found in what you added. Supported: ${videoExtList()}.`
}

/** Filters for the open-file dialog. Dialog filters take extensions without dots. */
export function pickerFilters(kind: 'media' | 'subtitle' | 'video'): { name: string; extensions: string[] }[] {
  if (kind === 'subtitle') return [{ name: 'Subtitles', extensions: [...SUB_EXT] }]
  if (kind === 'video') return [{ name: 'Video', extensions: [...VIDEO_EXT] }]
  return [{ name: 'Videos and subtitles', extensions: [...VIDEO_EXT, ...SUB_EXT] }]
}

/**
 * Short container name for the file summary, from the probe's format name plus the file extension (the probe reports
 * MP4, MOV and 3GP identically, and MKV and WebM identically). Unknown containers show their probe name in capitals.
 */
export function containerLabel(container: string, path: string): string {
  const first = container.split(',')[0] ?? ''
  const ext = extensionOf(path)
  switch (first) {
    case 'matroska': return ext === 'webm' ? 'WebM' : 'MKV'
    case 'mov': return ext === 'mov' ? 'MOV' : ext === '3gp' || ext === '3g2' ? '3GP' : 'MP4'
    case 'avi': return 'AVI'
    case 'mpegts': return 'TS'
    case 'flv': return 'FLV'
    case 'asf': return ext === 'asf' ? 'ASF' : 'WMV'
    case 'mpeg': case 'mpegvideo': return ext === 'vob' ? 'VOB' : 'MPEG'
    case 'ogg': return 'OGV'
    case 'mxf': return 'MXF'
    default: return first.toUpperCase()
  }
}
