import type { Cost, CostPackage, Money, RateSet } from '../../../../shared/types'

// 履约成本各部分共用的：选项、汇率换算、金额格式、招标编号排序

export type Pkg = CostPackage

export const CATS = ['劳务', '物资', '设备', '专业分包', '服务', '其他']

export const METHODS = ['公开招标', '邀请招标', '紧急招标', '议标', '竞争性谈判', '直接委托', '增补合同']

export const NATURES = ['中资单位', '属地单位', '第三国单位']

/** 两个日期之间的天数，缺一个就是 null */
const fullDate = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s)

export const dayGap = (a?: string, b?: string) => (fullDate(a) && fullDate(b) ? Math.round((new Date(b + 'T00:00:00').getTime() - new Date(a + 'T00:00:00').getTime()) / 86400000) : null)

/** 一套汇率方案：哪天确认的、备注（如「合同签订时」「月底结算」）、各币种汇率 */
export type CostRec = Cost

export function rateSetsOf(rec: CostRec): { sets: RateSet[]; active: RateSet | null } {
  const sets: RateSet[] = rec.rateSets?.length ? rec.rateSets : rec.rates && Object.keys(rec.rates).length ? [{ id: 'legacy', date: rec.rateDate, note: '', rates: rec.rates }] : []
  return { sets, active: sets.find((s) => s.id === rec.rateSetId) || sets[0] || null }
}

export const setLabel = (s: RateSet) => [s.date || '未填日期', s.note].filter(Boolean).join(' · ')

export const STATUS = ['招标中', '已定标', '已签约', '已结算']

export const statusCls = (s?: string) => (s === '已结算' ? 'good' : s === '已签约' ? 'amber' : s === '已定标' ? 'blue' : '')

/** 换算：rates 里是「1 USD = r 外币」，USD 自己是 1。缺汇率时返回 null */
export function makeFx(rates: Record<string, number> = {}) {
  const r = (c?: string) => (!c || c === 'USD' ? 1 : rates[c] > 0 ? rates[c] : null)
  return (m: Money | undefined, to: string) => {
    if (!m || m.amount === null || m.amount === undefined || (m.amount as any) === '') return null
    const a = r(m.currency)
    const b = r(to)
    return a && b ? (Number(m.amount) / a) * b : null
  }
}

export const fmt = (n: number | null | undefined, digits = 0) => (n === null || n === undefined || !isFinite(n) ? '—' : n.toLocaleString(undefined, { minimumFractionDigits: digits, maximumFractionDigits: digits }))

export const pct = (n: number | null) => (n === null || !isFinite(n) ? '—' : (n * 100).toFixed(1) + '%')

export const hasAmt = (m?: Money) => !!m && m.amount !== null && m.amount !== undefined && (m.amount as any) !== ''

/** 成本表的国别：自己设过就用它，否则从项目名称 / 地点里认（招标编号在同一国别内连续编号） */
export function countryOf(rec: CostRec, project: any, countries: string[]) {
  if (rec.country) return rec.country
  const s = `${project?.name || ''} ${project?.location || ''}`
  return countries.find((c) => c !== '其他' && s.includes(c)) || ''
}

export const SIGNED = ['已签约', '已结算']

/** 编号按「前缀 + 末尾数字」拆开，方便按数字排序、算下一个 */
export const splitNo = (s: string) => {
  const m = /^(.*?)(\d+)$/.exec(s.trim())
  return m ? { prefix: m[1], num: Number(m[2]), width: m[2].length } : null
}

export const cmpNo = (a = '', b = '') => {
  const x = splitNo(a)
  const y = splitNo(b)
  if (x && y && x.prefix === y.prefix) return x.num - y.num
  return a.localeCompare(b)
}
