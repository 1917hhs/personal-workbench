import path from 'path'
import type { BrowserWindow } from 'electron'
import type { Store } from '../store'
import { writeJsonAtomic, readJson } from '../store'
import { newId } from '../../shared/util'

// MCP 的公共部分：工具的类型、写操作记录与撤销、参数检查
export type Level = 'off' | 'read' | 'write'

export interface Tool {
  name: string
  description: string
  write?: boolean
  inputSchema: any
  run: (args: any) => Promise<any> | any
}

export interface Action {
  id: string
  time: string
  tool: string
  summary: string
  canUndo: boolean
  undone?: boolean
}

const actions: Action[] = []
const undoers = new Map<string, () => Promise<void> | void>()
/** 当前窗口、最近一次连接的 AI 客户端名称（initialize 时带来，用于在档案历史里标明是谁改的） */
export const session: { win: () => BrowserWindow | null; clientName: string } = { win: () => null, clientName: '' }

export function aiLog() {
  return actions.slice().reverse()
}

function logPath(store: Store) {
  return path.join(store.dataDir, 'ai-log.json')
}

/**
 * 调用工具前按 inputSchema 检查参数：缺了必填的、类型明显不对（该是文本却传了对象等）就直接说清楚，
 * 免得工具内部报「Cannot read properties of undefined」这种看不懂的错。只查第一层，数组只查是不是数组。
 */
export function checkArgs(schema: any, args: any): string | null {
  if (!args || typeof args !== 'object' || Array.isArray(args)) return '参数应该是一个对象'
  const props = schema?.properties || {}
  for (const k of schema?.required || []) {
    const v = args[k]
    if (v === undefined || v === null || (props[k]?.type === 'string' && !props[k]?.allowEmpty && String(v).trim() === '')) return `缺少必填参数 ${k}`
  }
  const typeOf = (v: any) => (Array.isArray(v) ? 'array' : v === null ? 'null' : typeof v)
  const label: Record<string, string> = { string: '文本', number: '数字', boolean: 'true / false', array: '数组', object: '对象' }
  for (const [k, v] of Object.entries(args)) {
    const want = props[k]?.type
    if (!want || v === undefined || v === null) continue
    const got = typeOf(v)
    if (want === got) continue
    // "12" 当数字、数字当文本都可以，顺手转成要的类型
    if (want === 'number' && got === 'string' && v !== '' && isFinite(Number(v))) {
      args[k] = Number(v)
      continue
    }
    if (want === 'string' && (got === 'number' || got === 'boolean')) {
      args[k] = String(v)
      continue
    }
    return `参数 ${k} 应该是${label[want] || want}，收到的是${label[got] || got}`
  }
  return null
}

/** 记一条写操作：通知界面刷新、弹提示，并保存撤销方法（撤销只在本次运行期间有效） */
export function record(store: Store, tool: string, summary: string, undo?: () => Promise<void> | void) {
  const a: Action = { id: newId(), time: new Date().toISOString(), tool, summary, canUndo: !!undo }
  actions.push(a)
  // 只留最近 200 条；挤出去的那条的撤销方法一起丢掉（否则一直占着内存，界面上也已经撤销不了）
  if (actions.length > 200) undoers.delete(actions.shift()!.id)
  if (undo) undoers.set(a.id, undo)
  const log = readJson<any[]>(logPath(store), [])
  log.push({ time: a.time, tool, summary })
  writeJsonAtomic(logPath(store), log.slice(-1000))
  session.win()?.webContents.send('ai:action', a)
  session.win()?.webContents.send('data:changed')
  return a
}

export async function undoAiAction(store: Store, id: string) {
  const a = actions.find((x) => x.id === id)
  const fn = undoers.get(id)
  if (!a || !fn || a.undone) throw new Error('这一步不能撤销（可能已经撤销过，或软件重启过）')
  await fn()
  a.undone = true
  undoers.delete(id)
  session.win()?.webContents.send('data:changed')
}
