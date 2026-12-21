import {
  BookOpen,
  Bot,
  FileText,
  FolderOpen,
  Grid3x3,
  History,
  Moon,
  Network,
  PanelLeftClose,
  PanelLeftOpen,
  PlugZap,
  StickyNote,
  Sun,
} from 'lucide-react'
import { useLensStore, type LensTab } from '../stores/useLensStore.js'

const NAV_ITEMS: Array<{
  id: LensTab
  label: string
  icon: typeof Network
  activeBg: string
  activeText: string
}> = [
  { id: 'harness', label: 'AI Harness', icon: Bot, activeBg: 'bg-[#facc15]', activeText: 'text-[#0c0e13]' },
  { id: 'workspace', label: 'Workspace', icon: FolderOpen, activeBg: 'bg-[#fed7aa]', activeText: 'text-[#7c2d12]' },
  { id: 'canvas', label: 'API Canvas', icon: Network, activeBg: 'bg-[#bae6fd]', activeText: 'text-[#0c4a6e]' },
  { id: 'brainstorm', label: 'Brainstorm & Findings', icon: StickyNote, activeBg: 'bg-[#fef08a]', activeText: 'text-[#0c0e13]' },
  { id: 'flow', label: 'HTTP History', icon: History, activeBg: 'bg-[#bbf7d0]', activeText: 'text-[#0c0e13]' },
  { id: 'matrix', label: 'Access Matrix', icon: Grid3x3, activeBg: 'bg-[#e9d5ff]', activeText: 'text-[#0c0e13]' },
  { id: 'reports', label: 'Reports', icon: FileText, activeBg: 'bg-[#fed7aa]', activeText: 'text-[#0c0e13]' },
  { id: 'guide', label: 'Hướng dẫn', icon: BookOpen, activeBg: 'bg-[#fef9c3]', activeText: 'text-[#0c0e13]' },
]

function baseName(p: string): string {
  const parts = p.replace(/[\\/]+$/, '').split(/[\\/]/)
  return parts[parts.length - 1] || p
}

export function SidebarNav() {
  const {
    connected,
    activeTab,
    setTab,
    theme,
    toggleTheme,
    sidebarCollapsed,
    toggleSidebar,
    endpoints,
    notes,
    traces,
    observations,
    reports,
    terminals,
    ocPermissions,
    harnessStatus,
    workspaceRoot,
    setShowConnectAi,
  } = useLensStore()

  const badgeCount = (id: LensTab): number | null => {
    if (id === 'harness') return ocPermissions.length > 0 ? ocPermissions.length : (harnessStatus?.opencodeConnected ? null : null)
    if (id === 'workspace') return terminals.length > 0 ? terminals.length : null
    if (id === 'canvas') return endpoints.length > 0 ? endpoints.length : null
    if (id === 'brainstorm') return notes.length + observations.length > 0 ? notes.length + observations.length : null
    if (id === 'flow') return traces.length > 0 ? traces.length : null
    if (id === 'observations') return observations.length > 0 ? observations.length : null
    if (id === 'reports') return reports.length > 0 ? reports.length : null
    return null
  }

  return (
    <aside
      className={`flex h-full shrink-0 flex-col border-r-2 border-[#1e293b] bg-[#fffdf8] transition-[width] duration-150 ${
        sidebarCollapsed ? 'w-[68px]' : 'w-[210px]'
      }`}
    >
      {/* Top: Brand + collapse toggle */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b-2 border-[#1e293b] px-2.5">
        <button
          onClick={() => setTab('harness')}
          className="flex min-w-0 items-center gap-2 text-left"
          title="API-Lens AI Harness"
        >
          <div className="sketch-btn relative flex h-9 w-9 shrink-0 items-center justify-center bg-[#facc15]">
            <svg viewBox="0 0 36 36" className="h-6 w-6" aria-hidden="true">
              <circle cx="15" cy="15" r="9" fill="#0c0e13" stroke="#1e293b" strokeWidth="2.4" />
              <circle cx="13" cy="15.5" r="1.7" fill="#facc15" />
              <circle cx="18" cy="15.5" r="1.7" fill="#facc15" />
              <path d="M13.5 19 Q15.5 21 17.5 19" fill="none" stroke="#facc15" strokeWidth="1.6" strokeLinecap="round" />
              <path d="M22 22 L30 30" stroke="#1e293b" strokeWidth="3.8" strokeLinecap="round" />
              <path d="M22 22 L29 29" stroke="#f59e0b" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
            <span
              className={`absolute -right-1 -top-1 h-2.5 w-2.5 rounded-full border-2 border-[#0c0e13] ${
                connected ? 'bg-[#4ade80]' : 'bg-[#fb7185]'
              }`}
            />
          </div>
          {!sidebarCollapsed && (
            <div className="min-w-0 leading-tight">
              <div className="font-display flex items-center gap-1 text-sm font-bold text-[#1e293b]">
                API-Lens
                <span className="sketch-pill bg-[#facc15] px-1.5 py-0 text-[8.5px] font-extrabold uppercase text-[#0c0e13]">
                  Harness
                </span>
              </div>
              <div className="font-hand truncate text-[12px] text-[#64748b]">
                {harnessStatus?.opencodeConnected ? 'OpenCode Live' : connected ? 'WS Connected' : 'Reconnecting...'}
              </div>
            </div>
          )}
        </button>

        {!sidebarCollapsed && (
          <button
            onClick={toggleSidebar}
            className="rounded-lg p-1 text-[#475569] hover:bg-[#f5efe2] hover:text-[#1e293b]"
            title="Thu gọn thanh tab dọc"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {sidebarCollapsed && (
        <div className="flex justify-center border-b border-dashed border-[#cbd5e1] py-1.5">
          <button
            onClick={toggleSidebar}
            className="rounded-lg p-1 text-[#475569] hover:bg-[#f5efe2] hover:text-[#1e293b]"
            title="Mở rộng thanh tab dọc"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Vertical Navigation Tabs */}
      <nav className="flex flex-1 flex-col gap-1.5 overflow-y-auto p-2.5">
        {!sidebarCollapsed && (
          <div className="font-display px-1.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[#94a3b8]">
            Tabs
          </div>
        )}
        {NAV_ITEMS.map(({ id, label, icon: Icon, activeBg, activeText }) => {
          const active = activeTab === id
          const count = badgeCount(id)
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              title={label}
              className={`font-display flex w-full items-center rounded-xl transition ${
                sidebarCollapsed ? 'justify-center px-0 py-2.5' : 'justify-between px-3 py-2'
              } ${
                active
                  ? `border-2 border-[#0c0e13] ${activeBg} ${activeText} shadow-[2px_2px_0_#000000]`
                  : 'border-2 border-transparent text-[#475569] hover:border-[#eab308]/60 hover:bg-[#f5efe2] hover:text-[#1e293b]'
              }`}
            >
              <span className="flex items-center gap-2.5">
                <Icon className="h-4 w-4 shrink-0" />
                {!sidebarCollapsed && <span className="text-xs font-bold">{label}</span>}
              </span>
              {!sidebarCollapsed && count !== null && (
                <span className="rounded-full border border-[#0c0e13]/60 bg-white/90 px-1.5 font-mono text-[10px] font-bold text-[#0c0e13]">
                  {count}
                </span>
              )}
              {!sidebarCollapsed && id === 'harness' && count === null && harnessStatus?.opencodeConnected && (
                <span className="h-2.5 w-2.5 rounded-full border border-[#0c0e13] bg-[#4ade80]" title="OpenCode Connected" />
              )}
            </button>
          )
        })}
      </nav>

      {/* Bottom: Project Chip + Theme Toggle + Connect AI */}
      <div className="space-y-2 border-t-2 border-dashed border-[#cbd5e1] p-2.5">
        {!sidebarCollapsed && (
          <button
            onClick={() => setTab('workspace')}
            className="sketch-card flex w-full items-center gap-2 bg-[#f5efe2] px-2.5 py-1.5 text-left"
            title={workspaceRoot || 'Bấm để chọn thư mục Project'}
          >
            <FolderOpen className="h-3.5 w-3.5 shrink-0 text-[#facc15]" />
            <div className="min-w-0 leading-tight">
              <div className="font-display text-[9.5px] font-bold uppercase text-[#64748b]">Vault</div>
              <div className="truncate font-mono text-[10.5px] font-bold text-[#1e293b]">
                {workspaceRoot ? baseName(workspaceRoot) : 'Chưa mở...'}
              </div>
            </div>
          </button>
        )}

        <button
          onClick={toggleTheme}
          title={theme === 'dark' ? 'Chuyển sang Light Giấy Kem' : 'Chuyển sang Dark Vàng–Đen'}
          className={`sketch-btn font-display flex w-full items-center justify-center gap-1.5 bg-[#fef08a] py-1.5 text-xs font-bold text-[#0c0e13] ${
            sidebarCollapsed ? 'px-0' : 'px-2.5'
          }`}
        >
          {theme === 'dark' ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
          {!sidebarCollapsed && <span>{theme === 'dark' ? 'Light Kem' : 'Dark Vàng–Đen'}</span>}
        </button>

        <button
          onClick={() => setShowConnectAi(true)}
          title="Cấu hình MCP / Hướng dẫn"
          className={`sketch-btn font-display flex w-full items-center justify-center gap-1.5 bg-[#e9d5ff] py-1.5 text-xs font-bold text-[#581c87] ${
            sidebarCollapsed ? 'px-0' : 'px-2.5'
          }`}
        >
          <PlugZap className="h-4 w-4 shrink-0" />
          {!sidebarCollapsed && <span>Connect AI</span>}
        </button>
      </div>
    </aside>
  )
}
