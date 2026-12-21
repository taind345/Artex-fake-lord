import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from 'react'
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Columns2,
  ImagePlus,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
  ShieldCheck,
  Square,
  TerminalSquare,
  Wrench,
  X,
} from 'lucide-react'
import { useLensStore } from '../stores/useLensStore.js'
import { TerminalPane } from './TerminalPane.js'
import { MarkdownPreview } from './MarkdownPreview.js'

type HarnessMode = 'chat' | 'terminal' | 'split'

export function AiHarnessView() {
  const {
    harnessStatus,
    ocAgents,
    ocSessions,
    ocMessages,
    ocPermissions,
    reconnectHarness,
    fetchOcAgents,
    fetchOcSessions,
    createOcSession,
    attachOcSession,
    setOcSessionAgent,
    fetchOcMessages,
    sendOcPrompt,
    interruptOcSession,
    replyOcPermission,
  } = useLensStore()

  const [mode, setMode] = useState<HarnessMode>('chat')
  const [prompt, setPrompt] = useState('')
  const [pendingImages, setPendingImages] = useState<
    Array<{ id: string; name: string; dataUrl: string; mime: string }>
  >([])
  const [sending, setSending] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [showNew, setShowNew] = useState(false)
  const [expandedTools, setExpandedTools] = useState<Record<string, boolean>>({})
  const [expandedReason, setExpandedReason] = useState<Record<string, boolean>>({})
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const attachedId = harnessStatus?.attachedSessionId ?? null
  const attachedSession = ocSessions.find((s) => s.id === attachedId) ?? null
  const autoAttachedRef = useRef(false)

  // Auto-attach the most recent OpenCode session once so rules, proxy & live sync work right away
  useEffect(() => {
    if (harnessStatus?.opencodeConnected && ocAgents.length === 0) {
      void fetchOcAgents()
    }
  }, [harnessStatus?.opencodeConnected, ocAgents.length, fetchOcAgents])

  useEffect(() => {
    if (autoAttachedRef.current) return
    if (harnessStatus?.opencodeConnected && !attachedId && ocSessions.length > 0) {
      autoAttachedRef.current = true
      void attachOcSession(ocSessions[0].id)
    }
  }, [harnessStatus?.opencodeConnected, attachedId, ocSessions, attachOcSession])

  // Real-time 2s sync poll so commands typed in the Terminal TUI reflect in Session Chat immediately
  useEffect(() => {
    if (!attachedId || !harnessStatus?.opencodeConnected) return
    void fetchOcMessages(attachedId)
    const timer = window.setInterval(() => {
      void fetchOcMessages(attachedId)
    }, 2000)
    return () => window.clearInterval(timer)
  }, [attachedId, harnessStatus?.opencodeConnected, fetchOcMessages])

  const lastMsgKey = `${attachedId || ''}:${ocMessages.length}:${ocMessages[ocMessages.length - 1]?.id || ''}`
  const prevMsgKeyRef = useRef<string>('')
  useEffect(() => {
    if (!attachedId || ocMessages.length === 0) return
    if (prevMsgKeyRef.current === lastMsgKey) return
    const switchedSession = !prevMsgKeyRef.current.startsWith(`${attachedId}:`)
    prevMsgKeyRef.current = lastMsgKey
    bottomRef.current?.scrollIntoView({ behavior: switchedSession ? 'auto' : 'smooth' })
  }, [lastMsgKey, attachedId, ocMessages.length])

  const appendImageFiles = (files: File[]) => {
    for (const file of files) {
      if (!file.type.startsWith('image/')) continue
      const reader = new FileReader()
      reader.onload = () => {
        const dataUrl = typeof reader.result === 'string' ? reader.result : ''
        if (!dataUrl) return
        setPendingImages((prev) => [
          ...prev,
          {
            id: `img_${Date.now()}_${Math.random().toString(16).slice(2, 6)}`,
            name: file.name || `paste-${prev.length + 1}.png`,
            dataUrl,
            mime: file.type || 'image/png',
          },
        ])
      }
      reader.readAsDataURL(file)
    }
  }

  const handlePaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(e.clipboardData?.items ?? [])
    const imgFiles = items
      .filter((it) => it.kind === 'file' && it.type.startsWith('image/'))
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f))
    if (imgFiles.length === 0) return
    e.preventDefault()
    appendImageFiles(imgFiles)
  }

  const handleDrop = (e: DragEvent<HTMLElement>) => {
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith('image/'))
    if (files.length === 0) return
    e.preventDefault()
    appendImageFiles(files)
  }

  const handleSend = async () => {
    if ((!prompt.trim() && pendingImages.length === 0) || !attachedId) return
    const text = prompt.trim()
    const files = pendingImages.map((img) => ({ uri: img.dataUrl, name: img.name }))
    setPrompt('')
    setPendingImages([])
    setSending(true)
    try {
      await sendOcPrompt(attachedId, text, files)
    } finally {
      setSending(false)
    }
  }

  const handleCreate = async () => {
    const title = newTitle.trim() || 'API-Lens Harness Session'
    setNewTitle('')
    setShowNew(false)
    await createOcSession(title)
  }

  return (
    <div className="sketch-paper flex h-full w-full gap-2.5 overflow-hidden p-3">
      {/* Left Sidebar: OpenCode Sessions + Gateway Status */}
      <aside className="sketch-card flex w-[270px] shrink-0 flex-col overflow-hidden bg-[#fffdf8]">
        {/* Gateway Status Card */}
        <div className="border-b-2 border-[#1e293b] bg-[#f5efe2] p-3">
          <div className="flex items-center justify-between">
            <div className="font-display flex items-center gap-1.5 text-xs font-bold text-[#1e293b]">
              <ShieldCheck className="h-4 w-4 text-[#facc15]" />
              Gateway Harness
            </div>
            <button
              onClick={() => void reconnectHarness()}
              className="rounded-md p-1 text-[#475569] hover:bg-white/10"
              title="Kết nối lại OpenCode"
            >
              <RefreshCw className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="mt-2 space-y-1 font-mono text-[10.5px]">
            <div className="flex items-center justify-between">
              <span className="text-[#64748b]">OpenCode</span>
              <span className={`font-bold ${harnessStatus?.opencodeConnected ? 'text-[#4ade80]' : 'text-[#fb7185]'}`}>
                {harnessStatus?.opencodeConnected ? harnessStatus.opencodeUrl?.replace('http://', '') : 'offline'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#64748b]">Proxy Gate</span>
              <span className={`font-bold ${harnessStatus?.proxyActive ? 'text-[#facc15]' : 'text-[#94a3b8]'}`}>
                {harnessStatus?.proxyUrl?.replace('http://', '') || 'off'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#64748b]">Session</span>
              <span className="max-w-[140px] truncate font-bold text-[#38bdf8]">
                {attachedId ? `${attachedId.slice(0, 12)}…` : 'chưa gắn'}
              </span>
            </div>
          </div>
        </div>

        {/* Sessions Header */}
        <div className="flex items-center justify-between border-b border-dashed border-[#cbd5e1] px-3 py-2">
          <span className="font-display text-[11px] font-bold uppercase tracking-wider text-[#64748b]">
            Sessions ({ocSessions.length})
          </span>
          <div className="flex items-center gap-1">
            <button
              onClick={() => void fetchOcSessions()}
              className="rounded p-1 text-[#64748b] hover:bg-white/10"
              title="Làm mới danh sách session"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
            <button
              onClick={() => setShowNew((v) => !v)}
              className="sketch-btn bg-[#facc15] p-1 text-[#0c0e13]"
              title="Tạo session OpenCode mới"
            >
              <Plus className="h-3 w-3" />
            </button>
          </div>
        </div>

        {showNew && (
          <div className="flex gap-1 border-b border-dashed border-[#cbd5e1] p-2">
            <input
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void handleCreate()
              }}
              placeholder="Tên session mới..."
              className="sketch-input min-w-0 flex-1 px-2 py-1 text-xs"
            />
            <button
              onClick={() => void handleCreate()}
              className="sketch-btn bg-[#bbf7d0] px-2 text-[11px] font-bold text-[#0c0e13]"
            >
              Tạo
            </button>
          </div>
        )}

        {/* Sessions List */}
        <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
          {ocSessions.length === 0 ? (
            <div className="font-hand p-3 text-center text-[15px] text-[#64748b]">
              {harnessStatus?.opencodeConnected
                ? 'Chưa có session nào. Bấm + để tạo mới!'
                : 'Đang chờ OpenCode local server (opencode service status)...'}
            </div>
          ) : (
            ocSessions.map((s) => {
              const active = s.id === attachedId
              return (
                <button
                  key={s.id}
                  onClick={() => void attachOcSession(s.id)}
                  className={`flex w-full flex-col rounded-xl border-2 p-2 text-left transition ${
                    active
                      ? 'border-[#facc15] bg-[#facc15] text-[#0c0e13] shadow-[2px_2px_0_#000]'
                      : 'border-[#334155]/60 bg-[#f8fafc] text-[#1e293b] hover:border-[#eab308]'
                  }`}
                >
                  <div className="font-display truncate text-xs font-bold">{s.title}</div>
                  <div className={`mt-0.5 flex items-center justify-between font-mono text-[9.5px] ${active ? 'text-[#0c0e13]/75' : 'text-[#64748b]'}`}>
                    <span className="truncate">{s.modelId || s.agent || 'opencode'}</span>
                    <span>{s.id.slice(4, 10)}</span>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </aside>

      {/* Main Panel: Mode Bar + Chat / Terminal / Split */}
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 overflow-hidden">
        {/* Top Mode Bar */}
        <div className="sketch-card flex shrink-0 flex-wrap items-center justify-between gap-2 bg-[#fffdf8] px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <Bot className="h-4 w-4 shrink-0 text-[#facc15]" />
            <div className="min-w-0">
              <div className="font-display truncate text-xs font-bold text-[#1e293b]">
                {attachedSession ? attachedSession.title : 'Chọn 1 OpenCode Session bên trái'}
              </div>
              {attachedSession && (
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-[10px] text-[#64748b]">
                  <span>{attachedSession.modelId || 'default'} · Proxy {harnessStatus?.proxyUrl || 'off'}</span>
                  <span className="sketch-pill flex items-center gap-1 bg-[#bbf7d0] px-1.5 py-0 text-[9.5px] font-bold text-[#0c0e13]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[#16a34a]" />
                    Đồng bộ Live với Terminal
                  </span>
                  {ocAgents.length > 0 && (
                    <select
                      value={attachedSession.agent || 'build'}
                      onChange={(e) => {
                        if (attachedId) void setOcSessionAgent(attachedId, e.target.value)
                      }}
                      className="rounded-lg border border-[#0c0e13] bg-[#fef08a] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#0c0e13] outline-none"
                      title="Chọn agent tuân thủ quy chuẩn (khuyến nghị: api-lens)"
                    >
                      {ocAgents.map((a) => (
                        <option key={a.id} value={a.id}>
                          Agent: {a.id}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-1 rounded-xl border-2 border-[#1e293b] bg-[#f5efe2] p-0.5">
            {(
              [
                ['chat', 'Session Chat', MessageSquare],
                ['terminal', 'Terminal', TerminalSquare],
                ['split', 'Split', Columns2],
              ] as const
            ).map(([id, label, Icon]) => (
              <button
                key={id}
                onClick={() => setMode(id)}
                className={`font-display flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  mode === id
                    ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                    : 'text-[#64748b] hover:text-[#1e293b]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
          </div>
        </div>

        {/* Content Area */}
        <div className="flex min-h-0 flex-1 gap-2.5 overflow-hidden">
          {mode !== 'terminal' && (
            <section className="sketch-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#fffdf8]">
              {/* Pending OpenCode Permission Cards */}
              {ocPermissions.length > 0 && (
                <div className="shrink-0 space-y-2 border-b-2 border-[#eab308] bg-[#f5efe2] p-3">
                  {ocPermissions.map((p) => (
                    <div key={p.id} className="sketch-card flex flex-wrap items-center justify-between gap-2 bg-[#fef08a] px-3 py-2 text-xs text-[#0c0e13]">
                      <div className="flex min-w-0 items-center gap-2">
                        <ShieldAlert className="h-4 w-4 shrink-0 text-[#b45309]" />
                        <div className="min-w-0">
                          <div className="font-display font-bold">{p.title || p.permission || 'OpenCode Permission'}</div>
                          {p.pattern && <div className="truncate font-mono text-[10.5px]">{p.pattern}</div>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => void replyOcPermission(p.sessionId, p.id, 'once')}
                          className="sketch-btn flex items-center gap-1 bg-[#bbf7d0] px-2.5 py-1 text-[10.5px] font-bold text-[#0c0e13]"
                        >
                          <Check className="h-3 w-3" /> Once
                        </button>
                        <button
                          onClick={() => void replyOcPermission(p.sessionId, p.id, 'always')}
                          className="sketch-btn bg-[#bae6fd] px-2.5 py-1 text-[10.5px] font-bold text-[#0c0e13]"
                        >
                          Always
                        </button>
                        <button
                          onClick={() => void replyOcPermission(p.sessionId, p.id, 'reject')}
                          className="sketch-btn flex items-center gap-1 bg-[#fecdd3] px-2.5 py-1 text-[10.5px] font-bold text-[#0c0e13]"
                        >
                          <X className="h-3 w-3" /> Reject
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Smooth native-scrolling message stream */}
              <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
                {!attachedId ? (
                  <div className="flex h-full flex-col items-center justify-center text-center">
                    <Bot className="h-10 w-10 text-[#facc15]" />
                    <div className="font-display mt-2 text-sm font-bold text-[#1e293b]">
                      Chọn 1 OpenCode session để gắn Harness
                    </div>
                    <p className="font-hand mt-1 max-w-md text-[15.5px] text-[#64748b]">
                      Khi gắn session, API-Lens tự tiêm `HTTP_PROXY=:8888` + luật `.apilens/` vào phiên đó. Mọi prompt & tool call chạy mượt ở đây, không bị kẹt scroll TUI!
                    </p>
                  </div>
                ) : ocMessages.length === 0 ? (
                  <div className="font-hand p-6 text-center text-[16px] text-[#64748b]">
                    Chưa có tin nhắn nào trong session này. Gõ prompt ở bên dưới để bắt đầu!
                  </div>
                ) : (
                  ocMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
                    >
                      <div
                        className={`max-w-[90%] space-y-2 rounded-2xl border-2 px-3.5 py-2.5 ${
                          msg.role === 'user'
                            ? 'border-[#0c0e13] bg-[#facc15] text-[#0c0e13] shadow-[2px_2px_0_#000]'
                            : 'border-[#334155] bg-[#f8fafc] text-[#1e293b]'
                        }`}
                      >
                        <div className="font-display text-[9.5px] font-bold uppercase tracking-wider opacity-70">
                          {msg.role === 'user' ? 'You' : 'OpenCode'}
                        </div>

                        {msg.blocks.map((blk, i) => {
                          if (blk.type === 'text') {
                            if (msg.role === 'user') {
                              return (
                                <pre key={i} className="whitespace-pre-wrap font-sans text-[12.5px] leading-relaxed text-[#0c0e13]">
                                  {blk.text}
                                </pre>
                              )
                            }
                            return (
                              <div key={i} className="text-[12.5px] leading-relaxed">
                                <MarkdownPreview content={blk.text || ''} />
                              </div>
                            )
                          }
                          if (blk.type === 'image' && blk.url) {
                            return (
                              <img
                                key={i}
                                src={blk.url}
                                alt={blk.name || 'attachment'}
                                className="max-h-64 max-w-full rounded-xl border-2 border-[#0c0e13]/40 bg-white object-contain"
                              />
                            )
                          }
                          if (blk.type === 'reasoning') {
                            const key = `${msg.id}-r-${i}`
                            const open = Boolean(expandedReason[key])
                            return (
                              <div key={i} className="rounded-lg border border-dashed border-[#eab308]/60 bg-black/15 px-2.5 py-1.5">
                                <button
                                  onClick={() => setExpandedReason((prev) => ({ ...prev, [key]: !open }))}
                                  className="font-display flex items-center gap-1 rounded bg-[#fef08a] px-1.5 py-0.5 text-[10px] font-bold text-[#0c0e13]"
                                >
                                  {open ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                                  Suy luận nội bộ
                                </button>
                                {open && (
                                  <div className="mt-1 whitespace-pre-wrap font-mono text-[10.5px] opacity-85">
                                    {blk.text}
                                  </div>
                                )}
                              </div>
                            )
                          }
                          const key = `${msg.id}-t-${blk.id || i}`
                          const open = Boolean(expandedTools[key])
                          return (
                            <div key={i} className="rounded-lg border border-[#334155] bg-[#0c0e13]/85 px-2.5 py-1.5 text-[#f8fafc]">
                              <button
                                onClick={() => setExpandedTools((prev) => ({ ...prev, [key]: !open }))}
                                className="flex w-full items-center justify-between gap-2 font-mono text-[10.5px]"
                              >
                                <span className="flex items-center gap-1.5 font-bold text-[#fde047]">
                                  <Wrench className="h-3 w-3" />
                                  {blk.name}
                                </span>
                                <span
                                  className={`rounded px-1.5 py-0 text-[9.5px] font-bold ${
                                    blk.status === 'completed'
                                      ? 'bg-[#4ade80]/20 text-[#4ade80]'
                                      : blk.status === 'error'
                                      ? 'bg-[#fb7185]/20 text-[#fb7185]'
                                      : 'bg-[#38bdf8]/20 text-[#38bdf8]'
                                  }`}
                                >
                                  {blk.status || 'run'}
                                </span>
                              </button>
                              {open && (
                                <div className="mt-1.5 space-y-1 font-mono text-[10px]">
                                  {blk.input !== undefined && (
                                    <pre className="max-h-28 overflow-auto rounded bg-black/50 p-1.5 text-[#93c5fd]">
                                      {JSON.stringify(blk.input, null, 2)}
                                    </pre>
                                  )}
                                  {blk.output && (
                                    <pre className="max-h-32 overflow-auto rounded bg-black/50 p-1.5 text-[#cbd5e1]">
                                      {blk.output}
                                    </pre>
                                  )}
                                  {blk.error && (
                                    <pre className="rounded bg-[#450a0a] p-1.5 text-[#fda4af]">{blk.error}</pre>
                                  )}
                                </div>
                              )}
                            </div>
                          )
                        })}
                      </div>
                    </div>
                  ))
                )}
                <div ref={bottomRef} />
              </div>

              {/* Prompt Composer (supports Ctrl+V & Drag-Drop Images) */}
              <div
                onDragOver={(e) => {
                  if (Array.from(e.dataTransfer?.types ?? []).includes('Files')) e.preventDefault()
                }}
                onDrop={handleDrop}
                className="flex shrink-0 flex-col gap-2 border-t-2 border-[#1e293b] bg-[#f5efe2] p-3"
              >
                {pendingImages.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {pendingImages.map((img) => (
                      <div key={img.id} className="relative overflow-hidden rounded-xl border-2 border-[#0c0e13] bg-white">
                        <img src={img.dataUrl} alt={img.name} className="h-16 w-20 object-cover" />
                        <button
                          type="button"
                          onClick={() => setPendingImages((prev) => prev.filter((p) => p.id !== img.id))}
                          className="absolute right-0.5 top-0.5 rounded-full border border-[#0c0e13] bg-[#fecdd3] p-0.5 text-[#0c0e13]"
                          title="Bỏ ảnh"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
                <div className="flex items-end gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      const files = Array.from(e.target.files ?? [])
                      if (files.length > 0) appendImageFiles(files)
                      e.target.value = ''
                    }}
                  />
                  <button
                    type="button"
                    disabled={!attachedId}
                    onClick={() => fileInputRef.current?.click()}
                    className="sketch-btn flex items-center gap-1 bg-[#bae6fd] px-2.5 py-2.5 text-xs font-bold text-[#0c0e13] disabled:opacity-45"
                    title="Đính kèm ảnh (hoặc bấm Ctrl+V dán thẳng)"
                  >
                    <ImagePlus className="h-4 w-4" />
                  </button>
                  <textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onPaste={handlePaste}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        void handleSend()
                      }
                    }}
                    rows={2}
                    disabled={!attachedId}
                    placeholder={
                      attachedId
                        ? 'Gửi prompt tới OpenCode... (Enter gửi, Shift+Enter xuống dòng, Ctrl+V dán ảnh!)'
                        : 'Chọn 1 session ở cột trái trước...'
                    }
                    className="sketch-input min-w-0 flex-1 resize-none px-3 py-2 text-xs"
                  />
                  {attachedId && (
                    <button
                      onClick={() => void interruptOcSession(attachedId)}
                      className="sketch-btn flex items-center gap-1 bg-[#fecdd3] px-3 py-2.5 text-xs font-bold text-[#0c0e13]"
                      title="Dừng OpenCode đang chạy"
                    >
                      <Square className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    onClick={() => void handleSend()}
                    disabled={!attachedId || sending || (!prompt.trim() && pendingImages.length === 0)}
                    className="sketch-btn font-display flex items-center gap-1.5 bg-[#facc15] px-4 py-2.5 text-xs font-bold text-[#0c0e13] disabled:opacity-45"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Gửi
                  </button>
                </div>
              </div>
            </section>
          )}

          {mode !== 'chat' && (
            <div className={mode === 'terminal' ? 'min-h-0 flex-1' : 'min-h-0 w-[48%] min-w-[360px]'}>
              <TerminalPane />
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
