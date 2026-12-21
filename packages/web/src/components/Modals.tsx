import { useState } from 'react'
import { Check, Copy, FileSpreadsheet, PlugZap, Plus, Sparkles, Terminal, Trash2, Upload, X } from 'lucide-react'
import { useLensStore } from '../stores/useLensStore.js'

const AGY_MCP_JSON = `{
  "mcpServers": {
    "api-lens": {
      "command": "node",
      "args": ["<PATH_TO_REPO>\\\\packages\\\\server\\\\dist\\\\mcp-stdio.js"],
      "env": {
        "APILENS_URL": "http://127.0.0.1:4310"
      }
    }
  }
}`

const OPENCODE_MCP_JSON = `{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "api-lens": {
      "type": "local",
      "command": [
        "node",
        "<PATH_TO_REPO>\\\\packages\\\\server\\\\dist\\\\mcp-stdio.js"
      ],
      "environment": {
        "APILENS_URL": "http://127.0.0.1:4310"
      },
      "enabled": true
    }
  }
}`

const OPENCODE_CLI_SNIPPET = `# Xem bản đồ API & notes mới nhất
node <PATH_TO_REPO>\\packages\\cli\\dist\\index.js map summary

# Gửi request qua API-Lens (hiện tia beam trực tiếp trên Canvas)
node <PATH_TO_REPO>\\packages\\cli\\dist\\index.js req GET "http://127.0.0.1:9999/api/v1/users" --agent opencode --profile user --intent "Check profile"

# AI tự take note & nối 2 note trên Brainstorm Board
node <PATH_TO_REPO>\\packages\\cli\\dist\\index.js note add --title "Phát hiện ID" --content "userId=42" --color mint --agent opencode
node <PATH_TO_REPO>\\packages\\cli\\dist\\index.js note link <noteA> <noteB> --label "supplies userId" --agent opencode`

const STARTER_PROMPT = `Đọc apilens://map/summary và apilens://notes trước để nắm ngữ cảnh. Mọi request kiểm tra API phải đi qua tool send_request (hoặc CLI apilens req) kèm agentId và intent rõ ràng. Sau mỗi phát hiện quan trọng, hãy gọi take_note gắn vào endpoint liên quan và gọi connect_notes để nối các manh mối trên Brainstorm Board!`

export function ApprovalDrawer() {
  const { showApprovals, setShowApprovals, approvals, decideApproval } = useLensStore()
  if (!showApprovals) return null

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#1e293b]/35 backdrop-blur-[2px]">
      <div className="flex h-full w-[440px] flex-col border-l-2 border-[#1e293b] bg-[#fffdf8] shadow-2xl">
        <div className="flex items-center justify-between border-b-2 border-[#1e293b] bg-[#fde68a] px-4 py-3 text-[#0c0e13]">
          <div className="font-display text-sm font-bold text-[#0c0e13]">Approval Queue ({approvals.length})</div>
          <button onClick={() => setShowApprovals(false)} className="sketch-btn bg-[#fffdf8] p-1 text-[#1e293b]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto p-4">
          {approvals.length === 0 ? (
            <div className="font-hand rounded-xl border-2 border-dashed border-[#cbd5e1] p-6 text-center text-[16px] text-[#64748b]">
              Tuyệt vời — không có request nào đang chờ duyệt!
            </div>
          ) : (
            approvals.map((a) => (
              <div key={a.id} className="sketch-card bg-[#fef9c3] p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="rounded border-2 border-[#1e293b] bg-[#fde68a] px-1.5 py-0.5 font-mono font-bold text-[#713f12]">
                    {a.method}
                  </span>
                  <span className="sketch-pill bg-white/90 px-2 py-0.5 font-mono text-[10px] font-bold text-[#0c0e13]">
                    {a.agentId} · {a.profileName}
                  </span>
                </div>
                <div className="mt-1.5 break-all font-mono text-[11px] font-bold text-[#1e293b]">{a.url}</div>
                <div className="font-hand mt-1 text-[15px] text-[#334155]">{a.intent}</div>
                <div className="mt-1 text-[10.5px] font-semibold text-[#b45309]">{a.reason}</div>
                {a.body && (
                  <pre className="sketch-input mt-2 max-h-24 overflow-auto bg-[#fffdf8] p-2 font-mono text-[10px]">
                    {a.body}
                  </pre>
                )}
                <div className="mt-3 flex gap-2">
                  <button
                    onClick={() => void decideApproval(a.id, 'approve', false)}
                    className="sketch-btn font-display flex flex-1 items-center justify-center gap-1 bg-[#bbf7d0] py-1.5 font-bold text-[#14532d]"
                  >
                    <Check className="h-3.5 w-3.5" /> Duyệt 1 lần
                  </button>
                  <button
                    onClick={() => void decideApproval(a.id, 'approve', true)}
                    className="sketch-btn font-display bg-[#bae6fd] px-2.5 py-1.5 text-[11px] font-bold text-[#0c4a6e]"
                  >
                    Allow {a.method}
                  </button>
                  <button
                    onClick={() => void decideApproval(a.id, 'reject')}
                    className="sketch-btn font-display bg-[#fecdd3] px-3 py-1.5 font-bold text-[#9f1239]"
                  >
                    Từ chối
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  )
}

export function ImportModal() {
  const { showImport, setShowImport, pushToast } = useLensStore()
  const [format, setFormat] = useState<'auto' | 'excel' | 'openapi' | 'postman' | 'har' | 'routes'>('auto')
  const [defaultService, setDefaultService] = useState('')
  const [rawText, setRawText] = useState('')
  const [loading, setLoading] = useState(false)

  if (!showImport) return null

  const runImport = async (payload: Record<string, unknown>) => {
    setLoading(true)
    try {
      const res = await fetch('/api/import', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json()
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
      pushToast(`Đã import ${data.count} API (${data.format})!`, 'success')
      setShowImport(false)
      setRawText('')
    } catch (err) {
      pushToast(`Import lỗi: ${err instanceof Error ? err.message : String(err)}`, 'warn')
    } finally {
      setLoading(false)
    }
  }

  const handleFile = async (file: File) => {
    const buf = await file.arrayBuffer()
    const bytes = new Uint8Array(buf)
    let bin = ''
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i])
    const b64 = btoa(bin)
    await runImport({
      format,
      fileName: file.name,
      contentBase64: b64,
      defaultService: defaultService || undefined,
    })
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1e293b]/35 p-4 backdrop-blur-[2px]">
      <div className="sketch-card w-full max-w-xl bg-[#fffdf8] p-5">
        <div className="flex items-center justify-between border-b-2 border-dashed border-[#cbd5e1] pb-3">
          <div className="font-display flex items-center gap-2 text-base font-bold text-[#1e293b]">
            <FileSpreadsheet className="h-4 w-4 text-[#059669]" />
            Import API vào bản đồ Sketch
          </div>
          <button onClick={() => setShowImport(false)} className="sketch-btn bg-[#fffdf8] p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 text-xs">
          <label>
            <span className="font-display mb-1 block text-[10.5px] font-bold uppercase text-[#64748b]">Định dạng</span>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as any)}
              className="sketch-input w-full px-2.5 py-2 font-semibold"
            >
              <option value="auto">Tự động nhận diện</option>
              <option value="excel">Excel (.xlsx / .xls / .csv)</option>
              <option value="openapi">OpenAPI / Swagger JSON</option>
              <option value="postman">Postman Collection v2.1</option>
              <option value="har">HAR 1.2 Traffic</option>
              <option value="routes">Danh sách URL / Routes</option>
            </select>
          </label>
          <label>
            <span className="font-display mb-1 block text-[10.5px] font-bold uppercase text-[#64748b]">Service mặc định</span>
            <input
              value={defaultService}
              onChange={(e) => setDefaultService(e.target.value)}
              placeholder="vd: portal-admin"
              className="sketch-input w-full px-2.5 py-2"
            />
          </label>
        </div>

        <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-2xl border-2 border-dashed border-[#1e293b] bg-[#dcfce7] p-6 text-center text-[#0c0e13] transition hover:brightness-95">
          <Upload className="h-6 w-6 text-[#15803d]" />
          <div className="font-display mt-2 text-xs font-bold text-[#0c0e13]">
            Bấm chọn file .xlsx, .csv, OpenAPI, Postman hoặc HAR
          </div>
          <div className="font-hand mt-0.5 text-[14.5px] text-[#14532d]">
            Hỗ trợ cả bảng Excel tiêu đề tiếng Việt & tiếng Anh!
          </div>
          <input
            type="file"
            accept=".xlsx,.xls,.csv,.json,.har,.txt,.md"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) void handleFile(f)
            }}
          />
        </label>

        <div className="mt-4">
          <span className="font-display mb-1 block text-[10.5px] font-bold uppercase text-[#64748b]">Hoặc dán nhanh danh sách URL</span>
          <textarea
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            rows={4}
            placeholder={'GET https://api.example.com/v1/users\nPOST https://api.example.com/v1/orders'}
            className="sketch-input w-full p-2.5 font-mono text-[11px]"
          />
        </div>

        <div className="mt-4 flex justify-end gap-2">
          <button
            onClick={() => setShowImport(false)}
            className="sketch-btn font-display bg-[#fffdf8] px-3 py-1.5 text-xs font-bold"
          >
            Hủy
          </button>
          <button
            disabled={loading || !rawText.trim()}
            onClick={() => void runImport({ format, contentText: rawText, defaultService: defaultService || undefined })}
            className="sketch-btn font-display bg-[#bbf7d0] px-4 py-1.5 text-xs font-bold text-[#14532d] disabled:opacity-50"
          >
            {loading ? 'Đang nhập...' : 'Import dữ liệu đã dán'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function SettingsModal() {
  const { showSettings, setShowSettings, profiles, governance, updateGovernance, refreshSnapshot, resetSession, pushToast } = useLensStore()
  const [name, setName] = useState('')
  const [scheme, setScheme] = useState<'Bearer' | 'Basic' | 'Cookie' | 'Custom' | 'None'>('Bearer')
  const [headerName, setHeaderName] = useState('Authorization')
  const [secretValue, setSecretValue] = useState('')
  const [allowHosts, setAllowHosts] = useState(governance.allowHosts.join(', '))
  const [denyPaths, setDenyPaths] = useState(governance.denyPathPatterns.join(', '))
  const [budget, setBudget] = useState(String(governance.maxRequestsPerSession))
  const [rate, setRate] = useState(String(governance.rateLimitPerSec))

  if (!showSettings) return null

  const saveProfile = async () => {
    if (!name.trim()) return
    await fetch('/api/profiles', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name, label: name, authScheme: scheme, headerName, secretValue }),
    })
    setName('')
    setSecretValue('')
    await refreshSnapshot()
    pushToast('Đã lưu profile vào Vault!', 'success')
  }

  const deleteProfile = async (pName: string) => {
    await fetch(`/api/profiles/${encodeURIComponent(pName)}`, { method: 'DELETE' })
    await refreshSnapshot()
  }

  const saveScope = async () => {
    await updateGovernance({
      allowHosts: allowHosts.split(',').map((s) => s.trim()).filter(Boolean),
      denyPathPatterns: denyPaths.split(',').map((s) => s.trim()).filter(Boolean),
      maxRequestsPerSession: Math.max(10, Number(budget) || 500),
      rateLimitPerSec: Math.max(1, Number(rate) || 10),
    })
    pushToast('Đã cập nhật Scope Guard!', 'success')
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1e293b]/35 p-4 backdrop-blur-[2px]">
      <div className="sketch-card max-h-[88vh] w-full max-w-2xl overflow-y-auto bg-[#fffdf8] p-5">
        <div className="flex items-center justify-between border-b-2 border-dashed border-[#cbd5e1] pb-3">
          <div className="font-display text-base font-bold text-[#1e293b]">Auth Profile Vault & Scope Guard</div>
          <button onClick={() => setShowSettings(false)} className="sketch-btn bg-[#fffdf8] p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Auth Vault */}
        <section className="mt-4 space-y-3 text-xs">
          <div className="font-display text-[11px] font-bold uppercase tracking-wider text-[#0284c7]">
            Auth Profiles (secret không bao giờ gửi vào prompt AI)
          </div>
          <div className="space-y-1.5">
            {profiles.map((p) => (
              <div key={p.name} className="sketch-card flex items-center justify-between bg-[#f8fafc] px-3 py-2">
                <div className="font-mono">
                  <span className="font-bold text-[#1e293b]">{p.name}</span>
                  <span className="ml-2 text-[#475569]">{p.authScheme} · {p.headerName}</span>
                  <span className={`ml-2 rounded border border-[#1e293b] px-1.5 py-0.5 text-[10px] font-bold ${p.hasSecret ? 'bg-[#bbf7d0] text-[#14532d]' : 'bg-[#e2e8f0] text-[#64748b]'}`}>
                    {p.hasSecret ? 'token set' : 'empty'}
                  </span>
                </div>
                {p.name !== 'anon' && (
                  <button onClick={() => void deleteProfile(p.name)} className="text-[#e11d48] hover:scale-110">
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 rounded-2xl border-2 border-dashed border-[#1e293b] bg-[#f5efe2] p-3">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Tên profile (vd: user, admin)"
              className="sketch-input px-2.5 py-1.5"
            />
            <select
              value={scheme}
              onChange={(e) => setScheme(e.target.value as any)}
              className="sketch-input px-2.5 py-1.5 font-semibold"
            >
              <option value="Bearer">Bearer JWT</option>
              <option value="Basic">Basic</option>
              <option value="Cookie">Cookie</option>
              <option value="Custom">Custom Header</option>
              <option value="None">None</option>
            </select>
            <input
              value={headerName}
              onChange={(e) => setHeaderName(e.target.value)}
              placeholder="Header name"
              className="sketch-input px-2.5 py-1.5 font-mono"
            />
            <input
              value={secretValue}
              onChange={(e) => setSecretValue(e.target.value)}
              type="password"
              placeholder="Token / secret value"
              className="sketch-input px-2.5 py-1.5 font-mono"
            />
            <button
              onClick={() => void saveProfile()}
              className="sketch-btn font-display col-span-2 flex items-center justify-center gap-1 bg-[#bae6fd] py-1.5 font-bold text-[#0c4a6e]"
            >
              <Plus className="h-3.5 w-3.5" /> Thêm / Cập nhật Profile
            </button>
          </div>
        </section>

        {/* Scope Guard */}
        <section className="mt-5 space-y-3 border-t-2 border-dashed border-[#cbd5e1] pt-4 text-xs">
          <div className="font-display text-[11px] font-bold uppercase tracking-wider text-[#b45309]">Scope Guard & Giới hạn</div>
          <label className="block">
            <span className="mb-1 block font-semibold text-[#475569]">Allow Hosts (để trống = cho phép host local/test)</span>
            <input
              value={allowHosts}
              onChange={(e) => setAllowHosts(e.target.value)}
              placeholder="127.0.0.1:9999, demo.local"
              className="sketch-input w-full px-2.5 py-1.5 font-mono"
            />
          </label>
          <label className="block">
            <span className="mb-1 block font-semibold text-[#475569]">Deny Path Patterns</span>
            <input
              value={denyPaths}
              onChange={(e) => setDenyPaths(e.target.value)}
              className="sketch-input w-full px-2.5 py-1.5 font-mono"
            />
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label>
              <span className="mb-1 block font-semibold text-[#475569]">Max Requests / Session</span>
              <input value={budget} onChange={(e) => setBudget(e.target.value)} className="sketch-input w-full px-2.5 py-1.5 font-mono" />
            </label>
            <label>
              <span className="mb-1 block font-semibold text-[#475569]">Rate Limit (req/s)</span>
              <input value={rate} onChange={(e) => setRate(e.target.value)} className="sketch-input w-full px-2.5 py-1.5 font-mono" />
            </label>
          </div>
          <div className="flex items-center justify-between pt-1">
            <button
              onClick={() => void resetSession(false).then(() => pushToast('Đã xóa traces (giữ nguyên API & notes)', 'info'))}
              className="sketch-btn font-display bg-[#fecdd3] px-3 py-1.5 text-[11px] font-bold text-[#9f1239]"
            >
              Reset Traces Only
            </button>
            <button
              onClick={() => void saveScope()}
              className="sketch-btn font-display bg-[#bbf7d0] px-4 py-1.5 font-bold text-[#14532d]"
            >
              Lưu Scope Guard
            </button>
          </div>
        </section>
      </div>
    </div>
  )
}

export function ConnectAiModal() {
  const { showConnectAi, setShowConnectAi, loadDemoWorkspace, pushToast, setTab } = useLensStore()
  const [subTab, setSubTab] = useState<'agy' | 'opencode' | 'guide'>('agy')

  if (!showConnectAi) return null

  const copy = (text: string, label: string) => {
    void navigator.clipboard.writeText(text)
    pushToast(`Đã copy ${label}!`, 'success')
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1e293b]/35 p-4 backdrop-blur-[2px]">
      <div className="sketch-card max-h-[90vh] w-full max-w-2xl overflow-y-auto bg-[#fffdf8] p-5">
        <div className="flex items-center justify-between border-b-2 border-dashed border-[#cbd5e1] pb-3">
          <div className="font-display flex items-center gap-2 text-base font-bold text-[#1e293b]">
            <PlugZap className="h-5 w-5 text-[#7e22ce]" />
            Kết nối AI (Antigravity / OpenCode) & Cách dùng
          </div>
          <button onClick={() => setShowConnectAi(false)} className="sketch-btn bg-[#fffdf8] p-1">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="mt-4 flex flex-wrap gap-2">
          {(
            [
              ['agy', 'Antigravity (AGY)'],
              ['opencode', 'OpenCode (MCP + CLI)'],
              ['guide', 'Cách dùng nhanh'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              onClick={() => setSubTab(id)}
              className={`sketch-btn font-display px-3 py-1.5 text-xs font-bold ${
                subTab === id ? 'bg-[#e9d5ff] text-[#581c87]' : 'bg-[#fffdf8] text-[#475569]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {subTab === 'agy' && (
          <div className="mt-4 space-y-3 text-xs">
            <p className="font-hand text-[16px] text-[#334155]">
              Dán cấu hình MCP này vào file global của Antigravity (AGY), sau đó khởi động lại phiên AGY để AI có sẵn toàn bộ tool <b>send_request, take_note, connect_notes, list_notes...</b>
            </p>
            <div className="sketch-card bg-[#f5efe2] px-3 py-2 font-mono text-[11px] font-bold text-[#1e293b]">
              %USERPROFILE%\.gemini\config\mcp_config.json
            </div>
            <div className="relative">
              <pre className="sketch-input overflow-x-auto bg-[#f8fafc] p-3 font-mono text-[11px]">
                {AGY_MCP_JSON}
              </pre>
              <button
                onClick={() => copy(AGY_MCP_JSON, 'cấu hình AGY MCP')}
                className="sketch-btn font-display absolute right-2 top-2 flex items-center gap-1 bg-[#fef08a] px-2 py-1 text-[10.5px] font-bold"
              >
                <Copy className="h-3 w-3" /> Copy JSON
              </button>
            </div>
            <div className="sketch-card bg-[#dcfce7] p-3">
              <div className="font-display mb-1 flex items-center justify-between text-[11px] font-bold text-[#14532d]">
                <span>Prompt mẫu giao việc cho AGY</span>
                <button
                  onClick={() => copy(STARTER_PROMPT, 'prompt mẫu')}
                  className="sketch-btn flex items-center gap-1 bg-[#fffdf8] px-2 py-0.5 text-[10px]"
                >
                  <Copy className="h-3 w-3" /> Copy
                </button>
              </div>
              <p className="font-hand text-[15px] text-[#14532d]">{STARTER_PROMPT}</p>
            </div>
          </div>
        )}

        {subTab === 'opencode' && (
          <div className="mt-4 space-y-3 text-xs">
            <p className="font-hand text-[16px] text-[#334155]">
              <b>Cách 1 (khuyên dùng):</b> Thêm block MCP vào file <code className="font-mono font-bold">opencode.json</code> trong dự án hoặc <code className="font-mono font-bold">~/.config/opencode/opencode.json</code>.
            </p>
            <div className="relative">
              <pre className="sketch-input overflow-x-auto bg-[#f8fafc] p-3 font-mono text-[11px]">
                {OPENCODE_MCP_JSON}
              </pre>
              <button
                onClick={() => copy(OPENCODE_MCP_JSON, 'cấu hình OpenCode')}
                className="sketch-btn font-display absolute right-2 top-2 flex items-center gap-1 bg-[#fef08a] px-2 py-1 text-[10.5px] font-bold"
              >
                <Copy className="h-3 w-3" /> Copy JSON
              </button>
            </div>

            <div className="font-display flex items-center gap-1.5 pt-1 text-xs font-bold text-[#1e293b]">
              <Terminal className="h-4 w-4 text-[#0284c7]" />
              Cách 2: Gọi trực tiếp CLI từ terminal của OpenCode / DeepSeek
            </div>
            <div className="relative">
              <pre className="sketch-input overflow-x-auto bg-[#f8fafc] p-3 font-mono text-[10.5px]">
                {OPENCODE_CLI_SNIPPET}
              </pre>
              <button
                onClick={() => copy(OPENCODE_CLI_SNIPPET, 'lệnh CLI')}
                className="sketch-btn font-display absolute right-2 top-2 flex items-center gap-1 bg-[#bae6fd] px-2 py-1 text-[10.5px] font-bold text-[#0c4a6e]"
              >
                <Copy className="h-3 w-3" /> Copy CLI
              </button>
            </div>
          </div>
        )}

        {subTab === 'guide' && (
          <div className="mt-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="sketch-sticky bg-[#fef9c3] p-3">
                <div className="font-display font-bold text-[#713f12]">Bước 1 · Nạp API</div>
                <p className="font-hand mt-1 text-[15px]">Bấm <b>Import</b> để tải Excel (.xlsx/.csv), OpenAPI, Postman, HAR hoặc bấm <b>Load Demo</b> ngay bên dưới.</p>
              </div>
              <div className="sketch-sticky bg-[#e0f2fe] p-3">
                <div className="font-display font-bold text-[#0c4a6e]">Bước 2 · Thêm Profile</div>
                <p className="font-hand mt-1 text-[15px]">Mở <b>Settings (⚙)</b> thêm profile <code className="font-mono">user/admin</code>. Token nằm trong Vault, AI chỉ gọi theo tên profile.</p>
              </div>
              <div className="sketch-sticky bg-[#dcfce7] p-3">
                <div className="font-display font-bold text-[#14532d]">Bước 3 · Theo dõi AI live</div>
                <p className="font-hand mt-1 text-[15px]">OpenCode/AGY gửi request sẽ bắn tia sáng trực tiếp tới card API trên Canvas. Request nhạy cảm sẽ chờ ở <b>Approvals</b>.</p>
              </div>
              <div className="sketch-sticky bg-[#fce7f3] p-3">
                <div className="font-display font-bold text-[#9d174d]">Bước 4 · Take Note & Nối Dots</div>
                <p className="font-hand mt-1 text-[15px]">Click API → tab <b>Notes</b> để ghim Sticky Note. Sang tab <b>Brainstorm</b> kéo chấm tròn nối các manh mối!</p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border-2 border-dashed border-[#1e293b] bg-[#f5efe2] p-3">
              <span className="font-hand text-[16px] text-[#334155]">
                Muốn xem thử ngay cả API Canvas lẫn Brainstorm Board?
              </span>
              <button
                onClick={() =>
                  void loadDemoWorkspace().then(() => {
                    setShowConnectAi(false)
                    setTab('brainstorm')
                  })
                }
                className="sketch-btn font-display flex items-center gap-1.5 bg-[#fef08a] px-3.5 py-1.5 text-xs font-bold text-[#713f12]"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Load Demo & Mở Brainstorm
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
