import type { BrowserWindow } from 'electron'
import type { Store } from '../store'

/** 各组 IPC 处理共用的东西 */
export interface IpcCtx {
  store: Store
  getWin: () => BrowserWindow | null
  /** 注册一个 ipcMain.handle，处理函数直接拿到界面传来的参数 */
  h: (ch: string, fn: (...a: any[]) => any) => void
  /** 界面启动时要的全部数据 */
  all: () => any
  /** 项目里的相对路径 → 完整路径（不允许跑出项目文件夹） */
  abs: (id: string, rel: string) => string
}
