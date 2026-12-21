import { Download, FileCode2, Lightbulb, ShieldAlert } from 'lucide-react'
import { useLensStore } from '../stores/useLensStore.js'

const SEV_STYLE: Record<string, string> = {
  high: 'bg-[#fecdd3] text-[#9f1239]',
  medium: 'bg-[#fde68a] text-[#78350f]',
  low: 'bg-[#bae6fd] text-[#0c4a6e]',
  info: 'bg-[#e2e8f0] text-[#334155]',
}

export function ObservationsView() {
  const { hypotheses, observations, selectTrace, selectEndpoint, setTab } = useLensStore()

  return (
    <div className="sketch-paper h-full overflow-auto p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#1e293b]">
            Giả thuyết & Ghi nhận có bằng chứng
          </h1>
          <p className="font-hand text-[16px] text-[#475569]">
            Mỗi observation đều gắn chặt với mã HTTP trace thật để review & xuất báo cáo dễ dàng.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/api/export/markdown"
            className="sketch-btn font-display flex items-center gap-1.5 bg-[#bae6fd] px-3 py-1.5 text-xs font-bold text-[#0c4a6e]"
          >
            <Download className="h-3.5 w-3.5" />
            Export Markdown
          </a>
          <a
            href="/api/export/http"
            className="sketch-btn font-display flex items-center gap-1.5 bg-[#bbf7d0] px-3 py-1.5 text-xs font-bold text-[#14532d]"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            Export .http
          </a>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Hypotheses */}
        <section className="sketch-card bg-[#fef9c3] p-4">
          <div className="font-display mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#713f12]">
            <Lightbulb className="h-4 w-4 text-[#d97706]" />
            AI Hypotheses ({hypotheses.length})
          </div>
          <div className="space-y-2.5">
            {hypotheses.length === 0 ? (
              <div className="font-hand rounded-xl border-2 border-dashed border-[#ca8a04]/50 bg-white/70 p-4 text-[15px] text-[#0c0e13]">
                Chưa có giả thuyết nào được ghi.
              </div>
            ) : (
              hypotheses.map((h) => (
                <div key={h.id} className="sketch-card bg-[#fffdf8] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono text-[10.5px] font-bold text-[#0284c7]">{h.agentId}</span>
                    <span className="sketch-pill bg-[#e9d5ff] px-2 py-0.5 text-[10px] font-bold uppercase text-[#581c87]">
                      {h.status}
                    </span>
                  </div>
                  <div className="font-hand mt-1.5 text-[16px] text-[#1e293b]">{h.statement}</div>
                  {h.endpointId && (
                    <button
                      onClick={() => {
                        selectEndpoint(h.endpointId)
                        setTab('canvas')
                      }}
                      className="mt-1.5 font-mono text-[10.5px] font-bold text-[#475569] hover:text-[#0284c7]"
                    >
                      {h.endpointId}
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </section>

        {/* Observations */}
        <section className="sketch-card bg-[#fce7f3] p-4">
          <div className="font-display mb-3 flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#9d174d]">
            <ShieldAlert className="h-4 w-4 text-[#e11d48]" />
            Observations ({observations.length})
          </div>
          <div className="space-y-2.5">
            {observations.length === 0 ? (
              <div className="font-hand rounded-xl border-2 border-dashed border-[#db2777]/45 bg-white/70 p-4 text-[15px] text-[#0c0e13]">
                Chưa có observation nào được ghi nhận.
              </div>
            ) : (
              observations.map((o) => (
                <div key={o.id} className="sketch-card bg-[#fffdf8] p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display font-bold text-[#1e293b]">{o.title}</span>
                    <span className={`sketch-pill px-2 py-0.5 text-[10px] font-bold uppercase ${SEV_STYLE[o.severity]}`}>
                      {o.severity}
                    </span>
                  </div>
                  <p className="font-hand mt-1.5 text-[15.5px] text-[#334155]">{o.summary}</p>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {o.traceIds.map((tid) => (
                      <button
                        key={tid}
                        onClick={() => {
                          selectTrace(tid)
                          setTab('flow')
                        }}
                        className="sketch-pill bg-[#bae6fd] px-2 py-0.5 font-mono text-[10px] font-bold text-[#0c4a6e]"
                      >
                        {tid}
                      </button>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  )
}
