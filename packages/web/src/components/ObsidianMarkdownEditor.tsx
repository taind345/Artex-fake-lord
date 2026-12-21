import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from 'react'
import { EditorState, RangeSetBuilder, StateField, type Range } from '@codemirror/state'
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
  drawSelection,
  keymap,
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { X } from 'lucide-react'

export interface ObsidianEditorHandle {
  insertSnippet: (snippet: string) => void
  wrapSelection: (before: string, after: string, fallback: string) => void
}

interface ObsidianMarkdownEditorProps {
  value: string
  onChange: (next: string) => void
  onSave?: () => void
  onPasteImage?: (file: File | Blob, fileName?: string) => Promise<string | null>
}

function resolveReportImageUrl(raw: string): string {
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

function isRangeTouched(state: EditorState, from: number, to: number): boolean {
  for (const r of state.selection.ranges) {
    if (r.from <= to && r.to >= from) return true
  }
  return false
}

class BulletWidget extends WidgetType {
  constructor(private readonly checked: boolean | null) {
    super()
  }
  eq(other: BulletWidget): boolean {
    return this.checked === other.checked
  }
  toDOM(): HTMLElement {
    if (this.checked !== null) {
      const cb = document.createElement('input')
      cb.type = 'checkbox'
      cb.checked = this.checked
      cb.readOnly = true
      cb.className = 'cm-md-checkbox'
      return cb
    }
    const dot = document.createElement('span')
    dot.className = 'cm-md-bullet'
    return dot
  }
  ignoreEvent(): boolean {
    return true
  }
}

class HrWidget extends WidgetType {
  toDOM(): HTMLElement {
    const hr = document.createElement('div')
    hr.className = 'cm-md-hr'
    return hr
  }
}

class CodeBlockWidget extends WidgetType {
  constructor(
    private readonly lang: string,
    private readonly code: string,
    private readonly startPos: number
  ) {
    super()
  }
  eq(other: CodeBlockWidget): boolean {
    return this.lang === other.lang && this.code === other.code && this.startPos === other.startPos
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-codeblock'
    wrap.title = 'Nhấn vào nội dung để sửa raw Markdown'

    const header = document.createElement('div')
    header.className = 'cm-md-codeblock-header'

    const label = document.createElement('span')
    label.textContent = (this.lang || 'text').toUpperCase()
    header.appendChild(label)

    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'cm-md-copy-btn'
    btn.textContent = 'Copy'
    btn.addEventListener('mousedown', (e) => {
      e.preventDefault()
      e.stopPropagation()
    })
    btn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      void navigator.clipboard.writeText(this.code).then(() => {
        btn.textContent = 'Đã copy'
        window.setTimeout(() => {
          btn.textContent = 'Copy'
        }, 1400)
      })
    })
    header.appendChild(btn)

    const pre = document.createElement('pre')
    pre.className = 'cm-md-codeblock-pre'
    pre.textContent = this.code

    wrap.appendChild(header)
    wrap.appendChild(pre)

    wrap.addEventListener('mousedown', (e) => {
      if (e.target === btn) return
      const sel = window.getSelection()?.toString()
      if (sel && sel.length > 0) return
      // Move cursor into raw block on click (preserving drag-select on double/drag)
      window.setTimeout(() => {
        const afterSel = window.getSelection()?.toString()
        if (afterSel && afterSel.length > 0) return
        view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, this.startPos) } })
        view.focus()
      }, 0)
    })
    return wrap
  }
  ignoreEvent(): boolean {
    return true
  }
}

class TableWidget extends WidgetType {
  constructor(
    private readonly headers: string[],
    private readonly rows: string[][],
    private readonly startPos: number
  ) {
    super()
  }
  eq(other: TableWidget): boolean {
    return (
      this.startPos === other.startPos &&
      JSON.stringify(this.headers) === JSON.stringify(other.headers) &&
      JSON.stringify(this.rows) === JSON.stringify(other.rows)
    )
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-table-wrap'
    wrap.title = 'Nhấn vào bảng để sửa raw Markdown'

    const table = document.createElement('table')
    table.className = 'cm-md-table'

    const thead = document.createElement('thead')
    const htr = document.createElement('tr')
    for (const h of this.headers) {
      const th = document.createElement('th')
      th.textContent = h
      htr.appendChild(th)
    }
    thead.appendChild(htr)
    table.appendChild(thead)

    const tbody = document.createElement('tbody')
    for (const r of this.rows) {
      const tr = document.createElement('tr')
      for (let ci = 0; ci < this.headers.length; ci++) {
        const td = document.createElement('td')
        td.textContent = r[ci] ?? ''
        tr.appendChild(td)
      }
      tbody.appendChild(tr)
    }
    table.appendChild(tbody)
    wrap.appendChild(table)

    wrap.addEventListener('click', () => {
      const sel = window.getSelection()?.toString()
      if (sel && sel.length > 0) return
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, this.startPos) } })
      view.focus()
    })
    return wrap
  }
  ignoreEvent(): boolean {
    return true
  }
}

class ImageWidget extends WidgetType {
  constructor(
    private readonly alt: string,
    private readonly src: string,
    private readonly startPos: number,
    private readonly onOpenLightbox: (src: string, alt: string) => void
  ) {
    super()
  }
  eq(other: ImageWidget): boolean {
    return this.alt === other.alt && this.src === other.src && this.startPos === other.startPos
  }
  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement('div')
    wrap.className = 'cm-md-image-wrap'

    const img = document.createElement('img')
    img.src = this.src
    img.alt = this.alt || 'screenshot'
    img.className = 'cm-md-image'
    img.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      this.onOpenLightbox(this.src, this.alt || 'screenshot')
    })
    wrap.appendChild(img)

    const editBtn = document.createElement('button')
    editBtn.type = 'button'
    editBtn.className = 'cm-md-image-edit'
    editBtn.textContent = 'Sửa raw'
    editBtn.addEventListener('click', (e) => {
      e.preventDefault()
      e.stopPropagation()
      view.dispatch({ selection: { anchor: Math.min(view.state.doc.length, this.startPos) } })
      view.focus()
    })
    wrap.appendChild(editBtn)

    if (this.alt) {
      const cap = document.createElement('div')
      cap.className = 'cm-md-image-cap'
      cap.textContent = this.alt
      wrap.appendChild(cap)
    }

    return wrap
  }
  ignoreEvent(): boolean {
    return true
  }
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((c) => c.trim())
}

function addInlineDecorations(
  ranges: Array<Range<Decoration>>,
  lineText: string,
  lineFrom: number
): void {
  const re =
    /(`([^`]+)`|\*\*([^*]+)\*\*|~~([^~]+)~~|\*([^*]+)\*|\[([^\]]+)\]\(([^)]+)\))/g
  let m: RegExpExecArray | null
  let lastEnd = 0
  while ((m = re.exec(lineText)) !== null) {
    if (m.index < lastEnd) continue
    const start = lineFrom + m.index
    const end = start + m[0].length

    if (m[2] !== undefined) {
      // `code`
      ranges.push(Decoration.replace({}).range(start, start + 1))
      ranges.push(Decoration.mark({ class: 'cm-md-code' }).range(start + 1, end - 1))
      ranges.push(Decoration.replace({}).range(end - 1, end))
    } else if (m[3] !== undefined) {
      // **bold**
      ranges.push(Decoration.replace({}).range(start, start + 2))
      ranges.push(Decoration.mark({ class: 'cm-md-bold' }).range(start + 2, end - 2))
      ranges.push(Decoration.replace({}).range(end - 2, end))
    } else if (m[4] !== undefined) {
      // ~~strike~~
      ranges.push(Decoration.replace({}).range(start, start + 2))
      ranges.push(Decoration.mark({ class: 'cm-md-strike' }).range(start + 2, end - 2))
      ranges.push(Decoration.replace({}).range(end - 2, end))
    } else if (m[5] !== undefined) {
      // *italic*
      ranges.push(Decoration.replace({}).range(start, start + 1))
      ranges.push(Decoration.mark({ class: 'cm-md-italic' }).range(start + 1, end - 1))
      ranges.push(Decoration.replace({}).range(end - 1, end))
    } else if (m[6] !== undefined && m[7] !== undefined) {
      // [label](url)
      const labelLen = m[6].length
      ranges.push(Decoration.replace({}).range(start, start + 1))
      ranges.push(Decoration.mark({ class: 'cm-md-link' }).range(start + 1, start + 1 + labelLen))
      ranges.push(Decoration.replace({}).range(start + 1 + labelLen, end))
    }
    lastEnd = m.index + m[0].length
  }
}

function buildLivePreviewDecorations(
  state: EditorState,
  onOpenLightbox: (src: string, alt: string) => void
): DecorationSet {
  const doc = state.doc
  const ranges: Array<Range<Decoration>> = []
  let lineNum = 1

  while (lineNum <= doc.lines) {
    const line = doc.line(lineNum)
    const text = line.text

    // 1. Fenced code block
    if (text.trim().startsWith('```')) {
      const lang = text.trim().slice(3).trim()
      const startLine = line
      const codeLines: string[] = []
      let endLine = line
      lineNum += 1
      while (lineNum <= doc.lines) {
        const cur = doc.line(lineNum)
        endLine = cur
        lineNum += 1
        if (cur.text.trim().startsWith('```')) break
        codeLines.push(cur.text)
      }
      if (!isRangeTouched(state, startLine.from, endLine.to)) {
        ranges.push(
          Decoration.replace({
            widget: new CodeBlockWidget(lang, codeLines.join('\n'), startLine.from),
            block: true,
          }).range(startLine.from, endLine.to)
        )
      }
      continue
    }

    // 2. Pipe table block
    if (
      text.includes('|') &&
      lineNum + 1 <= doc.lines &&
      /^\s*\|?\s*[-:]+(\s*\|\s*[-:]+)+\s*\|?\s*$/.test(doc.line(lineNum + 1).text)
    ) {
      const headers = splitTableRow(text)
      const startLine = line
      let endLine = doc.line(lineNum + 1)
      const rows: string[][] = []
      lineNum += 2
      while (lineNum <= doc.lines) {
        const cur = doc.line(lineNum)
        if (!cur.text.trim() || !cur.text.includes('|')) break
        rows.push(splitTableRow(cur.text))
        endLine = cur
        lineNum += 1
      }
      if (!isRangeTouched(state, startLine.from, endLine.to)) {
        ranges.push(
          Decoration.replace({
            widget: new TableWidget(headers, rows, startLine.from),
            block: true,
          }).range(startLine.from, endLine.to)
        )
      }
      continue
    }

    const touched = isRangeTouched(state, line.from, line.to)

    // 3. Standalone image line
    const imgMatch = text.match(/^\s*!\[([^\]]*)\]\(([^)]+)\)\s*$/)
    if (imgMatch && !touched) {
      const src = resolveReportImageUrl(imgMatch[2])
      if (src) {
        ranges.push(
          Decoration.replace({
            widget: new ImageWidget(imgMatch[1], src, line.from, onOpenLightbox),
          }).range(line.from, line.to)
        )
        lineNum += 1
        continue
      }
    }

    // 4. Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(text) && !touched) {
      ranges.push(Decoration.replace({ widget: new HrWidget() }).range(line.from, line.to))
      lineNum += 1
      continue
    }

    // 5. Headings H1-H6
    const hMatch = text.match(/^(#{1,6})(\s+)/)
    if (hMatch) {
      const level = hMatch[1].length
      ranges.push(Decoration.line({ class: `cm-md-h${level}` }).range(line.from))
      if (!touched) {
        ranges.push(Decoration.replace({}).range(line.from, line.from + hMatch[0].length))
        addInlineDecorations(ranges, text.slice(hMatch[0].length), line.from + hMatch[0].length)
      }
      lineNum += 1
      continue
    }

    // 6. Blockquote
    const qMatch = text.match(/^(\s*>\s?)/)
    if (qMatch) {
      ranges.push(Decoration.line({ class: 'cm-md-quote' }).range(line.from))
      if (!touched) {
        ranges.push(Decoration.replace({}).range(line.from, line.from + qMatch[0].length))
        addInlineDecorations(ranges, text.slice(qMatch[0].length), line.from + qMatch[0].length)
      }
      lineNum += 1
      continue
    }

    // 7. Unordered list & task checkboxes
    const listMatch = text.match(/^(\s*)([-*+]\s+)(?:\[( |x|X)\]\s+)?/)
    if (listMatch && !touched) {
      const indentLen = listMatch[1].length
      const markerStart = line.from + indentLen
      const markerEnd = line.from + listMatch[0].length
      const checked =
        listMatch[3] !== undefined ? listMatch[3].toLowerCase() === 'x' : null
      ranges.push(
        Decoration.replace({ widget: new BulletWidget(checked) }).range(markerStart, markerEnd)
      )
      addInlineDecorations(ranges, text.slice(listMatch[0].length), markerEnd)
      lineNum += 1
      continue
    }

    // 8. Normal line inline preview
    if (!touched) {
      addInlineDecorations(ranges, text, line.from)
    }
    lineNum += 1
  }

  // Sort strictly by (from, startSide, to) so CodeMirror RangeSetBuilder never throws
  ranges.sort((a, b) => {
    if (a.from !== b.from) return a.from - b.from
    if (a.value.startSide !== b.value.startSide) return a.value.startSide - b.value.startSide
    return a.to - b.to
  })

  const builder = new RangeSetBuilder<Decoration>()
  for (const r of ranges) {
    builder.add(r.from, r.to, r.value)
  }
  return builder.finish()
}

export const ObsidianMarkdownEditor = forwardRef<ObsidianEditorHandle, ObsidianMarkdownEditorProps>(
  function ObsidianMarkdownEditor({ value, onChange, onSave, onPasteImage }, ref) {
    const containerRef = useRef<HTMLDivElement | null>(null)
    const viewRef = useRef<EditorView | null>(null)
    const onChangeRef = useRef(onChange)
    const onSaveRef = useRef(onSave)
    const onPasteImageRef = useRef(onPasteImage)
    const [lightbox, setLightbox] = useState<{ src: string; alt: string } | null>(null)

    onChangeRef.current = onChange
    onSaveRef.current = onSave
    onPasteImageRef.current = onPasteImage

    useImperativeHandle(ref, () => ({
      insertSnippet: (snippet: string) => {
        const view = viewRef.current
        if (!view) return
        const { from, to } = view.state.selection.main
        view.dispatch({
          changes: { from, to, insert: snippet },
          selection: { anchor: from + snippet.length },
        })
        view.focus()
      },
      wrapSelection: (before: string, after: string, fallback: string) => {
        const view = viewRef.current
        if (!view) return
        const { from, to } = view.state.selection.main
        const selected = view.state.sliceDoc(from, to) || fallback
        view.dispatch({
          changes: { from, to, insert: `${before}${selected}${after}` },
          selection: { anchor: from + before.length, head: from + before.length + selected.length },
        })
        view.focus()
      },
    }))

    useEffect(() => {
      if (!containerRef.current) return

      const openLightbox = (src: string, alt: string) => setLightbox({ src, alt })

      const livePreviewField = StateField.define<DecorationSet>({
        create: (state) => buildLivePreviewDecorations(state, openLightbox),
        update: (deco, tr) => {
          if (tr.docChanged || tr.selection) {
            return buildLivePreviewDecorations(tr.state, openLightbox)
          }
          return deco.map(tr.changes)
        },
        provide: (f) => EditorView.decorations.from(f),
      })

      const handleImagePasteOrDrop = (file: File | Blob, fileName: string, view: EditorView) => {
        const fn = onPasteImageRef.current
        if (!fn) return
        void fn(file, fileName).then((url) => {
          if (!url) return
          const now = new Date()
          const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
          const snippet = `\n![screenshot-${stamp}](${url})\n`
          const { from, to } = view.state.selection.main
          view.dispatch({
            changes: { from, to, insert: snippet },
            selection: { anchor: from + snippet.length },
          })
          view.focus()
        })
      }

      const startState = EditorState.create({
        doc: value,
        extensions: [
          history(),
          drawSelection(),
          EditorView.lineWrapping,
          keymap.of([
            {
              key: 'Mod-s',
              run: () => {
                onSaveRef.current?.()
                return true
              },
            },
            ...defaultKeymap,
            ...historyKeymap,
          ]),
          livePreviewField,
          EditorView.updateListener.of((update) => {
            if (update.docChanged) {
              onChangeRef.current(update.state.doc.toString())
            }
          }),
          EditorView.domEventHandlers({
            paste: (e, view) => {
              const items = Array.from(e.clipboardData?.items || [])
              const imgItem = items.find((it) => it.type.startsWith('image/'))
              if (!imgItem) return false
              const file = imgItem.getAsFile()
              if (!file) return false
              e.preventDefault()
              handleImagePasteOrDrop(file, `clipboard-${Date.now()}.png`, view)
              return true
            },
            drop: (e, view) => {
              const file = Array.from(e.dataTransfer?.files || []).find((f) => f.type.startsWith('image/'))
              if (!file) return false
              e.preventDefault()
              handleImagePasteOrDrop(file, file.name, view)
              return true
            },
          }),
        ],
      })

      const view = new EditorView({
        state: startState,
        parent: containerRef.current,
      })
      viewRef.current = view

      return () => {
        view.destroy()
        viewRef.current = null
      }
    }, [])

    // Sync external document changes (switching reports or AI live disk update)
    useEffect(() => {
      const view = viewRef.current
      if (!view) return
      const current = view.state.doc.toString()
      if (value !== current) {
        view.dispatch({
          changes: { from: 0, to: current.length, insert: value },
        })
      }
    }, [value])

    return (
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden bg-[#fdfaf3]">
        <div
          ref={containerRef}
          className="cm-apilens-editor min-h-0 flex-1 overflow-y-auto px-6 py-4"
        />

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
            <div
              className="flex max-h-[90vh] max-w-[92vw] flex-col items-center gap-2"
              onClick={(e) => e.stopPropagation()}
            >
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
)
