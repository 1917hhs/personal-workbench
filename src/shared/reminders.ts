// 工作台「效率助手」的提醒规则（界面和主进程共用，纯函数、不依赖 Electron）。
// 目标：不把陈年旧询价全倒出来；只看还在推进（近 N 天有动静或马上到期）的询价、近几天的待办和即将到期的报价/资料。

import type { Inquiry, Quote, Todo, Company } from './types'
import { ymd } from './util'

export type ReminderLevel = 'danger' | 'warn' | 'info'
export type ReminderKind = 'todo' | 'inquiry_deadline' | 'waiting_reply' | 'quote_valid' | 'quote_verify' | 'doc_expiry'

export interface ReminderItem {
  id: string
  kind: ReminderKind
  kindLabel: string
  level: ReminderLevel
  /** 相关日期（截止 / 到期 / 发出日期） */
  date?: string
  /** 今天到这个日期的天数；负数=已过 */
  days?: number
  title: string
  detail: string
  /** 点击跳转：直接交给 go(nav)（页面自己转成 Nav 类型） */
  nav?: { page: string; [key: string]: any }
}

export interface ReminderInput {
  todos?: Todo[]
  inquiries?: Inquiry[]
  companies?: Company[]
}

export interface ReminderOptions {
  /** 待办和回价截止提前几天提醒 */
  deadlineDays?: number
  /** 报价有效期剩几天开始提醒 */
  quoteDays?: number
  /** 供应商资料到期提前几天提醒 */
  docDays?: number
  /** 发出至少几天没回价才列入催办 */
  silenceDays?: number
  /** 多久没有动静的询价不再提醒（避免陈年比价中刷屏） */
  activeDays?: number
}

const LEVEL_ORDER: Record<ReminderLevel, number> = { danger: 0, warn: 1, info: 2 }

const pad2 = (n: number) => String(n).padStart(2, '0')
function plusDays(s: string, n: number) {
  const d = new Date(s + 'T00:00:00')
  d.setDate(d.getDate() + n)
  return ymd(d)
}
/** 两个 YYYY-MM-DD 之间相差的天数：b - a */
export function dayDiff(a: string, b: string): number {
  const x = new Date(a + 'T00:00:00').getTime()
  const y = new Date(b + 'T00:00:00').getTime()
  return Math.round((y - x) / 86400000)
}
/** ISO 时间或日期文本 → YYYY-MM-DD；无效返回 '' */
function dateOnly(v?: string | null): string {
  const m = String(v || '').match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : ''
}

/** 最近一次有动静的日期（更新、建询价、发询价、往来、回价、截止等里取最晚的） */
function lastActivity(x: Inquiry): string {
  let best = ''
  const add = (v?: string | null) => {
    const d = dateOnly(v)
    if (d && d > best) best = d
  }
  add(x.updatedAt)
  add(x.createdAt)
  add(x.deadline)
  add(x.startDate)
  for (const v of x.versions || []) add(v.date)
  for (const s of x.sends || []) {
    add(s.date)
    add(s.deadline)
    for (const l of s.log || []) add(l.date)
  }
  // 不把 validTo 算进来：一份旧报价「有效期到很久以后」不代表这个询价最近还在推进
  for (const q of x.quotes || []) add(q.date)
  return best
}

/** 询价当前还在推：状态没结束，且近期有动静（或截止日还没到） */
export function isLiveInquiry(x: Inquiry, today: string, activeDays = 21): boolean {
  if (!['编制中', '询价中', '比价中'].includes(x.status || '')) return false
  const last = lastActivity(x)
  if (!last) return false
  const age = dayDiff(last, today)
  return age <= activeDays
}

/** 每家当前最新一轮的回价。同一轮可能有多个方案（例如两种发动机），全部保留 */
function currentRoundQuotes(x: Inquiry): Quote[] {
  const maxRound = new Map<string, number>()
  for (const q of x.quotes || []) {
    const r = Number(q.round) || 1
    const old = maxRound.get(q.companyId) || 0
    if (r > old) maxRound.set(q.companyId, r)
  }
  return (x.quotes || []).filter((q) => (Number(q.round) || 1) === (maxRound.get(q.companyId) || 1))
}

/**
 * 生成提醒列表。tone：danger=已逾期/今天，warn=快到期/待跟进，info=可顺手处理。
 * 所有日期都按本地日期 YYYY-MM-DD 文本比较，不涉及时区换算。
 */
export function buildReminders(data: ReminderInput, today: string = ymd(), opts: ReminderOptions = {}): ReminderItem[] {
  const deadlineDays = opts.deadlineDays ?? 3
  const quoteDays = opts.quoteDays ?? 10
  const docDays = opts.docDays ?? 30
  const silenceDays = opts.silenceDays ?? 3
  const activeDays = opts.activeDays ?? 21
  const out: ReminderItem[] = []
  const add = (r: ReminderItem) => out.push(r)

  // 1) 待办：已逾期 / 今天 / 3 天内到期
  for (const t of data.todos || []) {
    if (t.done || !t.due) continue
    const d = dayDiff(today, t.due)
    if (d > deadlineDays) continue
    add({
      id: 'todo:' + t.id,
      kind: 'todo',
      kindLabel: '待办',
      level: d < 0 ? 'danger' : d === 0 ? 'warn' : 'info',
      date: t.due,
      days: d,
      title: t.title || '未命名待办',
      detail: d < 0 ? `已逾期 ${-d} 天（${t.due}）` : d === 0 ? '今天到期' : `还有 ${d} 天（${t.due}）`,
      nav: { page: 'todos' }
    })
  }

  for (const x of data.inquiries || []) {
    if (!isLiveInquiry(x, today, activeDays)) continue
    const deadline = dateOnly(x.deadline)
    const companyName = (id: string) => (data.companies || []).find((c) => c.id === id)?.name || '未知单位'

    // 2) 询价回价截止：只对编制中/询价中提醒，已进入比价中的旧截止不算逾期
    if (deadline && ['编制中', '询价中'].includes(x.status || '')) {
      const d = dayDiff(today, deadline)
      if (d <= deadlineDays) {
        add({
          id: 'deadline:' + x.id,
          kind: 'inquiry_deadline',
          kindLabel: '回价截止',
          level: d < 0 ? 'danger' : d === 0 ? 'warn' : 'info',
          date: deadline,
          days: d,
          title: x.name,
          detail: d < 0 ? `回价截止已过 ${-d} 天（${deadline}），状态仍是「${x.status}」` : d === 0 ? `今天回价截止（${deadline}，具体时间见询价）` : `${d} 天后回价截止（${deadline}）`,
          nav: { page: 'inquiries', inquiryId: x.id }
        })
      }
    }

    // 3) 催回价：已发出>=silenceDays 天、还没回价也没标放弃的单位（按询价汇总成一条）
    const quoted = new Set((x.quotes || []).map((q) => q.companyId))
    const waiting = (x.sends || []).filter((s) => {
      if (!s.date || quoted.has(s.companyId)) return false
      if (['已回价', '放弃报价'].includes(s.status || '')) return false
      return dayDiff(s.date, today) >= silenceDays
    })
    if (waiting.length) {
      const names = waiting.map((s) => companyName(s.companyId))
      const oldest = waiting.map((s) => s.date).sort()[0]
      const longest = dayDiff(oldest, today)
      add({
        id: 'waiting:' + x.id,
        kind: 'waiting_reply',
        kindLabel: '待回价',
        level: 'warn',
        date: oldest,
        days: longest,
        title: `${x.name}：${waiting.length} 家还没回价`,
        detail: `最早 ${oldest} 发出，已等 ${longest} 天：${names.slice(0, 4).join('、')}${names.length > 4 ? ` 等 ${names.length} 家` : ''}`,
        nav: { page: 'inquiries', inquiryId: x.id }
      })
    }

    // 4) 报价有效期：只看当前最新一轮，即将到期或已过期
    for (const q of currentRoundQuotes(x)) {
      const vt = dateOnly(q.validTo)
      if (!vt) continue
      const d = dayDiff(today, vt)
      if (d > quoteDays) continue
      add({
        id: 'quotevalid:' + q.id,
        kind: 'quote_valid',
        kindLabel: '报价有效期',
        level: d < 0 ? 'danger' : 'warn',
        date: vt,
        days: d,
        title: `${x.name} · ${companyName(q.companyId)}`,
        detail: `第 ${q.round || 1} 轮报价有效期${d < 0 ? `已过 ${-d} 天` : d === 0 ? '今天到期' : `还剩 ${d} 天`}（至 ${vt}）`,
        nav: { page: 'inquiries', inquiryId: x.id }
      })
    }

    // 5) 待核实回价（只看最新一轮；同一家多个方案全部算）
    const pending = currentRoundQuotes(x).filter((q) => q.verify === '待核实')
    if (pending.length) {
      const byComp = new Map<string, number>()
      for (const q of pending) byComp.set(q.companyId, (byComp.get(q.companyId) || 0) + 1)
      add({
        id: 'quoteverify:' + x.id,
        kind: 'quote_verify',
        kindLabel: '待核实',
        level: 'info',
        title: `${x.name}：${pending.length} 份回价待核实`,
        detail: [...byComp.entries()].map(([cid, n]) => `${companyName(cid)}${n > 1 ? `（${n} 个方案）` : ''}`).join('、') + '；有疑点的先标着，确认后再改「已核实」',
        nav: { page: 'inquiries', inquiryId: x.id }
      })
    }
  }

  // 6) 供应商资料到期（只看还没过期的，已过期的在首页「资质提醒」里看）
  const docLimit = plusDays(today, docDays)
  for (const c of data.companies || []) {
    for (const d of c.docs || []) {
      const exp = dateOnly(d.expireDate)
      if (!exp || exp < today || exp > docLimit) continue
      const n = dayDiff(today, exp)
      add({
        id: 'doc:' + c.id + ':' + d.id,
        kind: 'doc_expiry',
        kindLabel: '资料到期',
        level: n <= 7 ? 'warn' : 'info',
        date: exp,
        days: n,
        title: `${c.name} · ${d.name || d.type || '资料'}`,
        detail: `${d.type ? d.type : '资料'}有效期至 ${exp}（还剩 ${n} 天）`,
        nav: { page: 'contacts', companyId: c.id, companyTab: 'docs', docId: d.id }
      })
    }
  }

  out.sort((a, b) => LEVEL_ORDER[a.level] - LEVEL_ORDER[b.level] || String(a.date || '9999-12-31').localeCompare(String(b.date || '9999-12-31')) || a.id.localeCompare(b.id))
  return out
}

export const LEVEL_LABEL: Record<ReminderLevel, string> = { danger: '紧急', warn: '待处理', info: '提醒' }

/** 复制到微信 / Lark / 邮件的纯文本摘要（一天一条） */
export function reminderDigest(items: ReminderItem[], today: string): string {
  const lines: string[] = []
  const counts = { danger: 0, warn: 0, info: 0 } as Record<ReminderLevel, number>
  for (const r of items) counts[r.level]++
  lines.push(`【个人工作台 · 今日提醒】${today}`)
  if (!items.length) {
    lines.push('今天没有需要处理的提醒。')
    return lines.join('\n')
  }
  lines.push(`共 ${items.length} 项：紧急 ${counts.danger} · 待处理 ${counts.warn} · 提醒 ${counts.info}`)
  let last: ReminderLevel | '' = ''
  for (const r of items) {
    if (r.level !== last) {
      lines.push('', `— ${LEVEL_LABEL[r.level]} —`)
      last = r.level
    }
    lines.push(`□ [${r.kindLabel}] ${r.title}`)
    if (r.detail) lines.push(`    ${r.detail}`)
  }
  lines.push('', '（由个人工作台「提醒中心」生成；点击软件里的提醒可直达对应询价 / 待办 / 供应商资料）')
  return lines.join('\n')
}
