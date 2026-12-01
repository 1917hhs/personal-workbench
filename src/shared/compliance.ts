// 采购合规检查（界面和 AI 接口共用，纯函数，不碰文件）。
//
// 只对「履约采购」做检查：项目中标以后真正花钱的采购才受公司采购制度约束。
// 投标阶段的询价（摸市场价、给报价做参考）不做任何检查，免得束手束脚。
// 所有检查都只是提示，不拦任何操作；门槛在「设置 → 采购合规」里可改。
//
// 依据：《工程采购管理实施细则》第 4、6、7 章，《供应链管理委员会议事规则》2.2.3–2.2.5。

export const PURPOSES = ['投标询价', '履约采购'] as const
export const METHODS = ['公开招标', '邀请招标', '询比采购', '竞价采购', '谈判采购', '直接采购', '零星采购', '紧急采购'] as const
export const SUPPLY_TYPES = ['劳务分包', '专业分包', '物资设备（属地采购）', '物资设备（境外采购）'] as const

export const COMPLIANCE_DEFAULT = {
  /** 金额门槛的币种和它折合 USD 的汇率（沙特里亚尔与美元挂钩：1 SAR = 0.2667 USD） */
  currency: 'SAR',
  rateToUsd: 0.2667,
  /** 专业分包定标额达到这个数要上会 */
  bigSubcontract: 10000000,
  /** 超目标成本（控制价）多少要上会：金额或比例，满足一个就算 */
  overBudgetAmount: 500000,
  overBudgetPct: 10,
  /** 采购文件发出到截止至少多少小时（按日期算） */
  minHours: 48,
  /** 招标报价原则上不超过几轮 */
  maxTenderRounds: 3,
  /** 采购申请要在计划进场前多少天提报 */
  leadDays: { 劳务分包: 45, 专业分包: 45, '物资设备（属地采购）': 30, '物资设备（境外采购）': 60 } as Record<string, number>,
  /** 发运计划要在发运前多少天提交（境外采购） */
  shipPlanDays: 30,
  /** 属于投标阶段的项目阶段 id（这些阶段里新建的询价默认是「投标询价」）。空 = 按阶段名里有「投标」「前期」「洽谈」自动判断 */
  biddingStages: [] as string[]
}
export type ComplianceSettings = typeof COMPLIANCE_DEFAULT

export const complianceOf = (settings: any): ComplianceSettings => {
  const c = settings?.compliance || {}
  return { ...COMPLIANCE_DEFAULT, ...c, leadDays: { ...COMPLIANCE_DEFAULT.leadDays, ...(c.leadDays || {}) } }
}

/** 项目阶段是不是投标阶段 */
export function isBiddingStage(settings: any, stageId: string | undefined) {
  const c = complianceOf(settings)
  if (c.biddingStages?.length) return c.biddingStages.includes(stageId || '')
  const st = (settings?.stages || []).find((s: any) => s.id === stageId)
  return !st || /投标|前期|洽谈/.test(st.name || '')
}

/** 询价用途：明确填了就用填的；没填按所属项目当前阶段判断（没关联项目的算投标询价） */
export function purposeOf(x: any, project: any, settings: any): '投标询价' | '履约采购' {
  if (x?.purpose === '投标询价' || x?.purpose === '履约采购') return x.purpose
  if (!project) return '投标询价'
  return isBiddingStage(settings, project.stage) ? '投标询价' : '履约采购'
}

export type Check = { level: 'error' | 'warn' | 'info' | 'ok'; title: string; detail?: string; rule?: string }

const day = (s: string) => new Date(s + 'T00:00:00').getTime()
const addDays = (s: string, n: number) => {
  const d = new Date(s + 'T00:00:00')
  d.setDate(d.getDate() + n)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const fmt = (n: number) => Math.round(n).toLocaleString()

/** 每家取最新一轮（按轮次、日期），只算报了正数金额的 */
export function latestByCompany(x: any) {
  const m = new Map<string, any>()
  for (const r of [...(x.quotes || [])].sort((a, b) => (Number(a.round) || 0) - (Number(b.round) || 0) || String(a.date).localeCompare(String(b.date)))) m.set(r.companyId, r)
  return [...m.values()].filter((r) => Number(r.amount) > 0)
}

/** 询价币种的金额折成门槛币种；换算不了返回 null */
function toThreshold(amount: number, currency: string, rateToUsd: number | undefined, c: ComplianceSettings) {
  if (!isFinite(amount)) return null
  if (currency === c.currency) return amount
  const usd = currency === 'USD' ? amount : rateToUsd ? amount * rateToUsd : null
  if (usd == null || !c.rateToUsd) return null
  return usd / c.rateToUsd
}

/**
 * 合规检查。
 * ctx.companies：单位列表（判断入库状态）；ctx.today：YYYY-MM-DD。
 * 返回 null 表示不检查（投标询价、已取消）。
 */
export function checkInquiry(x: any, ctx: { project?: any; settings: any; companies: any[]; today: string }): { purpose: string; checks: Check[]; needCommittee: string[]; applyBy?: string } | null {
  const purpose = purposeOf(x, ctx.project, ctx.settings)
  if (purpose !== '履约采购' || x.status === '取消') return null
  const c = complianceOf(ctx.settings)
  const checks: Check[] = []
  const method: string = x.method || ''
  const N = Math.max(1, Number(x.awardCount) || 1)
  const sends: any[] = x.sends || []
  const latest = latestByCompany(x)
  const co = (id: string) => ctx.companies.find((y) => y.id === id)
  const coName = (id: string) => co(id)?.name || '?'
  const closed = ['比价中', '已定标'].includes(x.status) || (!!x.deadline && x.deadline < ctx.today)

  // 1. 采购方式
  if (!method) checks.push({ level: 'info', title: '还没选采购方式', detail: '选了以后才能按方式检查家数、轮次和是否上会。' })

  // 2. 家数
  const need = method === '谈判采购' ? 2 : ['公开招标', '邀请招标', '询比采购', '竞价采购'].includes(method) ? N + 2 : 0
  if (need) {
    const label = method === '谈判采购' ? '至少 2 家' : `不少于 N+2 = ${need} 家（N 为拟成交 ${N} 家）`
    if (sends.length < need) checks.push({ level: closed ? 'error' : 'warn', title: `发出 ${sends.length} 家，${method}要求${label}`, detail: method.includes('招标') ? '不足时须附情况说明及证明材料，经供应链分管领导和主职领导审批。' : '潜在分供方不足时，考虑改用谈判采购，或补充邀请。', rule: method.includes('招标') ? '实施细则 6.2' : '实施细则 4.2' })
    else if (closed && latest.length < need) checks.push({ level: 'error', title: `有效回价 ${latest.length} 家，少于${label}`, detail: '有效响应不足应暂停或取消采购；补充邀请、改变方式或重新采购都要留下理由和批准记录。', rule: '实施细则 7.2、7.6' })
    else checks.push({ level: 'ok', title: closed ? `有效回价 ${latest.length} 家，满足${label}` : `已发 ${sends.length} 家，满足${label}（回价 ${latest.length} 家）` })
  }

  // 3. 轮次
  const maxRound = Math.max(0, ...(x.quotes || []).map((r: any) => Number(r.round) || 1))
  if (method === '询比采购' && maxRound > 1) checks.push({ level: 'error', title: `询比采购只能报一轮，现在有第 ${maxRound} 轮`, detail: '需要多轮报价的应当用竞价采购或谈判采购。', rule: '实施细则 7.2' })
  if (method.includes('招标') && maxRound > c.maxTenderRounds) checks.push({ level: 'warn', title: `招标报价已到第 ${maxRound} 轮，原则上不超过 ${c.maxTenderRounds} 轮`, rule: '实施细则 6.3' })

  // 4. 发出到截止的时间
  if (c.minHours > 0 && !['直接采购', '零星采购', '紧急采购'].includes(method)) {
    const short = sends.filter((s) => {
      const end = s.deadline || x.deadline
      return s.date && end && (day(end) - day(s.date)) / 3600000 < c.minHours
    })
    if (short.length) checks.push({ level: 'warn', title: `${short.length} 家从发出到截止不足 ${c.minHours} 小时`, detail: short.map((s) => `${coName(s.companyId)}（${s.date} 发 → ${s.deadline || x.deadline} 截止）`).join('；') + '。按日期算，当天发次日截止也算不足。', rule: '实施细则 7.2' })
  }

  // 5. 单位资格：首次合作要先考察引进，不合格的不能用
  const notIn = sends.filter((s) => ['名录收集', '资料收集中', '待审核'].includes(co(s.companyId)?.status || '名录收集'))
  const bad = sends.filter((s) => co(s.companyId)?.status === '不合格' || co(s.companyId)?.grade === 'D')
  if (bad.length) checks.push({ level: 'error', title: `发给了不合格单位：${bad.map((s) => coName(s.companyId)).join('、')}`, detail: '评定为不合格的分供方两年内不得合作。', rule: '资源管理细则 附件7' })
  if (notIn.length) checks.push({ level: 'warn', title: `${notIn.length} 家还没有入库：${notIn.slice(0, 5).map((s) => coName(s.companyId)).join('、')}${notIn.length > 5 ? ' 等' : ''}`, detail: '首次合作的分供方须先完成资料审查（必要时实地考察）并引进入库，再参与采购。', rule: '实施细则 6.2、7.1' })

  // 6. 是否要上供应链管理委员会
  const needCommittee: string[] = []
  if (['谈判采购', '直接采购', '紧急采购'].includes(method)) needCommittee.push(`采用${method}（资格认定和洽商结果）`)
  const award = x.awardedCompanyId ? latest.find((r) => r.companyId === x.awardedCompanyId) : null
  if (award && x.supplyType === '劳务分包') needCommittee.push('劳务分包定标：如属主体劳务须上会')
  if (award) {
    const amt = Number(award.amount)
    const lowest = latest.reduce((m, r) => Math.min(m, Number(r.amount)), Infinity)
    const sameCur = new Set(latest.map((r) => r.currency)).size === 1
    if (sameCur && amt > lowest) needCommittee.push(`非最低价定标（比最低价高 ${fmt(amt - lowest)} ${award.currency}）`)
    const thr = toThreshold(amt, award.currency || x.currency, award.rate, c)
    if (x.supplyType === '专业分包') {
      if (thr == null) checks.push({ level: 'info', title: `定标金额换算不成 ${c.currency}，没法判断是否达到 ${fmt(c.bigSubcontract)} ${c.currency}`, detail: '在定标那家的回价里填汇率（1 单位币种 = 多少 USD）。' })
      else if (thr >= c.bigSubcontract) needCommittee.push(`专业分包定标额约 ${fmt(thr)} ${c.currency}，≥ ${fmt(c.bigSubcontract)} ${c.currency}`)
    }
    if (x.budget) {
      const over = amt - Number(x.budget)
      const overThr = toThreshold(over, award.currency || x.currency, award.rate, c)
      const pct = (over / Number(x.budget)) * 100
      if (over > 0 && (pct > c.overBudgetPct || (overThr != null && overThr > c.overBudgetAmount)))
        needCommittee.push(`超控制价 ${fmt(over)} ${award.currency || x.currency}（${pct.toFixed(1)}%${overThr != null && (award.currency || x.currency) !== c.currency ? `，约 ${fmt(overThr)} ${c.currency}` : ''}）`)
    }
  }
  if (needCommittee.length) checks.push({ level: 'warn', title: '需提交供应链管理委员会审议', detail: needCommittee.join('；') + '。委员会审议后形成会议纪要，作为定标、发中标通知、签 LOI / 发 PO 的依据。', rule: '议事规则 2.2.3–2.2.5' })
  if (award) checks.push({ level: 'info', title: '定标后：成交报告会签审批，批准后再发中标 / 成交通知书', detail: '批准前不要作出有约束力的承诺或安排进场；按采购文件告知其他报价单位结果。', rule: '实施细则 6.7、7.4' })

  // 7. 采购申请时限（按计划进场日期倒推）
  let applyBy: string | undefined
  if (x.entryDate && x.supplyType && c.leadDays[x.supplyType]) {
    applyBy = addDays(x.entryDate, -c.leadDays[x.supplyType])
    const left = Math.round((day(applyBy) - day(ctx.today)) / 86400000)
    const started = (x.versions || []).length > 0 || sends.length > 0 || x.status !== '编制中'
    if (!started) {
      if (left < 0) checks.push({ level: 'error', title: `采购申请已超时 ${-left} 天（应在 ${applyBy} 前提报）`, detail: `${x.supplyType}要在进场前 ${c.leadDays[x.supplyType]} 天提报采购申请，计划进场 ${x.entryDate}。来不及时按紧急采购或调整进场计划处理。`, rule: '实施细则 6.1、7.1' })
      else checks.push({ level: left <= 7 ? 'warn' : 'info', title: `采购申请应在 ${applyBy} 前提报（还有 ${left} 天）`, detail: `${x.supplyType}进场前 ${c.leadDays[x.supplyType]} 天，计划进场 ${x.entryDate}。`, rule: '实施细则 6.1、7.1' })
    }
    if (x.supplyType === '物资设备（境外采购）' && c.shipPlanDays) checks.push({ level: 'info', title: `发运物资计划表要在计划发运前 ${c.shipPlanDays} 天提交`, rule: '实施细则 6.1' })
  } else if (!x.entryDate || !x.supplyType) {
    checks.push({ level: 'info', title: '填上「采购类别」和「计划进场」，就能算出采购申请的提报截止日' })
  }

  const order = { error: 0, warn: 1, info: 2, ok: 3 }
  checks.sort((a, b) => order[a.level] - order[b.level])
  return { purpose, checks, needCommittee, applyBy }
}

/** 列表上的小标记：有几条要处理（error + warn） */
export const problemCount = (r: ReturnType<typeof checkInquiry>) => (r ? r.checks.filter((c) => c.level === 'error' || c.level === 'warn').length : 0)
