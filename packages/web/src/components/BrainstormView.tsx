import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  ConnectionMode,
  useNodesState,
  useReactFlow,
  type Connection,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import {
  Bot,
  Check,
  Columns3,
  Download,
  FileCode2,
  LayoutGrid,
  Lightbulb,
  Link2,
  Loader2,
  MessageSquareText,
  Pencil,
  Pin,
  Plus,
  Search,
  Send,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react'
import type { ApiNote, EndpointNode, NoteColor, NoteLink } from '@apilens/shared'
import { useLensStore } from '../stores/useLensStore.js'
import { NOTE_COLOR_META } from './EndpointDrawer.js'

const NOTE_COLORS = Object.keys(NOTE_COLOR_META) as NoteColor[]
const LINK_PRESETS = ['supplies userId', 'same JWT', 'depends on', 'needs check', 'leaks data', 'relates to']

const SEV_STYLE: Record<string, string> = {
  high: 'bg-[#fecdd3] text-[#0c0e13]',
  medium: 'bg-[#fde68a] text-[#0c0e13]',
  low: 'bg-[#bae6fd] text-[#0c0e13]',
  info: 'bg-[#e2e8f0] text-[#0c0e13]',
}

function hashTilt(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) | 0
  const norm = ((Math.abs(h) % 17) - 8) / 8
  return Number((norm * 0.7).toFixed(2))
}

function findFreeSlot(
  desiredX: number,
  desiredY: number,
  existing: Array<{ posX: number | null; posY: number | null }>
): { x: number; y: number } {
  const CARD_W = 310
  const CARD_H = 260
  const occupied = existing
    .filter((e) => e.posX !== null && e.posY !== null)
    .map((e) => ({ x: e.posX as number, y: e.posY as number }))

  const overlaps = (x: number, y: number) =>
    occupied.some((o) => Math.abs(o.x - x) < CARD_W - 24 && Math.abs(o.y - y) < CARD_H - 36)

  if (!overlaps(desiredX, desiredY)) return { x: desiredX, y: desiredY }
  for (let ring = 1; ring <= 8; ring++) {
    for (let dx = -ring; dx <= ring; dx++) {
      for (let dy = -ring; dy <= ring; dy++) {
        if (Math.abs(dx) !== ring && Math.abs(dy) !== ring) continue
        const cx = desiredX + dx * CARD_W
        const cy = desiredY + dy * CARD_H
        if (!overlaps(cx, cy)) return { x: cx, y: cy }
      }
    }
  }
  return { x: desiredX + 40, y: desiredY + 40 }
}

interface StickyNodeData extends Record<string, unknown> {
  note: ApiNote
  endpoint?: EndpointNode
  onJumpEndpoint: (epId: string) => void
  onOpenThread: (noteId: string) => void
  onTogglePin: (note: ApiNote) => void
  onSendToAi: (noteId: string) => void
  onUpdate: (id: string, patch: Partial<ApiNote>) => Promise<unknown>
  onDelete: (id: string) => Promise<void>
}

function StickyNoteNode({ data }: NodeProps<Node<StickyNodeData>>) {
  const { note, endpoint, onJumpEndpoint, onOpenThread, onTogglePin, onSendToAi, onUpdate, onDelete } = data
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(note.title)
  const [content, setContent] = useState(note.content)
  const [tagsText, setTagsText] = useState(note.tags.join(', '))

  useEffect(() => {
    if (!editing) {
      setTitle(note.title)
      setContent(note.content)
      setTagsText(note.tags.join(', '))
    }
  }, [note.title, note.content, note.tags, editing])

  const meta = NOTE_COLOR_META[note.color] ?? NOTE_COLOR_META.yellow
  const tilt = note.pinned ? 0 : hashTilt(note.id)
  const isLong = (note.content || '').length > 160 || (note.content || '').split('\n').length > 4

  const handleSave = async () => {
    await onUpdate(note.id, {
      title: title.trim() || 'Untitled Note',
      content,
      tags: tagsText.split(',').map((s) => s.trim()).filter(Boolean),
    })
    setEditing(false)
  }

  return (
    <div
      className={`sketch-sticky relative w-[285px] p-3 text-[#0c0e13] ${
        note.pinned ? 'ring-2 ring-[#f59e0b] ring-offset-1 ring-offset-[#0c0e13]' : ''
      }`}
      style={{
        backgroundColor: meta.bg,
        transform: `rotate(${tilt}deg)`,
      }}
    >
      <span className="washi-tape pointer-events-none absolute -top-2.5 left-1/2 h-4 w-16 -translate-x-1/2 -rotate-2" />

      <Handle id="t" type="source" position={Position.Top} className="!h-3 !w-3 !border-2 !border-[#0c0e13] !bg-[#fb7185]" title="Kéo để nối ý tưởng" />
      <Handle id="r" type="source" position={Position.Right} className="!h-3 !w-3 !border-2 !border-[#0c0e13] !bg-[#38bdf8]" title="Kéo để nối ý tưởng" />
      <Handle id="b" type="source" position={Position.Bottom} className="!h-3 !w-3 !border-2 !border-[#0c0e13] !bg-[#4ade80]" title="Kéo để nối ý tưởng" />
      <Handle id="l" type="source" position={Position.Left} className="!h-3 !w-3 !border-2 !border-[#0c0e13] !bg-[#fde047]" title="Kéo để nối ý tưởng" />

      {/* Header */}
      <div className="flex items-center justify-between gap-1">
        <div className="flex min-w-0 items-center gap-1">
          <span
            className={`sketch-pill flex shrink-0 items-center gap-1 px-2 py-0.5 text-[10px] font-bold ${
              note.authorKind === 'ai' ? 'bg-[#e9d5ff] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#0c0e13]'
            }`}
          >
            {note.authorKind === 'ai' ? <Bot className="h-3 w-3" /> : <User className="h-3 w-3" />}
            {note.authorKind === 'ai' ? `AI·${note.authorName}` : note.authorName || 'You'}
          </span>
          {note.pinned && (
            <span className="sketch-pill bg-[#fde68a] px-1.5 py-0.5 text-[9px] font-bold text-[#0c0e13]">
              📌 Ghim
            </span>
          )}
        </div>

        <div className="nodrag nopan flex shrink-0 items-center gap-0.5">
          {note.authorKind === 'human' && (
            <button
              onClick={() => onSendToAi(note.id)}
              className="rounded-md p-1 text-[#0c0e13] transition hover:bg-black/10"
              title="Gửi Note này tới AI"
            >
              <Send className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            onClick={() => onOpenThread(note.id)}
            className={`flex items-center gap-0.5 rounded-md px-1 py-0.5 font-mono text-[9.5px] font-bold transition hover:bg-black/10 ${
              note.aiStatus === 'thinking'
                ? 'bg-[#bae6fd] text-[#0c0e13]'
                : (note.replies?.length ?? 0) > 0
                ? 'bg-[#e9d5ff] text-[#0c0e13]'
                : 'text-[#334155]'
            }`}
            title="Mở toàn bộ nội dung & Hỏi / Phản biện AI"
          >
            {note.aiStatus === 'thinking' ? <Loader2 className="h-3 w-3 animate-spin" /> : <MessageSquareText className="h-3 w-3" />}
            {(note.replies?.length ?? 0) > 0 && (
              <span>{(note.replies ?? []).filter((r) => r.role === 'answer').length}</span>
            )}
          </button>
          <button
            onClick={() => onTogglePin(note)}
            className={`rounded-md p-1 transition hover:bg-black/10 ${note.pinned ? 'bg-[#fde68a] text-[#0c0e13]' : 'text-[#475569]'}`}
            title={note.pinned ? 'Bỏ ghim (cho phép kéo thả)' : 'Ghim cố định trên Board'}
          >
            <Pin className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => setEditing((v) => !v)}
            className="rounded-md p-1 text-[#334155] transition hover:bg-black/10"
            title="Sửa trực tiếp"
          >
            <Pencil className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={() => void onDelete(note.id)}
            className="rounded-md p-1 text-[#e11d48] transition hover:bg-black/10"
            title="Xóa note"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Linked API chip */}
      {endpoint && (
        <button
          onClick={() => onJumpEndpoint(endpoint.id)}
          className="nodrag nopan mt-2 flex w-full items-center gap-1.5 rounded-lg border border-[#0c0e13] bg-white/85 px-2 py-1 text-left transition hover:bg-white"
          title="Nhấn để mở API này trên API Canvas"
        >
          <span className="rounded bg-[#bae6fd] px-1 py-0.2 font-mono text-[9px] font-bold text-[#0c0e13]">
            {endpoint.method}
          </span>
          <span className="truncate font-mono text-[10px] font-bold text-[#0c0e13]">
            {endpoint.normalizedPath}
          </span>
        </button>
      )}

      {/* Body or inline editor */}
      {editing ? (
        <div className="nodrag nopan mt-2 space-y-1.5">
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Tiêu đề..."
            className="sketch-input font-display w-full px-2 py-1 text-xs font-bold"
          />
          <textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={4}
            placeholder="Ghi chú..."
            className="sketch-input w-full p-2 text-xs"
          />
          <input
            value={tagsText}
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="tags, cách nhau dấu phẩy"
            className="sketch-input w-full px-2 py-1 text-[10.5px]"
          />
          <div className="flex justify-end gap-1.5">
            <button onClick={() => setEditing(false)} className="sketch-btn bg-[#fffdf8] px-2 py-0.5 text-[10.5px] font-bold">
              Hủy
            </button>
            <button onClick={() => void handleSave()} className="sketch-btn flex items-center gap-1 bg-[#bbf7d0] px-2 py-0.5 text-[10.5px] font-bold text-[#0c0e13]">
              <Check className="h-3 w-3" /> Lưu
            </button>
          </div>
        </div>
      ) : (
        <>
          <h3 className="font-display mt-2 truncate text-[13px] font-bold leading-snug text-[#0c0e13]">
            {note.title || 'Untitled Note'}
          </h3>
          <p className="mt-1 max-h-[88px] overflow-hidden whitespace-pre-wrap text-[12px] leading-snug text-[#1e293b]">
            {note.content || '(nhấn cây bút để viết...)'}
          </p>
          {isLong && (
            <button
              onClick={() => onOpenThread(note.id)}
              className="nodrag nopan mt-1 font-display text-[10.5px] font-bold text-[#0c4a6e] underline"
            >
              Mở rộng xem đủ ▾
            </button>
          )}
        </>
      )}

      {/* Footer: tags + pastel color dots */}
      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-dashed border-[#0c0e13]/25 pt-1.5">
        <div className="flex max-w-[165px] flex-wrap gap-1 overflow-hidden">
          {note.tags.slice(0, 3).map((t) => (
            <span
              key={t}
              className="rounded-md border border-[#0c0e13]/35 bg-white/75 px-1.5 py-0 font-mono text-[9px] font-bold text-[#0c0e13]"
            >
              #{t}
            </span>
          ))}
        </div>
        <div className="nodrag nopan flex items-center gap-1">
          {NOTE_COLORS.map((c) => (
            <button
              key={c}
              onClick={() => void onUpdate(note.id, { color: c })}
              title={NOTE_COLOR_META[c].label}
              className={`h-3.5 w-3.5 rounded-full border border-[#0c0e13] transition ${
                note.color === c ? 'scale-115 ring-1 ring-[#0c0e13] ring-offset-1' : 'opacity-75 hover:opacity-100'
              }`}
              style={{ background: NOTE_COLOR_META[c].swatch }}
            />
          ))}
        </div>
      </div>
    </div>
  )
}

const nodeTypes = {
  stickyNote: StickyNoteNode,
}

function BrainstormInner() {
  const {
    theme,
    brainstormBoardMode: boardMode,
    setBrainstormBoardMode: setBoardMode,
    brainstormAuthorFilter: authorFilter,
    setBrainstormAuthorFilter: setAuthorFilter,
    notes,
    noteLinks,
    endpoints,
    hypotheses,
    observations,
    createNote,
    updateNote,
    deleteNote,
    askAiOnNote,
    sendNoteToAi,
    createNoteLink,
    updateNoteLink,
    deleteNoteLink,
    selectEndpoint,
    selectTrace,
    setTab,
    loadDemoWorkspace,
    pushToast,
  } = useLensStore()

  const { screenToFlowPosition, setCenter } = useReactFlow()
  const titleInputRef = useRef<HTMLInputElement | null>(null)

  const [epFilter, setEpFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [showNewForm, setShowNewForm] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newContent, setNewContent] = useState('')
  const [newColor, setNewColor] = useState<NoteColor>('yellow')
  const [newEndpointId, setNewEndpointId] = useState('')
  const [newTags, setNewTags] = useState('')

  const [selectedLink, setSelectedLink] = useState<NoteLink | null>(null)
  const [linkLabelDraft, setLinkLabelDraft] = useState('')
  const [threadNoteId, setThreadNoteId] = useState<string | null>(null)
  const [threadQuestion, setThreadQuestion] = useState('')
  const [threadTarget, setThreadTarget] = useState<'btw' | 'agy' | 'opencode' | 'terminal'>('btw')
  const threadNote = notes.find((n) => n.id === threadNoteId) ?? null

  const endpointById = useMemo(() => {
    const m = new Map<string, EndpointNode>()
    for (const ep of endpoints) m.set(ep.id, ep)
    return m
  }, [endpoints])

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase()
    return notes.filter((n) => {
      if (authorFilter === 'human' && n.authorKind !== 'human') return false
      if (authorFilter === 'ai' && n.authorKind !== 'ai') return false
      if (authorFilter === 'pinned' && !n.pinned) return false
      if (epFilter === 'free' && n.endpointId !== null) return false
      if (epFilter !== 'all' && epFilter !== 'free' && n.endpointId !== epFilter) return false
      if (
        q &&
        !n.title.toLowerCase().includes(q) &&
        !n.content.toLowerCase().includes(q) &&
        !n.tags.some((t) => t.toLowerCase().includes(q)) &&
        !n.authorName.toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
  }, [notes, authorFilter, epFilter, search])

  const humanNotes = useMemo(() => filteredNotes.filter((n) => n.authorKind === 'human'), [filteredNotes])
  const aiNotes = useMemo(() => filteredNotes.filter((n) => n.authorKind === 'ai'), [filteredNotes])

  const jumpToEndpoint = useCallback(
    (epId: string) => {
      selectEndpoint(epId)
      setTab('canvas')
    },
    [selectEndpoint, setTab]
  )

  const handleTogglePin = useCallback(
    async (note: ApiNote) => {
      const next = !note.pinned
      const res = await updateNote(note.id, { pinned: next })
      if (res) {
        pushToast(next ? 'Đã ghim cố định note trên Board!' : 'Đã bỏ ghim note — có thể kéo thả tự do', 'info')
      }
    },
    [updateNote, pushToast]
  )

  const computedNodes = useMemo<Node[]>(() => {
    const placed: Array<{ posX: number | null; posY: number | null }> = []
    return filteredNotes.map((n, idx) => {
      let x = n.posX
      let y = n.posY
      if (x === null || y === null) {
        const col = idx % 3
        const row = Math.floor(idx / 3)
        const slot = findFreeSlot(90 + col * 340, 120 + row * 280, placed)
        x = slot.x
        y = slot.y
      }
      placed.push({ posX: x, posY: y })
      return {
        id: n.id,
        type: 'stickyNote',
        position: { x, y },
        draggable: !n.pinned,
        data: {
          note: n,
          endpoint: n.endpointId ? endpointById.get(n.endpointId) : undefined,
          onJumpEndpoint: jumpToEndpoint,
          onOpenThread: (id: string) => setThreadNoteId(id),
          onTogglePin: (note: ApiNote) => void handleTogglePin(note),
          onSendToAi: (id: string) => void sendNoteToAi(id),
          onUpdate: updateNote,
          onDelete: deleteNote,
        },
      }
    })
  }, [filteredNotes, endpointById, jumpToEndpoint, handleTogglePin, sendNoteToAi, updateNote, deleteNote])

  const [rfNodes, setRfNodes, onNodesChange] = useNodesState<Node>(computedNodes)

  useEffect(() => {
    setRfNodes(computedNodes)
  }, [computedNodes, setRfNodes])

  const visibleNoteIds = useMemo(() => new Set(filteredNotes.map((n) => n.id)), [filteredNotes])

  const flowEdges = useMemo<Edge[]>(() => {
    return noteLinks
      .filter((l) => visibleNoteIds.has(l.sourceNoteId) && visibleNoteIds.has(l.targetNoteId))
      .map((l) => ({
        id: l.id,
        source: l.sourceNoteId,
        target: l.targetNoteId,
        label: l.label || 'relates to',
        type: 'default',
        style: {
          stroke: l.color || '#facc15',
          strokeWidth: selectedLink?.id === l.id ? 3.4 : 2.3,
          strokeDasharray: '7 4',
        },
        labelStyle: {
          fill: '#0c0e13',
          fontSize: 11.5,
          fontWeight: 700,
          fontFamily: 'Be Vietnam Pro, sans-serif',
        },
        labelBgStyle: {
          fill: selectedLink?.id === l.id ? '#fef08a' : '#fffdf8',
          fillOpacity: 1,
          stroke: '#0c0e13',
          strokeWidth: 1.6,
        },
        labelBgPadding: [8, 4],
        labelBgBorderRadius: 10,
        markerEnd: { type: MarkerType.ArrowClosed, color: l.color || '#facc15' },
      }))
  }, [noteLinks, visibleNoteIds, selectedLink?.id])

  const onNodeDragStop = useCallback(
    (_ev: MouseEvent | TouchEvent, node: Node) => {
      void updateNote(node.id, { posX: Math.round(node.position.x), posY: Math.round(node.position.y) })
    },
    [updateNote]
  )

  const onConnect = useCallback(
    async (conn: Connection) => {
      if (!conn.source || !conn.target || conn.source === conn.target) return
      const created = await createNoteLink({
        sourceNoteId: conn.source,
        targetNoteId: conn.target,
        label: 'relates to',
      })
      if (created) {
        setSelectedLink(created)
        setLinkLabelDraft(created.label)
        pushToast('Đã nối 2 ý tưởng! Đặt nhãn cho mũi tên nhé.', 'success')
      }
    },
    [createNoteLink, pushToast]
  )

  const handleAutoTidy = async () => {
    const groups = new Map<string, ApiNote[]>()
    for (const n of notes) {
      const ep = n.endpointId ? endpointById.get(n.endpointId) : undefined
      const key = ep ? ep.serviceName : n.authorKind === 'human' ? 'aaa-my-notes' : 'zzz-ai-notes'
      const list = groups.get(key) ?? []
      list.push(n)
      groups.set(key, list)
    }
    const keys = Array.from(groups.keys()).sort()
    await Promise.all(
      keys.flatMap((k, colIdx) => {
        const list = groups.get(k) ?? []
        return list.map((n, rowIdx) =>
          updateNote(n.id, { posX: 90 + colIdx * 340, posY: 120 + rowIdx * 290 })
        )
      })
    )
    setCenter(460, 260, { zoom: 0.85, duration: 350 })
    pushToast('Đã xếp lại Sticky Notes thoáng đẹp, không đè nhau!', 'success')
  }

  const handleCreateSticky = async () => {
    if (!newTitle.trim() && !newContent.trim()) {
      pushToast('Hãy nhập tiêu đề hoặc nội dung ghi chú trước khi ghim!', 'warn')
      titleInputRef.current?.focus()
      return
    }
    let desired = { x: 140 + (notes.length % 5) * 32, y: 130 + (notes.length % 5) * 32 }
    if (boardMode === 'canvas' && notes.length > 0) {
      try {
        desired = screenToFlowPosition({
          x: window.innerWidth * 0.52,
          y: window.innerHeight * 0.45,
        })
      } catch {}
    }
    const free = findFreeSlot(Math.round(desired.x), Math.round(desired.y), notes)
    const created = await createNote({
      endpointId: newEndpointId || null,
      title: newTitle.trim() || 'Idea Note',
      content: newContent.trim(),
      color: newColor,
      tags: newTags.split(',').map((s) => s.trim()).filter(Boolean),
      posX: free.x,
      posY: free.y,
    })
    if (created) {
      // Ensure active filters don't hide the newly pinned note
      if (authorFilter === 'ai' || authorFilter === 'pinned') setAuthorFilter('all')
      if (search.trim()) setSearch('')
      if (epFilter !== 'all' && ((epFilter === 'free' && created.endpointId) || (epFilter !== 'free' && epFilter !== created.endpointId))) {
        setEpFilter('all')
      }
      setNewTitle('')
      setNewContent('')
      setNewTags('')
      setNewEndpointId('')
      setShowNewForm(false)
      pushToast('Đã ghim Sticky Note lên Board!', 'success')
      if (boardMode === 'canvas') {
        window.setTimeout(() => {
          setCenter(free.x + 140, free.y + 95, { zoom: 0.9, duration: 350 })
        }, 60)
      }
    }
  }

  const saveLinkLabel = async (label: string) => {
    if (!selectedLink) return
    const updated = await updateNoteLink(selectedLink.id, { label: label.trim() || 'relates to' })
    if (updated) {
      setSelectedLink(updated)
      setLinkLabelDraft(updated.label)
      pushToast('Đã cập nhật nhãn kết nối!', 'success')
    }
  }

  const handleDeleteLink = async () => {
    if (!selectedLink) return
    await deleteNoteLink(selectedLink.id)
    setSelectedLink(null)
    pushToast('Đã xóa mũi tên nối.', 'info')
  }

  return (
    <div className="sketch-paper relative h-full w-full">
      {/* Top floating toolbar */}
      <div className="pointer-events-none absolute left-4 right-4 top-4 z-20 flex flex-wrap items-center gap-2">
        <button
          onClick={() => setShowNewForm((v) => !v)}
          className="sketch-btn font-display pointer-events-auto flex items-center gap-1.5 bg-[#fef08a] px-3 py-1.5 text-xs font-bold text-[#0c0e13]"
        >
          <Plus className="h-4 w-4" />
          New Sticky Note
        </button>

        {/* Board vs Separated Columns Switcher with crisp divider */}
        <div className="sketch-card pointer-events-auto flex items-center gap-1 bg-[#fffdf8] p-1">
          <button
            onClick={() => setBoardMode('canvas')}
            className={`font-display flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
              boardMode === 'canvas' ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]' : 'text-[#64748b] hover:text-[#1e293b]'
            }`}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Board
          </button>
          <span className="h-5 w-[2px] rounded-full bg-[#cbd5e1]" aria-hidden="true" />
          <button
            onClick={() => setBoardMode('columns')}
            className={`font-display flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
              boardMode === 'columns' ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]' : 'text-[#64748b] hover:text-[#1e293b]'
            }`}
          >
            <Columns3 className="h-3.5 w-3.5" />
            Của tôi · AI · Findings ({observations.length})
          </button>
        </div>

        {/* Search */}
        <div className="sketch-card pointer-events-auto flex items-center gap-1.5 bg-[#fffdf8] px-3 py-1.5">
          <Search className="h-3.5 w-3.5 text-[#475569]" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm note, tag, AI..."
            className="w-36 bg-transparent text-xs font-semibold text-[#1e293b] placeholder-[#94a3b8] outline-none"
          />
        </div>

        {/* Author filter pills — "Tất cả" placed at the END with divider */}
        <div className="sketch-card pointer-events-auto flex items-center gap-1 bg-[#fffdf8] p-1">
          {(
            [
              ['human', 'Của tôi'],
              ['ai', 'AI'],
              ['pinned', '📌 Ghim'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setAuthorFilter(id)}
              className={`font-display rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
                authorFilter === id ? 'border border-[#0c0e13] bg-[#bae6fd] text-[#0c0e13]' : 'text-[#64748b] hover:text-[#1e293b]'
              }`}
            >
              {label}
            </button>
          ))}
          <span className="mx-0.5 h-4 w-[2px] rounded-full bg-[#cbd5e1]" aria-hidden="true" />
          <button
            onClick={() => setAuthorFilter('all')}
            className={`font-display rounded-lg px-2 py-0.5 text-[11px] font-bold transition ${
              authorFilter === 'all' ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]' : 'text-[#64748b] hover:text-[#1e293b]'
            }`}
          >
            Tất cả
          </button>
        </div>

        <select
          value={epFilter}
          onChange={(e) => setEpFilter(e.target.value)}
          className="sketch-btn font-display pointer-events-auto bg-[#fffdf8] px-2.5 py-1.5 text-[11px] font-semibold text-[#1e293b] outline-none"
        >
          <option value="all">Tất cả API ({notes.length})</option>
          <option value="free">Chỉ Free Notes</option>
          {endpoints.map((ep) => (
            <option key={ep.id} value={ep.id}>
              {ep.method} {ep.normalizedPath}
            </option>
          ))}
        </select>

        {boardMode === 'canvas' && (
          <button
            onClick={() => void handleAutoTidy()}
            className="sketch-btn font-display pointer-events-auto flex items-center gap-1.5 bg-[#bbf7d0] px-3 py-1.5 text-xs font-bold text-[#0c0e13]"
            title="Xếp lại note cách xa nhau, không đè chồng"
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            Auto-Tidy
          </button>
        )}

        <div className="sketch-pill pointer-events-auto ml-auto hidden items-center gap-1.5 bg-[#fffdf8] px-3 py-1 text-[11px] font-semibold text-[#475569] xl:flex">
          <Link2 className="h-3.5 w-3.5 text-[#38bdf8]" />
          Kéo chấm tròn cạnh note để nối ý tưởng!
        </div>
      </div>

      {/* Inline New Sticky Note Composer */}
      {showNewForm && (
        <div
          className="sketch-sticky absolute left-4 top-16 z-30 w-[335px] p-4"
          style={{ background: NOTE_COLOR_META[newColor].bg }}
        >
          <div className="flex items-center justify-between">
            <div className="font-display text-sm font-bold text-[#0c0e13]">Tạo Sticky Note mới</div>
            <button onClick={() => setShowNewForm(false)} className="rounded p-1 text-[#0c0e13] hover:bg-black/10">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="mt-2.5 space-y-2 text-xs">
            <input
              ref={titleInputRef}
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Tiêu đề ngắn..."
              className="sketch-input font-display w-full px-2.5 py-1.5 font-bold"
            />
            <textarea
              value={newContent}
              onChange={(e) => setNewContent(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                  e.preventDefault()
                  void handleCreateSticky()
                }
              }}
              rows={3}
              placeholder="Ý tưởng, manh mối... (Ctrl+Enter để ghim nhanh)"
              className="sketch-input w-full p-2 text-xs"
            />
            <select
              value={newEndpointId}
              onChange={(e) => setNewEndpointId(e.target.value)}
              className="sketch-input w-full px-2.5 py-1.5 text-[11px] font-semibold"
            >
              <option value="">Free Note (không gắn API)</option>
              {endpoints.map((ep) => (
                <option key={ep.id} value={ep.id}>
                  {ep.method} {ep.normalizedPath}
                </option>
              ))}
            </select>
            <input
              value={newTags}
              onChange={(e) => setNewTags(e.target.value)}
              placeholder="Tags (vd: auth, clue, brainstorm)"
              className="sketch-input w-full px-2.5 py-1 text-[11px]"
            />
            <div className="flex items-center justify-between pt-1">
              <div className="flex items-center gap-1.5">
                {NOTE_COLORS.map((c) => (
                  <button
                    key={c}
                    onClick={() => setNewColor(c)}
                    className={`h-5 w-5 rounded-full border-2 border-[#0c0e13] ${
                      newColor === c ? 'scale-115 ring-2 ring-[#0c0e13] ring-offset-1' : ''
                    }`}
                    style={{ background: NOTE_COLOR_META[c].swatch }}
                  />
                ))}
              </div>
              <button
                onClick={() => void handleCreateSticky()}
                className="sketch-btn font-display bg-[#1e293b] px-3 py-1.5 text-xs font-bold text-[#fef08a]"
              >
                Ghim lên Board
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Edge Label Editor Bar */}
      {selectedLink && boardMode === 'canvas' && (
        <div className="sketch-card absolute bottom-5 left-1/2 z-30 flex -translate-x-1/2 flex-col gap-2 bg-[#fffdf8] p-3 text-xs">
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4 text-[#38bdf8]" />
            <span className="font-display font-bold text-[#1e293b]">Nhãn đường nối:</span>
            <input
              value={linkLabelDraft}
              onChange={(e) => setLinkLabelDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void saveLinkLabel(linkLabelDraft)
              }}
              className="sketch-input w-48 px-2.5 py-1 text-xs"
              placeholder="vd: supplies userId"
            />
            <button onClick={() => void saveLinkLabel(linkLabelDraft)} className="sketch-btn font-display bg-[#bbf7d0] px-2.5 py-1 font-bold text-[#0c0e13]">
              Lưu
            </button>
            <button onClick={() => void handleDeleteLink()} className="sketch-btn bg-[#fecdd3] p-1.5 text-[#0c0e13]" title="Xóa đường nối">
              <Trash2 className="h-3.5 w-3.5" />
            </button>
            <button onClick={() => setSelectedLink(null)} className="rounded p-1 text-[#64748b] hover:bg-white/10">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {LINK_PRESETS.map((preset) => (
              <button
                key={preset}
                onClick={() => {
                  setLinkLabelDraft(preset)
                  void saveLinkLabel(preset)
                }}
                className="sketch-pill bg-[#fef9c3] px-2 py-0.5 text-[11px] font-bold text-[#0c0e13] hover:bg-[#fde047]"
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Mode 1: Separated Columns with clear dashed vertical dividers */}
      {boardMode === 'columns' ? (
        <div className="grid h-full grid-cols-1 gap-0 overflow-y-auto px-4 pb-16 pt-20 lg:grid-cols-3">
          {/* Column 1: My Notes */}
          <div className="flex min-h-0 flex-col pb-3 lg:border-r-2 lg:border-dashed lg:border-[#cbd5e1] lg:pr-4">
          <section className="sketch-card flex flex-1 flex-col overflow-hidden bg-[#fffdf8]">
            <div className="flex items-center justify-between border-b-2 border-[#1e293b] bg-[#fef08a] px-3.5 py-2.5 text-[#0c0e13]">
              <span className="font-display flex items-center gap-1.5 text-sm font-bold">
                <User className="h-4 w-4" /> Note của tôi ({humanNotes.length})
              </span>
              <button
                onClick={() => setShowNewForm(true)}
                className="sketch-btn bg-[#fffdf8] px-2 py-0.5 font-display text-[10.5px] font-bold text-[#0c0e13]"
              >
                + Note
              </button>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {humanNotes.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-4 text-center text-xs text-[#64748b]">
                  Chưa có note nào của bạn.
                </div>
              ) : (
                humanNotes.map((n) => (
                  <div
                    key={n.id}
                    className="sketch-sticky p-3 text-[#0c0e13]"
                    style={{ background: NOTE_COLOR_META[n.color]?.bg ?? '#fef9c3' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display truncate text-xs font-bold">{n.title || 'Untitled'}</span>
                      <div className="flex shrink-0 items-center gap-1">
                        <button
                          onClick={() => void sendNoteToAi(n.id)}
                          className="sketch-pill flex items-center gap-1 bg-[#facc15] px-2 py-0.5 font-display text-[9.5px] font-bold text-[#0c0e13]"
                          title="Gửi Note tới AI"
                        >
                          <Send className="h-2.5 w-2.5" /> Send to AI
                        </button>
                        <button onClick={() => setThreadNoteId(n.id)} className="rounded p-1 hover:bg-black/10" title="Mở Q&A">
                          <MessageSquareText className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => void handleTogglePin(n)} className="rounded p-1 hover:bg-black/10" title="Ghim">
                          <Pin className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => void deleteNote(n.id)} className="rounded p-1 text-[#e11d48] hover:bg-black/10">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="mt-1 max-h-24 overflow-hidden whitespace-pre-wrap text-xs leading-snug">{n.content}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      {n.pinned && <span className="sketch-pill bg-[#fde68a] px-1.5 text-[9px] font-bold">📌 Ghim</span>}
                      {n.tags.map((t) => (
                        <span key={t} className="rounded border border-[#0c0e13]/30 bg-white/75 px-1.5 font-mono text-[9px] font-bold">
                          #{t}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
          </div>

          {/* Column 2: AI Notes */}
          <div className="flex min-h-0 flex-col pb-3 lg:border-r-2 lg:border-dashed lg:border-[#cbd5e1] lg:px-4">
          <section className="sketch-card flex flex-1 flex-col overflow-hidden bg-[#fffdf8]">
            <div className="flex items-center justify-between border-b-2 border-[#1e293b] bg-[#e9d5ff] px-3.5 py-2.5 text-[#0c0e13]">
              <span className="font-display flex items-center gap-1.5 text-sm font-bold">
                <Bot className="h-4 w-4" /> Note của AI ({aiNotes.length})
              </span>
              <span className="font-mono text-[10px] font-bold">Tự phân loại theo #tag</span>
            </div>
            <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
              {aiNotes.length === 0 ? (
                <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-4 text-center text-xs text-[#64748b]">
                  Chưa có ghi chú nào từ AI (AI sẽ tự gọi `take_note` khi phát hiện điều đáng lưu tâm).
                </div>
              ) : (
                aiNotes.map((n) => (
                  <div
                    key={n.id}
                    className="sketch-sticky p-3 text-[#0c0e13]"
                    style={{ background: NOTE_COLOR_META[n.color]?.bg ?? '#f3e8ff' }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="sketch-pill bg-white/85 px-1.5 py-0 font-mono text-[9.5px] font-bold">
                        AI · {n.authorName}
                      </span>
                      <div className="flex items-center gap-1">
                        <button onClick={() => setThreadNoteId(n.id)} className="rounded p-1 hover:bg-black/10" title="Mở & phản biện">
                          <MessageSquareText className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => void deleteNote(n.id)} className="rounded p-1 text-[#e11d48] hover:bg-black/10">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                    <div className="font-display mt-1 text-xs font-bold">{n.title}</div>
                    <p className="mt-1 max-h-24 overflow-hidden whitespace-pre-wrap text-xs leading-snug">{n.content}</p>
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {n.tags.map((t) => (
                        <span key={t} className="rounded border border-[#0c0e13]/30 bg-white/75 px-1.5 font-mono text-[9px] font-bold">
                          #{t}
                        </span>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
          </div>

          {/* Column 3: Merged Findings & Hypotheses */}
          <div className="flex min-h-0 flex-col pb-3 lg:pl-4">
          <section className="sketch-card flex flex-1 flex-col overflow-hidden bg-[#fffdf8]">
            <div className="flex items-center justify-between gap-2 border-b-2 border-[#1e293b] bg-[#fecdd3] px-3.5 py-2.5 text-[#0c0e13]">
              <span className="font-display flex items-center gap-1.5 text-sm font-bold">
                <ShieldAlert className="h-4 w-4" /> Findings ({observations.length}) &amp; Hyp ({hypotheses.length})
              </span>
              <div className="flex items-center gap-1">
                <a href="/api/export/markdown" className="sketch-btn bg-[#bae6fd] p-1 text-[#0c0e13]" title="Export Markdown">
                  <Download className="h-3.5 w-3.5" />
                </a>
                <a href="/api/export/http" className="sketch-btn bg-[#bbf7d0] p-1 text-[#0c0e13]" title="Export .http">
                  <FileCode2 className="h-3.5 w-3.5" />
                </a>
              </div>
            </div>
            <div className="flex-1 space-y-3 overflow-y-auto p-3 text-xs">
              <div>
                <div className="font-display mb-1.5 flex items-center gap-1 text-[10.5px] font-bold uppercase text-[#64748b]">
                  <ShieldAlert className="h-3.5 w-3.5 text-[#fb7185]" /> Observations ({observations.length})
                </div>
                {observations.length === 0 ? (
                  <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-3 text-[#64748b]">
                    Chưa có observation có bằng chứng trace.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {observations.map((o) => (
                      <div key={o.id} className="sketch-card bg-[#f5efe2] p-2.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-display font-bold text-[#1e293b]">{o.title}</span>
                          <span className={`sketch-pill px-1.5 py-0 font-mono text-[9.5px] font-bold uppercase ${SEV_STYLE[o.severity]}`}>
                            {o.severity}
                          </span>
                        </div>
                        <p className="mt-1 text-[11.5px] text-[#475569]">{o.summary}</p>
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {o.traceIds.map((tid) => (
                            <button
                              key={tid}
                              onClick={() => {
                                selectTrace(tid)
                                setTab('flow')
                              }}
                              className="sketch-pill bg-[#bae6fd] px-1.5 py-0 font-mono text-[9.5px] font-bold text-[#0c0e13]"
                            >
                              {tid}
                            </button>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <div className="font-display mb-1.5 flex items-center gap-1 text-[10.5px] font-bold uppercase text-[#64748b]">
                  <Lightbulb className="h-3.5 w-3.5 text-[#facc15]" /> Hypotheses ({hypotheses.length})
                </div>
                {hypotheses.length === 0 ? (
                  <div className="rounded-xl border-2 border-dashed border-[#cbd5e1] p-3 text-[#64748b]">
                    Chưa có giả thuyết nào.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {hypotheses.map((h) => (
                      <div key={h.id} className="sketch-card bg-[#f5efe2] p-2.5">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-mono text-[10px] font-bold text-[#38bdf8]">{h.agentId}</span>
                          <span className="sketch-pill bg-[#e9d5ff] px-1.5 py-0 text-[9.5px] font-bold uppercase text-[#0c0e13]">
                            {h.status}
                          </span>
                        </div>
                        <div className="mt-1 text-[11.5px] text-[#1e293b]">{h.statement}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
          </div>
        </div>
      ) : notes.length === 0 ? (
        <div className="flex h-full flex-col items-center justify-center px-6 text-center">
          <h2 className="font-display text-2xl font-bold text-[#1e293b]">
            Brainstorm &amp; Findings Board
          </h2>
          <p className="mt-1 max-w-md text-sm text-[#475569]">
            Mọi sticky note của bạn và AI sẽ tụ về đây trên canvas vô hạn. Kéo thả tự do, ghim cố định hoặc nối mũi tên giữa các manh mối!
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <button onClick={() => setShowNewForm(true)} className="sketch-btn font-display flex items-center gap-2 bg-[#fef08a] px-4 py-2 text-xs font-bold text-[#0c0e13]">
              <Plus className="h-4 w-4" /> Tạo Note đầu tiên
            </button>
            <button onClick={() => void loadDemoWorkspace()} className="sketch-btn font-display flex items-center gap-2 bg-[#bbf7d0] px-4 py-2 text-xs font-bold text-[#0c0e13]">
              <Sparkles className="h-4 w-4" /> Load Demo
            </button>
          </div>
        </div>
      ) : (
        <ReactFlow
          nodes={rfNodes}
          edges={flowEdges}
          nodeTypes={nodeTypes}
          connectionMode={ConnectionMode.Loose}
          onNodesChange={onNodesChange}
          onNodeDragStop={onNodeDragStop}
          onConnect={(c) => void onConnect(c)}
          onEdgeClick={(_ev, edge) => {
            const found = noteLinks.find((l) => l.id === edge.id)
            if (found) {
              setSelectedLink(found)
              setLinkLabelDraft(found.label)
            }
          }}
          fitView
          fitViewOptions={{ padding: 0.25 }}
          minZoom={0.2}
          maxZoom={2}
        >
          <Background variant={BackgroundVariant.Dots} gap={22} size={1.5} color={theme === 'dark' ? '#262b38' : '#d5cbb8'} />
          <Controls />
          <MiniMap
            nodeColor={(n) => {
              const note = (n.data as StickyNodeData)?.note
              return note ? NOTE_COLOR_META[note.color]?.swatch ?? '#fde047' : '#fde047'
            }}
            nodeStrokeColor={theme === 'dark' ? '#facc15' : '#1e293b'}
            nodeStrokeWidth={2}
            maskColor={theme === 'dark' ? 'rgba(12, 14, 19, 0.72)' : 'rgba(253, 250, 243, 0.72)'}
          />
        </ReactFlow>
      )}

      {/* Slide-over Full Note & AI Q&A Drawer */}
      {threadNote && (
        <aside className="sketch-card absolute bottom-4 right-4 top-16 z-30 flex w-[380px] flex-col overflow-hidden bg-[#fffdf8]">
          <div
            className="flex shrink-0 items-start justify-between gap-2 border-b-2 border-[#1e293b] px-3.5 py-2.5 text-[#0c0e13]"
            style={{ background: NOTE_COLOR_META[threadNote.color]?.bg ?? '#fef9c3' }}
          >
            <div className="min-w-0">
              <div className="font-display truncate text-sm font-bold text-[#0c0e13]">
                {threadNote.title || 'Sticky Note'}
              </div>
              {threadNote.endpointId && (
                <button
                  onClick={() => jumpToEndpoint(threadNote.endpointId!)}
                  className="mt-0.5 truncate font-mono text-[10px] font-bold text-[#0c4a6e] hover:underline"
                >
                  {endpointById.get(threadNote.endpointId)?.normalizedPath || threadNote.endpointId}
                </button>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              {threadNote.authorKind === 'human' && (
                <button
                  onClick={() => void sendNoteToAi(threadNote.id)}
                  className="sketch-btn flex items-center gap-1 bg-[#facc15] px-2 py-1 font-display text-[10px] font-bold text-[#0c0e13]"
                  title="Gửi Note tới AI"
                >
                  <Send className="h-3 w-3" /> Send to AI
                </button>
              )}
              <button onClick={() => setThreadNoteId(null)} className="sketch-btn bg-[#fffdf8] p-1">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5 text-xs">
            <p className="whitespace-pre-wrap rounded-xl border border-dashed border-[#cbd5e1] bg-[#f5efe2] p-2.5 text-xs leading-relaxed text-[#1e293b]">
              {threadNote.content || '(trống)'}
            </p>

            <div className="font-display flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-[#64748b]">
              <MessageSquareText className="h-3.5 w-3.5" />
              Hỏi đáp &amp; Phản biện AI ({(threadNote.replies ?? []).length})
            </div>

            {(threadNote.replies?.length ?? 0) === 0 ? (
              <div className="rounded-xl border-2 border-dashed border-[#a855f7] bg-[#f3e8ff] p-3 text-xs text-[#0c0e13]">
                Đặt câu hỏi hoặc phản biện — câu trả lời ngắn gọn của AI sẽ nằm gọn trong note này.
              </div>
            ) : (
              <div className="space-y-2">
                {(threadNote.replies ?? []).map((rep) => (
                  <div
                    key={rep.id}
                    className={`rounded-xl border-2 px-3 py-2 text-[11.5px] ${
                      rep.role === 'question'
                        ? 'border-[#0284c7] bg-[#e0f2fe] text-[#0c0e13]'
                        : rep.status === 'error'
                        ? 'border-[#e11d48] bg-[#ffe4e6] text-[#0c0e13]'
                        : 'border-[#7c3aed] bg-[#f3e8ff] text-[#0c0e13]'
                    }`}
                  >
                    <div className="mb-0.5 flex items-center justify-between font-display text-[10px] font-bold uppercase">
                      <span>{rep.role === 'question' ? 'Bạn' : `AI · ${rep.authorName}`}</span>
                      {rep.status === 'pending' && <Loader2 className="h-3 w-3 animate-spin" />}
                    </div>
                    <div className="whitespace-pre-wrap leading-snug">{rep.content}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="shrink-0 space-y-2 border-t-2 border-[#1e293b] bg-[#f5efe2] p-2.5">
            <div className="flex items-center gap-1.5">
              <select
                value={threadTarget}
                onChange={(e) => setThreadTarget(e.target.value as 'btw' | 'agy' | 'opencode' | 'terminal')}
                className="sketch-input px-2 py-1 text-[10.5px] font-bold"
              >
                <option value="btw">Session /btw</option>
                <option value="agy">AGY</option>
                <option value="opencode">OpenCode</option>
                <option value="terminal">Terminal</option>
              </select>
              <input
                value={threadQuestion}
                onChange={(e) => setThreadQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey && threadQuestion.trim()) {
                    e.preventDefault()
                    const q = threadQuestion.trim()
                    setThreadQuestion('')
                    void askAiOnNote(threadNote.id, q, threadTarget)
                  }
                }}
                placeholder="Gửi câu hỏi / phản biện..."
                className="sketch-input min-w-0 flex-1 px-2.5 py-1 text-xs"
              />
              <button
                onClick={() => {
                  if (!threadQuestion.trim()) return
                  const q = threadQuestion.trim()
                  setThreadQuestion('')
                  void askAiOnNote(threadNote.id, q, threadTarget)
                }}
                className="sketch-btn bg-[#e9d5ff] p-1.5 text-[#0c0e13]"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        </aside>
      )}
    </div>
  )
}

export function BrainstormView() {
  return (
    <ReactFlowProvider>
      <BrainstormInner />
    </ReactFlowProvider>
  )
}
