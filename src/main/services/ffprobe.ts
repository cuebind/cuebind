import { execFile } from 'node:child_process'
import type { MediaInfo, StreamDetail } from '@shared/types'

interface RawStream {
  index?: number; codec_type?: string; codec_name?: string; width?: number; height?: number
  avg_frame_rate?: string; channels?: number; tags?: Record<string, string>
  disposition?: Record<string, number>
  pix_fmt?: string; field_order?: string; bits_per_raw_sample?: string; color_transfer?: string
  sample_rate?: string; channel_layout?: string; bit_rate?: string
}
interface RawProbe {
  format?: { format_name?: string; duration?: string; size?: string; bit_rate?: string }
  streams?: RawStream[]
  chapters?: unknown[]
}

const num = (v: string | undefined): number | null => {
  const n = v === undefined ? NaN : Number(v)
  return Number.isFinite(n) ? n : null
}

/** A bit rate the probe reported, or null when it is missing or not above 0 (some demuxers report "0" for unknown). */
const positive = (v: string | undefined): number | null => {
  const n = num(v)
  return n !== null && n > 0 ? n : null
}

function parseFps(r: string | undefined): number | null {
  const m = /^(\d+)\/(\d+)$/.exec(r ?? '')
  if (!m || Number(m[2]) === 0) return null
  return Math.round((Number(m[1]) / Number(m[2])) * 100) / 100
}

const STREAM_TYPE: Record<string, StreamDetail['type']> = { video: 'video', audio: 'audio', subtitle: 'subtitle', attachment: 'attachment', data: 'data' }

/** Pure: converts ffprobe's JSON into our compact summary. Cover-art "video" streams are ignored. */
/** Bit depth from the probe's explicit field, else from the pixel format name (yuv420p10le -> 10). */
function bitDepthOf(s: RawStream): number | null {
  const explicit = num(s.bits_per_raw_sample)
  if (explicit) return explicit
  const m = /(\d{2})(le|be)?$/.exec(s.pix_fmt ?? '')
  if (m && Number(m[1]) >= 9 && Number(m[1]) <= 16) return Number(m[1])
  return s.pix_fmt ? 8 : null
}

export function parseProbeJson(path: string, json: RawProbe): MediaInfo {
  const streams = json.streams ?? []
  const tag = (s: RawStream, k: string) => s.tags?.[k] ?? s.tags?.[k.toUpperCase()] ?? null
  const v = streams.find((s) => s.codec_type === 'video' && !s.disposition?.['attached_pic'])
  const audioStreams = streams.filter((s) => s.codec_type === 'audio')
  return {
    detail: {
      video: v ? { pixFmt: v.pix_fmt ?? null, bitDepth: bitDepthOf(v), fieldOrder: v.field_order ?? null, colorTransfer: v.color_transfer ?? null } : null,
      audio: audioStreams.map((s) => ({ sampleRate: num(s.sample_rate), channelLayout: s.channel_layout ?? null, isDefault: s.disposition?.['default'] === 1 })),
      chapters: json.chapters?.length ?? 0,
      attachedPics: streams.filter((s) => s.codec_type === 'video' && s.disposition?.['attached_pic']).length,
      attachments: streams.filter((s) => s.codec_type === 'attachment').length
    },
    path,
    container: json.format?.format_name ?? 'unknown',
    durationSec: num(json.format?.duration),
    sizeBytes: num(json.format?.size),
    bitrate: num(json.format?.bit_rate),
    video: v ? { codec: v.codec_name ?? 'unknown', width: v.width ?? null, height: v.height ?? null, fps: parseFps(v.avg_frame_rate) } : null,
    audio: streams.filter((s) => s.codec_type === 'audio')
      .map((s) => ({ codec: s.codec_name ?? 'unknown', language: tag(s, 'language'), channels: s.channels ?? null, bitrate: positive(s.bit_rate) })),
    subtitles: streams.filter((s) => s.codec_type === 'subtitle')
      .map((s) => ({ index: s.index ?? streams.indexOf(s), codec: s.codec_name ?? 'unknown', language: tag(s, 'language'), title: tag(s, 'title') })),
    streams: streams.flatMap((s, i): StreamDetail[] => {
      const type = STREAM_TYPE[s.codec_type ?? '']
      return type ? [{ index: s.index ?? i, type, codec: s.codec_name ?? 'unknown', language: tag(s, 'language'), title: tag(s, 'title'), isDefault: s.disposition?.['default'] === 1 }] : []
    })
  }
}

export function probeFile(ffprobePath: string, filePath: string): Promise<MediaInfo> {
  return new Promise((resolve, reject) => {
    execFile(
      ffprobePath,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', filePath],
      { maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) return reject(new Error(stderr.trim() || err.message))
        try { resolve(parseProbeJson(filePath, JSON.parse(stdout) as RawProbe)) }
        catch { reject(new Error('Could not read this file')) }
      }
    )
  })
}
