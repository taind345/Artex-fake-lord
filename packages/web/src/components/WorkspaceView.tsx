import { useCallback, useEffect, useState } from 'react'
import {
  Bot,
  ChevronDown,
  ChevronRight,
  Eye,
  File,
  FileCode2,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Folder,
  FolderOpen,
  FolderSearch,
  Image as ImageIcon,
  PanelLeft,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  StickyNote,
  X,
} from 'lucide-react'
import type { WorkspaceEntry } from '@apilens/shared'
import { useLensStore } from '../stores/useLensStore.js'
import { MarkdownPreview } from './MarkdownPreview.js'

interface OpenFileTab {
  relPath: string
  name: string
  ext: string
  kind: 'text' | 'image' | 'binary'
  size: number
  importable: boolean
  content: string
  savedContent: string
  rawUrl?: string
  reason?: string
  previewMd: boolean
}

function fileIcon(entry: WorkspaceEntry) {
  if (entry.isDir) return <Folder className="h-3.5 w-3.5 shrink-0 text-[#d97706]" />
  if (['.xlsx', '.xls', '.csv'].includes(entry.ext)) return <FileSpreadsheet className="h-3.5 w-3.5 shrink-0 text-[#059669]" />
  if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.ico'].includes(entry.ext)) return <ImageIcon className="h-3.5 w-3.5 shrink-0 text-[#db2777]" />
  if (['.md', '.txt'].includes(entry.ext)) return <FileText className="h-3.5 w-3.5 shrink-0 text-[#0284c7]" />
  if (['.js', '.ts', '.tsx', '.jsx', '.json', '.py', '.ps1', '.sh', '.html', '.css', '.http'].includes(entry.ext)) return <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#7c3aed]" />
  return <File className="h-3.5 w-3.5 shrink-0 text-[#64748b]" />
}

function formatBytes(b: number): string {
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(2)} MB`
}

export function WorkspaceView() {
  const {
    workspaceRoot,
    recentRoots,
    suggestedRoots,
    projectStore,
    openWorkspace,
    pickWorkspaceFolder,
    fetchProjectStore,
    initProjectStore,
    syncProjectStore,
    createNote,
    setTab,
    pushToast,
    refreshSnapshot,
  } = useLensStore()

  const [pathInput, setPathInput] = useState(workspaceRoot ?? '')
  const [showTree, setShowTree] = useState(true)

  const [treeCache, setTreeCache] = useState<Record<string, WorkspaceEntry[]>>({})
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [treeFilter, setTreeFilter] = useState('')
  const [newFileName, setNewFileName] = useState('')
  const [showNewFile, setShowNewFile] = useState(false)

  const [openFiles, setOpenFiles] = useState<OpenFileTab[]>([])
  const [activeFilePath, setActiveFilePath] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    setPathInput(workspaceRoot ?? '')
  }, [workspaceRoot])

  const loadDir = useCallback(async (rel: string) => {
    const res = await fetch(`/api/workspace/tree?rel=${encodeURIComponent(rel)}`)
    if (!res.ok) return
    const data = (await res.json()) as { entries: WorkspaceEntry[] }
    setTreeCache((prev) => ({ ...prev, [rel]: data.entries }))
  }, [])

  useEffect(() => {
    if (!workspaceRoot) {
      setTreeCache({})
      setExpanded({})
      return
    }
    setTreeCache({})
    setExpanded({})
    setOpenFiles([])
    setActiveFilePath(null)
    void loadDir('')
    void fetchProjectStore()
  }, [workspaceRoot, loadDir, fetchProjectStore])

  const toggleDir = async (rel: string) => {
    const next = !expanded[rel]
    setExpanded((prev) => ({ ...prev, [rel]: next }))
    if (next && !treeCache[rel]) {
      await loadDir(rel)
    }
  }

  const openFile = async (entry: WorkspaceEntry) => {
    const existing = openFiles.find((f) => f.relPath === entry.relPath)
    if (existing) {
      setActiveFilePath(existing.relPath)
      return
    }
    const res = await fetch(`/api/workspace/file?rel=${encodeURIComponent(entry.relPath)}`)
    const data = await res.json()
    if (!res.ok) {
      pushToast(data.error || 'Không đọc được file', 'warn')
      return
    }
    const tab: OpenFileTab = {
      relPath: data.relPath,
      name: data.name,
      ext: data.ext,
      kind: data.kind,
      size: data.size,
      importable: Boolean(data.importable),
      content: data.content ?? '',
      savedContent: data.content ?? '',
      rawUrl: data.rawUrl,
      reason: data.reason,
      previewMd: String(data.ext || '').toLowerCase() === '.md',
    }
    setOpenFiles((prev) => [...prev, tab])
    setActiveFilePath(tab.relPath)
  }

  const activeFile = openFiles.find((f) => f.relPath === activeFilePath) ?? null

  const updateActiveContent = (content: string) => {
    if (!activeFile) return
    setOpenFiles((prev) =>
      prev.map((f) => (f.relPath === activeFile.relPath ? { ...f, content } : f))
    )
  }

  const saveActiveFile = async () => {
    if (!activeFile || activeFile.kind !== 'text') return
    setSaving(true)
    try {
      const res = await fetch('/api/workspace/file', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ relPath: activeFile.relPath, content: activeFile.content }),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      setOpenFiles((prev) =>
        prev.map((f) =>
          f.relPath === activeFile.relPath ? { ...f, savedContent: f.content, size: f.content.length } : f
        )
      )
      pushToast(`Đã lưu ${activeFile.name}`, 'success')
    } catch (err) {
      pushToast(`Lưu lỗi: ${err instanceof Error ? err.message : String(err)}`, 'warn')
    } finally {
      setSaving(false)
    }
  }

  const closeFile = (relPath: string) => {
    setOpenFiles((prev) => {
      const next = prev.filter((f) => f.relPath !== relPath)
      if (activeFilePath === relPath) setActiveFilePath(next[next.length - 1]?.relPath ?? null)
      return next
    })
  }

  const handleImportFile = async (relPath: string) => {
    const res = await fetch('/api/workspace/file/import-to-map', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ relPath }),
    })
    const data = await res.json()
    if (!res.ok) {
      pushToast(data.error || 'Import lỗi', 'warn')
      return
    }
    await refreshSnapshot()
    pushToast(`+${data.count} API (${data.format}) đã lên API Canvas!`, 'success')
  }

  const handlePinNote = async (file: OpenFileTab) => {
    const snippet = file.content.slice(0, 420)
    await createNote({
      title: `File: ${file.name}`,
      content: `Path: ${file.relPath}\n\n${snippet}`,
      color: 'peach',
      tags: ['workspace', file.ext.replace('.', '') || 'file'],
      authorKind: 'human',
      authorName: 'You',
    })
    pushToast('Đã ghim file thành Sticky Note trên Brainstorm Board!', 'success')
  }

  const handleCreateFile = async () => {
    const cleaned = newFileName.trim()
    if (!cleaned) return
    const res = await fetch('/api/workspace/file/create', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ relPath: cleaned, isDir: false, content: '' }),
    })
    const data = await res.json()
    if (!res.ok) {
      pushToast(data.error || 'Tạo file lỗi', 'warn')
      return
    }
    setNewFileName('')
    setShowNewFile(false)
    await loadDir('')
    pushToast(`Đã tạo ${data.relPath}`, 'success')
  }

  const renderTree = (rel: string, depth: number) => {
    const items = treeCache[rel] ?? []
    const q = treeFilter.trim().toLowerCase()
    const visible = q
      ? items.filter((it) => it.isDir || it.name.toLowerCase().includes(q) || it.relPath.toLowerCase().includes(q))
      : items

    return visible.map((entry) => {
      const isOpen = Boolean(expanded[entry.relPath])
      const isSelected = activeFilePath === entry.relPath
      return (
        <div key={entry.relPath}>
          <button
            onClick={() => (entry.isDir ? void toggleDir(entry.relPath) : void openFile(entry))}
            className={`flex w-full items-center gap-1.5 rounded-lg px-2 py-1 text-left text-xs transition ${
              isSelected
                ? 'border border-[#1e293b] bg-[#fef08a] font-bold text-[#1e293b]'
                : 'border border-transparent text-[#334155] hover:bg-[#f5efe2]'
            }`}
            style={{ paddingLeft: `${8 + depth * 14}px` }}
            title={entry.relPath}
          >
            {entry.isDir ? (
              isOpen ? <ChevronDown className="h-3 w-3 shrink-0 text-[#64748b]" /> : <ChevronRight className="h-3 w-3 shrink-0 text-[#64748b]" />
            ) : (
              <span className="w-3 shrink-0" />
            )}
            {fileIcon(entry)}
            <span className="truncate">{entry.name}</span>
          </button>
          {entry.isDir && isOpen && <div>{renderTree(entry.relPath, depth + 1)}</div>}
        </div>
      )
    })
  }

  const allQuickRoots = Array.from(new Set([...recentRoots, ...suggestedRoots]))

  return (
    <div className="sketch-paper flex h-full w-full flex-col overflow-hidden p-3 gap-2.5">
      {/* Top Project Bar */}
      <div className="sketch-card flex shrink-0 flex-wrap items-center gap-2 bg-[#fffdf8] px-3 py-2">
        <button
          onClick={() => setShowTree((v) => !v)}
          className={`sketch-btn p-1.5 ${showTree ? 'bg-[#fed7aa] text-[#7c2d12]' : 'bg-[#fffdf8] text-[#475569]'}`}
          title="Ẩn/hiện cây thư mục"
        >
          <PanelLeft className="h-3.5 w-3.5" />
        </button>

        <button
          onClick={() => void pickWorkspaceFolder()}
          className="sketch-btn font-display flex items-center gap-1.5 bg-[#fef08a] px-2.5 py-1.5 text-xs font-bold text-[#713f12]"
        >
          <FolderSearch className="h-3.5 w-3.5" />
          Browse...
        </button>

        <input
          value={pathInput}
          onChange={(e) => setPathInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') void openWorkspace(pathInput)
          }}
          placeholder="Dán đường dẫn thư mục project (vd: C:\projects\my-target) rồi bấm Enter..."
          className="sketch-input min-w-[240px] flex-1 px-2.5 py-1 font-mono text-[11.5px]"
        />

        {allQuickRoots.length > 0 && (
          <select
            value=""
            onChange={(e) => {
              if (e.target.value) void openWorkspace(e.target.value)
            }}
            className="sketch-btn font-display bg-[#fffdf8] px-2 py-1.5 text-[11px] font-semibold text-[#1e293b] outline-none"
          >
            <option value="">Recent / Quick...</option>
            {allQuickRoots.map((p) => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
        )}

        {workspaceRoot && (
          projectStore?.active ? (
            <div className="flex items-center gap-1">
              <span
                className="sketch-pill flex items-center gap-1 bg-[#dcfce7] px-2.5 py-1 font-mono text-[10.5px] font-bold text-[#14532d]"
                title={projectStore.dir || '.apilens/ Vault đang đồng bộ 2 chiều'}
              >
                <span className="h-2 w-2 rounded-full bg-[#16a34a]" />
                .apilens/ Vault
              </span>
              <button
                onClick={() => void syncProjectStore().then(() => loadDir(''))}
                className="sketch-btn font-display bg-[#fffdf8] px-2 py-1 text-[10.5px] font-bold text-[#1e293b]"
                title="Đồng bộ ngay 2 chiều giữa thư mục .apilens/ và UI"
              >
                Sync ⇄
              </button>
            </div>
          ) : (
            <button
              onClick={() => void initProjectStore().then((ok) => { if (ok) void loadDir('') })}
              className="sketch-btn font-display flex items-center gap-1 bg-[#bbf7d0] px-2.5 py-1.5 text-[11px] font-bold text-[#14532d]"
              title="Tạo thư mục dữ liệu chuẩn .apilens/ để AI & UI đồng bộ 2 chiều"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Init .apilens/
            </button>
          )
        )}

        <button
          onClick={() => setTab('harness')}
          className="sketch-btn font-display ml-auto flex items-center gap-1.5 bg-[#facc15] px-3 py-1.5 text-xs font-bold text-[#0c0e13]"
          title="Mở tab AI Harness (OpenCode Session Chat + Terminal)"
        >
          <Bot className="h-3.5 w-3.5" />
          Mở AI Harness &amp; Terminal
        </button>
      </div>

      {/* Main Split Workspace */}
      <div className="flex min-h-0 flex-1 gap-2.5 overflow-hidden">
        {/* Left: File Explorer Tree */}
        {showTree && (
          <aside className="sketch-card flex w-[256px] shrink-0 flex-col overflow-hidden bg-[#fffdf8]">
            <div className="flex items-center justify-between gap-1 border-b-2 border-[#1e293b] bg-[#fed7aa] px-2.5 py-2 text-[#0c0e13]">
              <div className="font-display flex min-w-0 items-center gap-1.5 text-xs font-bold text-[#0c0e13]">
                <FolderOpen className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">
                  {workspaceRoot ? workspaceRoot.split(/[\\/]/).pop() : 'Explorer'}
                </span>
              </div>
              {workspaceRoot && (
                <div className="flex items-center gap-0.5">
                  <button
                    onClick={() => setShowNewFile((v) => !v)}
                    className="rounded p-1 text-[#0c0e13] hover:bg-black/10"
                    title="Tạo file mới"
                  >
                    <FilePlus2 className="h-3.5 w-3.5" />
                  </button>
                  <button
                    onClick={() => void loadDir('')}
                    className="rounded p-1 text-[#0c0e13] hover:bg-black/10"
                    title="Làm mới cây thư mục"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}
            </div>

            {workspaceRoot ? (
              <>
                <div className="border-b border-dashed border-[#cbd5e1] p-2">
                  <input
                    value={treeFilter}
                    onChange={(e) => setTreeFilter(e.target.value)}
                    placeholder="Lọc file..."
                    className="sketch-input w-full px-2 py-1 text-[11px]"
                  />
                  {showNewFile && (
                    <div className="mt-1.5 flex gap-1">
                      <input
                        value={newFileName}
                        onChange={(e) => setNewFileName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') void handleCreateFile()
                        }}
                        placeholder="report/note.md"
                        className="sketch-input min-w-0 flex-1 px-2 py-1 font-mono text-[10.5px]"
                      />
                      <button
                        onClick={() => void handleCreateFile()}
                        className="sketch-btn bg-[#bbf7d0] px-2 text-[10.5px] font-bold text-[#14532d]"
                      >
                        OK
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex-1 space-y-0.5 overflow-y-auto p-1.5">
                  {renderTree('', 0)}
                </div>
              </>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center gap-2 p-4 text-center">
                <FolderSearch className="h-8 w-8 text-[#d97706]" />
                <div className="font-hand text-[15px] text-[#475569]">
                  Chưa chọn thư mục project. Bấm Browse hoặc chọn nhanh:
                </div>
                <div className="flex w-full flex-col gap-1.5">
                  {allQuickRoots.slice(0, 4).map((p) => (
                    <button
                      key={p}
                      onClick={() => void openWorkspace(p)}
                      className="sketch-btn truncate bg-[#fef9c3] px-2 py-1.5 text-left font-mono text-[10.5px] font-bold text-[#1e293b]"
                      title={p}
                    >
                      {p.split(/[\\/]/).pop()}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* Right Area: Full-Width File Viewer / Editor */}
        <section className="sketch-card flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-[#fffdf8]">
              {/* Open file tabs */}
              <div className="flex shrink-0 items-center justify-between gap-2 border-b-2 border-[#1e293b] bg-[#f5efe2] px-2 pt-1.5">
                <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                  {openFiles.map((f) => {
                    const dirty = f.kind === 'text' && f.content !== f.savedContent
                    const active = f.relPath === activeFilePath
                    return (
                      <div
                        key={f.relPath}
                        onClick={() => setActiveFilePath(f.relPath)}
                        className={`font-display flex shrink-0 cursor-pointer items-center gap-1.5 rounded-t-xl border-x-2 border-t-2 px-2.5 py-1 text-[11px] font-bold ${
                          active
                            ? '-mb-[2px] border-[#1e293b] bg-[#fffdf8] text-[#1e293b]'
                            : 'border-transparent text-[#64748b] hover:text-[#1e293b]'
                        }`}
                      >
                        <span className="max-w-[130px] truncate">{f.name}</span>
                        {dirty && <span className="h-2 w-2 rounded-full bg-[#f97316]" title="Chưa lưu" />}
                        <button
                          onClick={(e) => {
                            e.stopPropagation()
                            closeFile(f.relPath)
                          }}
                          className="rounded p-0.5 hover:bg-black/10"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      </div>
                    )
                  })}
                  {openFiles.length === 0 && (
                    <span className="font-hand pb-1.5 pl-2 text-[14px] text-[#64748b]">
                      Chọn file bên trái để xem/sửa trực tiếp...
                    </span>
                  )}
                </div>

                {activeFile && (
                  <div className="flex shrink-0 items-center gap-1 pb-1">
                    {activeFile.importable && (
                      <button
                        onClick={() => void handleImportFile(activeFile.relPath)}
                        className="sketch-btn font-display flex items-center gap-1 bg-[#bbf7d0] px-2 py-0.5 text-[10.5px] font-bold text-[#14532d]"
                      >
                        <Sparkles className="h-3 w-3" />
                        Import Map
                      </button>
                    )}
                    {activeFile.kind === 'text' && (
                      <>
                        {activeFile.ext === '.md' && (
                          <button
                            onClick={() =>
                              setOpenFiles((prev) =>
                                prev.map((f) =>
                                  f.relPath === activeFile.relPath ? { ...f, previewMd: !f.previewMd } : f
                                )
                              )
                            }
                            className="sketch-btn font-display flex items-center gap-1 bg-[#e0f2fe] px-2 py-0.5 text-[10.5px] font-bold text-[#0c4a6e]"
                          >
                            {activeFile.previewMd ? <Pencil className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                            {activeFile.previewMd ? 'Edit' : 'View'}
                          </button>
                        )}
                        <button
                          onClick={() => void handlePinNote(activeFile)}
                          className="sketch-btn font-display flex items-center gap-1 bg-[#fef08a] px-2 py-0.5 text-[10.5px] font-bold text-[#713f12]"
                          title="Ghim trích đoạn thành Sticky Note trên Brainstorm Board"
                        >
                          <StickyNote className="h-3 w-3" />
                          Note
                        </button>
                        <button
                          onClick={() => void saveActiveFile()}
                          disabled={saving || activeFile.content === activeFile.savedContent}
                          className="sketch-btn font-display flex items-center gap-1 bg-[#1e293b] px-2.5 py-0.5 text-[10.5px] font-bold text-[#fef08a] disabled:opacity-45"
                        >
                          <Save className="h-3 w-3" />
                          Save
                        </button>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Content */}
              <div className="min-h-0 flex-1 overflow-auto">
                {!activeFile ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                    <div className="sketch-sticky bg-[#fef9c3] px-5 py-4" style={{ transform: 'rotate(-1deg)' }}>
                      <div className="font-display text-sm font-bold text-[#713f12]">
                        Thay VS Code gọn nhẹ ngay trong API-Lens!
                      </div>
                      <p className="font-hand mt-1 max-w-md text-[16px] text-[#334155]">
                        Mở file `.md`, `.json`, `.http`, ảnh screenshot, file `.xlsx` bên trái — hoặc bấm <b>+ AGY / + OpenCode</b> ở khung Terminal để chạy AI ngay cạnh.
                      </p>
                      <button
                        onClick={() => setTab('brainstorm')}
                        className="sketch-btn font-display mt-3 bg-[#e9d5ff] px-3 py-1 text-[11px] font-bold text-[#581c87]"
                      >
                        Mở Brainstorm Board
                      </button>
                    </div>
                  </div>
                ) : activeFile.kind === 'image' ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2 bg-[#f8fafc] p-4">
                    <img
                      src={activeFile.rawUrl}
                      alt={activeFile.name}
                      className="sketch-card max-h-full max-w-full object-contain bg-white"
                    />
                    <span className="font-mono text-[10.5px] text-[#64748b]">
                      {activeFile.relPath} · {formatBytes(activeFile.size)}
                    </span>
                  </div>
                ) : activeFile.kind === 'binary' ? (
                  <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
                    <FileSpreadsheet className="h-12 w-12 text-[#059669]" />
                    <div className="font-display text-sm font-bold text-[#1e293b]">{activeFile.name}</div>
                    <div className="font-mono text-xs text-[#64748b]">
                      {formatBytes(activeFile.size)} · {activeFile.reason}
                    </div>
                    {activeFile.importable && (
                      <button
                        onClick={() => void handleImportFile(activeFile.relPath)}
                        className="sketch-btn font-display flex items-center gap-2 bg-[#bbf7d0] px-4 py-2 text-xs font-bold text-[#14532d]"
                      >
                        <Sparkles className="h-4 w-4" />
                        Import thẳng lên API Canvas
                      </button>
                    )}
                  </div>
                ) : activeFile.previewMd ? (
                  <div className="h-full overflow-y-auto bg-[#fdfaf3] px-6 py-5">
                    <div className="mx-auto w-full max-w-4xl">
                      <MarkdownPreview
                        content={activeFile.content}
                        resolveImage={(raw) => {
                          const u = raw.trim()
                          if (u.startsWith('http://') || u.startsWith('https://') || u.startsWith('/api/') || u.startsWith('data:image/')) {
                            return u
                          }
                          const dirParts = activeFile.relPath.replace(/\\/g, '/').split('/').slice(0, -1)
                          const segs = u.replace(/\\/g, '/').split('/')
                          const resolved = [...dirParts]
                          for (const seg of segs) {
                            if (!seg || seg === '.') continue
                            if (seg === '..') resolved.pop()
                            else resolved.push(seg)
                          }
                          return `/api/workspace/raw?rel=${encodeURIComponent(resolved.join('/'))}`
                        }}
                      />
                    </div>
                  </div>
                ) : (
                  <textarea
                    value={activeFile.content}
                    onChange={(e) => updateActiveContent(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
                        e.preventDefault()
                        void saveActiveFile()
                      }
                    }}
                    spellCheck={false}
                    className="h-full w-full resize-none bg-[#fffdf8] p-4 font-mono text-[12.5px] leading-relaxed text-[#1e293b] outline-none"
                  />
                )}
              </div>
            </section>
      </div>
    </div>
  )
}
