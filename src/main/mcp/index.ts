import http from 'http'
import crypto from 'crypto'
import { app, BrowserWindow } from 'electron'
import type { Store } from '../store'
import { logError } from '../errlog'
import { profileMarkdown } from '../profile'
import PROCUREMENT_GUIDE from '../../../docs/AI-采购录入指南.md?raw'
import { checkArgs, session, type Level, type Tool } from './core'
import { makeCtx } from './ctx'
import profileTools from './tools/profile'
import projectsTools from './tools/projects'
import peopleTools from './tools/people'
import libraryTools from './tools/library'
import kbTools from './tools/kb'
import companiesTools from './tools/companies'
import flowsTools from './tools/flows'
import inquiriesTools from './tools/inquiries'
import costsTools from './tools/costs'
import remindersTools from './tools/reminders'

export { aiLog, undoAiAction, checkArgs } from './core'

// 让 WorkBuddy、Codex、Claude、Cursor、Cherry Studio 等支持 MCP 的 AI 助手直接使用个人工作台。
// 采用 MCP 的 Streamable HTTP 方式：只监听本机 127.0.0.1，必须带令牌（Bearer token），
// 拒绝带 Origin 头的请求（防止网页偷偷调用）。
// 访问权限：关闭 / 只读 / 可读写。可读写时，每次修改都会在软件里提示，并且可以撤销。

let server: http.Server | null = null
let status: { running: boolean; port: number; error: string | null; level: Level } = { running: false, port: 0, error: null, level: 'off' }

export function aiStatus() {
  return status
}

/** 工具列表只建一次：工具里用到的数据、设置都是调用时现读 store，不会过时 */
const toolCache = new WeakMap<Store, Tool[]>()
function tools(store: Store): Tool[] {
  let list = toolCache.get(store)
  if (!list) {
    const c = makeCtx(store)
    list = [...profileTools(store, c), ...projectsTools(store, c), ...peopleTools(store, c), ...libraryTools(store, c), ...kbTools(store, c), ...companiesTools(store, c), ...flowsTools(store, c), ...inquiriesTools(store, c), ...costsTools(store, c), ...remindersTools(store, c)]
    toolCache.set(store, list)
  }
  return list
}

// ---------- HTTP / JSON-RPC ----------
function json(res: http.ServerResponse, code: number, body: any) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify(body))
}

async function handleRpc(store: Store, msg: any) {
  const level: Level = store.settings.ai.level
  const list = tools(store).filter((t) => level === 'write' || !t.write)
  const ok = (result: any) => ({ jsonrpc: '2.0', id: msg.id, result })
  const err = (code: number, message: string) => ({ jsonrpc: '2.0', id: msg.id, error: { code, message } })
  switch (msg.method) {
    case 'initialize': {
      const ci = msg.params?.clientInfo
      if (ci?.name) session.clientName = [ci.title || ci.name, ci.version].filter(Boolean).join(' ')
      const prof = profileMarkdown(store)
      return ok({
        protocolVersion: msg.params?.protocolVersion || '2025-03-26',
        capabilities: { tools: { listChanged: false }, resources: { listChanged: false } },
        serverInfo: { name: 'project-desk', title: '个人工作台', version: app.getVersion() },
        instructions:
          '这是「个人工作台」——总承包项目负责人兼采购工程师的项目、采购询价、资料与日常管理软件。' +
          '【开始前先读用户档案】下面附了用户档案全文（也可随时用 get_user_profile 重新读取），请按其中的工作习惯、流程和偏好协助用户。' +
          (level === 'write'
            ? '对话中发现用户新的习惯、流程或偏好，且用户认可时，用 update_user_profile 记进档案。写入类工具会修改用户的文件和数据，用户能在软件里看到并撤销；动手前先说明打算做什么。'
            : '当前只读，不能修改任何内容（包括用户档案）。') +
          '查项目先用 list_projects 拿到 id，再用 list_files / read_file 看文件，get_project 看待办和联系人。' +
          '采购相关：录询价文件或回价之前，先调用 get_procurement_guide 读采购录入指南。供应商用 list_companies / get_company 查，没有就 add_company；询价用 list_inquiries / get_inquiry 查，没有就 add_inquiry（范围或轮次口径不同的报价分开建）；' +
          '录回价用 add_quote（附回价文件绝对路径，会复制进项目文件夹），询价文件用 add_inquiry_version，发包用 add_send。数据有疑点（报价方不明、大小写金额不一致等）先问用户，确认后再写入。\n\n' +
          (prof.length > 8000 ? prof.slice(0, 8000) + '\n\n（档案较长，以上为前 8000 字，完整内容用 get_user_profile 读取）' : prof)
      })
    }
    case 'ping':
      return ok({})
    case 'resources/list':
      return ok({
        resources: [
          { uri: 'profile://user', name: 'user-profile', title: '用户档案（开始工作前先读）', mimeType: 'text/markdown', description: '用户的工作习惯、工作流程和偏好' },
          { uri: 'guide://procurement', name: 'procurement-guide', title: '采购录入指南（录询价 / 回价前先读）', mimeType: 'text/markdown', description: '数据结构、标准流程、字段填法、常见疑点、供应商与入库资料' }
        ]
      })
    case 'resources/read':
      if (msg.params?.uri === 'profile://user') return ok({ contents: [{ uri: 'profile://user', mimeType: 'text/markdown', text: profileMarkdown(store) }] })
      if (msg.params?.uri === 'guide://procurement') return ok({ contents: [{ uri: 'guide://procurement', mimeType: 'text/markdown', text: PROCUREMENT_GUIDE }] })
      return err(-32002, 'Resource not found: ' + msg.params?.uri)
    case 'resources/templates/list':
      return ok({ resourceTemplates: [] })
    case 'tools/list':
      return ok({ tools: list.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema, annotations: { readOnlyHint: !t.write } })) })
    case 'tools/call': {
      const t = list.find((x) => x.name === msg.params?.name)
      if (!t) {
        const exists = tools(store).some((x) => x.name === msg.params?.name)
        return ok({ content: [{ type: 'text', text: exists ? '个人工作台当前是只读权限，不能执行写入操作。请让用户在「设置 → 智能体（AI）」里改为「可读写」。' : '没有这个工具：' + msg.params?.name }], isError: true })
      }
      try {
        const args = msg.params?.arguments || {}
        const bad = checkArgs(t.inputSchema, args)
        if (bad) return ok({ content: [{ type: 'text', text: `参数不对（${t.name}）：${bad}` }], isError: true })
        const r = await t.run(args)
        return ok({ content: [{ type: 'text', text: typeof r === 'string' ? r : JSON.stringify(r, null, 2) }] })
      } catch (e: any) {
        // 「找不到…」这类正常提示不记；代码里的意外错误记进错误日志，带上参数方便排查
        if (e instanceof TypeError || e instanceof RangeError || e instanceof SyntaxError) logError('AI 工具 ' + t.name, String(e?.stack || e) + '\n参数：' + JSON.stringify(msg.params?.arguments || {}).slice(0, 1500))
        return ok({ content: [{ type: 'text', text: '出错了：' + String(e?.message || e) }], isError: true })
      }
    }
    default:
      return err(-32601, 'Method not found: ' + msg.method)
  }
}

export function stopMcp() {
  server?.close()
  server = null
  status = { ...status, running: false }
}

export function restartMcp(store: Store, getWin: () => BrowserWindow | null) {
  session.win = getWin
  stopMcp()
  const ai = store.settings.ai
  status = { running: false, port: ai.port, error: null, level: ai.level }
  if (ai.level === 'off') return status
  if (!ai.token) {
    ai.token = crypto.randomBytes(24).toString('base64url')
    store.save('settings')
  }
  const srv = http.createServer((req, res) => {
    const host = String(req.headers.host || '')
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json(res, 403, { error: 'forbidden host' })
    // 浏览器里的网页调用会带 Origin，一律拒绝
    if (req.headers.origin) return json(res, 403, { error: 'browser requests are not allowed' })
    const url = (req.url || '').split('?')[0]
    if (url !== '/mcp') return json(res, 404, { error: 'not found, use /mcp' })
    const auth = String(req.headers.authorization || '')
    const given = Buffer.from(auth.replace(/^Bearer\s+/i, ''))
    const want = Buffer.from(store.settings.ai.token)
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return json(res, 401, { error: 'invalid token' })
    if (req.method === 'GET') return json(res, 405, { error: 'SSE stream not supported' })
    if (req.method === 'DELETE') return json(res, 200, {})
    if (req.method !== 'POST') return json(res, 405, { error: 'method not allowed' })
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (c) => {
      body += c
      if (body.length > 5 * 1024 * 1024) req.destroy()
    })
    req.on('end', async () => {
      let msg: any
      try {
        msg = JSON.parse(body)
      } catch {
        return json(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })
      }
      const batch = Array.isArray(msg) ? msg : [msg]
      const replies = []
      for (const m of batch) if (m && m.id !== undefined && m.method) replies.push(await handleRpc(store, m))
      if (!replies.length) {
        res.writeHead(202)
        return res.end()
      }
      json(res, 200, Array.isArray(msg) ? replies : replies[0])
    })
  })
  srv.on('error', (e: any) => {
    status = { ...status, running: false, error: e.code === 'EADDRINUSE' ? `端口 ${ai.port} 被占用，请换一个端口` : String(e.message) }
    session.win()?.webContents.send('ai:status', status)
  })
  srv.listen(ai.port, '127.0.0.1', () => {
    status = { ...status, running: true, error: null }
    session.win()?.webContents.send('ai:status', status)
  })
  server = srv
  return status
}
