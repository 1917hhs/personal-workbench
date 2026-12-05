import { aiLog, aiStatus, restartMcp, undoAiAction } from '../mcp'
import { deleteSection, getProfile, moveSection, profileMarkdown, revertChange, saveSection } from '../profile'
import type { IpcCtx } from './ctx'

// AI 用户档案、MCP 状态与撤销
export function registerAi({ store, getWin, h, all }: IpcCtx) {
  // AI 用户档案（用户本人改的不受锁定限制）
  h('profile:get', () => getProfile(store))
  h('profile:markdown', () => profileMarkdown(store))
  h('profile:save', (s: any) => saveSection(store, s, '我').profile)
  h('profile:delete', (id: string) => deleteSection(store, id, '我').profile)
  h('profile:move', (id: string, d: number) => moveSection(store, id, d))
  h('profile:revert', (changeId: string) => revertChange(store, changeId))

  // ---------- AI 接入（MCP） ----------
  h('ai:status', () => aiStatus())
  h('ai:restart', () => restartMcp(store, getWin))
  h('ai:log', () => aiLog())
  h('ai:undo', async (id: string) => {
    await undoAiAction(store, id)
    return { log: aiLog(), data: all() }
  })
}
