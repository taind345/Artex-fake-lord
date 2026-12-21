import { useMemo, useState } from 'react'
import { AlertTriangle, Search, ShieldAlert } from 'lucide-react'
import { useLensStore } from '../stores/useLensStore.js'

type MatrixFilter = 'tested' | 'anomaly' | 'all'

export function AccessMatrixView() {
  const { endpoints, profiles, selectEndpoint, selectTrace, setTab } = useLensStore()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<MatrixFilter>('tested')

  const realEndpoints = useMemo(
    () => endpoints.filter((e) => e.serviceName !== 'opencode.ai' && !e.normalizedPath.startsWith('CONNECT ')),
    [endpoints]
  )

  const profileNames = useMemo(() => {
    const names = new Set<string>()
    for (const p of profiles) {
      if (p.name !== 'tunnel') names.add(p.name)
    }
    for (const e of realEndpoints) {
      for (const k of Object.keys(e.authMatrix)) {
        if (k !== 'tunnel') names.add(k)
      }
    }
    return Array.from(names).sort()
  }, [profiles, realEndpoints])

  const hasAnomalyFor = (ep: (typeof realEndpoints)[number]): boolean => {
    const adminKey = Object.keys(ep.authMatrix).find((k) => k.toLowerCase().includes('admin'))
    const adminCell = adminKey ? ep.authMatrix[adminKey] : undefined
    const matrixAnomaly = Object.values(ep.authMatrix).some((c) => {
      if (c.profile === 'tunnel' || c.profile.toLowerCase().includes('admin')) return false
      if (!(c.status >= 200 && c.status < 300)) return false
      if (adminCell && c.bodyHash && adminCell.bodyHash && adminCell.bodyHash === c.bodyHash) return true
      if (ep.normalizedPath.toLowerCase().includes('/admin')) return true
      return false
    })
    return matrixAnomaly || ep.vulnStatus !== 'none'
  }

  const testedCount = useMemo(
    () => realEndpoints.filter((e) => Object.keys(e.authMatrix).some((k) => k !== 'tunnel')).length,
    [realEndpoints]
  )
  const anomalyCount = useMemo(
    () => realEndpoints.filter((e) => hasAnomalyFor(e)).length,
    [realEndpoints]
  )

  const activeFilter: MatrixFilter = filter === 'tested' && testedCount === 0 ? 'all' : filter

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    const filtered = realEndpoints.filter((ep) => {
      const testedProfiles = Object.keys(ep.authMatrix).filter((k) => k !== 'tunnel')
      if (activeFilter === 'tested' && testedProfiles.length === 0) return false
      if (activeFilter === 'anomaly' && !hasAnomalyFor(ep)) return false
      if (
        q &&
        !ep.normalizedPath.toLowerCase().includes(q) &&
        !ep.serviceName.toLowerCase().includes(q) &&
        !(ep.vulnType || '').toLowerCase().includes(q)
      ) {
        return false
      }
      return true
    })
    return filtered.sort((a, b) => {
      const aa = hasAnomalyFor(a) ? 1 : 0
      const bb = hasAnomalyFor(b) ? 1 : 0
      if (aa !== bb) return bb - aa
      const ta = Object.keys(a.authMatrix).filter((k) => k !== 'tunnel').length
      const tb = Object.keys(b.authMatrix).filter((k) => k !== 'tunnel').length
      if (ta !== tb) return tb - ta
      return a.normalizedPath.localeCompare(b.normalizedPath)
    })
  }, [realEndpoints, activeFilter, search])

  return (
    <div className="sketch-paper flex h-full flex-col overflow-hidden p-6">
      <div className="mb-3 flex shrink-0 flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-xl font-bold text-[#1e293b]">
            Access Matrix (Endpoint × Auth Profile)
          </h1>
          <p className="font-hand text-[15px] text-[#475569]">
            Tự động cập nhật 0-token từ mọi request (`send_request`, Proxy, `traces/index.jsonl`). Dòng vàng cảnh báo bất thường phân quyền / lỗ hổng.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 rounded-xl border-2 border-[#1e293b] bg-[#fffdf8] px-2.5 py-1">
            <Search className="h-3.5 w-3.5 text-[#64748b]" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Lọc path, service, loại lỗi..."
              className="w-44 bg-transparent text-xs font-semibold text-[#1e293b] placeholder-[#94a3b8] outline-none"
            />
          </div>
          <div className="flex items-center gap-0.5 rounded-xl border-2 border-[#1e293b] bg-[#f5efe2] p-0.5">
            {(
              [
                ['tested', `Đã test (${testedCount})`],
                ['anomaly', `Bất thường / Lỗ hổng (${anomalyCount})`],
                ['all', `Tất cả (${realEndpoints.length})`],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setFilter(id)}
                className={`font-display rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                  activeFilter === id
                    ? 'border border-[#0c0e13] bg-[#facc15] text-[#0c0e13]'
                    : 'text-[#64748b] hover:text-[#1e293b]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="sketch-card min-h-0 flex-1 overflow-auto bg-[#fffdf8]">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="sticky top-0 z-10 border-b-2 border-[#1e293b] bg-[#fef9c3] text-[11px] font-bold uppercase tracking-wider text-[#0c0e13] shadow-[0_2px_0_#1e293b]">
            <tr>
              <th className="sticky top-0 bg-[#fef9c3] px-4 py-3 text-[#0c0e13]">Service</th>
              <th className="sticky top-0 bg-[#fef9c3] px-3 py-3 text-[#0c0e13]">Method</th>
              <th className="sticky top-0 bg-[#fef9c3] px-4 py-3 text-[#0c0e13]">Normalized Path</th>
              {profileNames.map((p) => (
                <th key={p} className="sticky top-0 bg-[#fef9c3] px-3 py-3 text-center font-mono text-[#0c0e13]">
                  {p}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-dashed divide-[#cbd5e1]">
            {rows.map((ep) => {
              const hasAnomaly = hasAnomalyFor(ep)
              return (
                <tr key={ep.id} className={hasAnomaly ? 'bg-[#fef9c3] text-[#0c0e13] hover:bg-[#fef08a]' : 'hover:bg-[#f5efe2]'}>
                  <td className="px-4 py-2.5 font-semibold text-[#475569]">{ep.serviceName}</td>
                  <td className="px-3 py-2.5">
                    <span className="rounded-md border border-[#1e293b]/50 bg-[#bae6fd] px-1.5 py-0.5 font-mono text-[10.5px] font-bold text-[#0c0e13]">
                      {ep.method}
                    </span>
                  </td>
                  <td className="px-4 py-2.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => {
                          selectEndpoint(ep.id)
                          setTab('canvas')
                        }}
                        className={`flex items-center gap-1.5 font-mono font-bold hover:underline ${
                          hasAnomaly ? 'text-[#0c0e13]' : 'text-[#1e293b] hover:text-[#38bdf8]'
                        }`}
                      >
                        {hasAnomaly && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#b45309]" />}
                        {ep.normalizedPath}
                      </button>
                      {ep.vulnStatus !== 'none' && (
                        <span
                          className={`inline-flex items-center gap-0.5 rounded-full border border-[#0c0e13] px-1.5 py-0 font-mono text-[9.5px] font-bold text-[#0c0e13] ${
                            ep.vulnStatus === 'confirmed' ? 'bg-[#fecdd3]' : 'bg-[#fde68a]'
                          }`}
                        >
                          <ShieldAlert className="h-2.5 w-2.5" />
                          {ep.vulnType || ep.vulnStatus}
                        </span>
                      )}
                    </div>
                  </td>
                  {profileNames.map((p) => {
                    const cell = ep.authMatrix[p]
                    if (!cell) {
                      return <td key={p} className="px-3 py-2.5 text-center text-[#94a3b8]">—</td>
                    }
                    const badge =
                      cell.status >= 200 && cell.status < 300
                        ? 'bg-[#bbf7d0] text-[#14532d]'
                        : cell.status === 401 || cell.status === 403
                        ? 'bg-[#fde68a] text-[#78350f]'
                        : 'bg-[#fecdd3] text-[#9f1239]'
                    return (
                      <td key={p} className="px-3 py-2.5 text-center">
                        <button
                          onClick={() => {
                            selectTrace(cell.lastTraceId)
                            setTab('flow')
                          }}
                          className={`sketch-btn px-2 py-0.5 font-mono text-[11px] font-bold ${badge}`}
                          title={`${cell.sizeBytes}B · ${cell.durationMs}ms · hash:${cell.bodyHash}`}
                        >
                          {cell.status}
                        </button>
                      </td>
                    )
                  })}
                </tr>
              )
            })}
            {rows.length === 0 && (
              <tr>
                <td colSpan={3 + profileNames.length} className="font-hand px-4 py-12 text-center text-[17px] text-[#64748b]">
                  Không có endpoint nào khớp bộ lọc.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
