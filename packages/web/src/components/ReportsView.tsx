import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bold,
  Bot,
  Code,
  Download,
  Eye,
  FileText,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  Link2,
  Plus,
  Quote,
  Save,
  Search,
  Table2,
  Trash2,
  User,
} from 'lucide-react'
import type { ReportDoc, ReportSeverity, ReportStatus } from '@apilens/shared'
import { useLensStore } from '../stores/useLensStore.js'
import {
  ObsidianMarkdownEditor,
  type ObsidianEditorHandle,
} from './ObsidianMarkdownEditor.js'
import { MarkdownPreview } from './MarkdownPreview.js'

const SEV_LIST: ReportSeverity[] = ['critical', 'high', 'medium', 'low', 'info']

const SEV_META: Record<
  ReportSeverity,
  { label: string; dot: string; activeBg: string; pillBg: string }
> = {
  critical: { label: 'Critical', dot: '#ef4444', activeBg: 'bg-[#fecdd3]', pillBg: 'bg-[#fecdd3]' },
  high: { label: 'High', dot: '#f97316', activeBg: 'bg-[#fed7aa]', pillBg: 'bg-[#fed7aa]' },
  medium: { label: 'Medium', dot: '#facc15', activeBg: 'bg-[#fef08a]', pillBg: 'bg-[#fef08a]' },
  low: { label: 'Low', dot: '#38bdf8', activeBg: 'bg-[#bae6fd]', pillBg: 'bg-[#bae6fd]' },
  info: { label: 'Info', dot: '#94a3b8', activeBg: 'bg-[#e2e8f0]', pillBg: 'bg-[#e2e8f0]' },
}

const STATUS_META: Record<ReportStatus, { label: string; bg: string }> = {
  draft: { label: 'Draft', bg: 'bg-[#e2e8f0]' },
  review: { label: 'Review', bg: 'bg-[#fef08a]' },
  confirmed: { label: 'Confirmed', bg: 'bg-[#fecdd3]' },
  fixed: { label: 'Fixed', bg: 'bg-[#bbf7d0]' },
}

const DEFAULT_REPORT_BODY = `## 1. Tóm tắt
Mô tả ngắn gọn vấn đề phát hiện hoặc nội dung cần báo cáo.

## 2. Bước tái hiện / Bằng chứng
1. Gửi request tới endpoint liên quan.
2. Quan sát status code và dữ liệu trả về.

> Mẹo: Nhấn **Ctrl + V** trực tiếp vào bất kỳ đâu để dán ảnh chụp màn hình như Obsidian!

\`\`\`http
GET /api/v1/example HTTP/1.1
Host: target.local
\`\`\`

## 3. Đề xuất xử lý
- Kiểm tra lại phân quyền / validation ở backend.`

type ReportTab = 'live' | 'view' | 'raw' | 'requests'

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result || ''))
    reader.onerror = () => reject(reader.error || new Error('Read failed'))
    reader.readAsDataURL(file)
  })
}

export function ReportsView() {
  const {
    reports,
    selectedReportId,
    reportsDir,
    endpoints,
    traces,
    fetchReports,
    selectReport,
    createReport,
    updateReport,
    deleteReport,
    uploadReportImage,
    selectEndpoint,
    setTab,
    pushToast,
  } = useLensStore()

  const [sevFilter, setSevFilter] = useState<'all' | ReportSeverity>('all')
  const [search, setSearch] = useState('')
  const [traceSearch, setTraceSearch] = useState('')
  const [reportTab, setReportTab] = useState<ReportTab>('live')

  const [draftTitle, setDraftTitle] = useState('')
  const [draftContent, setDraftContent] = useState('')
  const [draftTags, setDraftTags] = useState('')
  const [dirty, setDirty] = useState(false)
  const [saving, setSaving] = useState(false)
  const [uploadingImg, setUploadingImg] = useState(false)

  const editorRef = useRef<ObsidianEditorHandle | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const autoSaveTimerRef = useRef<number | null>(null)
  const lastLoadedIdRef = useRef<string | null>(null)
  const lastSavedAtRef = useRef<string | null>(null)

  useEffect(() => {
    void fetchReports()
  }, [fetchReports])

  const activeReport: ReportDoc | null = useMemo(
    () => reports.find((r) => r.id === selectedReportId) ?? reports[0] ?? null,
    [reports, selectedReportId]
  )

  useEffect(() => {
    if (!activeReport) {
      lastLoadedIdRef.current = null
      setDraftTitle('')
      setDraftContent('')
      setDraftTags('')
      setDirty(false)
      return
    }
    if (lastLoadedIdRef.current !== activeReport.id) {
      lastLoadedIdRef.current = activeReport.id
      lastSavedAtRef.current = activeReport.updatedAt
      setDraftTitle(activeReport.title)
      setDraftContent(activeReport.content)
      setDraftTags(activeReport.tags.join(', '))
      setDirty(false)
      if (selectedReportId !== activeReport.id) {
        selectReport(activeReport.id)
      }
    } else if (!dirty && activeReport.updatedAt !== lastSavedAtRef.current) {
      lastSavedAtRef.current = activeReport.updatedAt
      setDraftTitle(activeReport.title)
      setDraftContent(activeReport.content)
      setDraftTags(activeReport.tags.join(', '))
    }
  }, [activeReport, dirty, selectedReportId, selectReport])

  const sevCounts = useMemo(() => {
    const map: Record<ReportSeverity, number> = { critical: 0, high: 0, medium: 0, low: 0, info: 0 }
    for (const r of reports) {
      if (r.severity in map) map[r.severity] += 1
    }
    return map
  }, [reports])

  const filteredReports = useMemo(() => {
    const q = search.trim().toLowerCase()
    return reports.filter((r) => {
      if (sevFilter !== 'all' && r.severity !== sevFilter) return false
      if (
        q &&
        !r.title.toLowerCase().includes(q) &&
        !r.content.toLowerCase().includes(q) &&
        !r.tags.some((t) => t.toLowerCase().includes(q)) &&
        !(r.endpointId || '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [reports, sevFilter, search])

  const handleSave = useCallback(
    async (opts?: { silent?: boolean; overrideContent?: string }) => {
      if (!activeReport) return
      if (autoSaveTimerRef.current) {
        window.clearTimeout(autoSaveTimerRef.current)
        autoSaveTimerRef.current = null
      }
      setSaving(true)
      try {
        const contentToSave = opts?.overrideContent !== undefined ? opts.overrideContent : draftContent
        const tags = draftTags
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
        const updated = await updateReport(activeReport.id, {
          title: draftTitle.trim() || 'Untitled Report',
          content: contentToSave,
          tags,
        })
        if (updated) {
          lastSavedAtRef.current = updated.updatedAt
          setDirty(false)
          if (!opts?.silent) pushToast(`Đã lưu ${updated.filename}`, 'success')
        }
      } finally {
        setSaving(false)
      }
    },
    [activeReport, draftTitle, draftContent, draftTags, updateReport, pushToast]
  )

  // Debounced auto-save (1.2s)
  useEffect(() => {
    if (!dirty || !activeReport) return
    if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current)
    autoSaveTimerRef.current = window.setTimeout(() => {
      void handleSave({ silent: true })
    }, 1200)
    return () => {
      if (autoSaveTimerRef.current) window.clearTimeout(autoSaveTimerRef.current)
    }
  }, [dirty, draftTitle, draftContent, draftTags, activeReport, handleSave])

  const handleUploadImageBlob = useCallback(
    async (file: File | Blob, fileName?: string): Promise<string | null> => {
      setUploadingImg(true)
      try {
        const dataUrl = await fileToBase64(file)
        const saved = await uploadReportImage(dataUrl, file.type || 'image/png', fileName)
        if (!saved) return null
        pushToast('Đã dán ảnh vào báo cáo!', 'success')
        return saved.markdownUrl
      } finally {
        setUploadingImg(false)
      }
    },
    [uploadReportImage, pushToast]
  )

  const handlePickImageFile = async (file: File) => {
    const url = await handleUploadImageBlob(file, file.name)
    if (!url) return
    const now = new Date()
    const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
    editorRef.current?.insertSnippet(`![screenshot-${stamp}](${url})`)
  }

  const handleCreate = async () => {
    const created = await createReport({
      title: `Báo cáo mới ${reports.length + 1}`,
      severity: 'medium',
      status: 'draft',
      content: DEFAULT_REPORT_BODY,
      tags: ['api'],
      authorKind: 'human',
      authorName: 'You',
    })
    if (created) {
      lastLoadedIdRef.current = created.id
      lastSavedAtRef.current = created.updatedAt
      selectReport(created.id)
      setReportTab('live')
      setDraftTitle(created.title)
      setDraftContent(created.content)
      setDraftTags(created.tags.join(', '))
      setDirty(false)
      pushToast('Đã tạo báo cáo Markdown mới!', 'success')
    }
  }

  const handleSeverityChange = async (sev: ReportSeverity) => {
    if (!activeReport) return
    const updated = await updateReport(activeReport.id, { severity: sev })
    if (updated) {
      lastSavedAtRef.current = updated.updatedAt
      pushToast(`Đã đổi mức độ → ${SEV_META[sev].label}`, 'info')
    }
  }

  const handleStatusChange = async (status: ReportStatus) => {
    if (!activeReport) return
    const updated = await updateReport(activeReport.id, { status })
    if (updated) lastSavedAtRef.current = updated.updatedAt
  }

  const handleExportMd = () => {
    if (!activeReport) return
    const md = `---\ntitle: ${JSON.stringify(draftTitle)}\nseverity: ${activeReport.severity}\nstatus: ${activeReport.status}\n---\n\n${draftContent}`
    const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = activeReport.filename || `${activeReport.id}.md`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="sketch-paper flex h-full w-full gap-2.5 overflow-hidden p-3">
      {/* Left Sidebar: Reports List & Severity Filters */}
      <aside className="sketch-card flex w-[280px] shrink-0 flex-col overflow-hidden bg-[#fffdf8]">
        <div className="border-b-2 border-[#1e293b] bg-[#fed7aa] p-3 text-[#0c0e13]">
          <div className="flex items-center justify-between gap-2">
            <div className="font-display flex items-center gap-1.5 text-sm font-bold text-[#0c0e13]">
              <FileText className="h-4 w-4" />
              Reports ({reports.length})
            </div>
            <button
              onClick={() => void handleCreate()}
              className="sketch-btn font-display flex items-center gap-1 bg-[#facc15] px-2.5 py-1 text-[11px] font-bold text-[#0c0e13]"
            >
              <Plus className="h-3.5 w-3.5" />
              Report mới
            </button>
          </div>
          {reportsDir && (
            <div className="mt-1 truncate font-mono text-[9.5px] text-[#334155]" title={reportsDir}>
              {reportsDir}
            </div>
          )}
        </div>

        {/* Search + Severity Filter Chips */}
        <div className="space-y-2 border-b border-dashed border-[#cbd5e1] p-2.5">
          <div className="flex items-center gap-1.5 rounded-xl border-2 border-[#1e293b] bg-[#f5efe2] px-2 py-1">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Tìm report, tag, API..."
              className="min-w-0 flex-1 bg-transparent text-xs text-[#1e293b] placeholder-[#94a3b8] outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1">
            <button
              onClick={() => setSevFilter('all')}
              className={`sketch-pill px-2 py-0.5 font-display text-[10px] font-bold ${
                sevFilter === 'all' ? 'bg-[#facc15] text-[#0c0e13]' : 'bg-[#f5efe2] text-[#475569]'
              }`}
            >
              Tất cả ({reports.length})
            </button>
            {SEV_LIST.map((s) => (
              <button
                key={s}
                onClick={() => setSevFilter(sevFilter === s ? 'all' : s)}
                className={`sketch-pill flex items-center gap-1 px-2 py-0.5 font-display text-[10px] font-bold ${
                  sevFilter === s ? `${SEV_META[s].activeBg} text-[#0c0e13]` : 'bg-[#f5efe2] text-[#475569]'
                }`}
              >
                <span className="h-2 w-2 rounded-full border border-[#0c0e13]" style={{ background: SEV_META[s].dot }} />
                {SEV_META[s].label} ({sevCounts[s]})
              </button>
            ))}
          </div>
        </div>

        {/* List */}
        <div className="flex-1 space-y-1.5 overflow-y-auto p-2">
          {filteredReports.length === 0 ? (
            <div className="p-4 text-center text-xs text-[#64748b]">
              Chưa có báo cáo nào. Bấm <b>+ Report mới</b> hoặc bảo AI gọi <code className="font-mono">upsert_report</code>!
            </div>
          ) : (
            filteredReports.map((r) => {
              const active = activeReport?.id === r.id
              const sm = SEV_META[r.severity]
              return (
                <button
                  key={r.id}
                  onClick={() => {
                    if (dirty && activeReport) void handleSave({ silent: true })
                    selectReport(r.id)
                  }}
                  className={`flex w-full flex-col gap-1 rounded-xl border-2 p-2.5 text-left transition ${
                    active
                      ? 'border-[#facc15] bg-[#f5efe2] shadow-[2px_2px_0_#000]'
                      : 'border-[#334155]/40 bg-[#f8fafc] hover:border-[#eab308]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className={`sketch-pill flex items-center gap-1 px-1.5 py-0 font-mono text-[9.5px] font-bold text-[#0c0e13] ${sm.pillBg}`}>
                      <span className="h-1.5 w-1.5 rounded-full" style={{ background: sm.dot }} />
                      {sm.label}
                    </span>
                    <span className={`rounded border border-[#1e293b]/40 px-1.5 font-mono text-[9px] font-bold text-[#0c0e13] ${STATUS_META[r.status].bg}`}>
                      {STATUS_META[r.status].label}
                    </span>
                  </div>
                  <div className="font-display truncate text-xs font-bold text-[#1e293b]">{r.title}</div>
                  <div className="flex items-center justify-between gap-1 text-[10px] text-[#64748b]">
                    <span className="flex items-center gap-1 truncate font-mono">
                      {r.authorKind === 'ai' ? <Bot className="h-3 w-3 shrink-0" /> : <User className="h-3 w-3 shrink-0" />}
                      {r.authorName}
                    </span>
                    <span className="shrink-0 font-mono text-[9.5px]">
                      {new Date(r.updatedAt).toLocaleDateString('vi-VN')}
                    </span>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </aside>

      {/* Main Unified Obsidian Live Preview Pane */}
      <section className="sketch-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#fffdf8]">
        {!activeReport ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
            <FileText className="h-12 w-12 text-[#facc15]" />
            <h2 className="font-display text-xl font-bold text-[#1e293b]">
              Reports Markdown — Live Preview kiểu Obsidian
            </h2>
            <p className="max-w-md text-sm text-[#475569]">
              Bấm trực tiếp vào bất kỳ đoạn nào để sửa raw Markdown, các đoạn còn lại tự động render mượt. Nhấn <b>Ctrl + V</b> để dán ảnh trực tiếp vào báo cáo!
            </p>
            <button
              onClick={() => void handleCreate()}
              className="sketch-btn font-display flex items-center gap-2 bg-[#facc15] px-4 py-2 text-xs font-bold text-[#0c0e13]"
            >
              <Plus className="h-4 w-4" />
              Tạo báo cáo đầu tiên
            </button>
          </div>
        ) : (
          <>
            {/* Top Header */}
            <div className="flex shrink-0 flex-col gap-2 border-b-2 border-[#1e293b] bg-[#f5efe2] px-3 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <input
                  value={draftTitle}
                  onChange={(e) => {
                    setDraftTitle(e.target.value)
                    setDirty(true)
                  }}
                  placeholder="Tiêu đề báo cáo..."
                  className="sketch-input font-display min-w-[200px] flex-1 px-2.5 py-1.5 text-sm font-bold"
                />

                {/* Mode switcher: Live Preview / Read-Only View / Full Raw / HTTP Requests */}
                <div className="flex items-center gap-0.5 rounded-xl border-2 border-[#1e293b] bg-[#fffdf8] p-0.5">
                  <button
                    onClick={() => setReportTab('live')}
                    className={`font-display flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                      reportTab === 'live'
                        ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                        : 'text-[#64748b] hover:text-[#1e293b]'
                    }`}
                    title="Vừa xem vừa sửa từng đoạn như Obsidian + Ctrl+V dán ảnh"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    Live
                  </button>
                  <button
                    onClick={() => setReportTab('view')}
                    className={`font-display flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                      reportTab === 'view'
                        ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                        : 'text-[#64748b] hover:text-[#1e293b]'
                    }`}
                    title="Chỉ xem để bôi đen & copy/paste mượt mà không bị nhảy raw"
                  >
                    <Eye className="h-3.5 w-3.5" />
                    View
                  </button>
                  <button
                    onClick={() => setReportTab('raw')}
                    className={`font-display flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                      reportTab === 'raw'
                        ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                        : 'text-[#64748b] hover:text-[#1e293b]'
                    }`}
                    title="Sửa toàn bộ văn bản thô (bôi đen xóa nhiều đoạn cực nhanh)"
                  >
                    <Code className="h-3.5 w-3.5" />
                    Raw
                  </button>
                  <button
                    onClick={() => setReportTab('requests')}
                    className={`font-display flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-bold transition ${
                      reportTab === 'requests'
                        ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                        : 'text-[#64748b] hover:text-[#1e293b]'
                    }`}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    HTTP Reqs ({activeReport.traceIds?.length ?? 0})
                  </button>
                </div>

                <button
                  onClick={() => void handleSave()}
                  disabled={saving}
                  className="sketch-btn font-display flex items-center gap-1 bg-[#bbf7d0] px-2.5 py-1.5 text-[11px] font-bold text-[#0c0e13] disabled:opacity-50"
                  title="Lưu báo cáo (Ctrl+S)"
                >
                  <Save className="h-3.5 w-3.5" />
                  {saving ? 'Đang lưu...' : dirty ? 'Lưu*' : 'Đã lưu'}
                </button>
                <button
                  onClick={handleExportMd}
                  className="sketch-btn bg-[#bae6fd] p-1.5 text-[#0c0e13]"
                  title="Tải file .md"
                >
                  <Download className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={() => {
                    if (window.confirm(`Xóa báo cáo "${activeReport.title}"?`)) {
                      void deleteReport(activeReport.id)
                    }
                  }}
                  className="sketch-btn bg-[#fecdd3] p-1.5 text-[#0c0e13]"
                  title="Xóa báo cáo"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>

              {/* Row 2: 1-click Severity pills + Status + Endpoint Link + Tags */}
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="font-display text-[10px] font-bold uppercase text-[#64748b]">Mức độ:</span>
                <div className="flex flex-wrap items-center gap-1">
                  {SEV_LIST.map((s) => {
                    const selected = activeReport.severity === s
                    return (
                      <button
                        key={s}
                        onClick={() => void handleSeverityChange(s)}
                        className={`sketch-pill flex items-center gap-1 px-2 py-0.5 font-display text-[10.5px] font-bold transition ${
                          selected
                            ? `${SEV_META[s].activeBg} scale-105 text-[#0c0e13] ring-2 ring-[#facc15]`
                            : 'bg-[#fffdf8] text-[#475569] opacity-75 hover:opacity-100'
                        }`}
                      >
                        <span className="h-2 w-2 rounded-full border border-[#0c0e13]" style={{ background: SEV_META[s].dot }} />
                        {SEV_META[s].label}
                      </button>
                    )
                  })}
                </div>

                <select
                  value={activeReport.status}
                  onChange={(e) => void handleStatusChange(e.target.value as ReportStatus)}
                  className="sketch-input px-2 py-0.5 text-[11px] font-bold"
                  title="Trạng thái báo cáo"
                >
                  <option value="draft">Draft</option>
                  <option value="review">Review</option>
                  <option value="confirmed">Confirmed</option>
                  <option value="fixed">Fixed</option>
                </select>

                <select
                  value={activeReport.endpointId || ''}
                  onChange={(e) => {
                    const val = e.target.value || null
                    void updateReport(activeReport.id, { endpointId: val })
                  }}
                  className="sketch-input max-w-[220px] truncate px-2 py-0.5 font-mono text-[10.5px]"
                  title="Gắn với API endpoint"
                >
                  <option value="">(Không gắn API)</option>
                  {endpoints.map((ep) => (
                    <option key={ep.id} value={ep.id}>
                      {ep.method} {ep.normalizedPath}
                    </option>
                  ))}
                </select>
                {activeReport.endpointId && (
                  <button
                    onClick={() => {
                      selectEndpoint(activeReport.endpointId)
                      setTab('canvas')
                    }}
                    className="sketch-pill bg-[#bae6fd] px-2 py-0.5 font-display text-[10px] font-bold text-[#0c0e13]"
                  >
                    Mở trên Canvas →
                  </button>
                )}

                <input
                  value={draftTags}
                  onChange={(e) => {
                    setDraftTags(e.target.value)
                    setDirty(true)
                  }}
                  placeholder="tags, cách dấu phẩy"
                  className="sketch-input ml-auto w-36 px-2 py-0.5 font-mono text-[10.5px]"
                />
              </div>
            </div>

            {reportTab === 'view' ? (
              <div className="min-h-0 flex-1 overflow-y-auto bg-[#fdfaf3] px-6 py-5">
                <div className="mx-auto w-full max-w-4xl">
                  <MarkdownPreview content={draftContent} />
                </div>
              </div>
            ) : reportTab === 'raw' ? (
              <textarea
                value={draftContent}
                onChange={(e) => {
                  setDraftContent(e.target.value)
                  setDirty(true)
                }}
                onPaste={(e) => {
                  const items = Array.from(e.clipboardData?.items || [])
                  const imgItem = items.find((it) => it.type.startsWith('image/'))
                  if (!imgItem) return
                  const file = imgItem.getAsFile()
                  if (!file) return
                  e.preventDefault()
                  const el = e.currentTarget
                  const start = el.selectionStart ?? draftContent.length
                  const end = el.selectionEnd ?? start
                  void handleUploadImageBlob(file, `clipboard-${Date.now()}.png`).then((url) => {
                    if (!url) return
                    const now = new Date()
                    const stamp = `${String(now.getHours()).padStart(2, '0')}${String(now.getMinutes()).padStart(2, '0')}${String(now.getSeconds()).padStart(2, '0')}`
                    const snippet = `\n![screenshot-${stamp}](${url})\n`
                    const next = draftContent.slice(0, start) + snippet + draftContent.slice(end)
                    setDraftContent(next)
                    setDirty(true)
                    void handleSave({ silent: true, overrideContent: next })
                  })
                }}
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault()
                    void handleSave()
                  }
                }}
                spellCheck={false}
                placeholder="Soạn thảo Markdown thô — bôi đen xóa/chỉnh sửa toàn bài mượt mà..."
                className="min-h-0 flex-1 resize-none bg-[#fdfaf3] p-5 font-mono text-[12.5px] leading-relaxed text-[#1e293b] outline-none"
              />
            ) : reportTab === 'live' ? (
              <>
                {/* Compact Formatting Toolbar */}
                <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-dashed border-[#cbd5e1] bg-[#f8fafc] px-3 py-1.5">
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.insertSnippet('## Tiêu đề mới')} className="rounded p-1.5 text-[#475569] hover:bg-white/10" title="Heading 2">
                    <Heading2 className="h-3.5 w-3.5" />
                  </button>
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.insertSnippet('### Mục con')} className="rounded p-1.5 text-[#475569] hover:bg-white/10" title="Heading 3">
                    <Heading3 className="h-3.5 w-3.5" />
                  </button>
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.wrapSelection('**', '**', 'chữ đậm')} className="rounded p-1.5 text-[#475569] hover:bg-white/10" title="Bold">
                    <Bold className="h-3.5 w-3.5" />
                  </button>
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.wrapSelection('*', '*', 'chữ nghiêng')} className="rounded p-1.5 text-[#475569] hover:bg-white/10" title="Italic">
                    <Italic className="h-3.5 w-3.5" />
                  </button>
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.wrapSelection('`', '`', 'code')} className="rounded p-1.5 text-[#475569] hover:bg-white/10" title="Inline Code">
                    <Code className="h-3.5 w-3.5" />
                  </button>
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.insertSnippet('```http\nGET /api/v1/example HTTP/1.1\n```')} className="rounded px-1.5 py-1 font-mono text-[10px] font-bold text-[#475569] hover:bg-white/10" title="Code block">
                    {'```'}
                  </button>
                  <button onMouseDown={(e) => e.preventDefault()} onClick={() => editorRef.current?.insertSnippet('> Ghi chú quan trọng')} className="rounded p-1.5 text-[#475569] hover:bg-white/10" title="Quote">
                    <Quote className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => editorRef.current?.insertSnippet('| Cột 1 | Cột 2 |\n| --- | --- |\n| Giá trị | Ghi chú |')}
                    className="rounded p-1.5 text-[#475569] hover:bg-white/10"
                    title="Chèn bảng"
                  >
                    <Table2 className="h-3.5 w-3.5" />
                  </button>

                  <button
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingImg}
                    className="sketch-pill ml-1 flex items-center gap-1 bg-[#fef08a] px-2.5 py-0.5 font-display text-[10.5px] font-bold text-[#0c0e13]"
                    title="Chọn ảnh từ máy hoặc nhấn Ctrl+V bất kỳ đâu trong báo cáo"
                  >
                    <ImagePlus className="h-3.5 w-3.5" />
                    {uploadingImg ? 'Đang tải...' : 'Chèn ảnh'}
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) void handlePickImageFile(f)
                      e.target.value = ''
                    }}
                  />

                  <span className="ml-auto text-[11px] text-[#64748b]">
                    Bấm đoạn bất kỳ để sửa raw · các đoạn khác tự render · <b>Ctrl+V</b> dán ảnh trực tiếp!
                  </span>
                </div>

                <ObsidianMarkdownEditor
                  ref={editorRef}
                  value={draftContent}
                  onChange={(next) => {
                    setDraftContent(next)
                    setDirty(true)
                  }}
                  onSave={() => void handleSave()}
                  onPasteImage={handleUploadImageBlob}
                />
              </>
            ) : (
              /* HTTP Requests Used Tab */
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto bg-[#fdfaf3] p-4 text-xs">
                <div className="sketch-card bg-[#fffdf8] p-3">
                  <div className="font-display mb-2 text-xs font-bold text-[#1e293b]">
                    HTTP Requests đã gắn vào báo cáo ({activeReport.traceIds?.length ?? 0})
                  </div>
                  {(activeReport.traceIds?.length ?? 0) === 0 ? (
                    <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-4 text-[#64748b]">
                      Chưa gắn request nào. Chọn ở danh sách bên dưới để đính kèm bằng chứng hoặc chèn thẳng vào Markdown!
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {(activeReport.traceIds ?? []).map((tid) => {
                        const tr = traces.find((t) => t.id === tid)
                        return (
                          <div key={tid} className="sketch-card bg-[#f5efe2] p-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-1.5 font-mono">
                                <span className="rounded border border-[#0c0e13]/40 bg-[#bae6fd] px-1.5 py-0 text-[10px] font-bold text-[#0c0e13]">
                                  {tr?.method || 'HTTP'}
                                </span>
                                <span className="truncate font-bold text-[#1e293b]">{tr?.normalizedPath || tid}</span>
                                {tr && (
                                  <span className="rounded border border-[#0c0e13]/40 bg-[#bbf7d0] px-1.5 py-0 text-[9.5px] font-bold text-[#0c0e13]">
                                    {tr.statusCode} · {tr.profileName}
                                  </span>
                                )}
                              </div>
                              <div className="flex items-center gap-1">
                                {tr && (
                                  <button
                                    onClick={() => {
                                      const hdrs = Object.entries(tr.requestHeaders)
                                        .map(([k, v]) => `${k}: ${v}`)
                                        .join('\n')
                                      const block = `\n\n### Request ${tr.id} (${tr.profileName} → ${tr.statusCode})\n\n\`\`\`http\n${tr.method} ${tr.url}\n${hdrs}${tr.requestBody ? `\n\n${tr.requestBody}` : ''}\n\`\`\``
                                      const nextContent = draftContent + block
                                      setDraftContent(nextContent)
                                      setDirty(true)
                                      setReportTab('live')
                                      void handleSave({ silent: true, overrideContent: nextContent })
                                      pushToast('Đã chèn HTTP Request vào báo cáo!', 'success')
                                    }}
                                    className="sketch-pill bg-[#fef08a] px-2 py-0.5 font-display text-[10px] font-bold text-[#0c0e13]"
                                  >
                                    + Chèn vào báo cáo
                                  </button>
                                )}
                                <button
                                  onClick={() => {
                                    const nextIds = (activeReport.traceIds ?? []).filter((x) => x !== tid)
                                    void updateReport(activeReport.id, { traceIds: nextIds })
                                  }}
                                  className="rounded p-1 text-[#fb7185] hover:bg-white/10"
                                  title="Gỡ khỏi báo cáo"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                            {tr?.intent && <div className="mt-1 text-[11px] text-[#475569]">{tr.intent}</div>}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Picker of captured traces */}
                <div className="sketch-card bg-[#fffdf8] p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div className="font-display text-xs font-bold text-[#1e293b]">
                      Chọn thêm từ HTTP History ({traces.length})
                    </div>
                    <input
                      value={traceSearch}
                      onChange={(e) => setTraceSearch(e.target.value)}
                      placeholder="Tìm path, method, profile..."
                      className="sketch-input w-56 px-2.5 py-1 text-[11px]"
                    />
                  </div>
                  <div className="max-h-72 space-y-1 overflow-y-auto">
                    {traces
                      .filter((t) => {
                        const q = traceSearch.trim().toLowerCase()
                        if (!q) return true
                        return (
                          t.normalizedPath.toLowerCase().includes(q) ||
                          t.method.toLowerCase().includes(q) ||
                          t.profileName.toLowerCase().includes(q) ||
                          t.intent.toLowerCase().includes(q)
                        )
                      })
                      .slice(0, 60)
                      .map((tr) => {
                        const linked = (activeReport.traceIds ?? []).includes(tr.id)
                        return (
                          <div
                            key={tr.id}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[#334155]/30 bg-[#f5efe2] px-2.5 py-1.5"
                          >
                            <div className="flex min-w-0 items-center gap-1.5 font-mono text-[10.5px]">
                              <span className="rounded bg-[#bae6fd] px-1 font-bold text-[#0c0e13]">{tr.method}</span>
                              <span className="truncate font-bold text-[#1e293b]">{tr.normalizedPath}</span>
                              <span className="shrink-0 text-[#64748b]">{tr.statusCode} · {tr.profileName}</span>
                            </div>
                            <button
                              disabled={linked}
                              onClick={() => {
                                const nextIds = Array.from(new Set([...(activeReport.traceIds ?? []), tr.id]))
                                void updateReport(activeReport.id, { traceIds: nextIds })
                                pushToast('Đã gắn trace vào báo cáo!', 'success')
                              }}
                              className="sketch-pill shrink-0 bg-[#bbf7d0] px-2 py-0.5 font-display text-[10px] font-bold text-[#0c0e13] disabled:opacity-45"
                            >
                              {linked ? 'Đã gắn' : '+ Gắn'}
                            </button>
                          </div>
                        )
                      })}
                  </div>
                </div>
              </div>
            )}
          </>
        )}
      </section>
    </div>
  )
}
