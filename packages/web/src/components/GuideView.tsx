import { useState } from 'react'
import {
  ArrowRight,
  BookOpen,
  Bot,
  Check,
  Copy,
  FileText,
  FolderOpen,
  GitBranch,
  Grid3x3,
  Keyboard,
  Network,
  ShieldAlert,
  ShieldCheck,
  StickyNote,
  FolderTree,
  Lightbulb,
} from 'lucide-react'
import { useLensStore, type LensTab } from '../stores/useLensStore.js'

const TAB_CARDS: Array<{
  id: LensTab
  label: string
  badge: string
  badgeBg: string
  icon: typeof Network
  desc: string
}> = [
  {
    id: 'harness',
    label: 'AI Harness',
    badge: 'Trung tâm',
    badgeBg: 'bg-[#facc15]',
    icon: Bot,
    desc: 'Gắn trực tiếp vào phiên OpenCode, gửi prompt, duyệt quyền (Approvals) và mở Terminal ngay trong UI. Mọi request của AI đều đi qua cổng Proxy :8888.',
  },
  {
    id: 'workspace',
    label: 'Workspace',
    badge: 'Vault',
    badgeBg: 'bg-[#fed7aa]',
    icon: FolderOpen,
    desc: 'Mở thư mục project (tự khởi tạo vault .apilens/ giống Obsidian), duyệt cây thư mục, xem/sửa file và import nhanh Swagger / OpenAPI / Excel / HAR.',
  },
  {
    id: 'canvas',
    label: 'API Canvas',
    badge: 'Bản đồ',
    badgeBg: 'bg-[#bae6fd]',
    icon: Network,
    desc: 'Bản đồ trực quan toàn bộ API theo nhóm/service, tia beam bay thời gian thực khi AI gọi API, nút Phân loại tự động, Ẩn Noise và Sắp gọn ở zoom 80%.',
  },
  {
    id: 'brainstorm',
    label: 'Brainstorm & Findings',
    badge: 'Merged',
    badgeBg: 'bg-[#fef08a]',
    icon: StickyNote,
    desc: 'Gộp bảng Sticky Notes (Board) + chế độ Chia cột (Note của tôi · Note của AI · Findings). Có nút Send to AI, khóa ghim cố định 📌 và không bị phình chữ.',
  },
  {
    id: 'flow',
    label: 'HTTP History',
    badge: 'Burp + Flow',
    badgeBg: 'bg-[#bbf7d0]',
    icon: GitBranch,
    desc: 'Bảng HTTP History của AI gộp cùng Live AI Event Stream và Sơ đồ mũi tên có nhãn hành vi/intent + Compare Diff JSON & copy curl.',
  },
  {
    id: 'matrix',
    label: 'Access Matrix',
    badge: 'So sánh',
    badgeBg: 'bg-[#e9d5ff]',
    icon: Grid3x3,
    desc: 'Bảng đối chiếu mã trạng thái HTTP (200/401/403...) của cùng 1 endpoint giữa nhiều Auth Profile để nhìn nhanh sai lệch phân quyền.',
  },
  {
    id: 'observations',
    label: 'Findings',
    badge: 'Bằng chứng',
    badgeBg: 'bg-[#fecdd3]',
    icon: ShieldAlert,
    desc: 'Tổng hợp giả thuyết và phát hiện gắn kèm trace bằng chứng cụ thể, đồng bộ trực tiếp ra thư mục .apilens/findings/ và báo cáo markdown.',
  },
  {
    id: 'reports',
    label: 'Reports',
    badge: 'Markdown',
    badgeBg: 'bg-[#fed7aa]',
    icon: FileText,
    desc: 'Viết báo cáo Markdown Edit + Preview song song như Obsidian, dán ảnh Ctrl+V, tab HTTP Requests đã dùng và chỉnh mức độ (Critical → Info) 1-click.',
  },
]

const WORKFLOW_STEPS = [
  {
    num: '1',
    bg: 'bg-[#fef9c3]',
    title: 'Mở thư mục Project',
    detail: 'Vào tab Workspace → chọn thư mục. API-Lens tự tạo vault .apilens/ (giống .obsidian/) để lưu toàn bộ map, note, trace & config riêng cho từng dự án.',
  },
  {
    num: '2',
    bg: 'bg-[#dcfce7]',
    title: 'Import API từ tài liệu',
    detail: 'Bấm Import (góc trên phải) để nạp Swagger/OpenAPI JSON, Postman, HAR hoặc Excel/CSV. Toàn bộ endpoint sẽ tự đổ lên API Canvas.',
  },
  {
    num: '3',
    bg: 'bg-[#bae6fd]',
    title: 'Phân loại & Ẩn Noise',
    detail: 'Trên API Canvas bấm "Phân loại tự động" để gán nhóm & priority, sau đó bật "Ẩn Noise" để loại các API nhiễu (actuator, health, swagger...).',
  },
  {
    num: '4',
    bg: 'bg-[#e9d5ff]',
    title: 'Gắn phiên OpenCode (AI Harness)',
    detail: 'Sang tab AI Harness → chọn session OpenCode đang chạy (hoặc tạo mới). Hệ thống tự tiêm môi trường Proxy :8888 và rule tương tác.',
  },
  {
    num: '5',
    bg: 'bg-[#fecdd3]',
    title: 'Ghi chú, /btw & Brainstorm',
    detail: 'Nhấp bất kỳ API nào → tab Notes → ghim Sticky Note hoặc gửi câu hỏi phản biện sang luồng /btw (fork riêng, không làm bẩn context chính).',
  },
]

const VAULT_TREE = `.apilens/
├── config.json              # Cấu hình scope, mode & governance dự án
├── workspace.json           # Trạng thái tab/layout của dự án
├── README.md                # Mô tả cấu trúc vault
├── templates/               # Mẫu markdown cho note & finding
├── endpoints/<service>.json # Danh sách API + category + priority (sync 2 chiều)
├── notes/<noteId>.md        # Sticky note + luồng AI Q&A / Phản biện
├── notes/links.json         # Các đường nối trên Brainstorm Board
├── hypotheses/              # Giả thuyết đang kiểm chứng
├── findings/<obsId>.md      # Ghi nhận / finding kèm bằng chứng
├── traces/index.jsonl       # Lịch sử tóm tắt request (KHÔNG lưu token thật)
└── reports/latest-report.md # Báo cáo tổng hợp markdown`

const PROMPT_TEMPLATES = [
  {
    id: 'import-doc',
    title: 'Import API từ file Swagger / Excel vào bản đồ',
    tag: 'Khởi tạo',
    text: 'Đọc các file tài liệu API (OpenAPI/Swagger JSON hoặc Excel) trong thư mục dự án, sau đó import toàn bộ endpoint vào API-Lens (qua tool import_file hoặc bulk_upsert_endpoints), giữ đúng serviceName và summary.',
  },
  {
    id: 'classify',
    title: 'Phân loại & lọc nhiễu toàn bộ API',
    tag: 'De-noise',
    text: 'Hãy rà soát toàn bộ endpoint trong API-Lens, dùng tool classify_endpoints để phân nhóm (Auth, Admin, Users, Files, Config, Business...) và đánh priority=noise cho các route health/actuator/swagger/metrics.',
  },
  {
    id: 'check-trace',
    title: 'Kiểm tra endpoint an toàn qua Proxy :8888',
    tag: 'Observe',
    text: 'Kiểm tra các endpoint nhóm priority=high bằng send_request của API-Lens (hoặc đi qua HTTP_PROXY=http://127.0.0.1:8888), ghi lại ngắn gọn kết quả 200/401/403 vào sticky note bằng take_note để tôi theo dõi trực quan trên Canvas.',
  },
  {
    id: 'brainstorm',
    title: 'Đọc Note cũ & nối các giả thuyết liên quan',
    tag: 'Brainstorm',
    text: 'Dùng list_notes đọc tất cả sticky note hiện có trong project, trả lời các note còn nghi vấn bằng reply_to_note và dùng connect_notes để nối các note có liên quan đến nhau trên Brainstorm Board.',
  },
]

const SHORTCUTS = [
  { key: '80% Zoom', desc: 'Mặc định khi mở hoặc lọc theo Category / Service trên API Canvas — giúp thẻ dễ đọc, không bị trôi.' },
  { key: 'Sắp gọn', desc: 'Xếp lại các thẻ đang hiển thị thành lưới đa cột ngay dưới thanh filter và đưa camera về góc nhìn 80%.' },
  { key: 'Auto-Follow', desc: 'Tự động lia camera đến đúng API đang có tia beam request bay tới khi AI thực thi.' },
  { key: 'Session /btw', desc: 'Hỏi nhanh / phản biện AI ngay trong Note bằng một phiên fork phụ rồi tự xoá — không làm rối luồng chính.' },
  { key: '⚡ Auto Approve', desc: 'Tự động duyệt request ghi & quyền OpenCode (vẫn giữ Scope Guard, Kill Switch & Deny List).' },
  { key: 'query_project_db', desc: 'Tool SQLite siêu gọn cho AI lọc endpoints/notes/traces/findings/reports (~90% ít token hơn đọc file).' },
  { key: 'Ctrl + V (Reports)', desc: 'Dán trực tiếp ảnh chụp màn hình vào editor báo cáo — tự lưu file ảnh vào .apilens/reports/assets/.' },
  { key: 'Ctrl + S', desc: 'Lưu nhanh file đang mở trong tab Workspace hoặc báo cáo trong tab Reports.' },
  { key: '▲ / ▼ / ⤓', desc: 'Các nút cuộn trong TerminalPane (hữu ích với TUI OpenCode); kết hợp giữ Shift + cuộn chuột nếu cần.' },
  { key: '4 màu ưu tiên', desc: 'Chấm tròn màu trên thẻ API: Đỏ (critical), Cam (high), Vàng (medium), Xanh (low), Xám (noise).' },
  { key: 'Ctrl + F5', desc: 'Tải lại cưỡng bức giao diện web sau khi build / nâng cấp phiên bản API-Lens.' },
]

export function GuideView() {
  const { setTab, pushToast } = useLensStore()
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedId(id)
      pushToast('Đã copy mẫu prompt vào clipboard!', 'success')
      setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1800)
    } catch {
      pushToast('Không copy được — hãy bôi đen và Ctrl+C thủ công.', 'warn')
    }
  }

  return (
    <div className="sketch-paper h-full w-full overflow-y-auto px-5 py-6">
      <div className="mx-auto max-w-5xl space-y-6 pb-16">
        {/* Hero Header */}
        <section className="sketch-card flex flex-wrap items-center justify-between gap-4 bg-[#fef9c3] p-5 text-[#0c0e13]">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className="sketch-pill flex h-9 w-9 shrink-0 items-center justify-center bg-[#facc15] text-[#0c0e13]">
                <BookOpen className="h-5 w-5" />
              </span>
              <h1 className="font-display text-2xl font-bold text-[#0c0e13]">
                Sổ tay sử dụng API-Lens
              </h1>
            </div>
            <p className="font-hand mt-2 max-w-2xl text-[17px] leading-snug text-[#1e293b]">
              API-Lens là bàn làm việc trực quan giữa bạn và AI (OpenCode / AGY): mọi API nằm gọn trên bản đồ, mọi request AI đi qua cổng <b>Proxy :8888</b> và hiện trực tiếp theo thời gian thực.
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-2">
            <button
              onClick={() => setTab('canvas')}
              className="sketch-btn font-display flex items-center gap-1.5 bg-[#bae6fd] px-3.5 py-2 text-xs font-bold text-[#0c0e13]"
            >
              <Network className="h-4 w-4" />
              Mở API Canvas
            </button>
            <button
              onClick={() => setTab('harness')}
              className="sketch-btn font-display flex items-center gap-1.5 bg-[#facc15] px-3.5 py-2 text-xs font-bold text-[#0c0e13]"
            >
              <Bot className="h-4 w-4" />
              Mở AI Harness
            </button>
          </div>
        </section>

        {/* 1. Tab Overview */}
        <section className="space-y-3">
          <h2 className="font-display flex items-center gap-2 text-lg font-bold text-[#1e293b]">
            <Lightbulb className="h-5 w-5 text-[#facc15]" />
            1. Tổng quan các Tab (bấm để nhảy nhanh)
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {TAB_CARDS.map(({ id, label, badge, badgeBg, icon: Icon, desc }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                className="sketch-card sketch-card-hover flex flex-col justify-between bg-[#fffdf8] p-3.5 text-left"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display flex items-center gap-2 text-sm font-bold text-[#1e293b]">
                      <Icon className="h-4 w-4 shrink-0 text-[#facc15]" />
                      {label}
                    </span>
                    <span className={`sketch-pill px-2 py-0.5 font-mono text-[9.5px] font-bold text-[#0c0e13] ${badgeBg}`}>
                      {badge}
                    </span>
                  </div>
                  <p className="font-hand mt-2 text-[15px] leading-snug text-[#475569]">{desc}</p>
                </div>
                <div className="font-display mt-3 flex items-center gap-1 text-[11px] font-bold text-[#0284c7]">
                  Mở {label} <ArrowRight className="h-3.5 w-3.5" />
                </div>
              </button>
            ))}
          </div>
        </section>

        {/* 2. 5-step Workflow */}
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-[#1e293b]">
            2. Quy trình 5 bước chuẩn
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-5">
            {WORKFLOW_STEPS.map((step) => (
              <div key={step.num} className={`sketch-sticky flex flex-col p-3 text-[#0c0e13] ${step.bg}`}>
                <div className="flex items-center gap-2">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 border-[#0c0e13] bg-white font-mono text-xs font-extrabold text-[#0c0e13]">
                    {step.num}
                  </span>
                  <div className="font-display text-xs font-bold leading-tight text-[#0c0e13]">
                    {step.title}
                  </div>
                </div>
                <p className="font-hand mt-2 text-[14px] leading-snug text-[#1e293b]">{step.detail}</p>
              </div>
            ))}
          </div>
        </section>

        {/* 3. Mandatory Gateway & 4. Vault Structure */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <section className="sketch-card space-y-2.5 bg-[#fffdf8] p-4">
            <h2 className="font-display flex items-center gap-2 text-base font-bold text-[#1e293b]">
              <ShieldCheck className="h-5 w-5 text-[#4ade80]" />
              3. Cổng kiểm soát bắt buộc (Harness + Proxy :8888)
            </h2>
            <p className="font-hand text-[15.5px] leading-snug text-[#475569]">
              Thay vì để AI tự chạy curl âm thầm, mọi phiên làm việc gắn qua <b>AI Harness</b> hoặc mở trong Terminal của <b>Workspace</b> đều được tự tiêm:
            </p>
            <ul className="space-y-1.5 font-mono text-[11.5px] text-[#334155]">
              <li>• <span className="rounded bg-[#facc15] px-1 font-bold text-[#0c0e13]">APILENS_URL</span> = http://127.0.0.1:4310</li>
              <li>• <span className="rounded bg-[#bae6fd] px-1 font-bold text-[#0c0e13]">HTTP(S)_PROXY</span> = http://127.0.0.1:8888</li>
              <li>• <span className="rounded bg-[#bbf7d0] px-1 font-bold text-[#0c0e13]">Scope Guard</span> + Approval Gate (Read-Only / Approve All / Scoped)</li>
            </ul>
            <div className="rounded-xl border border-dashed border-[#eab308] bg-[#fef9c3] p-2.5 text-[#0c0e13]">
              <div className="font-display text-[11px] font-bold">Vì sao nên gắn session trong AI Harness?</div>
              <p className="font-hand mt-0.5 text-[14px] leading-snug text-[#1e293b]">
                Tất cả request đều hiện tia beam bay trên API Canvas, đổ log vào <b>Live AI Flow</b> và tự gắn trace vào endpoint tương ứng. Các yêu cầu cần duyệt sẽ hiện thẻ <b>Approvals</b> ngay lập tức.
              </p>
            </div>
          </section>

          <section className="sketch-card space-y-2.5 bg-[#fffdf8] p-4">
            <h2 className="font-display flex items-center gap-2 text-base font-bold text-[#1e293b]">
              <FolderTree className="h-5 w-5 text-[#facc15]" />
              4. Vault .apilens/ & đồng bộ 2 chiều
            </h2>
            <p className="font-hand text-[15.5px] leading-snug text-[#475569]">
              Giống <b>.obsidian/</b>, mỗi thư mục dự án có 1 folder <b>.apilens/</b> riêng biệt. Sửa file trên đĩa hoặc thao tác trên UI đều tự đồng bộ 2 chiều (qua Disk Watcher ⇄ SQLite ⇄ WebSocket).
            </p>
            <pre className="overflow-x-auto rounded-xl border-2 border-[#1e293b] bg-[#0c0e13] p-3 font-mono text-[10.5px] leading-relaxed text-[#f8fafc]">
              {VAULT_TREE}
            </pre>
            <p className="font-hand text-[14px] font-bold text-[#fb7185]">
              Lưu ý bảo mật: không dán token/password/secret thật vào các file note hoặc commit .apilens/ lên git công khai.
            </p>
          </section>
        </div>

        {/* 5. Tips & Shortcuts */}
        <section className="sketch-card space-y-3 bg-[#fffdf8] p-4">
          <h2 className="font-display flex items-center gap-2 text-base font-bold text-[#1e293b]">
            <Keyboard className="h-5 w-5 text-[#38bdf8]" />
            5. Mẹo & Phím tắt nhanh
          </h2>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {SHORTCUTS.map((s) => (
              <div
                key={s.key}
                className="flex items-start gap-2.5 rounded-xl border border-[#cbd5e1] bg-[#f5efe2] px-3 py-2"
              >
                <span className="shrink-0 rounded-md border border-[#0c0e13] bg-[#fef08a] px-2 py-0.5 font-mono text-[10.5px] font-bold text-[#0c0e13]">
                  {s.key}
                </span>
                <span className="font-hand text-[14.5px] leading-snug text-[#334155]">{s.desc}</span>
              </div>
            ))}
          </div>
        </section>

        {/* 6. Copyable Prompt Templates */}
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-[#1e293b]">
            6. Mẫu Prompt copy 1-click cho OpenCode / AGY
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {PROMPT_TEMPLATES.map((tpl) => {
              const copied = copiedId === tpl.id
              return (
                <div key={tpl.id} className="sketch-card flex flex-col justify-between bg-[#fffdf8] p-3.5">
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-display text-xs font-bold text-[#1e293b]">{tpl.title}</span>
                      <span className="sketch-pill bg-[#e9d5ff] px-2 py-0.5 font-mono text-[9.5px] font-bold text-[#0c0e13]">
                        {tpl.tag}
                      </span>
                    </div>
                    <p className="mt-2 rounded-lg border border-dashed border-[#cbd5e1] bg-[#f5efe2] p-2.5 font-mono text-[11px] leading-relaxed text-[#334155]">
                      {tpl.text}
                    </p>
                  </div>
                  <div className="mt-2.5 flex justify-end">
                    <button
                      onClick={() => void handleCopy(tpl.id, tpl.text)}
                      className={`sketch-btn font-display flex items-center gap-1.5 px-3 py-1 text-[11px] font-bold text-[#0c0e13] ${
                        copied ? 'bg-[#bbf7d0]' : 'bg-[#fef08a]'
                      }`}
                    >
                      {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copied ? 'Đã copy!' : 'Copy prompt'}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        </section>
      </div>
    </div>
  )
}
