// Bridges the pure template engine and the job services: builds the context for one file and returns a unique output path.
import { basename, extname } from 'node:path'
import { episodeKey } from '@shared/matcher'
import {
  DEFAULT_TEMPLATES, formatDate, formatEpisode, maxStemLength, renderName, type NameContext, type NameTemplates, type TemplateOp
} from '@shared/nameTemplate'
import { uniqueOutput } from './outputName'

export type NameFields = Partial<Pick<NameContext, 'resolution' | 'vcodec' | 'format' | 'lang' | 'mode' | 'preset' | 'crf' | 'bitrate'>>

/** "1080p" from a height, '' when unknown. */
export const resolutionLabel = (height: number | null | undefined): string => (height && height > 0 ? `${height}p` : '')

/**
 * Picks the output path for one input file: renders the operation's template, then lets uniqueOutput add " (2)" etc.
 * when the name exists on disk or was already used earlier in the same batch (`taken`).
 */
export async function outputPathFor(opts: {
  op: TemplateOp
  templates?: NameTemplates
  input: string
  dir: string
  ext: string // with the dot
  taken: Set<string>
  fields?: NameFields
  now?: Date
}): Promise<string> {
  const name = basename(opts.input, extname(opts.input))
  const stem = renderName((opts.templates ?? DEFAULT_TEMPLATES)[opts.op], {
    operation: opts.op, name,
    format: opts.ext.replace(/^\./, '').toLowerCase(), // {format} defaults to the extension; Convert passes the format id ("mpeg", not "mpg")
    episode: formatEpisode(episodeKey(basename(opts.input))),
    date: formatDate(opts.now ?? new Date()),
    maxLength: maxStemLength(opts.dir, opts.ext),
    ...opts.fields
  })
  return uniqueOutput(opts.dir, stem, '', opts.ext, opts.taken)
}
