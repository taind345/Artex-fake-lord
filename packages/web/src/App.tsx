import { useEffect } from 'react'
import { useLensStore } from './stores/useLensStore.js'
import { SidebarNav } from './components/SidebarNav.js'
import { ControlBar } from './components/ControlBar.js'
import { AiHarnessView } from './components/AiHarnessView.js'
import { WorkspaceView } from './components/WorkspaceView.js'
import { ApiCanvasView } from './components/ApiCanvasView.js'
import { BrainstormView } from './components/BrainstormView.js'
import { EndpointDrawer } from './components/EndpointDrawer.js'
import { FlowDagView } from './components/FlowDagView.js'
import { AccessMatrixView } from './components/AccessMatrixView.js'
import { ReportsView } from './components/ReportsView.js'
import { GuideView } from './components/GuideView.js'
import { ApprovalDrawer, ConnectAiModal, ImportModal, SettingsModal } from './components/Modals.js'
import { LiveActivityDock } from './components/LiveActivityDock.js'

export default function App() {
  const {
    activeTab,
    theme,
    connectWs,
    fetchWorkspace,
    fetchTerminals,
    fetchProjectStore,
    fetchHarnessStatus,
    fetchReports,
    selectedEndpointId,
    toast,
  } = useLensStore()

  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])

  useEffect(() => {
    connectWs()
    void fetchWorkspace()
    void fetchTerminals()
    void fetchProjectStore()
    void fetchHarnessStatus()
    void fetchReports()
  }, [connectWs, fetchWorkspace, fetchTerminals, fetchProjectStore, fetchHarnessStatus, fetchReports])

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-[#fdfaf3] text-[#1e293b]">
      <SidebarNav />

      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <ControlBar />

        <main className="relative flex min-h-0 flex-1 overflow-hidden">
          <div className="min-w-0 flex-1">
            {activeTab === 'harness' && <AiHarnessView />}
            {activeTab === 'workspace' && <WorkspaceView />}
            {activeTab === 'canvas' && <ApiCanvasView />}
            {activeTab === 'brainstorm' && <BrainstormView />}
            {activeTab === 'flow' && <FlowDagView />}
            {activeTab === 'matrix' && <AccessMatrixView />}
            {activeTab === 'observations' && <BrainstormView />}
            {activeTab === 'reports' && <ReportsView />}
            {activeTab === 'guide' && <GuideView />}
          </div>

          {(activeTab === 'canvas' || activeTab === 'flow') && selectedEndpointId && <EndpointDrawer />}
        </main>
      </div>

      <ApprovalDrawer />
      <ImportModal />
      <SettingsModal />
      <ConnectAiModal />
      <LiveActivityDock />

      {toast && (
        <div
          className={`sketch-card font-display fixed right-4 top-16 z-50 px-4 py-2 text-xs font-semibold ${
            toast.tone === 'success'
              ? 'bg-[#bbf7d0] text-[#14532d]'
              : toast.tone === 'warn'
              ? 'bg-[#fef08a] text-[#713f12]'
              : 'bg-[#bae6fd] text-[#0c4a6e]'
          }`}
        >
          {toast.text}
        </div>
      )}
    </div>
  )
}
