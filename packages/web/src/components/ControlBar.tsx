import {
  Activity,
  Ban,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Pause,
  Play,
  Settings,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import { useLensStore, type LensTab } from '../stores/useLensStore.js'
import type { GovernanceMode } from '@apilens/shared'

const TAB_TITLES: Record<LensTab, { title: string; subtitle: string }> = {
  harness: { title: 'AI Harness (OpenCode)', subtitle: 'Kết nối trực tiếp OpenCode Session, Proxy :8888 & Terminal cuộn mượt' },
  workspace: { title: 'Workspace', subtitle: 'Cây thư mục, trình xem/sửa file & Vault .apilens/' },
  canvas: { title: 'API Canvas', subtitle: 'Bản đồ API, phân loại lỗ hổng & luồng request AI thời gian thực' },
  brainstorm: { title: 'Brainstorm & Findings', subtitle: 'Note của tôi, Note của AI, Findings & nối ý tưởng Connecting the Dots' },
  flow: { title: 'AI HTTP History & Flow', subtitle: 'Lịch sử request AI (kiểu Burp), luồng Live AI & sơ đồ mũi tên hành vi' },
  matrix: { title: 'Access Matrix', subtitle: 'So sánh mã trạng thái giữa các Auth Profile (tiêu đề cột ghim nổi)' },
  observations: { title: 'Brainstorm & Findings', subtitle: 'Đã gộp vào Brainstorm & Findings' },
  reports: { title: 'Reports (Markdown)', subtitle: 'Soạn báo cáo Edit + Preview như Obsidian, Ctrl+V dán ảnh & chỉnh mức độ' },
  guide: { title: 'Hướng dẫn sử dụng', subtitle: 'Quy trình 5 bước, cấu trúc Vault .apilens/ & mẫu prompt AI' },
}

export function ControlBar() {
  const {
    activeTab,
    agents,
    governance,
    approvals,
    updateGovernance,
    setShowApprovals,
    setShowImport,
    setShowSettings,
  } = useLensStore()

  const activeAgents = agents.filter((a) => a.status !== 'idle')
  const budgetPct = Math.min(
    100,
    Math.round((governance.requestsUsed / Math.max(1, governance.maxRequestsPerSession)) * 100)
  )
  const meta = TAB_TITLES[activeTab]

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b-2 border-[#1e293b] bg-[#fffdf8] px-4 shadow-[0_3px_0_rgba(30,41,59,0.06)]">
      {/* Left: Active Tab Heading */}
      <div className="min-w-0 leading-tight">
        <div className="font-display truncate text-base font-bold text-[#1e293b]">{meta.title}</div>
        <div className="font-hand hidden truncate text-[13.5px] text-[#64748b] md:block">{meta.subtitle}</div>
      </div>

      {/* Center: Live Active Agent Chips */}
      <div className="hidden items-center gap-2 xl:flex">
        {activeAgents.length > 0 ? (
          activeAgents.slice(0, 2).map((agent) => (
            <div
              key={agent.id}
              className="apilens-agent-active sketch-pill flex items-center gap-1.5 bg-[#fffdf8] px-2.5 py-1 text-[11px] font-bold"
            >
              <span className="h-2.5 w-2.5 rounded-full border border-[#1e293b]" style={{ backgroundColor: agent.color }} />
              <span>{agent.name}</span>
              <span className="font-hand text-[#64748b]">
                {agent.status === 'waiting_approval' ? 'chờ duyệt' : 'đang gọi'}
              </span>
            </div>
          ))
        ) : (
          <div className="font-hand flex items-center gap-1.5 text-[13.5px] text-[#64748b]">
            <Activity className="h-3.5 w-3.5" />
            <span>{agents.length > 0 ? `${agents.length} agent sẵn sàng` : 'Đang chờ OpenCode / AGY...'}</span>
          </div>
        )}
      </div>

      {/* Right: Budget, Governance, Pause, Approvals, Import, Redact, Settings */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div
          className="hidden items-center gap-1.5 rounded-xl border-2 border-[#1e293b] bg-[#f5efe2] px-2 py-1 lg:flex"
          title="Ngân sách request trong phiên"
        >
          <span className="font-mono text-[10.5px] font-bold text-[#1e293b]">
            {governance.requestsUsed}/{governance.maxRequestsPerSession}
          </span>
          <div className="h-2 w-10 overflow-hidden rounded-full border border-[#1e293b] bg-[#fffdf8]">
            <div
              className={`h-full transition-all ${budgetPct > 85 ? 'bg-[#fb7185]' : 'bg-[#2dd4bf]'}`}
              style={{ width: `${budgetPct}%` }}
            />
          </div>
        </div>

        <select
          value={governance.mode}
          onChange={(e) => void updateGovernance({ mode: e.target.value as GovernanceMode })}
          className="sketch-btn font-display bg-[#fffdf8] px-2 py-1.5 text-[11px] font-semibold text-[#1e293b] outline-none"
          title="Chế độ giám sát AI"
        >
          <option value="read_only">Read-Only Safe</option>
          <option value="approve_all">Approve All</option>
          <option value="scoped_auto">Scoped Auto</option>
        </select>

        <button
          onClick={() => void updateGovernance({ autoApprove: !governance.autoApprove })}
          className={`sketch-btn font-display flex items-center gap-1 px-2 py-1.5 text-[11px] font-bold ${
            governance.autoApprove ? 'bg-[#bbf7d0] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#1e293b]'
          }`}
          title="Auto Approve: tự động duyệt HTTP write & quyền OpenCode (vẫn giữ Scope Guard & Deny List!)"
        >
          <Zap className="h-3.5 w-3.5" />
          <span className="hidden lg:inline">{governance.autoApprove ? 'Auto ON' : 'Auto'}</span>
        </button>

        <button
          onClick={() => void updateGovernance({ paused: !governance.paused })}
          className={`sketch-btn font-display flex items-center gap-1 px-2 py-1.5 text-[11px] font-bold ${
            governance.paused ? 'bg-[#fecdd3] text-[#9f1239]' : 'bg-[#fffdf8] text-[#1e293b]'
          }`}
          title="Tạm dừng / Khởi chạy lại AI"
        >
          {governance.paused ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
          <span className="hidden sm:inline">{governance.paused ? 'Resume' : 'Pause'}</span>
        </button>

        <button
          onClick={() => setShowApprovals(true)}
          className={`sketch-btn font-display flex items-center gap-1 px-2 py-1.5 text-[11px] font-bold ${
            approvals.length > 0 ? 'bg-[#fde68a] text-[#78350f]' : 'bg-[#fffdf8] text-[#1e293b]'
          }`}
        >
          {governance.paused ? <Ban className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
          <span className="hidden md:inline">Approvals</span>
          {approvals.length > 0 && (
            <span className="rounded-full border border-[#1e293b] bg-[#fb7185] px-1.5 font-mono text-[10px] font-bold text-white">
              {approvals.length}
            </span>
          )}
        </button>

        <button
          onClick={() => setShowImport(true)}
          className="sketch-btn font-display flex items-center gap-1 bg-[#bbf7d0] px-2.5 py-1.5 text-[11px] font-bold text-[#14532d]"
        >
          <FileSpreadsheet className="h-3.5 w-3.5" />
          Import
        </button>

        <button
          onClick={() => void updateGovernance({ redactMode: !governance.redactMode })}
          className={`sketch-btn p-1.5 ${governance.redactMode ? 'bg-[#bae6fd] text-[#0c4a6e]' : 'bg-[#fffdf8] text-[#64748b]'}`}
          title={governance.redactMode ? 'Che token/secret: BẬT' : 'Che token/secret: TẮT'}
        >
          {governance.redactMode ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
        </button>

        <button
          onClick={() => setShowSettings(true)}
          className="sketch-btn bg-[#fffdf8] p-1.5 text-[#1e293b]"
          title="Auth Profiles & Scope Guard"
        >
          <Settings className="h-3.5 w-3.5" />
        </button>
      </div>
    </header>
  )
}
