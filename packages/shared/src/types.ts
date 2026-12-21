export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'HEAD' | 'OPTIONS'

export type EndpointSource =
  | 'excel'
  | 'openapi'
  | 'postman'
  | 'har'
  | 'js_passive'
  | 'traffic'
  | 'routes'
  | 'manual'

export type PinState = 'normal' | 'focus' | 'out_of_scope'

export type EndpointPriority = 'critical' | 'high' | 'medium' | 'low' | 'noise'

export type VulnStatus = 'none' | 'suspected' | 'confirmed'

export type GovernanceMode = 'read_only' | 'approve_all' | 'scoped_auto'

export type AgentStatus = 'idle' | 'active' | 'waiting_approval' | 'blocked'

export type HypothesisStatus = 'open' | 'confirmed' | 'rejected' | 'needs_review'

export type ObservationSeverity = 'info' | 'low' | 'medium' | 'high'

export type NoteColor = 'yellow' | 'mint' | 'pink' | 'sky' | 'peach' | 'lavender'

export type NoteAuthorKind = 'human' | 'ai'

export interface NoteReply {
  id: string
  authorKind: NoteAuthorKind
  authorName: string
  role: 'question' | 'answer'
  content: string
  status: 'done' | 'pending' | 'error'
  createdAt: string
}

export interface ApiNote {
  id: string
  endpointId: string | null
  traceId: string | null
  title: string
  content: string
  color: NoteColor
  tags: string[]
  authorKind: NoteAuthorKind
  authorName: string
  pinned: boolean
  posX: number | null
  posY: number | null
  replies: NoteReply[]
  aiStatus: 'idle' | 'thinking' | 'answered' | 'error'
  createdAt: string
  updatedAt: string
}

export interface NoteLink {
  id: string
  sourceNoteId: string
  targetNoteId: string
  label: string
  color: string
  authorKind: NoteAuthorKind
  authorName: string
  createdAt: string
}

export interface AuthMatrixCell {
  profile: string
  status: number
  sizeBytes: number
  durationMs: number
  bodyHash: string
  lastTraceId: string
  updatedAt: string
}

export interface ServiceNode {
  id: string
  name: string
  host: string
  endpointCount: number
  testedCount: number
  createdAt: string
}

export interface EndpointNode {
  id: string
  serviceId: string
  serviceName: string
  host: string
  resourceGroup: string
  method: HttpMethod
  normalizedPath: string
  sampleUrl: string
  summary: string
  description: string
  source: EndpointSource
  tags: string[]
  category: string
  priority: EndpointPriority
  vulnStatus: VulnStatus
  vulnType: string
  pinState: PinState
  isNew: boolean
  notes: string
  authMatrix: Record<string, AuthMatrixCell>
  posX: number | null
  posY: number | null
  firstSeenAt: string
  lastSeenAt: string
}

export interface EndpointEdge {
  id: string
  sourceEndpointId: string
  targetEndpointId: string
  kind: 'consumes_id_from' | 'derived_from'
  jsonPathSource: string
  paramTarget: string
  note: string
  createdAt: string
}

export interface AgentNode {
  id: string
  name: string
  color: string
  status: AgentStatus
  currentEndpointId: string | null
  lastIntent: string
  requestCount: number
  lastActiveAt: string
}

export interface HypothesisNode {
  id: string
  endpointId: string | null
  statement: string
  status: HypothesisStatus
  agentId: string
  createdAt: string
  updatedAt: string
}

export interface TraceRecord {
  id: string
  endpointId: string
  serviceName: string
  agentId: string
  profileName: string
  method: HttpMethod
  url: string
  normalizedPath: string
  intent: string
  parentTraceId: string | null
  hypothesisId: string | null
  derivedNote: string | null
  requestHeaders: Record<string, string>
  requestBody: string
  statusCode: number
  responseHeaders: Record<string, string>
  responseBody: string
  contentType: string
  durationMs: number
  sizeBytes: number
  bodyHash: string
  extractedRoutes: string[]
  state: 'pending_approval' | 'running' | 'completed' | 'rejected' | 'blocked' | 'error'
  errorMessage: string | null
  createdAt: string
}

export interface ObservationNode {
  id: string
  endpointId: string
  hypothesisId: string | null
  title: string
  severity: ObservationSeverity
  summary: string
  traceIds: string[]
  createdAt: string
}

export interface AuthProfilePublic {
  name: string
  label: string
  headerName: string
  authScheme: 'Bearer' | 'Basic' | 'Cookie' | 'Custom' | 'None'
  hasSecret: boolean
  notes: string
  updatedAt: string
}

export interface GovernanceConfig {
  mode: GovernanceMode
  autoApprove: boolean
  paused: boolean
  allowHosts: string[]
  denyPathPatterns: string[]
  rateLimitPerSec: number
  maxRequestsPerSession: number
  requestsUsed: number
  redactMode: boolean
  allowedWriteMethodsInSession: HttpMethod[]
}

export interface ApprovalItem {
  id: string
  traceId: string
  endpointId: string
  agentId: string
  profileName: string
  method: HttpMethod
  url: string
  headers: Record<string, string>
  body: string
  intent: string
  reason: string
  createdAt: string
}

export interface FullSnapshot {
  services: ServiceNode[]
  endpoints: EndpointNode[]
  edges: EndpointEdge[]
  agents: AgentNode[]
  hypotheses: HypothesisNode[]
  traces: TraceRecord[]
  observations: ObservationNode[]
  notes: ApiNote[]
  noteLinks: NoteLink[]
  profiles: AuthProfilePublic[]
  governance: GovernanceConfig
  approvals: ApprovalItem[]
}

export interface CompactMapSummary {
  governance: {
    mode: GovernanceMode
    paused: boolean
    requestsUsed: number
    maxRequestsPerSession: number
    allowHosts: string[]
  }
  totals: {
    services: number
    endpoints: number
    testedEndpoints: number
    traces: number
    observations: number
    openHypotheses: number
    notesCount: number
    noteLinksCount: number
  }
  services: Array<{
    name: string
    host: string
    total: number
    tested: number
  }>
  focusEndpoints: Array<{
    id: string
    method: HttpMethod
    path: string
    service: string
  }>
  untestedEndpoints: Array<{
    id: string
    method: HttpMethod
    path: string
    service: string
    summary: string
  }>
  openHypotheses: Array<{
    id: string
    endpointId: string | null
    statement: string
  }>
  recentNotes: Array<{
    id: string
    endpointId: string | null
    title: string
    content: string
    authorKind: NoteAuthorKind
    authorName: string
    color: NoteColor
    tags: string[]
  }>
}

export interface SendRequestInput {
  method: HttpMethod
  url: string
  profile?: string
  agentId?: string
  intent: string
  headers?: Record<string, string>
  body?: string
  parentTraceId?: string
  hypothesisId?: string
  timeoutMs?: number
}

export interface ImportEndpointCandidate {
  method: HttpMethod
  url: string
  service?: string
  summary?: string
  description?: string
  tags?: string[]
  category?: string
  priority?: EndpointPriority
  vulnStatus?: VulnStatus
  vulnType?: string
  source: EndpointSource
}

export interface DiffResult {
  traceAId: string
  traceBId: string
  statusA: number
  statusB: number
  sizeA: number
  sizeB: number
  similarity: number
  isJson: boolean
  added: Array<{ path: string; value: unknown }>
  removed: Array<{ path: string; value: unknown }>
  changed: Array<{ path: string; from: unknown; to: unknown }>
  headerDiffs: Array<{ key: string; from?: string; to?: string }>
}

export type WsEvent =
  | { type: 'snapshot:init'; data: FullSnapshot }
  | { type: 'endpoint:upserted'; data: EndpointNode }
  | { type: 'endpoint:deleted'; data: { id: string } }
  | { type: 'service:upserted'; data: ServiceNode }
  | { type: 'edge:upserted'; data: EndpointEdge }
  | { type: 'agent:updated'; data: AgentNode }
  | { type: 'trace:started'; data: TraceRecord }
  | { type: 'trace:completed'; data: TraceRecord }
  | { type: 'hypothesis:upserted'; data: HypothesisNode }
  | { type: 'observation:created'; data: ObservationNode }
  | { type: 'note:upserted'; data: ApiNote }
  | { type: 'note:deleted'; data: { id: string } }
  | { type: 'note_link:upserted'; data: NoteLink }
  | { type: 'note_link:deleted'; data: { id: string } }
  | { type: 'approval:created'; data: ApprovalItem }
  | { type: 'approval:resolved'; data: { id: string; decision: 'approved' | 'rejected' } }
  | { type: 'governance:updated'; data: GovernanceConfig }
  | { type: 'profiles:updated'; data: AuthProfilePublic[] }
  | { type: 'import:completed'; data: { count: number; source: EndpointSource; endpoints: EndpointNode[] } }
  | { type: 'session:reset'; data: FullSnapshot }
  | { type: 'activity:event'; data: ActivityEvent }
  | { type: 'project_store:status'; data: ProjectStoreStatus }
  | { type: 'harness:status'; data: HarnessStatus }
  | { type: 'opencode:message'; data: { sessionId: string } }
  | { type: 'opencode:permissions'; data: OpenCodePermissionRequest[] }
  | { type: 'report:upserted'; data: ReportDoc }
  | { type: 'report:deleted'; data: { id: string } }

export type ReportSeverity = 'critical' | 'high' | 'medium' | 'low' | 'info'
export type ReportStatus = 'draft' | 'review' | 'confirmed' | 'fixed'

export interface ReportDoc {
  id: string
  filename: string
  title: string
  severity: ReportSeverity
  status: ReportStatus
  endpointId: string | null
  traceIds: string[]
  tags: string[]
  authorKind: NoteAuthorKind
  authorName: string
  content: string
  createdAt: string
  updatedAt: string
}

export interface OpenCodeSessionInfo {
  id: string
  title: string
  agent?: string
  modelId?: string
  providerId?: string
  createdAt?: string
  updatedAt?: string
  attached?: boolean
}

export interface OpenCodeAgentInfo {
  id: string
  name: string
  description?: string
  mode?: string
  hidden?: boolean
  color?: string
}

export interface OpenCodeMessageBlock {
  type: 'text' | 'reasoning' | 'tool' | 'image'
  text?: string
  id?: string
  name?: string
  status?: string
  input?: unknown
  output?: string
  error?: string
  url?: string
  mime?: string
}

export interface OpenCodeMessageItem {
  id: string
  role: 'user' | 'assistant' | 'system'
  createdAt?: string
  blocks: OpenCodeMessageBlock[]
}

export interface OpenCodePermissionRequest {
  id: string
  sessionId: string
  permission?: string
  title?: string
  pattern?: string
  metadata?: Record<string, unknown>
}

export interface HarnessStatus {
  opencodeConnected: boolean
  opencodeUrl: string | null
  attachedSessionId: string | null
  proxyActive: boolean
  proxyUrl: string | null
  pendingPermissionsCount: number
}

export type ActivityKind =
  | 'request_start'
  | 'request_done'
  | 'approval'
  | 'note'
  | 'note_link'
  | 'import'
  | 'hypothesis'
  | 'observation'
  | 'disk_sync'
  | 'report'

export interface ActivityEvent {
  id: string
  timestamp: string
  agentId: string
  kind: ActivityKind
  title: string
  detail?: string
  endpointId?: string | null
  traceId?: string | null
  noteId?: string | null
  status: 'running' | 'ok' | 'warn' | 'error'
}

export interface ProjectStoreStatus {
  active: boolean
  dir: string | null
  lastSyncedAt: string | null
  counts: {
    endpoints: number
    notes: number
    noteLinks: number
    findings: number
    traces: number
  }
}

export type TerminalPreset = 'powershell' | 'opencode' | 'agy' | 'cmd'

export interface WorkspaceConfig {
  currentRoot: string | null
  recentRoots: string[]
}

export interface WorkspaceEntry {
  name: string
  relPath: string
  isDir: boolean
  size: number
  ext: string
  mtime: string
}

export interface TerminalInfo {
  id: string
  title: string
  cwd: string
  preset: TerminalPreset
  alive: boolean
  createdAt: string
}
