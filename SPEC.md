# SPEC — API-Lens: AI-Native Visual API Map, Observability & Human-in-the-Loop Control Plane

> **Trạng thái:** Approved v2.0 — Triển khai đầy đủ (Monorepo trong `<PATH_TO_REPO>\`)  
> **Stack:** Node.js 22 (built-in `node:sqlite`) · TypeScript · npm workspaces · Fastify · WebSocket · `@modelcontextprotocol/sdk` · `xlsx` · React 19 · Vite · `@xyflow/react` · `@dagrejs/dagre` · Tailwind CSS v4

---

## 1. Tổng quan & Mục tiêu sản phẩm

### 1.1. Bài toán cốt lõi: "AI chạy `curl` mù"
Khi làm việc với AI agent (**OpenCode**, **DeepSeek**, **Claude Code**, **Antigravity**, **Cursor**...) để kiểm tra API, đối chiếu phân quyền và rà soát bảo mật có giám sát:
1. Người vận hành **không thấy AI đang làm gì** (lệnh `curl` trôi trong terminal, khó nhìn luồng nhân quả *từ đâu đến đâu*).
2. AI **không có bản đồ trí nhớ riêng** (dễ mất ngữ cảnh, quên API đã test, gọi lặp, lẫn role).
3. Thiếu **công cụ tương tác trực tiếp** ngay trên bản đồ API (nhấn vào node là mở **Repeater**, xem **JSON / JS response**, trích xuất route thụ động từ JS bundle, **import nhanh từ file Excel `.xlsx`/`.csv`**).

### 1.2. Ranh giới thiết kế an toàn
Kế thừa tư tưởng **kiến trúc quan sát & bản đồ hóa phi tấn công** của các hệ thống Dual-Graph như ARTEX:
- **Trong phạm vi (In-Scope):**
  - Quan sát & trực quan hóa thời gian thực mọi request từ AI agent (OpenCode/DeepSeek/MCP/CLI).
  - Bản đồ kép Dual-Graph (Shared `AssetGraph` + Per-Session `TraceGraph` + Anchor Links).
  - Hỗ trợ cả **black-box discovery** (khám phá dần API từ traffic & phân tích thụ động JS response rồi **tự sắp xếp khoa học vào bản đồ**) lẫn **white-box import** (Excel `.xlsx`/`.csv`, OpenAPI/Swagger, Postman, HAR, text).
  - **Interactive API Workbench:** HTTP Repeater thủ công, trình xem JSON/JS/HTML có highlight, giải mã JWT, so sánh response đa role (`Access Matrix`), export báo cáo Markdown/`.http`.
  - **Human-in-the-Loop Governance:** Scope allowlist/denylist, Auth Profile Vault (không lộ mật khẩu/JWT vào prompt AI), `Read-Only Safe` / `Approve Every Call` / `Scoped Auto`, Approval Queue, Kill Switch.
- **Ngoài phạm vi (Out-of-Scope):** Không tích hợp fuzzer/payload tấn công tự động, không có runner khai thác lỗ hổng, không wrap shell thực thi công cụ tấn công.

---

## 2. Kiến trúc tổng thể (4 tầng)

```mermaid
flowchart LR
  subgraph AI["1. Multi-Harness AI Layer"]
    A1["OpenCode / DeepSeek / Terminal (apilens CLI)"]
    A2["MCP Client (stdio / POST /mcp)"]
  end

  subgraph GOV["2. Control & Governance Engine (@apilens/server)"]
    API["Fastify REST + WS (:4310)"]
    GRD["Scope Guard & Rate Limiter"]
    APR["Approval Queue & Kill Switch"]
    VLT["Auth Profile Vault"]
    IMP["Excel / OpenAPI / HAR / Postman Importer"]
    NRM["Path Normalizer & Passive JS Extractor"]
    SND["HTTP Dispatcher (Node fetch)"]
  end

  subgraph DB["3. Dual-Graph Store (node:sqlite)"]
    GA["Graph A: Shared AssetGraph"]
    GB["Graph B: Session TraceGraph"]
    AG["Agent Beacons & Auth Profiles"]
  end

  subgraph UI["4. Mission Control UI (@apilens/web)"]
    C1["API Canvas (@xyflow/react + dagre)"]
    C2["Endpoint Workbench (Repeater + JS Viewer)"]
    C3["Live Flow DAG & Diff Inspector"]
    C4["Access Matrix & Export Workbench"]
  end

  A1 --> API
  A2 --> API
  API --> GRD
  GRD --> APR
  APR --> VLT
  VLT --> SND
  SND --> NRM
  IMP --> GA
  NRM --> GA
  NRM --> GB
  NRM --> AG
  GA --> C1
  GB --> C3
  AG --> C1
  C1 --> C2
  C3 --> C4
  C1 -. "Approve / Pause / Pin Focus" .-> APR
```

---

## 3. Cơ chế Dual-Graph & Tự sắp xếp khoa học

### 3.1. Graph A — Shared API Asset Map (`AssetGraph`)
Phân cấp tự động khi import hoặc khám phá từ black-box traffic / JS bundle:
`host → service → resourceGroup → normalizedPath`
- **`services`**: nhóm microservice (ví dụ: `portal-admin`, `portal-access-management`, `portal-category`, `portal-files`).
- **`endpoints`**: định danh duy nhất `(service, method, normalizedPath)` — tự gộp UUID (`{uuid}`), số ID (`{id}`), hex hash (`{hash}`), mã phiếu (`{code}`). Lưu `pinState` (`normal` | `focus` | `out_of_scope`), `authMatrix` (`profile → { status, bodyHash, lastTraceId, sizeBytes }`), `source` (`excel` | `openapi` | `postman` | `har` | `js_passive` | `traffic` | `manual`), `isNew` (nhãn `NEW` khi AI vừa phát hiện).
- **`endpoint_edges`**: cạnh phụ thuộc `consumes_id_from` & `derived_from`.

### 3.2. Graph B — Per-Session Trace & Reasoning Graph (`TraceGraph`)
- **`agents`**: beacon đại diện từng AI agent (`opencode`, `deepseek`, `claude`, `manual-repeater`...) với màu neon riêng, trạng thái (`idle` | `active` | `waiting_approval`), `currentEndpointId`, `lastIntent`, `requestCount`.
- **`hypotheses`**: giả thuyết kiểm chứng do AI hoặc người ghi nhận (`open` | `confirmed` | `rejected` | `needs_review`).
- **`traces`**: cặp HTTP Request/Response đầy đủ (headers, body tối đa 2MB, contentType, timing ms, sizeBytes, `agentId`, `profileName`, `intent`, `parentTraceId`, `hypothesisId`, `extractedRoutes[]` nếu là phản hồi JS/HTML).
- **`observations`**: ghi nhận có bằng chứng **bắt buộc gắn `traceIds[]`**.

---

## 4. AI-Native Multi-Harness (MCP + CLI + Importer)

### 4.1. Terminal CLI (`apilens`) — Tối ưu cho OpenCode, DeepSeek & Terminal Agents
- `apilens status` — trạng thái server, chế độ governance, budget.
- `apilens map summary` — bản đồ tóm tắt siêu gọn token cho AI.
- `apilens map list [--service <name>]` — danh sách endpoint.
- `apilens map endpoint <id>` — chi tiết endpoint & ma trận role.
- `apilens import <filePath> [--format auto|excel|openapi|postman|har|routes] [--service <name>]` — đọc file Excel `.xlsx`/`.csv` (nhận diện thông minh cột tiếng Việt/Anh & URL nằm trong ô nhiều dòng), OpenAPI, Postman, HAR, text rồi đẩy thẳng lên Canvas.
- `apilens req <METHOD> <URL> [--profile <name>] [--agent <name>] [--intent "..."] [--parent <traceId>] [--hypothesis <id>] [-H "K: V"] [-d '<bodyJson>']` — gửi request qua Governance Engine và vẽ live beam trên Canvas.
- `apilens diff <traceA> <traceB>` — so sánh JSON cấu trúc giữa 2 response.
- `apilens hypothesis "<statement>" [--endpoint <id>]` — ghi giả thuyết.
- `apilens observe --endpoint <id> --title "..." --severity <info|low|medium|high> --traces <id1,id2> --summary "..."` — ghi nhận bằng chứng.
- `apilens export --format md|http [--out <file>]` — xuất báo cáo Markdown/`.http`.

### 4.2. MCP Server (`stdio` + HTTP `POST /mcp`)
- **Resources:** `apilens://map/summary`, `apilens://map/endpoints`, `apilens://session/current`, `apilens://profiles`.
- **Tools:** `send_request`, `compare_responses`, `import_file`, `bulk_upsert_endpoints`, `map_link_dependency`, `log_hypothesis`, `record_observation`, `get_endpoint_detail`, `get_trace_detail`.

---

## 5. Giao diện Mission Control (Real-time Visual Console)

1. **Control Bar cố định:** Badge WS live, chip **Active AI Agents** đang nhấp nháy theo màu, chọn chế độ (`Read-Only Safe`, `Approve Every Call`, `Scoped Auto`), nút **Pause / Kill Switch**, badge **Approvals**, nút **Import** (kéo-thả `.xlsx`/`.csv`/OpenAPI/Postman/HAR), **Profiles & Scope**, công tắc **Safe Redact**.
2. **API Canvas (`@xyflow/react` + `@dagrejs/dagre`):**
   - **Agent Beacon Nodes** phát sáng radar khi đang chạy.
   - **Service Group Containers** tự động gom cụm khoa học (`host → service → resourceGroup`).
   - **Endpoint Cards** có badge Method, path chuẩn hóa, pill ma trận role (`A:200`, `U:403`), badge `NEW`, icon `FOCUS` / `OOS`.
   - **Animated Glowing Beam Edges** nối từ `Agent Beacon → Endpoint Card` theo thời gian thực khi `trace:started` và mờ dần khi `trace:completed`.
   - **Endpoint Workbench Drawer** khi click vào node:
     - *Overview*: metadata, Role × Status table, **Pin Focus / Out-of-Scope**, notes.
     - *Repeater*: gửi lại request tùy chỉnh ngay trên UI (Method, URL, Profile, Headers, Body, Intent).
     - *JS / Response Inspector*: Pretty JSON, trình xem code **JS/HTML** có tìm kiếm, JWT decode, nút 1-click **"Add X Discovered Routes to Map"** khi response là JS.
     - *Traces*: lịch sử & nút so sánh nhanh 2 trace.
3. **Live Flow DAG & Diff Inspector:** Luồng nhân quả (`followed_by` & `derived_value_from`), lọc theo `agent_id` swimlane, side-by-side Diff, copy `curl`/`.http`.
4. **Access Matrix:** Bảng `Endpoint × Profile` tự highlight bất thường (VD: `user` và `admin` cùng `200` với `bodyHash` trùng khớp).
5. **Observations & Export Workbench:** Danh sách giả thuyết, observation gắn bằng chứng, xuất Markdown & `.http` bundle đã che giấu secret/PII.

---

## 6. Cấu trúc Monorepo

```text
<PATH_TO_REPO>\
├── SPEC.md
├── AGENT_GUIDE.md
├── package.json
├── tsconfig.base.json
├── data/                       # SQLite DB (gitignored)
└── packages/
    ├── shared/                 # @apilens/shared: types, normalizer, passiveExtractor, diff, redactor
    ├── server/                 # @apilens/server: Fastify + WS + node:sqlite + Governance + Importers + MCP
    ├── cli/                    # @apilens/cli: terminal agent CLI (`apilens`)
    └── web/                    # @apilens/web: React 19 Mission Control UI
```

---

## 7. Tiêu chí nghiệm thu (E2E)
- Import file `.xlsx` thật có cột tiếng Việt → node API tự xuất hiện và gom cụm đúng service trên Canvas & `apilens map summary`.
- Gửi `GET` từ 2 agent (`opencode` role `user`, `deepseek` role `admin`) → trace đầy đủ, Access Matrix cập nhật, `diff` chạy chính xác.
- Gửi `GET` tới file `.js` → trích xuất thụ động các route `/api/...`, 1-click nạp lên Canvas với nhãn `NEW`.
- Gửi `POST` ở chế độ `read_only` → chặn vào `ApprovalQueue`, duyệt qua API/UI xong mới gửi thật.
- Xuất Markdown & `.http` có áp dụng `Safe Redact`.
- `mcp-stdio.js` phản hồi chuẩn `initialize`, `tools/list`, `resources/list`.
