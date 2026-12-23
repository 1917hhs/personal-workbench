import { app, BrowserWindow, dialog, ipcMain, nativeTheme } from 'electron'
import fs from 'fs'
import path from 'path'
import type { Store } from '../store'
import { safeJoin } from '../files'
import { listStars, projectRoot, scanProject, setOnDataChanged } from '../shared'
import { restartMcp } from '../mcp'
import type { IpcCtx } from './ctx'
import { registerProjects } from './projects'
import { registerProcurement } from './procurement'
import { registerRecords } from './records'
import { registerFiles } from './files'
import { registerLibrary } from './library'
import { registerSystem } from './system'
import { registerAi } from './ai'
import { remindNow, remindersNow, remindersText } from '../reminders'

// 主进程和界面之间的所有 IPC 处理。按业务分在同目录的各个文件里，这里只做公共部分和注册
export function registerIpc(store: Store, getWin: () => BrowserWindow | null) {
  const h = (ch: string, fn: (...a: any[]) => any) => ipcMain.handle(ch, (_e, ...a) => fn(...a))
  setOnDataChanged(() => getWin()?.webContents.send('data:changed'))
  // 选文件 / 保存 / 提示框关掉后，同样把焦点还给窗口，免得输入框打不了字
  for (const k of ['showOpenDialog', 'showSaveDialog', 'showMessageBox'] as const) {
    const orig = (dialog as any)[k].bind(dialog)
    ;(dialog as any)[k] = async (...a: any[]) => {
      try {
        return await orig(...a)
      } finally {
        const w = a[0] instanceof BrowserWindow ? a[0] : getWin()
        if (w && !w.isDestroyed()) {
          w.focus()
          w.webContents.focus()
        }
      }
    }
  }
  const all = () => ({
    settings: store.settings,
    projects: store.projects,
    todos: store.todos,
    stickies: store.stickies,
    contacts: store.contacts,
    library: store.library,
    focus: store.focus,
    libraryDir: store.libraryDir,
    dataDir: store.dataDir,
    root: store.root,
    companyDir: store.companyDir,
    backupDir: store.backupDir,
    migratedFrom: store.migratedFrom,
    loadProblems: store.loadProblems,
    companies: store.companies,
    inquiries: store.inquiries,
    flows: store.flows,
    costs: store.costs,
    stars: listStars(store),
    version: app.getVersion()
  })

  nativeTheme.themeSource = store.settings.theme || 'system'

  h('app:init', all)

  // 提醒中心（效率助手）：只读生成提醒，不改业务数据
  h('reminders:list', (today?: string) => remindersNow(store, today))
  h('reminders:text', (today?: string) => remindersText(store, today))
  h('reminders:notify', () => remindNow(store, getWin))
  // 往来助手：选一封另存为 .eml 的邮件或 .txt 文本，读出文字给界面上的「往来原文识别」用（不导入、不改数据）
  h('assistant:pickEmailFile', async () => {
    const w = getWin()
    const r = await dialog.showOpenDialog(w || undefined, { title: '选择邮件文件（.eml 或 .txt）', filters: [{ name: '邮件 / 文本', extensions: ['eml', 'txt', 'md'] }], properties: ['openFile'] })
    if (r.canceled || !r.filePaths[0]) return null
    const p = r.filePaths[0]
    const st = fs.statSync(p)
    if (st.size > 3 * 1024 * 1024) throw new Error('文件太大（超过 3 MB），请复制需要的邮件正文粘贴')
    return { name: path.basename(p), text: fs.readFileSync(p, 'utf8') }
  })

  h('settings:save', (s: any) => {
    const aiChanged = JSON.stringify(s.ai) !== JSON.stringify(store.settings.ai)
    store.settings = s
    store.save('settings')
    nativeTheme.themeSource = s.theme || 'system'
    if (aiChanged) restartMcp(store, getWin)
    return store.settings
  })

  const ctx: IpcCtx = { store, getWin, h, all, abs: (id, rel) => safeJoin(projectRoot(store, id), rel) }
  registerProjects(ctx)
  registerProcurement(ctx)
  registerRecords(ctx)
  registerFiles(ctx)
  registerLibrary(ctx)
  registerSystem(ctx)
  registerAi(ctx)

  restartMcp(store, getWin)

  // 启动后在后台把所有项目扫一遍，建立文件名搜索索引
  setTimeout(() => {
    for (const p of store.projects) {
      try {
        if (p.rootPath) scanProject(store, p.id)
      } catch {}
    }
  }, 1500)
}
