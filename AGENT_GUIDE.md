# AGENT_GUIDE — Kết nối OpenCode, Antigravity (AGY) & Terminal Agents vào API-Lens

Khởi chạy API-Lens trước bằng shortcut **API-Lens** ngoài Desktop hoặc:
```powershell
cd <PATH_TO_REPO>
npm run build
npm start
# Mở Web Console: http://127.0.0.1:4310
```

## 1. Kết nối Antigravity (AGY) qua MCP
Mở (hoặc tạo) file cấu hình global:
`%USERPROFILE%\.gemini\config\mcp_config.json`

Thêm server `api-lens` vào `mcpServers`:
```json
{
  "mcpServers": {
    "api-lens": {
      "command": "node",
      "args": ["D:\\path\\to\\api-lens\\packages\\server\\dist\\mcp-stdio.js"],
      "env": {
        "APILENS_URL": "http://127.0.0.1:4310"
      }
    }
  }
}
```
Khởi động lại phiên AGY (hoặc reload MCP Servers). Các tool sẽ tự xuất hiện:
- `send_request`, `compare_responses`, `import_file`, `bulk_upsert_endpoints`, `map_link_dependency`
- `log_hypothesis`, `record_observation`, `get_endpoint_detail`, `get_trace_detail`
- **Collaborative Notes:** `list_notes`, `take_note`, `connect_notes`, `delete_note`, `unlink_notes`
- **Resources:** `apilens://map/summary`, `apilens://map/endpoints`, `apilens://notes`, `apilens://profiles`, `apilens://session/current`

## 2. Kết nối OpenCode qua MCP (`opencode.json`)
Trong thư mục dự án (hoặc `~/.config/opencode/opencode.json`):
```json
{
  "$schema": "https://opencode.ai/config.json",
  "mcp": {
    "api-lens": {
      "type": "local",
      "command": [
        "node",
        "D:\\path\\to\\api-lens\\packages\\server\\dist\\mcp-stdio.js"
      ],
      "environment": {
        "APILENS_URL": "http://127.0.0.1:4310"
      },
      "enabled": true
    }
  }
}
```

## 3. Dành cho Terminal Agents (OpenCode CLI, DeepSeek, PowerShell/Bash)
```powershell
# Xem bản đồ tóm tắt & notes mới nhất (tiết kiệm token)
node packages/cli/dist/index.js map summary

# Import API từ Excel / OpenAPI / Postman / HAR
node packages/cli/dist/index.js import "D:\path\to\scope.xlsx" --format excel

# Gửi request có giám sát (hiện beam trực tiếp trên API Canvas)
node packages/cli/dist/index.js req GET "http://127.0.0.1:9999/api/v1/users" --agent opencode --profile user --intent "Kiểm tra quyền đọc danh sách user"

# Take note & Connecting the Dots trên Brainstorm Board
node packages/cli/dist/index.js note list
node packages/cli/dist/index.js note add --title "Phát hiện ID" --content "Endpoint trả userId=42" --endpoint "<endpointId>" --color mint --tags "auth,id" --agent opencode
node packages/cli/dist/index.js note link <sourceNoteId> <targetNoteId> --label "supplies userId" --agent opencode
node packages/cli/dist/index.js note delete <noteId>

# So sánh 2 trace & ghi observation gắn bằng chứng thật
node packages/cli/dist/index.js diff <traceA> <traceB>
node packages/cli/dist/index.js hypothesis "Cần kiểm tra ownerId" --endpoint "<endpointId>" --agent opencode
node packages/cli/dist/index.js observe --endpoint "<endpointId>" --title "Chênh lệch status" --severity medium --traces "<id1>,<id2>" --summary "User trả 200 giống admin"

# Xuất báo cáo Markdown (gồm Access Matrix, Observations & Brainstorm Notes)
node packages/cli/dist/index.js export --format md --out report.md
```

## 4. Prompt mẫu cho OpenCode / AGY
> "Đọc `apilens://map/summary` và `apilens://notes` trước để nắm ngữ cảnh. Mọi request gọi API phải đi qua tool `send_request` (hoặc CLI `apilens req`) với `--agent` và `--intent` rõ ràng. Sau mỗi phát hiện quan trọng, hãy gọi `take_note` gắn vào endpoint tương ứng và gọi `connect_notes` để nối các manh mối trên Brainstorm Board!"
