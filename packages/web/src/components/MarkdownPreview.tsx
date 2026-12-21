import { useState, type ReactNode } from 'react'
import { Check, Copy, X } from 'lucide-react'

function defaultResolveImageUrl(raw: string): string {
  const url = raw.trim()
  if (url.startsWith('./assets/')) {
    return `/api/reports/assets/${encodeURIComponent(url.slice('./assets/'.length))}`
  }
  if (url.startsWith('assets/')) {
    return `/api/reports/assets/${encodeURIComponent(url.slice('assets/'.length))}`
  }
  if (
    url.startsWith('/api/') ||
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('data:image/')
  ) {
    return url
  }
  return ''
}

function isSafeHref(raw: string): boolean {
  const u = raw.trim().toLowerCase()
  return u.startsWith('http://') || u.startsWith('https://') || u.startsWith('/') || u.startsWith('#')
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false)

  const handleCopy = () => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    })
  }

  return (
    <div className="my-3 overflow-hidden rounded-xl border-2 border-[#facc15]/60 bg-[#0c0e13]">
      <div className="flex items-center justify-between gap-2 border-b border-[#334155] bg-[#151821] px-3 py-1">
        <span className="font-mono text-[10px] font-bold uppercase text-[#facc15]">
          {lang || 'text'}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="flex items-center gap-1 rounded border border-[#facc15]/60 bg-[#0c0e13] px-2 py-0.5 font-mono text-[10px] font-bold text-[#facc15] transition hover:bg-[#facc15] hover:text-[#0c0e13]"
          title="Copy đoạn code này"
        >
          {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
          {copied ? 'Đã copy' : 'Copy'}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 font-mono text-[11.5px] leading-relaxed text-[#f8fafc]">
        {code}
      </pre>
    </div>
  )
}

function renderInline(
  text: string,
  onOpenImage: (src: string, alt: string) => void,
  resolveImg: (raw: string) => string,
  keyPrefix: string
): ReactNode[] {
  const nodes: ReactNode[] = []
  const re =
    /(!\[([^\]]*)\]\(([^)]+)\)|\[([^\]]+)\]\(([^)]+)\)|`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*)/g
  let last = 0
  let m: RegExpExecArray | null
  let idx = 0

  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      nodes.push(text.slice(last, m.index))
    }
    const k = `${keyPrefix}-${idx++}`
    if (m[2] !== undefined || (m[0].startsWith('![') && m[3] !== undefined)) {
      const alt = m[2] ?? ''
      const src = resolveImg(m[3] ?? '')
      if (src) {
        nodes.push(
          <figure key={k} className="my-3 inline-block max-w-full">
            <img
              src={src}
              alt={alt || 'screenshot'}
              onClick={() => onOpenImage(src, alt || 'screenshot')}
              className="sketch-card max-h-[420px] max-w-full cursor-zoom-in bg-white object-contain"
            />
            {alt && (
              <figcaption className="mt-1 text-center font-mono text-[10.5px] text-[#64748b]">
                {alt}
              </figcaption>
            )}
          </figure>
        )
      } else {
        nodes.push(m[0])
      }
    } else if (m[4] !== undefined && m[5] !== undefined) {
      const label = m[4]
      const href = m[5].trim()
      if (isSafeHref(href)) {
        nodes.push(
          <a
            key={k}
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="font-semibold text-[#38bdf8] underline decoration-dashed underline-offset-2 hover:text-[#facc15]"
          >
            {label}
          </a>
        )
      } else {
        nodes.push(label)
      }
    } else if (m[6] !== undefined) {
      nodes.push(
        <code
          key={k}
          className="break-words rounded border border-[#334155]/35 bg-[#f5efe2] px-1 py-0.5 font-mono text-[11.5px] font-semibold text-[#1e293b]"
        >
          {m[6]}
        </code>
      )
    } else if (m[7] !== undefined) {
      nodes.push(
        <strong key={k} className="font-extrabold">
          {renderInline(m[7], onOpenImage, resolveImg, `${k}b`)}
        </strong>
      )
    } else if (m[8] !== undefined) {
      nodes.push(
        <del key={k} className="opacity-70">
          {m[8]}
        </del>
      )
    } else if (m[9] !== undefined) {
      nodes.push(
        <em key={k} className="italic">
          {m[9]}
        </em>
      )
    }
    last = m.index + m[0].length
  }
  if (last < text.length) {
    nodes.push(text.slice(last))
  }
  return nodes
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

export function MarkdownPreview({
  content,
  resolveImage,
}: {
  content: string
  resolveImage?: (rawUrl: string) => string
}) {
  const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)
  const resolveImg = resolveImage ?? defaultResolveImageUrl

  const lines = content.replace(/\r\n/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let i = 0

  while (i < lines.length) {
    const line = lines[i]

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim()
      const buf: string[] = []
      i += 1
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        buf.push(lines[i])
        i += 1
      }
      i += 1
      blocks.push(<CodeBlock key={`code-${i}`} lang={lang} code={buf.join('\n')} />)
      continue
    }

    // Blank line
    if (!line.trim()) {
      i += 1
      continue
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} className="my-4 border-t-2 border-dashed border-[#cbd5e1]" />)
      i += 1
      continue
    }

    // Headings H1 - H6
    const hMatch = line.match(/^(#{1,6})\s+(.*)$/)
    if (hMatch) {
      const level = hMatch[1].length
      const txt = hMatch[2]
      const cls =
        level === 1
          ? 'font-display mt-4 mb-2 border-b-2 border-[#facc15] pb-1 text-xl font-bold text-[#1e293b]'
          : level === 2
          ? 'font-display mt-4 mb-1.5 text-lg font-bold text-[#1e293b]'
          : level === 3
          ? 'font-display mt-3 mb-1 text-base font-bold text-[#1e293b]'
          : level === 4
          ? 'font-display mt-2.5 mb-1 text-sm font-bold text-[#1e293b]'
          : level === 5
          ? 'font-display mt-2 mb-0.5 text-[13px] font-bold text-[#475569]'
          : 'font-display mt-2 mb-0.5 text-xs font-bold uppercase tracking-wide text-[#64748b]'
      blocks.push(
        <div key={`h-${i}`} className={cls}>
          {renderInline(txt, (src, alt) => setLightbox({ src, alt }), resolveImg, `h-${i}`)}
        </div>
      )
      i += 1
      continue
    }

    // Blockquote
    if (line.trim().startsWith('>')) {
      const buf: string[] = []
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        buf.push(lines[i].trim().replace(/^>\s?/, ''))
        i += 1
      }
      blocks.push(
        <blockquote
          key={`bq-${i}`}
          className="my-2.5 rounded-r-xl border-l-4 border-[#facc15] bg-[#f5efe2] px-3.5 py-2 text-[13px] italic text-[#334155]"
        >
          {buf.map((b, bi) => (
            <div key={bi}>
              {renderInline(b, (src, alt) => setLightbox({ src, alt }), resolveImg, `bq-${i}-${bi}`)}
            </div>
          ))}
        </blockquote>
      )
      continue
    }

    // Pipe Table
    if (
      line.includes('|') &&
      i + 1 < lines.length &&
      /^\s*\|?\s*[-:]+(\s*\|\s*[-:]+)+\s*\|?\s*$/.test(lines[i + 1])
    ) {
      const headers = splitTableRow(line)
      i += 2
      const rows: string[][] = []
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      blocks.push(
        <div key={`tbl-${i}`} className="sketch-card my-3 overflow-x-auto bg-[#fffdf8]">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="border-b-2 border-[#1e293b] bg-[#fef9c3] text-[#0c0e13]">
              <tr>
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2 font-display font-bold">
                    {renderInline(h, (src, alt) => setLightbox({ src, alt }), resolveImg, `th-${i}-${hi}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-dashed divide-[#cbd5e1]">
              {rows.map((r, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-1.5 text-[#1e293b]">
                      {renderInline(r[ci] ?? '', (src, alt) => setLightbox({ src, alt }), resolveImg, `t-${i}-${ri}-${ci}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )
      continue
    }

    // Unordered list (preserving indentation & task checkboxes)
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: Array<{ indent: number; checked: boolean | null; text: string }> = []
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        const leading = lines[i].match(/^(\s*)/)?.[1].replace(/\t/g, '  ').length ?? 0
        const body = lines[i].replace(/^\s*[-*+]\s+/, '')
        const taskMatch = body.match(/^\[( |x|X)\]\s+(.*)$/)
        if (taskMatch) {
          items.push({
            indent: Math.floor(leading / 2),
            checked: taskMatch[1].toLowerCase() === 'x',
            text: taskMatch[2],
          })
        } else {
          items.push({ indent: Math.floor(leading / 2), checked: null, text: body })
        }
        i += 1
      }
      blocks.push(
        <ul key={`ul-${i}`} className="my-2 space-y-1 text-[13px] text-[#1e293b]">
          {items.map((it, ii) => (
            <li
              key={ii}
              className="flex items-start gap-2"
              style={{ paddingLeft: `${it.indent * 18}px` }}
            >
              {it.checked !== null ? (
                <input
                  type="checkbox"
                  checked={it.checked}
                  readOnly
                  className="mt-1 h-3.5 w-3.5 shrink-0 accent-[#facc15]"
                />
              ) : (
                <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-[#facc15]" />
              )}
              <span className={`min-w-0 flex-1 ${it.checked ? 'line-through opacity-70' : ''}`}>
                {renderInline(it.text, (src, alt) => setLightbox({ src, alt }), resolveImg, `ul-${i}-${ii}`)}
              </span>
            </li>
          ))}
        </ul>
      )
      continue
    }

    // Ordered list (preserving indentation)
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: Array<{ indent: number; num: string; text: string }> = []
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        const leading = lines[i].match(/^(\s*)/)?.[1].replace(/\t/g, '  ').length ?? 0
        const m = lines[i].match(/^\s*(\d+)\.\s+(.*)$/)
        items.push({
          indent: Math.floor(leading / 2),
          num: m?.[1] || '1',
          text: m?.[2] || '',
        })
        i += 1
      }
      blocks.push(
        <ol key={`ol-${i}`} className="my-2 space-y-1 text-[13px] text-[#1e293b]">
          {items.map((it, ii) => (
            <li
              key={ii}
              className="flex items-start gap-2"
              style={{ paddingLeft: `${it.indent * 18}px` }}
            >
              <span className="shrink-0 font-mono text-[11.5px] font-bold text-[#64748b]">
                {it.num}.
              </span>
              <span className="min-w-0 flex-1">
                {renderInline(it.text, (src, alt) => setLightbox({ src, alt }), resolveImg, `ol-${i}-${ii}`)}
              </span>
            </li>
          ))}
        </ol>
      )
      continue
    }

    // Paragraph (stop before blank line, heading H1-H6, code fence, quote, list, hr, or table)
    const pLines: string[] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith('```') &&
      !lines[i].trim().startsWith('>') &&
      !/^(#{1,6})\s+/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !/^\s*([-*_])\1{2,}\s*$/.test(lines[i])
    ) {
      if (
        lines[i].includes('|') &&
        i + 1 < lines.length &&
        /^\s*\|?\s*[-:]+(\s*\|\s*[-:]+)+\s*\|?\s*$/.test(lines[i + 1])
      ) {
        break
      }
      pLines.push(lines[i])
      i += 1
    }
    blocks.push(
      <p key={`p-${i}`} className="my-2 whitespace-pre-wrap text-[13px] leading-relaxed text-[#1e293b]">
        {renderInline(pLines.join('\n'), (src, alt) => setLightbox({ src, alt }), resolveImg, `p-${i}`)}
      </p>
    )
  }

  return (
    <div className="min-w-0 break-words">
      {blocks.length === 0 ? (
        <div className="py-8 text-center text-sm text-[#64748b]">
          Nội dung trống — bắt đầu viết Markdown hoặc dán ảnh bằng <b>Ctrl + V</b>.
        </div>
      ) : (
        blocks
      )}

      {lightbox && (
        <div
          onClick={() => setLightbox(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6 backdrop-blur-sm"
        >
          <button
            onClick={() => setLightbox(null)}
            className="sketch-btn fixed right-5 top-5 bg-[#facc15] p-2 text-[#0c0e13]"
            title="Đóng"
          >
            <X className="h-5 w-5" />
          </button>
          <div className="flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-2" onClick={(e) => e.stopPropagation()}>
            <img
              src={lightbox.src}
              alt={lightbox.alt}
              className="sketch-card max-h-[82vh] max-w-[90vw] bg-white object-contain"
            />
            <span className="font-mono text-xs text-white/90">{lightbox.alt}</span>
          </div>
        </div>
      )}
    </div>
  )
}
