// 提醒中心：按「今天」生成提醒，并在设定时间发系统通知（每天只发一次）。
// 不修改任何业务数据，只读 store、写一个用户目录下的 lastDate 小文件，避免重复通知。

import { BrowserWindow, Notification, app } from 'electron'
import path from 'path'
import type { Store } from './store'
import { readJson, writeJsonAtomic } from './store'
import { buildReminders, reminderDigest, type ReminderItem } from '../shared/reminders'
import { ymd } from '../shared/util'
import { logError } from './errlog'

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 按当前设置和今天的数据生成提醒列表（给 IPC / MCP 用） */
export function remindersNow(store: Store, today: string = ymd()): ReminderItem[] {
  const cfg: any = store.settings.reminders || {}
  return buildReminders(
    { todos: store.todos, inquiries: store.inquiries, companies: store.companies },
    today,
    { deadlineDays: cfg.deadlineDays, quoteDays: cfg.quoteDays, docDays: cfg.docDays, silenceDays: cfg.silenceDays, activeDays: cfg.activeDays }
  )
}

export function remindersText(store: Store, today: string = ymd()): string {
  return reminderDigest(remindersNow(store, today), today)
}

function stateFile() {
  return path.join(app.getPath('userData'), 'reminders-state.json')
}
function lastNotified(): string {
  try {
    return String(readJson<any>(stateFile(), {}).lastDate || '')
  } catch {
    return ''
  }
}
function markNotified(date: string) {
  try {
    writeJsonAtomic(stateFile(), { lastDate: date })
  } catch (e) {
    logError('提醒中心·写状态', e)
  }
}

/** 弹一条系统通知；点击通知把工作台窗口叫到前面并打开提醒中心 */
export function showReminderNotification(items: ReminderItem[], getWin: () => BrowserWindow | null): boolean {
  try {
    if (!Notification.isSupported()) return false
    const title = items.length ? `个人工作台 · 今日提醒（${items.length} 项）` : '个人工作台 · 今日无待处理提醒'
    const body = items.length
      ? items.slice(0, 5).map((x) => `· [${x.kindLabel}] ${x.title}${x.detail ? '：' + x.detail : ''}`).join('\n') + (items.length > 5 ? `\n…还有 ${items.length - 5} 项，点开看全部` : '')
      : '没有逾期、马上到期的截止或未回价的单位。'
    const n = new Notification({ title, body })
    n.on('click', () => {
      const w = getWin()
      if (!w || w.isDestroyed()) return
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
      w.webContents.send('reminders:open')
    })
    n.show()
    return true
  } catch (e) {
    logError('提醒中心·系统通知', e)
    return false
  }
}

let timer: NodeJS.Timeout | null = null

/** 启动每日提醒检查（App 开着时每 30 秒看一次；到了设定时间、今天还没发过就发一条） */
export function startReminderScheduler(store: Store, getWin: () => BrowserWindow | null) {
  if (timer) clearInterval(timer)
  const tick = () => {
    try {
      const cfg: any = store.settings.reminders || {}
      if (cfg.enabled === false) return
      const now = new Date()
      const today = ymd(now)
      const hm = `${pad2(now.getHours())}:${pad2(now.getMinutes())}`
      const at = String(cfg.dailyTime || '08:30')
      if (!/^\d{2}:\d{2}$/.test(at)) return
      if (hm < at) return
      if (lastNotified() === today) return
      const items = remindersNow(store, today)
      markNotified(today)
      // 没有待处理项就不打扰；第二天照常检查
      if (items.length) showReminderNotification(items, getWin)
    } catch (e) {
      logError('提醒中心·定时检查', e)
    }
  }
  tick()
  timer = setInterval(tick, 30_000)
  if (timer.unref) timer.unref()
  return () => {
    if (timer) clearInterval(timer)
    timer = null
  }
}

/** 手动「现在提醒一次」（设置页 / 提醒中心测试用） */
export function remindNow(store: Store, getWin: () => BrowserWindow | null): boolean {
  const items = remindersNow(store, ymd())
  return showReminderNotification(items, getWin)
}
