import { Activity } from 'lucide-react'
import { useLensStore } from '../stores/useLensStore.js'

/**
 * Compact Live AI shortcut pill — the full Live AI event feed is now merged
 * directly inside the "HTTP History" tab so nothing duplicates or blocks the canvas.
 */
export function LiveActivityDock() {
  const { activities, activeTab, setTab } = useLensStore()
  const runningCount = activities.filter((a) => a.status === 'running').length

  if (activeTab === 'flow') return null

  return (
    <div className="fixed bottom-4 right-4 z-40">
      <button
        onClick={() => setTab('flow')}
        className={`sketch-btn font-display flex items-center gap-2 px-3 py-1.5 text-xs font-bold ${
          runningCount > 0 ? 'bg-[#bae6fd] text-[#0c0e13]' : 'bg-[#fffdf8] text-[#1e293b]'
        }`}
        title="Mở tab HTTP History & Flow để xem toàn bộ request & luồng Live AI"
      >
        <span className="relative flex h-2.5 w-2.5">
          {runningCount > 0 && (
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-[#0284c7] opacity-75" />
          )}
          <span
            className={`relative inline-flex h-2.5 w-2.5 rounded-full border border-[#0c0e13] ${
              runningCount > 0 ? 'bg-[#38bdf8]' : 'bg-[#4ade80]'
            }`}
          />
        </span>
        <Activity className="h-3.5 w-3.5" />
        <span>Live AI</span>
        <span className="rounded-full border border-[#0c0e13]/50 bg-[#fef08a] px-1.5 font-mono text-[10px] font-bold text-[#0c0e13]">
          {activities.length}
        </span>
      </button>
    </div>
  )
}
