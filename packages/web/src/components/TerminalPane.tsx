import { useEffect, useRef } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import '@xterm/xterm/css/xterm.css'
import { ArrowDownToLine, Bot, ChevronDown, ChevronUp, ImagePlus, Sparkles, TerminalSquare, X } from 'lucide-react'
import { useLensStore } from '../stores/useLensStore.js'
import type { TerminalPreset } from '@apilens/shared'

export function TerminalPane() {
  const {
    terminals,
    activeTerminalId,
    setActiveTerminalId,
    spawnTerminal,
    killTerminal,
    workspaceRoot,
    pushToast,
  } = useLensStore()

  const hostRef = useRef<HTMLDivElement | null>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const imgInputRef = useRef<HTMLInputElement | null>(null)
  const activePresetRef = useRef<TerminalPreset>('powershell')
  activePresetRef.current = terminals.find((t) => t.id === activeTerminalId)?.preset ?? 'powershell'

  const uploadAndPasteImage = async (file: File) => {
    const term = termRef.current
    if (!term || !file.type.startsWith('image/')) return
    const dataUrl = await new Promise<string>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
      reader.onerror = () => resolve('')
      reader.readAsDataURL(file)
    })
    if (!dataUrl) return
    try {
      const res = await fetch('/api/workspace/paste-image', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ dataBase64: dataUrl, mimeType: file.type, fileName: file.name }),
      })
      if (!res.ok) {
        pushToast('Không lưu được ảnh vào Terminal', 'warn')
        return
      }
      const saved = (await res.json()) as { absPath: string; relPath: string }
      const snippet = activePresetRef.current === 'opencode' ? `${saved.relPath} ` : `"${saved.absPath}" `
      term.paste(snippet)
      term.focus()
      pushToast(`Đã lưu ảnh & dán đường dẫn: ${saved.relPath}`, 'success')
    } catch {
      pushToast('Lỗi upload ảnh vào Terminal', 'warn')
    }
  }

  const sendInput = (data: string) => {
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'input', data }))
    }
  }

  const scrollPage = (dir: 'up' | 'down' | 'bottom') => {
    const term = termRef.current
    if (!term) return
    const activeTerm = terminals.find((t) => t.id === activeTerminalId)
    const isAltBuffer = term.buffer.active.type === 'alternate' || activeTerm?.preset === 'opencode' || activeTerm?.preset === 'agy'

    if (dir === 'bottom') {
      if (isAltBuffer) sendInput('\x1b[F')
      term.scrollToBottom()
      return
    }
    if (isAltBuffer) {
      // Send PgUp / PgDn ANSI escape sequences so TUI apps like OpenCode scroll smoothly!
      sendInput(dir === 'up' ? '\x1b[5~' : '\x1b[6~')
    } else {
      term.scrollPages(dir === 'up' ? -1 : 1)
    }
  }

  useEffect(() => {
    const el = hostRef.current
    if (!el || !activeTerminalId) return

    const term = new Terminal({
      cursorBlink: true,
      fontSize: 13,
      lineHeight: 1.25,
      fontFamily: '"JetBrains Mono", "Cascadia Code", Consolas, monospace',
      scrollback: 8000,
      theme: {
        background: '#0c0e13',
        foreground: '#f8fafc',
        cursor: '#facc15',
        cursorAccent: '#0c0e13',
        selectionBackground: 'rgba(250, 204, 21, 0.32)',
        black: '#1e293b',
        red: '#fb7185',
        green: '#4ade80',
        yellow: '#facc15',
        blue: '#60a5fa',
        magenta: '#e879f9',
        cyan: '#22d3ee',
        white: '#f8fafc',
        brightBlack: '#64748b',
        brightRed: '#fda4af',
        brightGreen: '#86efac',
        brightYellow: '#fef08a',
        brightBlue: '#93c5fd',
        brightMagenta: '#f0abfc',
        brightCyan: '#67e8f9',
        brightWhite: '#ffffff',
      },
    })

    const fit = new FitAddon()
    const links = new WebLinksAddon()
    term.loadAddon(fit)
    term.loadAddon(links)
    term.open(el)

    // Handle Ctrl+C copy & Ctrl+V paste cleanly
    term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== 'keydown') return true
      if (ev.ctrlKey && ev.key.toLowerCase() === 'c' && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection())
        term.clearSelection()
        return false
      }
      if (ev.ctrlKey && ev.key.toLowerCase() === 'v') {
        // Let the native browser 'paste' event fire so both text & image clipboard work reliably!
        return false
      }
      if (ev.key === 'PageUp' && ev.shiftKey) {
        term.scrollPages(-1)
        return false
      }
      if (ev.key === 'PageDown' && ev.shiftKey) {
        term.scrollPages(1)
        return false
      }
      return true
    })

    // Ensure wheel scrolling always scrolls either normal buffer or sends wheel escape for TUI
    const handleWheel = (ev: WheelEvent) => {
      if (term.buffer.active.type === 'alternate') {
        ev.preventDefault()
        sendInput(ev.deltaY < 0 ? '\x1b[5~' : '\x1b[6~')
      }
    }
    // Capture-phase paste handler: handles BOTH text and images reliably on 127.0.0.1
    const handlePaste = (ev: ClipboardEvent) => {
      const items = Array.from(ev.clipboardData?.items ?? [])
      const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'))
      if (imgItem) {
        const file = imgItem.getAsFile()
        if (file) {
          ev.preventDefault()
          ev.stopPropagation()
          void uploadAndPasteImage(file)
          return
        }
      }
      const text = ev.clipboardData?.getData('text/plain')
      if (text) {
        ev.preventDefault()
        ev.stopPropagation()
        term.paste(text)
      }
    }
    const handleDragOver = (ev: DragEvent) => {
      if (Array.from(ev.dataTransfer?.types ?? []).includes('Files')) {
        ev.preventDefault()
      }
    }
    const handleDrop = (ev: DragEvent) => {
      const img = Array.from(ev.dataTransfer?.files ?? []).find((f) => f.type.startsWith('image/'))
      if (img) {
        ev.preventDefault()
        ev.stopPropagation()
        void uploadAndPasteImage(img)
      }
    }

    el.addEventListener('paste', handlePaste, true)
    el.addEventListener('dragover', handleDragOver)
    el.addEventListener('drop', handleDrop)
    el.addEventListener('wheel', handleWheel, { passive: false })

    termRef.current = term
    fitRef.current = fit

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    const ws = new WebSocket(`${proto}//${window.location.host}/ws/terminal/${encodeURIComponent(activeTerminalId)}`)
    wsRef.current = ws

    const sendResize = () => {
      try {
        fit.fit()
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }))
        }
      } catch {}
    }

    ws.onopen = () => {
      sendResize()
      term.focus()
    }

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as { type: string; data?: string; exitCode?: number; error?: string }
        if (msg.type === 'data' && typeof msg.data === 'string') {
          term.write(msg.data)
        } else if (msg.type === 'exit') {
          term.write(`\r\n\x1b[33m[Process exited with code ${msg.exitCode ?? 0}]\x1b[0m\r\n`)
        } else if (msg.type === 'error' && msg.error) {
          term.write(`\r\n\x1b[31m[${msg.error}]\x1b[0m\r\n`)
        }
      } catch {}
    }

    const inputDisp = term.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ type: 'input', data }))
      }
    })

    const ro = new ResizeObserver(() => {
      sendResize()
    })
    ro.observe(el)

    const t = window.setTimeout(sendResize, 60)

    return () => {
      window.clearTimeout(t)
      el.removeEventListener('paste', handlePaste, true)
      el.removeEventListener('dragover', handleDragOver)
      el.removeEventListener('drop', handleDrop)
      el.removeEventListener('wheel', handleWheel)
      ro.disconnect()
      inputDisp.dispose()
      ws.close()
      term.dispose()
      wsRef.current = null
      termRef.current = null
      fitRef.current = null
    }
  }, [activeTerminalId])

  const handleSpawn = (preset: TerminalPreset) => {
    void spawnTerminal(preset)
  }

  return (
    <div className="sketch-card flex h-full min-h-0 flex-col overflow-hidden bg-[#0c0e13]">
      {/* Terminal Tab Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b-2 border-[#eab308] bg-[#151821] px-2 py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
          {terminals.map((t) => {
            const active = t.id === activeTerminalId
            return (
              <div
                key={t.id}
                onClick={() => setActiveTerminalId(t.id)}
                className={`font-display flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border-2 px-2 py-1 text-[11px] font-bold transition ${
                  active
                    ? 'border-[#facc15] bg-[#facc15] text-[#0c0e13]'
                    : 'border-[#334155] bg-[#0c0e13] text-[#cbd5e1] hover:border-[#eab308]'
                }`}
              >
                <span className={`h-2 w-2 rounded-full ${t.alive ? 'bg-[#4ade80]' : 'bg-[#64748b]'}`} />
                <span className="max-w-[110px] truncate">{t.title}</span>
                <button
                  onClick={(e) => {
                    e.stopPropagation()
                    void killTerminal(t.id)
                  }}
                  className="rounded p-0.5 opacity-75 hover:bg-black/20 hover:opacity-100"
                  title="Đóng terminal"
                >
                  <X className="h-3 w-3" />
                </button>
              </div>
            )
          })}
          {terminals.length === 0 && (
            <span className="font-hand px-1.5 text-[14px] text-[#94a3b8]">
              Chưa mở terminal nào...
            </span>
          )}
        </div>

        {/* Scroll Controls + Quick Spawn */}
        <div className="flex shrink-0 items-center gap-1">
          {activeTerminalId && (
            <>
              <button
                onClick={() => scrollPage('up')}
                className="sketch-btn bg-[#27272a] p-1 text-[#facc15]"
                title="Cuộn lên (PgUp — dùng được cả TUI OpenCode)"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => scrollPage('down')}
                className="sketch-btn bg-[#27272a] p-1 text-[#facc15]"
                title="Cuộn xuống (PgDn)"
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => scrollPage('bottom')}
                className="sketch-btn bg-[#27272a] p-1 text-[#facc15]"
                title="Về cuối"
              >
                <ArrowDownToLine className="h-3.5 w-3.5" />
              </button>
              <input
                ref={imgInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (file) void uploadAndPasteImage(file)
                  e.target.value = ''
                }}
              />
              <button
                onClick={() => imgInputRef.current?.click()}
                className="sketch-btn font-display flex items-center gap-1 bg-[#fef08a] px-2 py-1 text-[10.5px] font-bold text-[#0c0e13]"
                title="Chọn hoặc Ctrl+V dán ảnh vào Terminal (lưu .apilens/assets/ và dán đường dẫn)"
              >
                <ImagePlus className="h-3 w-3" />
                Ảnh
              </button>
            </>
          )}
          <button
            onClick={() => handleSpawn('powershell')}
            className="sketch-btn font-display flex items-center gap-1 bg-[#bae6fd] px-2 py-1 text-[10.5px] font-bold text-[#0c0e13]"
            title="Mở PowerShell (tự gắn HTTP_PROXY=:8888)"
          >
            <TerminalSquare className="h-3 w-3" />
            + PS
          </button>
          <button
            onClick={() => handleSpawn('opencode')}
            className="sketch-btn font-display flex items-center gap-1 bg-[#bbf7d0] px-2 py-1 text-[10.5px] font-bold text-[#0c0e13]"
            title="Mở OpenCode TUI (tự gắn HTTP_PROXY=:8888)"
          >
            <Bot className="h-3 w-3" />
            + OpenCode
          </button>
          <button
            onClick={() => handleSpawn('agy')}
            className="sketch-btn font-display flex items-center gap-1 bg-[#e9d5ff] px-2 py-1 text-[10.5px] font-bold text-[#0c0e13]"
            title="Mở AGY"
          >
            <Sparkles className="h-3 w-3" />
            + AGY
          </button>
        </div>
      </div>

      {/* Terminal Screen */}
      <div className="relative min-h-0 flex-1 overflow-hidden bg-[#0c0e13] p-1.5">
        {activeTerminalId ? (
          <div ref={hostRef} className="h-full w-full overflow-hidden" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-6 text-center text-[#cbd5e1]">
            <TerminalSquare className="h-10 w-10 text-[#facc15]" />
            <div>
              <div className="font-display text-sm font-bold text-[#facc15]">Terminal nhúng sẵn (Proxy :8888)</div>
              <p className="font-hand mt-1 text-[15px] text-[#94a3b8]">
                Mọi lệnh HTTP/HTTPS chạy từ đây tự gắn qua Governance Proxy của API-Lens. Thư mục:{' '}
                <span className="font-mono text-[11px] text-[#fde047]">{workspaceRoot || 'hiện tại'}</span>
              </p>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              <button
                onClick={() => handleSpawn('powershell')}
                className="sketch-btn font-display bg-[#bae6fd] px-3 py-1.5 text-xs font-bold text-[#0c0e13]"
              >
                Mở PowerShell
              </button>
              <button
                onClick={() => handleSpawn('opencode')}
                className="sketch-btn font-display bg-[#bbf7d0] px-3 py-1.5 text-xs font-bold text-[#0c0e13]"
              >
                Chạy OpenCode
              </button>
              <button
                onClick={() => handleSpawn('agy')}
                className="sketch-btn font-display bg-[#e9d5ff] px-3 py-1.5 text-xs font-bold text-[#0c0e13]"
              >
                Chạy AGY
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
