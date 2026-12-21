import crypto from 'node:crypto'
import { spawn } from 'node:child_process'
import type { ApiNote, WsEvent } from '@apilens/shared'
import type { LensDatabase } from '../db/database.js'
import type { PtyManager } from '../terminal/ptyManager.js'
import type { ProjectSyncManager } from '../sync/projectSync.js'
import type { OpenCodeBridge } from '../harness/opencodeBridge.js'

export type AskTarget = 'btw' | 'agy' | 'opencode' | 'terminal'

function stripAnsi(input: string): string {
  return input
    // eslint-disable-next-line no-control-regex
    .replace(/\x1B\[[0-?]*[ -/]*[@-~]/g, '')
    // eslint-disable-next-line no-control-regex
    .replace(/\x1B\][^\x07]*(?:\x07|\x1B\\)/g, '')
    .trim()
}

function buildGroundedPrompt(db: LensDatabase, note: ApiNote, question: string): string {
  const lines: string[] = [
    'Bạn là trợ lý phân tích & phản biện API trong API-Lens.',
    'YÊU CẦU TRẢ LỜI:',
    '- Trả lời bằng tiếng Việt, thật NGẮN GỌN, súc tích (tối đa 3–5 gạch đầu dòng hoặc 1 đoạn ngắn).',
    '- Trả lời thẳng vào câu hỏi/phản biện bên dưới, chỉ rõ giả định nào chắc chắn và điều gì cần kiểm chứng thêm bằng trace thực tế.',
    '- Không in lại toàn bộ prompt, không viết chào hỏi dài dòng.',
    '',
  ]

  if (note.endpointId) {
    const ep = db.getEndpoint(note.endpointId)
    if (ep) {
      lines.push(`API đang xem: ${ep.method} ${ep.normalizedPath} (service: ${ep.serviceName})`)
      if (ep.summary) lines.push(`Mô tả: ${ep.summary}`)
      const matrixSummary = Object.values(ep.authMatrix)
        .map((c) => `${c.profile}:${c.status}(${c.sizeBytes}B)`)
        .join(', ')
      if (matrixSummary) lines.push(`Auth Matrix: ${matrixSummary}`)
      const latestTrace = db.listTraces(60, true).find((t) => t.endpointId === ep.id)
      if (latestTrace) {
        lines.push(`Trace gần nhất: ${latestTrace.id} | ${latestTrace.profileName} | HTTP ${latestTrace.statusCode} | ${latestTrace.durationMs}ms`)
        if (latestTrace.responseBody) {
          lines.push(`Body preview: ${latestTrace.responseBody.slice(0, 500)}`)
        }
      }
      lines.push('')
    }
  }

  lines.push(`Sticky Note: "${note.title || '(untitled)'}"`)
  if (note.content) lines.push(`Nội dung Note: ${note.content}`)
  const recentReplies = note.replies.filter((r) => r.status === 'done').slice(-4)
  if (recentReplies.length > 0) {
    lines.push('Trao đổi trước đó:')
    for (const r of recentReplies) {
      lines.push(`- ${r.role === 'question' ? 'Hỏi' : `AI(${r.authorName})`}: ${r.content.slice(0, 260)}`)
    }
  }
  lines.push('', `Câu hỏi / Phản biện cần trả lời: ${question}`)
  return lines.join('\n')
}

function runHeadlessCli(
  target: 'agy' | 'opencode',
  prompt: string,
  cwd: string,
  port: number
): Promise<string> {
  return new Promise((resolve, reject) => {
    const isWin = process.platform === 'win32'
    const exe = target === 'agy' ? (isWin ? 'agy.exe' : 'agy') : (isWin ? 'opencode.exe' : 'opencode')
    const args =
      target === 'agy'
        ? ['--print', '--output-format', 'text', '--print-timeout', '90s']
        : ['run', '--format', 'default', prompt]

    const proc = spawn(exe, args, {
      cwd,
      shell: false,
      windowsHide: true,
      env: {
        ...process.env,
        APILENS_URL: `http://127.0.0.1:${port}`,
        NO_COLOR: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })

    let out = ''
    let err = ''
    let settled = false

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true
        try { proc.kill() } catch {}
        reject(new Error(`Timeout sau 95s khi gọi ${target}`))
      }
    }, 95_000)

    proc.stdout.on('data', (d) => { out += d.toString('utf-8') })
    proc.stderr.on('data', (d) => { err += d.toString('utf-8') })
    proc.on('error', (e) => {
      clearTimeout(timer)
      if (!settled) {
        settled = true
        reject(e)
      }
    })
    proc.on('close', (code) => {
      clearTimeout(timer)
      if (settled) return
      settled = true
      const cleanOut = stripAnsi(out)
      const cleanErr = stripAnsi(err)
      if (code !== 0 && !cleanOut) {
        reject(new Error(cleanErr || `${target} exited with code ${code}`))
        return
      }
      resolve(cleanOut || cleanErr || '(AI không trả về nội dung)')
    })

    if (target === 'agy') {
      proc.stdin.write(prompt, 'utf-8')
      proc.stdin.end()
    } else {
      proc.stdin.end()
    }
  })
}

export function askAiOnNote(opts: {
  db: LensDatabase
  ptyManager: PtyManager
  projectSync: ProjectSyncManager
  opencodeBridge?: OpenCodeBridge
  broadcast: (ev: WsEvent) => void
  port: number
  noteId: string
  question: string
  target?: AskTarget
  sessionId?: string
}): ApiNote | null {
  const { db, ptyManager, projectSync, opencodeBridge, broadcast, port, noteId } = opts
  const question = (opts.question || '').trim()
  const target: AskTarget = opts.target ?? 'btw'
  const existing = db.getNote(noteId)
  if (!existing || !question) return null

  const emitActivity = (title: string, detail: string, status: 'running' | 'ok' | 'warn' | 'error') => {
    broadcast({
      type: 'activity:event',
      data: {
        id: `act_${crypto.randomBytes(4).toString('hex')}`,
        timestamp: new Date().toISOString(),
        agentId: target,
        kind: 'note',
        title,
        detail,
        endpointId: existing.endpointId,
        noteId,
        status,
      },
    })
  }

  // 1. Append human question immediately
  db.appendNoteReply(noteId, {
    authorKind: 'human',
    authorName: 'You',
    role: 'question',
    content: question,
    status: 'done',
  }, 'thinking')

  // 2. Append pending AI placeholder reply
  const placeholder = db.appendNoteReply(noteId, {
    authorKind: 'ai',
    authorName: target === 'terminal' ? 'terminal-ai' : target === 'btw' ? 'opencode/btw' : target,
    role: 'answer',
    content: target === 'terminal'
      ? 'Đã gửi câu hỏi sang Terminal — đang chờ AI gọi reply_to_note...'
      : target === 'btw'
      ? 'Đang hỏi nhánh /btw của OpenCode session (không làm bẩn chat chính)...'
      : `Đang hỏi & phản biện qua ${target.toUpperCase()}...`,
    status: 'pending',
  }, 'thinking')

  if (!placeholder) return null
  const pendingReplyId = placeholder.reply.id
  broadcast({ type: 'note:upserted', data: placeholder.note })
  emitActivity(`Hỏi ${target}: ${existing.title || noteId}`, question.slice(0, 90), 'running')
  projectSync.scheduleExport()

  // 3-btw. True /btw fork side-question inside attached OpenCode session
  if (target === 'btw') {
    const prompt = buildGroundedPrompt(db, existing, question)
    const activeSessionId = opts.sessionId || opencodeBridge?.getAttachedSessionId() || null
    const runPromise = (opencodeBridge && activeSessionId)
      ? opencodeBridge.askBtw(activeSessionId, prompt)
      : runHeadlessCli('opencode', prompt, db.getWorkspace().currentRoot || process.cwd(), port)

    void runPromise
      .then((answer) => {
        const trimmed = answer.length > 2200 ? answer.slice(0, 2200) + '\n…(rút gọn)' : answer
        const updated = db.updateNoteReply(
          noteId,
          pendingReplyId,
          { authorName: activeSessionId ? 'opencode/btw' : 'opencode', content: trimmed, status: 'done' },
          'answered'
        )
        if (updated) {
          broadcast({ type: 'note:upserted', data: updated })
          emitActivity('OpenCode /btw đã phản hồi note', trimmed.slice(0, 90), 'ok')
          projectSync.scheduleExport()
        }
      })
      .catch((err) => {
        const msg = err instanceof Error ? err.message : String(err)
        const updated = db.updateNoteReply(
          noteId,
          pendingReplyId,
          { content: `Lỗi gọi /btw: ${msg}`, status: 'error' },
          'error'
        )
        if (updated) {
          broadcast({ type: 'note:upserted', data: updated })
          emitActivity('Lỗi /btw', msg.slice(0, 90), 'error')
          projectSync.scheduleExport()
        }
      })
    return placeholder.note
  }

  // 3a. Live Terminal target
  if (target === 'terminal') {
    const aliveList = ptyManager.list().filter((t) => t.alive)
    const chosen =
      aliveList.find((t) => t.preset === 'agy') ||
      aliveList.find((t) => t.preset === 'opencode') ||
      aliveList[0]

    if (!chosen) {
      const updated = db.updateNoteReply(
        noteId,
        pendingReplyId,
        {
          content: 'Chưa có Terminal nào đang mở. Hãy mở + AGY / + OpenCode ở tab Workspace, hoặc chọn AGY / OpenCode trực tiếp.',
          status: 'error',
        },
        'error'
      )
      if (updated) broadcast({ type: 'note:upserted', data: updated })
      emitActivity('Không tìm thấy Terminal sống', 'Mở + AGY / + OpenCode ở Workspace', 'error')
      return updated
    }

    const singleLine = `Hãy trả lời ngắn gọn bằng tiếng Việt (3-5 ý) câu hỏi phản biện cho Sticky Note id="${noteId}" (tiêu đề: "${existing.title.replace(/"/g, "'")}"). Câu hỏi: "${question.replace(/\r?\n/g, ' ').replace(/"/g, "'")}". Sau đó gọi MCP tool reply_to_note(noteId="${noteId}", content="<câu trả lời ngắn>") để lưu phản hồi vào note!`
    ptyManager.write(chosen.id, singleLine + '\r')
    return placeholder.note
  }

  // 3b. Headless CLI target (agy / opencode)
  const prompt = buildGroundedPrompt(db, existing, question)
  const cwd = db.getWorkspace().currentRoot || process.cwd()

  void runHeadlessCli(target, prompt, cwd, port)
    .then((answer) => {
      const trimmed = answer.length > 2200 ? answer.slice(0, 2200) + '\n…(rút gọn)' : answer
      const updated = db.updateNoteReply(
        noteId,
        pendingReplyId,
        {
          authorName: target,
          content: trimmed,
          status: 'done',
        },
        'answered'
      )
      if (updated) {
        broadcast({ type: 'note:upserted', data: updated })
        emitActivity(`${target.toUpperCase()} đã phản hồi note`, trimmed.slice(0, 90), 'ok')
        projectSync.scheduleExport()
      }
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err)
      const updated = db.updateNoteReply(
        noteId,
        pendingReplyId,
        {
          content: `Lỗi gọi ${target.toUpperCase()}: ${msg}`,
          status: 'error',
        },
        'error'
      )
      if (updated) {
        broadcast({ type: 'note:upserted', data: updated })
        emitActivity(`Lỗi ${target.toUpperCase()} khi phản biện note`, msg.slice(0, 90), 'error')
        projectSync.scheduleExport()
      }
    })

  return placeholder.note
}
