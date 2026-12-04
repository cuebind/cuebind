/** Global flags added to every job: no prompts, never overwrite, machine-readable progress on stdout. */
export const GLOBAL_FLAGS = ['-hide_banner', '-nostdin', '-n', '-progress', 'pipe:1', '-nostats']

export function buildFullArgs(args: string[]): string[] {
  return [...GLOBAL_FLAGS, ...args]
}

/** DISPLAY ONLY (for "Show command"). Jobs are always spawned with an args array, never this string. */
export function formatCommand(exe: string, args: string[]): string {
  const q = (a: string) => (/^[A-Za-z0-9_@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/"/g, '\\"')}"`)
  return [exe, ...args].map(q).join(' ')
}

/** Turns raw ffmpeg stderr into a one-line explanation a normal person can act on. Order matters: most specific first. */
export function friendlyError(stderr: string, fallback = 'This job could not be completed. Try again, or choose a different format.'): string {
  const t = stderr.toLowerCase()
  if (t.includes('no space left') || t.includes('disk quota')) return 'The output drive is full. Free some space or choose another output folder.'
  if (t.includes('permission denied') || t.includes('operation not permitted') || t.includes('access is denied'))
    return 'Cuebind could not write to that folder. Pick an output folder you have access to.'
  if (t.includes('file name too long') || t.includes('filename too long'))
    return 'The output file name is too long for Windows. Choose a shorter output folder path.'
  if (t.includes('too large to be a subtitle')) return 'This subtitle file is too large to be a subtitle file.'
  if (t.includes('moov atom not found')) return 'This video is incomplete (it may still be downloading, or the download was interrupted).'
  // Protected files fail with generic read errors, so they are recognised first. They are out of scope (no copy-protection is bypassed).
  if (/\b(drm|encrypted|encryption)\b/.test(t)) return 'This file is copy-protected or encrypted, so it cannot be converted.'
  if (t.includes('invalid data found')) return 'This file looks damaged or is not a supported video.'
  if (t.includes('could not read this file')) return 'Cuebind could not read this file. It may be damaged or not a video.'
  if (t.includes('could not find codec parameters')) return 'Cuebind could not work out what is inside this file. It may be damaged, or an unusual kind of video.'
  // A video or audio type that cannot be read at all (as opposed to "cannot be written", which is handled further down).
  if (/decoder .*not found|unknown decoder|no decoder|decoding is not supported/.test(t)) return 'Cuebind cannot read the video or audio in this file, so it cannot be converted.'
  // A subtitle file that cannot be loaded makes the burn-in filter fail to start.
  if ((t.includes('error initializing filter') || t.includes('error reinitializing filters') || t.includes('error parsing a filter description')) && t.includes('subtitles'))
    return 'The subtitle file could not be used. Click Fix… on it and try a different text encoding, or check that the file is a normal subtitle file.'
  if (t.includes('matches no streams') || t.includes('output file does not contain any stream'))
    return 'A track that was expected in this video could not be found. Remove the file from the list, add it again and retry.'
  // A missing file also prints "Error opening input", so this must come before the generic "can't open" case below.
  if (t.includes('no such file or directory') || t.includes('the system cannot find'))
    return 'A file could not be found. It may have been moved or deleted.'
  if (t.includes('error opening input')) return 'This file could not be opened. It may be damaged or not a supported video.'
  // Limits of the chosen format (MPEG, H.263, MP3, ... are strict). The converter normally prevents these; this is the safety net.
  if (t.includes('unknown timestamp') || t.includes('timestamps are unset'))
    return 'This file has missing or damaged timing information, so it could not be converted. Try a different output format.'
  // Progress lines contain "fps=" (with an equals sign), so look only at lines that talk about a frame rate being unsupported.
  const rateLine = t.split('\n').some((l) => /frame ?rate|fps(?!=)/.test(l) && /(does not support|not supported|invalid)/.test(l))
  if (rateLine)
    return 'This format only allows certain frame rates, and this video uses a different one. Choose another format.'
  if (t.includes('not divisible by') || t.includes('picture size') || t.includes('dimensions') && t.includes('not'))
    return 'The picture size of this video is not supported by the chosen format. Choose another format.'
  if (t.includes('channel layout') || t.includes('channel count') || t.includes('too many channels') || t.includes('invalid number of channels'))
    return 'The audio in this video has more channels than the chosen format can hold. Choose MKV or MP4.'
  if (t.includes('sample rate') && (t.includes('not supported') || t.includes('unsupported') || t.includes('invalid')))
    return 'The audio sample rate of this video is not supported by the chosen format. Choose MKV or MP4.'
  if (t.includes('too many packets buffered')) return 'One of the tracks in this video is out of step with the others and cannot be stored in the chosen format. Try MKV instead.'
  if (t.includes('unknown encoder') || t.includes('encoder not found')) return 'A required component is missing. Reinstall Cuebind.'
  if (t.includes('could not write header') || t.includes('not currently supported in container') || t.includes('unable to find a suitable output format') ||
      t.includes('could not find tag for codec') || t.includes('incompatible with output codec id'))
    return 'One of the streams cannot be stored in the chosen container. Try MKV instead.'
  if (t.includes('input/output error') || t.includes('i/o error')) return 'Reading or writing a file failed. A drive or network share may have been disconnected.'
  return fallback
}
