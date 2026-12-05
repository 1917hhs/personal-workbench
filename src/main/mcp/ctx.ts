import fs from 'fs'
import path from 'path'
import { shell } from 'electron'
import type { Store } from '../store'
import { safeJoin } from '../files'
import { assertUnlocked, projectRoot } from '../shared'
import { checkInquiry, METHODS, PURPOSES, SUPPLY_TYPES } from '../../shared/compliance'
import { organizeQuoteFiles, QUOTE_FIELDS, TAX, validToFrom } from '../procure'
import { record } from './core'
import { newId } from '../../shared/util'

/** 各组工具共用的小工具：项目路径、参数 schema、询价校验、带撤销的写入 */
export function makeCtx(store: Store) {
  const stageName = (id: string) => store.settings.stages.find((s: any) => s.id === id)?.name || ''
  const projectBrief = (p: any) => ({
    id: p.id,
    name: p.name,
    code: p.code || '',
    client: p.client || '',
    location: p.location || '',
    stage: stageName(p.stage),
    status: p.status || '',
    owner: (Array.isArray(p.leads) ? p.leads.filter((l: any) => l?.name).map((l: any) => (l.role ? l.role + ' ' : '') + l.name).join('；') : p.owner || ''),
    startDate: p.startDate || '',
    deadline: p.deadline || '',
    progress: p.progress ?? null,
    parentProject: store.projects.find((x) => x.id === p.parentId)?.name || '',
    folder: p.rootPath || '',
    locked: !!p.locked, // 已锁定：文件只能查看，不能新建 / 改名 / 移动 / 删除 / 写入
    openTodos: store.todos.filter((t) => t.projectId === p.id && !t.done).length
  })
  const abs = (projectId: string, rel: string) => safeJoin(projectRoot(store, projectId), (rel || '').replace(/\\/g, '/').replace(/^\/+/, ''))
  /** 要改文件时用：已锁定的项目直接拒绝 */
  const wabs = (projectId: string, rel: string) => (assertUnlocked(store, projectId), abs(projectId, rel))
  const relOf = (projectId: string, a: string) => path.relative(projectRoot(store, projectId), a).split(path.sep).join('/')
  const str = { type: 'string' }
  // 询价合规：履约采购才检查（见 src/shared/compliance.ts）
  const inqCheck = (x: any) => checkInquiry(x, { project: store.projects.find((p) => p.id === x.projectId), settings: store.settings, companies: store.companies, today: new Date().toISOString().slice(0, 10) })
  const checkProcFields = (a: any) => {
    if (a.purpose && !(PURPOSES as readonly string[]).includes(a.purpose)) throw new Error('询价用途只能是：' + PURPOSES.join('、'))
    if (a.method && !(METHODS as readonly string[]).includes(a.method)) throw new Error('采购方式只能是：' + METHODS.join('、'))
    if (a.supplyType && !(SUPPLY_TYPES as readonly string[]).includes(a.supplyType)) throw new Error('采购类别只能是：' + SUPPLY_TYPES.join('、'))
  }
  const procFields = (a: any) => ({
    ...(a.method !== undefined ? { method: a.method } : {}),
    ...(a.supplyType !== undefined ? { supplyType: a.supplyType } : {}),
    ...(a.awardCount !== undefined ? { awardCount: Math.max(1, Number(a.awardCount) || 1) } : {}),
    ...(a.entryDate !== undefined ? { entryDate: a.entryDate } : {})
  })
  const obj = (props: any, required: string[] = []) => ({ type: 'object', properties: props, required })

  /** 写文件：已存在的文件先备份，撤销时恢复 */
  const writeWithUndo = (target: string, write: () => void, tool: string, summary: string) => {
    let backup: string | null = null
    if (fs.existsSync(target)) {
      backup = path.join(store.dataDir, 'ai-backup', newId() + path.extname(target))
      fs.mkdirSync(path.dirname(backup), { recursive: true })
      fs.copyFileSync(target, backup)
    }
    write()
    return record(store, tool, summary, async () => {
      if (backup) fs.copyFileSync(backup, target)
      else await shell.trashItem(target)
    })
  }

  /** add_quote / update_quote 的参数 */
  function quoteSchema(forAdd: boolean) {
    return {
      inquiryId: str,
      ...(forAdd ? { companyId: str } : {}),
      amount: { type: 'number', description: '不含税净价' },
      currency: { ...str, description: '如 USD、TRY、CNY（TL 写 TRY）' },
      rate: { type: 'number', description: '1 单位币种 = 多少 USD；USD 不用填' },
      date: { ...str, description: '报价日期 YYYY-MM-DD（有修订日期用修订日期），默认今天' },
      round: { type: 'number', description: '第几轮，默认这家的下一轮' },
      versionNo: { type: 'number', description: '响应的是第几版询价文件' },
      quoteNo: { ...str, description: '报价编号，如 DNM-2026-017 REV1' },
      tax: { ...str, description: TAX.join(' / ') },
      taxRate: { type: 'number', description: '税率 %，如 20' },
      amountWithTax: { type: 'number', description: '含税总价（GENEL TOPLAM）' },
      leadDays: { type: 'number', description: '工期 / 交货期（天）' },
      validTo: { ...str, description: '报价有效期至 YYYY-MM-DD' },
      validDays: { type: 'number', description: '有效期天数（代替 validTo）' },
      validDaysType: { type: 'string', enum: ['工作日', '日历日'], description: '默认 日历日' },
      payment: { ...str, description: '付款条件简述' },
      scopeNote: { ...str, description: '报价范围、包含与不包含，以及与询价范围的差异' },
      deviation: { ...str, description: '技术偏差' },
      channel: { ...str, description: '接收渠道' },
      verify: { type: 'string', enum: ['待核实', '已核实'] },
      issues: { ...str, description: '待核实的疑点' },
      note: { ...str, description: '运费、原报价日期等其他说明' },
      files: { type: 'array', items: str }
    }
  }

  /** 把参数写进回价：校验含税、自动算有效期、币种 TL 统一成 TRY */
  function applyQuote(q: any, a: any) {
    if (a.amount !== undefined) {
      if (!(Number(a.amount) > 0)) throw new Error('报价金额要大于 0')
      q.amount = Number(a.amount)
    }
    if (a.tax !== undefined && !TAX.includes(a.tax)) throw new Error('是否含税只能是：' + TAX.join('、'))
    for (const k of QUOTE_FIELDS) if (a[k] !== undefined && k !== 'amount') q[k] = a[k]
    if (q.currency === 'TL') q.currency = 'TRY'
    if (a.validDays) q.validTo = validToFrom(q.date, Number(a.validDays), a.validDaysType === '工作日' ? '工作日' : '日历日')
    if (q.taxRate && !q.amountWithTax && q.tax === '不含税') q.amountWithTax = Math.round(q.amount * (1 + q.taxRate / 100) * 100) / 100
    // 含税总价和税率对不上时提醒（差 1% 以上）
    if (q.taxRate && q.amountWithTax && q.tax === '不含税') {
      const expect = q.amount * (1 + q.taxRate / 100)
      if (Math.abs(expect - q.amountWithTax) / expect > 0.01) {
        q.verify = '待核实'
        const msg = `含税总价 ${q.amountWithTax} 与 净价×(1+${q.taxRate}%) = ${Math.round(expect)} 对不上`
        if (!String(q.issues || '').includes('含税总价')) q.issues = [q.issues, msg].filter(Boolean).join('；')
      }
    }
    if (q.issues && !q.verify) q.verify = '待核实'
  }

  function coName(id: string) {
    return store.companies.find((c) => c.id === id)?.name || ''
  }

  /** 改一条询价：先存一份修改前的，改完保存、记录，撤销时整条恢复 */
  function mutateInquiry(id: string, tool: string, fn: (x: any) => string) {
    const i = store.inquiries.findIndex((x) => x.id === id)
    if (i < 0) throw new Error('找不到询价：' + id + '。先用 list_inquiries 查，没有就用 add_inquiry 新建')
    const before = structuredClone(store.inquiries[i])
    const x = structuredClone(store.inquiries[i])
    const summary = fn(x)
    store.inquiries[i] = x
    store.save('inquiries')
    if (tool === 'add_quote' || tool === 'update_quote') organizeQuoteFiles(store, [id]) // 回价文件挪到「第N轮」文件夹
    record(store, tool, summary, () => {
      store.inquiries = store.inquiries.map((y) => (y.id === before.id ? before : y))
      store.save('inquiries')
    })
    return summary
  }

  return { stageName, projectBrief, abs, wabs, relOf, str, obj, inqCheck, checkProcFields, procFields, writeWithUndo, quoteSchema, applyQuote, coName, mutateInquiry }
}

export type Ctx = ReturnType<typeof makeCtx>
