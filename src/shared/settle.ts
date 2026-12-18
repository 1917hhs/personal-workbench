import type { CostPackage, Money, Settlement } from './types'

// 结算：按公式补算、汇总一个合同包的结算情况（界面和 AI 接口共用）

const num = (v: any) => (v === null || v === undefined || v === '' || !isFinite(Number(v)) ? null : Number(v))
const r2 = (n: number) => Math.round(n * 100) / 100

/** 累计结算（不含税）= 累计完成 + 累计变更；缺累计完成时算不出 */
export function calcTotal(s: Settlement) {
  const c = num(s.cumDone)
  return c === null ? null : r2(c + (num(s.variation) ?? 0))
}

/** 本期净额（不含税）= 累计完成 + 累计变更 − 累计保留金 − 累计扣款 − 以前已付 */
export function calcNet(s: Settlement) {
  const t = calcTotal(s)
  return t === null ? null : r2(t - (num(s.retention) ?? 0) - (num(s.deduct) ?? 0) - (num(s.prevPaid) ?? 0))
}

/** 本期应付（含税）= 本期净额 + 增值税 − 增值税预扣 */
export function calcPayable(s: Settlement) {
  const n = num(s.net) ?? calcNet(s)
  return n === null ? null : r2(n + (num(s.vat) ?? 0) - Math.abs(num(s.withholding) ?? 0))
}

/** 空着的本期净额、本期应付按公式补上；预扣统一存正数 */
export function fillSettlement(s: Settlement): Settlement {
  const o = { ...s }
  if (num(o.withholding) !== null) o.withholding = Math.abs(Number(o.withholding))
  if (num(o.net) === null) o.net = calcNet(o)
  if (num(o.payable) === null) o.payable = calcPayable(o)
  if (!o.final) delete o.final
  return o
}

/** 按日期、期次排好的结算记录 */
export const sortSettlements = (list: Settlement[] = []) => [...list].sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.no || '').localeCompare(b.no || '', undefined, { numeric: true }))

/** 只允许一期是最终结算：把 id 这一期标成最终，其余的取消 */
export const onlyFinal = (list: Settlement[], id: string | null) => list.map((s) => (s.id === id ? { ...s, final: true } : s.final ? (({ final, ...x }) => x)(s) : s))

/** 有最终结算时合同包应该是「已结算」；取消最终结算后退回「已签约」 */
export function statusAfterSettle(k: CostPackage, list: Settlement[]) {
  const fin = list.some((s) => s.final)
  if (fin) return '已结算'
  return k.status === '已结算' ? '已签约' : k.status
}

/** 一个合同包的结算汇总（结算单币种）：累计结算取最近一期（累计完成 + 变更），没填就把各期净额加起来 */
export function settleSummary(k: CostPackage) {
  const list = sortSettlements(k.settlements)
  if (!list.length) return null
  const fin = list.find((s) => s.final)
  const last = fin || list[list.length - 1]
  const sum = (f: (s: Settlement) => number | null) => list.reduce((t, s) => t + (f(s) ?? 0), 0)
  const total = calcTotal(last) ?? sum((s) => num(s.net) ?? calcNet(s))
  return {
    count: list.length,
    last,
    currency: last.currency || k.contract?.currency || 'USD',
    /** 累计结算（不含税，含变更） */
    cumDone: r2(total),
    /** 其中累计变更 */
    variation: num(last.variation),
    /** 是否已最终结算 */
    final: !!fin,
    /** 累计扣留保留金 */
    retention: num(last.retention),
    /** 各期净额合计（不含税） */
    net: r2(sum((s) => num(s.net) ?? calcNet(s))),
    /** 累计应付（含税）：各期证书本期应付加起来，不是实际已付 */
    payable: r2(sum((s) => num(s.payable) ?? calcPayable(s))),
    files: list.flatMap((s) => s.files || [])
  }
}

/** 成本对比用的「实际成本」：已最终结算的用结算价，否则用签订价 */
export function actualCost(k: CostPackage): { money: Money | undefined; settled: boolean } {
  const s = settleSummary(k)
  if (s?.final) return { money: { amount: s.cumDone, currency: s.currency }, settled: true }
  return { money: k.contract, settled: false }
}
