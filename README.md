# API-Lens (Artex-fake-lord)

Local workbench trực quan cho việc map, kiểm thử và theo dõi API khi làm việc chung với AI agent (OpenCode, Antigravity, CLI). Chạy hoàn toàn trên máy cá nhân với Node.js 22 và SQLite tích hợp sẵn.

## Tại sao build cái này

Khi để AI agent đi test API bằng `curl`, có ba vấn đề rất nhanh lộ ra:

1. Không kiểm soát được AI đang làm gì. Lệnh `curl` trôi nhanh trong terminal, khó nhìn được luồng request đi từ đâu tới đâu, endpoint nào đã gọi, endpoint nào trả về bất thường giữa các role.
2. Context bị loãng và tốn token. Mỗi lần cần xem lại tiến độ, AI hay đọc lại cả file Excel, OpenAPI hay báo cáo Markdown dài. Phiên càng dài càng dễ quên API đã test, gọi lặp, hoặc phải nhắc mới chịu ghi lại note.
3. Thiếu một chỗ dùng chung cho cả người và AI. Người cần bản đồ API, HTTP History, Repeater, Access Matrix, bảng note để nối manh mối và trình viết report dán ảnh `Ctrl+V`. AI cần dữ liệu có cấu trúc để truy vấn gọn và tự động cập nhật trong lúc làm việc.

API-Lens giải quyết thẳng ba vấn đề đó: mọi request đi qua hệ thống đều hiện lên HTTP History, sơ đồ Flow dọc, API Canvas và Access Matrix. Dữ liệu nằm dưới SQLite và đồng bộ ra thư mục `.apilens/` giống kiểu vault của Obsidian.

## Tại sao cách này tốt và khác gì so với ARTEX

API-Lens học ý tưởng Dual-Graph (một đồ thị tài sản API dùng chung, một đồ thị trace theo phiên) từ ARTEX, nhưng làm gọn lại theo hướng local-first để dùng hàng ngày với các AI coding agent sẵn có.

| Tiêu chí | ARTEX | API-Lens |
| --- | --- | --- |
| Cài đặt và hạ tầng | Phụ thuộc nhiều thành phần/backend hơn | Chỉ cần Node.js 22, dùng `node:sqlite` sẵn có, không cần Docker hay DB ngoài |
| Kết nối AI | Tự quản lý vòng lặp / cắm API model riêng | Cắm thẳng vào OpenCode local harness, Antigravity (MCP) hoặc bất kỳ CLI agent nào |
| Kiểm soát luồng request | Theo pipeline riêng của framework | Governance Proxy `:8888`, 24 MCP tool, duyệt tay hoặc Auto Approve, Kill Switch |
| Token và bộ nhớ dài hạn | Ghi nhớ theo graph của hệ thống | `query_project_db` lọc gọn trên SQLite; Access Matrix và gắn nhãn lỗ hổng tự cập nhật 0-token |
| Lưu trữ và cộng tác | Tập trung vào phía agent | Vault `.apilens/` trong từng project, Brainstorm Board, Report Markdown dán ảnh `Ctrl+V` |

Mấy điểm lợi nhất khi dùng thực tế:

- AI không cần tự ghi tay lại Access Matrix hay đọc lại toàn bộ danh sách API sau mỗi lượt. Request chạy xong là SQLite tự cập nhật ô matrix và tự phát hiện chênh lệch giữa role thường/anon với role admin.
- Nút phân loại tự động quét chéo findings, reports, notes và bất thường matrix với 0 token AI.
- Có sẵn custom primary agent `api-lens` cho OpenCode để giữ quy trình ngay trong system prompt thay vì phải nhắc lặp lại trong chat.
- Traffic hạ tầng nội bộ của LLM (ví dụ `opencode.ai`, `openai.com`, `anthropic.com`) được cho đi thẳng qua proxy, không làm rác bản đồ API hay lịch sử HTTP.
- Token xác thực nằm trong Auth Vault cục bộ, không ghi lộ ra file `.apilens/` hay báo cáo Markdown.

## Setup nhanh trên Windows (có shortcut ngoài Desktop)

Yêu cầu:

- Node.js 22 trở lên
- Git
- OpenCode (tùy chọn, chỉ cần nếu dùng tab AI Harness / custom agent `api-lens`)

Chạy 5 lệnh này trong PowerShell:

```powershell
git clone https://github.com/taind345/Artex-fake-lord.git api-lens
cd api-lens
npm install
npm run build
npm run shortcut
```

Hoặc sau khi `npm run build`, nhấp đúp file `setup-shortcut.cmd` trong thư mục repo cũng được.

Xong là ngoài Desktop có icon **API-Lens**. Mỗi lần dùng chỉ cần nhấp đúp icon đó:

- Server tự khởi động ở `http://127.0.0.1:4310` (Governance Proxy ở `:8888`)
- Trình duyệt tự mở vào giao diện console
- Nếu vừa pull code mới và build lại, launcher tự nhận diện server cũ và khởi động lại bản mới

### Kết nối OpenCode (tùy chọn)

Mở hoặc tạo file `%USERPROFILE%\.config\opencode\opencode.jsonc`, thay `<PATH_TO_REPO>` bằng đường dẫn thật tới thư mục repo (dùng `\\` trong JSON):

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "agents": {
    "api-lens": {
      "description": "API-Lens First agent - luôn truy vấn query_project_db, gửi request qua send_request và đồng bộ kết quả vào API-Lens.",
      "mode": "primary",
      "color": "#facc15",
      "system": "Bạn là agent API-Lens First. Luôn gọi query_project_db trước để lọc gọn trên SQLite (tránh dump toàn bộ danh sách/file). Gửi request qua send_request kèm đúng profile và intent ngắn gọn để HTTP History, Flow và Access Matrix tự cập nhật. Khi nghi ngờ hoặc xác nhận vấn đề, cập nhật ngay qua classify_endpoints, take_note và upsert_report (kèm traceIds thật). Không bao giờ ghi raw token/secret vào note, report hay .apilens/."
    }
  },
  "mcp": {
    "servers": {
      "api-lens": {
        "type": "local",
        "command": [
          "node",
          "<PATH_TO_REPO>\\packages\\server\\dist\\mcp-stdio.js"
        ],
        "environment": {
          "APILENS_URL": "http://127.0.0.1:4310"
        }
      }
    }
  }
}
```

Sau đó chạy `opencode reload` trong terminal. Trong tab AI Harness chọn agent `api-lens` là dùng được ngay.

Nếu dùng Antigravity (AGY) hoặc CLI agent khác, xem chi tiết trong [AGENT_GUIDE.md](AGENT_GUIDE.md).

## Nếu bí bước setup, copy prompt này cho AI setup hộ

Dán nguyên đoạn dưới đây vào OpenCode, Claude Code, Antigravity hoặc Cursor đang mở trên máy bạn:

```text
Giúp tôi setup repo API-Lens (https://github.com/taind345/Artex-fake-lord) trên máy Windows này:
1. Kiểm tra Node.js >= 22 và Git. Nếu thiếu thì báo lại cho tôi biết.
2. Nếu chưa clone thì clone về thư mục hiện tại (hoặc thư mục tôi chỉ định): git clone https://github.com/taind345/Artex-fake-lord.git api-lens
3. Đi vào thư mục repo, chạy:
   npm install
   npm run build
   npm run shortcut
   để tạo icon shortcut API-Lens ngoài Desktop.
4. Nếu máy có cài OpenCode, hãy cập nhật file %USERPROFILE%\.config\opencode\opencode.jsonc (giữ nguyên toàn bộ cấu hình cũ, KHÔNG ghi đè mất MCP server hay provider đang có):
   - Thêm MCP server local "api-lens" trỏ tới <duong_dan_repo_thuc_te>\packages\server\dist\mcp-stdio.js với env APILENS_URL=http://127.0.0.1:4310
   - Thêm primary agent "api-lens" (mode: "primary", color: "#facc15") với system prompt bắt buộc dùng query_project_db, send_request, classify_endpoints, take_note, upsert_report và không ghi lộ raw token/secret.
   - Chạy `opencode reload` và xác nhận agent "api-lens" xuất hiện trong `opencode debug agents`.
5. Khởi chạy server bằng launch-apilens.cmd (hoặc node packages\server\dist\index.js) và kiểm tra http://127.0.0.1:4310/api/health trả về ok: true.
6. Báo lại cho tôi đường dẫn shortcut ngoài Desktop, trạng thái server và trạng thái kết nối OpenCode (nếu có). Không đọc hoặc in ra nội dung file service.json hay bất kỳ token/mật khẩu nào.
```

## Cấu trúc thư mục

```text
.
├── launch-apilens.cmd      # Chạy server và mở trình duyệt
├── launch-apilens.ps1      # Kiểm tra health, tự restart nếu có build mới
├── setup-shortcut.cmd      # Nhấp đúp để tạo shortcut ngoài Desktop
├── setup-shortcut.ps1      # Script tạo API-Lens.lnk
├── AGENT_GUIDE.md          # Hướng dẫn kết nối MCP / CLI
├── SPEC.md                 # Thiết kế hệ thống
└── packages/
    ├── shared/             # Types, normalizer, diff, redactor
    ├── server/             # Fastify, SQLite, proxy :8888, MCP stdio, OpenCode bridge
    ├── cli/                # Terminal CLI cho agent
    └── web/                # Giao diện React 19 + Vite + React Flow + CodeMirror 6
```

## Phạm vi sử dụng

Công cụ được thiết kế cho mục đích quan sát, map API, kiểm tra phân quyền và ghi chép báo cáo trong môi trường bạn có quyền kiểm thử. Dữ liệu cục bộ (`data/`, `*.sqlite`, `.apilens/`) đã được gitignore để tránh đẩy nhầm lên repository.
