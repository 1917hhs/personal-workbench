import PROCUREMENT_GUIDE from '../../../../docs/AI-采购录入指南.md?raw'
import type { Store } from '../../store'
import { METHODS, problemCount, purposeOf, PURPOSES, SUPPLY_TYPES } from '../../../shared/compliance'
import { afterQuote, INQ_STATUS, latestQuotes, normName, SEND_STATUS, storeInquiryFiles, toUsd } from '../../procure'
import { record, type Tool } from '../core'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'

// 采购询价：询价、版次、发包、往来、回价
export default function inquiriesTools(store: Store, c: Ctx): Tool[] {
  const { str, obj, inqCheck, checkProcFields, procFields, quoteSchema, applyQuote, coName, mutateInquiry } = c
  return [
    {
      name: 'list_inquiries',
      description: '列出询价（一条询价 = 一个项目的一个专业包）。返回所属项目、专业、状态、币种、回价截止、发包家数、回价家数、目前最低价。可按项目、状态、关键词筛选。',
      inputSchema: obj({ projectId: str, status: { ...str, description: INQ_STATUS.join(' / ') }, query: str }),
      run: ({ projectId, status, query }) => {
        const q = normName(query)
        return store.inquiries
          .filter((x) => (!projectId || x.projectId === projectId) && (!status || x.status === status) && (!q || [x.name, x.discipline, x.scope].some((v) => normName(v).includes(q))))
          .map((x) => {
            const best = latestQuotes(x)[0]
            return {
              id: x.id,
              name: x.name,
              project: store.projects.find((p) => p.id === x.projectId)?.name || '',
              projectId: x.projectId || null,
              discipline: x.discipline || '',
              status: x.status,
              currency: x.currency || '',
              deadline: x.deadline || '',
              versions: (x.versions || []).length,
              sends: (x.sends || []).length,
              replied: (x.sends || []).filter((s: any) => s.status === '已回价').length,
              lowest: best ? { company: coName(best.companyId), amount: best.amount, currency: best.currency, usd: toUsd(best) } : null,
              purpose: x.purpose || '',
              complianceProblems: problemCount(inqCheck(x))
            }
          })
      }
    },
    {
      name: 'get_inquiry',
      description: '查看一条询价的全部内容：基本信息、询价文件各版次、发给了哪些单位（状态）、每家各轮回价（金额、币种、折合 USD、含税、工期、付款条件、有效期、技术偏差、文件），按最新一轮排好的比价，以及合规检查 compliance（只对「履约采购」做：家数是否够 N+2、轮次、发出到截止的时间、单位是否入库、是否要上供应链管理委员会、采购申请截止日；投标询价为 null）。',
      inputSchema: obj({ inquiryId: str }, ['inquiryId']),
      run: ({ inquiryId }) => {
        const x = store.inquiries.find((i) => i.id === inquiryId)
        if (!x) throw new Error('找不到询价：' + inquiryId)
        return {
          ...x,
          project: store.projects.find((p) => p.id === x.projectId)?.name || '',
          sends: (x.sends || []).map((s: any) => ({ ...s, company: coName(s.companyId) })),
          quotes: (x.quotes || []).map((r: any) => ({ ...r, company: coName(r.companyId), usd: toUsd(r) })),
          comparison: latestQuotes(x).map((r) => ({
            company: coName(r.companyId),
            round: r.round,
            amount: r.amount,
            currency: r.currency,
            usd: toUsd(r),
            tax: r.tax,
            amountWithTax: r.amountWithTax ?? null,
            vsBudget: x.budget ? `${(((Number(r.amount) - x.budget) / x.budget) * 100).toFixed(1)}%` : null,
            leadDays: r.leadDays,
            validTo: r.validTo,
            expired: r.validTo ? r.validTo < new Date().toISOString().slice(0, 10) : false,
            verify: r.verify || '',
            issues: r.issues || ''
          })),
          awarded: x.awardedCompanyId ? coName(x.awardedCompanyId) : '',
          // 履约采购的合规检查（投标询价为 null，不检查）
          compliance: inqCheck(x)
        }
      }
    },
    {
      name: 'add_inquiry',
      write: true,
      description:
        '新建一条询价（一个项目的一个专业包，如「示例光伏项目 桩基 POT 试桩」）。范围或轮次口径不同的报价应分开建询价，不要混进同一条。状态默认「编制中」。',
      inputSchema: obj(
        {
          name: str,
          projectId: str,
          discipline: { ...str, description: '询价专业，如 桩基、土建' },
          currency: { ...str, description: '主币种，默认 USD' },
          startDate: { ...str, description: 'YYYY-MM-DD' },
          deadline: { ...str, description: '回价截止 YYYY-MM-DD' },
          buyer: { ...str, description: '采购负责人' },
          location: { ...str, description: '交货 / 施工地点' },
          scope: { ...str, description: '工作范围简介' },
          status: { ...str, description: INQ_STATUS.join(' / ') },
          budget: { type: 'number', description: '我方控制价 / 测算价（不含税，按询价币种）' },
          budgetNote: str,
          purpose: { ...str, description: '询价用途：' + PURPOSES.join(' / ') + '。投标阶段摸价用「投标询价」（不做合规检查）；中标后的采购用「履约采购」。新建时不传则按项目阶段自动判断' },
          method: { ...str, description: '采购方式（履约采购用）：' + METHODS.join(' / ') },
          supplyType: { ...str, description: '采购类别（履约采购用，决定采购申请提前天数）：' + SUPPLY_TYPES.join(' / ') },
          awardCount: { type: 'number', description: '拟成交单位数 N（有效报价须不少于 N+2），默认 1' },
          entryDate: { ...str, description: '计划进场 / 到货日期 YYYY-MM-DD（倒推采购申请截止日）' },
        },
        ['name']
      ),
      run: (a) => {
        if (a.projectId && !store.projects.some((p) => p.id === a.projectId)) throw new Error('找不到项目：' + a.projectId)
        if (a.status && !INQ_STATUS.includes(a.status)) throw new Error('状态只能是：' + INQ_STATUS.join('、'))
        checkProcFields(a)
        const x: any = {
          id: newId(),
          createdAt: new Date().toISOString(),
          name: String(a.name).trim(),
          projectId: a.projectId || null,
          discipline: a.discipline || '',
          currency: a.currency || 'USD',
          startDate: a.startDate || new Date().toISOString().slice(0, 10),
          deadline: a.deadline || '',
          buyer: a.buyer || '',
          location: a.location || '',
          scope: a.scope || '',
          status: a.status || '编制中',
          ...(a.budget ? { budget: Number(a.budget), budgetNote: a.budgetNote || '' } : {}),
          purpose: a.purpose || purposeOf({}, store.projects.find((p) => p.id === a.projectId), store.settings),
          ...procFields(a),
          versions: [],
          sends: [],
          quotes: []
        }
        store.inquiries.push(x)
        store.save('inquiries')
        record(store, 'add_inquiry', `新建询价「${x.name}」`, () => {
          store.inquiries = store.inquiries.filter((y) => y.id !== x.id)
          store.save('inquiries')
        })
        return { id: x.id, name: x.name }
      }
    },
    {
      name: 'update_inquiry',
      write: true,
      description: '修改询价的基本信息、状态、比选结论或定标单位（awardedCompanyId，定标后状态自动改为「已定标」）。只改传入的字段。',
      inputSchema: obj(
        {
          inquiryId: str,
          name: str,
          projectId: str,
          discipline: str,
          currency: str,
          startDate: str,
          deadline: str,
          buyer: str,
          location: str,
          scope: str,
          status: { ...str, description: INQ_STATUS.join(' / ') },
          conclusion: { ...str, description: '比选结论' },
          awardedCompanyId: str,
          budget: { type: 'number', description: '我方控制价 / 测算价（不含税）' },
          budgetNote: str,
          purpose: { ...str, description: '询价用途：' + PURPOSES.join(' / ') + '。投标阶段摸价用「投标询价」（不做合规检查）；中标后的采购用「履约采购」。新建时不传则按项目阶段自动判断' },
          method: { ...str, description: '采购方式（履约采购用）：' + METHODS.join(' / ') },
          supplyType: { ...str, description: '采购类别（履约采购用，决定采购申请提前天数）：' + SUPPLY_TYPES.join(' / ') },
          awardCount: { type: 'number', description: '拟成交单位数 N（有效报价须不少于 N+2），默认 1' },
          entryDate: { ...str, description: '计划进场 / 到货日期 YYYY-MM-DD（倒推采购申请截止日）' },
        },
        ['inquiryId']
      ),
      run: (a) => mutateInquiry(a.inquiryId, 'update_inquiry', (x) => {
        if (a.status && !INQ_STATUS.includes(a.status)) throw new Error('状态只能是：' + INQ_STATUS.join('、'))
        if (a.projectId && !store.projects.some((p) => p.id === a.projectId)) throw new Error('找不到项目：' + a.projectId)
        for (const k of ['name', 'projectId', 'discipline', 'currency', 'startDate', 'deadline', 'buyer', 'location', 'scope', 'status', 'conclusion', 'budgetNote']) if (a[k] !== undefined) x[k] = a[k]
        if (a.budget !== undefined) x.budget = Number(a.budget) || null
        checkProcFields(a)
        if (a.purpose) x.purpose = a.purpose
        Object.assign(x, procFields(a))
        if (a.awardedCompanyId) {
          if (!store.companies.some((c) => c.id === a.awardedCompanyId)) throw new Error('找不到单位：' + a.awardedCompanyId)
          x.awardedCompanyId = a.awardedCompanyId
          x.status = '已定标'
        }
        return `修改询价「${x.name}」`
      })
    },
    {
      name: 'add_inquiry_version',
      write: true,
      description: '给询价加一版询价文件（工程量清单、图纸、技术要求）。files 是电脑上的绝对路径，会复制到项目文件夹「03 询价文件/<询价名>/V<版次>」。新版成为「当前版本」，旧版自动标为「已作废」。',
      inputSchema: obj({ inquiryId: str, files: { type: 'array', items: str }, summary: { ...str, description: '清单内容简介 / 改了什么' }, author: str, date: { ...str, description: 'YYYY-MM-DD，默认今天' } }, ['inquiryId', 'files']),
      run: (a) => mutateInquiry(a.inquiryId, 'add_inquiry_version', (x) => {
        const v = (x.versions || []).reduce((m: number, y: any) => Math.max(m, Number(y.version) || 0), 0) + 1
        const files = storeInquiryFiles(store, x, 'version', 'V' + v, a.files || [])
        x.versions = [{ id: newId(), version: v, date: a.date || new Date().toISOString().slice(0, 10), author: a.author || '', summary: a.summary || '', files, status: '当前版本' }, ...(x.versions || []).map((y: any) => ({ ...y, status: '已作废' }))]
        return `给「${x.name}」新增询价文件第 ${v} 版（${files.length} 个文件）`
      })
    },
    {
      name: 'add_send',
      write: true,
      description: '记录把询价发给了某家单位（发包）。同一家已经发过就只更新传入的字段。',
      inputSchema: obj(
        {
          inquiryId: str,
          companyId: str,
          date: { ...str, description: '发送日期 YYYY-MM-DD，默认今天' },
          channel: { ...str, description: '邮件 / 微信 / WhatsApp / 电话 / 现场 / 其他' },
          deadline: { ...str, description: '回价截止 YYYY-MM-DD' },
          status: { ...str, description: SEND_STATUS.join(' / ') },
          note: str
        },
        ['inquiryId', 'companyId']
      ),
      run: (a) => mutateInquiry(a.inquiryId, 'add_send', (x) => {
        if (!store.companies.some((c) => c.id === a.companyId)) throw new Error('找不到单位：' + a.companyId + '。先用 list_companies 查，没有就用 add_company 新建')
        if (a.status && !SEND_STATUS.includes(a.status)) throw new Error('状态只能是：' + SEND_STATUS.join('、'))
        x.sends = x.sends || []
        const s = x.sends.find((y: any) => y.companyId === a.companyId)
        const patch = Object.fromEntries(['date', 'channel', 'deadline', 'status', 'note'].filter((k) => a[k] !== undefined).map((k) => [k, a[k]]))
        if (s) Object.assign(s, patch)
        else x.sends.push({ id: newId(), companyId: a.companyId, date: new Date().toISOString().slice(0, 10), channel: '', deadline: x.deadline || '', status: '已发送', ...patch })
        if (x.status === '编制中') x.status = '询价中'
        return `${s ? '更新' : '记录'}发包：「${x.name}」→ ${coName(a.companyId)}`
      })
    },
    {
      name: 'add_send_log',
      write: true,
      description:
        '在某家单位的发包下记一条往来：对方来信（问题、澄清、延期申请、放弃报价说明等）或我方回复。记时间、渠道、联系人和邮箱 / 号码，以及大概内容，一两句话概括即可，不要贴整封邮件。传 logId 是修改已有的一条。' +
        '回价本身用 add_quote 记，不用在这里重复。对方来信后还没记我方回复的，软件里会标「待我回复」。',
      inputSchema: obj(
        {
          inquiryId: str,
          companyId: str,
          direction: { type: 'string', enum: ['对方', '我方'], description: '对方 = 对方来信；我方 = 我方回复 / 发出' },
          date: { ...str, description: 'YYYY-MM-DD，默认今天' },
          time: { ...str, description: 'HH:MM。尽量填：来信按邮件 / 截图上的时间；用户说「已发 / 已回复，记一下」的我方回复，填现在的时间。实在不知道才留空（软件会把它排在前一条后面）' },
          channel: { ...str, description: '邮件 / 微信 / WhatsApp / 电话 / 现场 / 其他' },
          content: { ...str, description: '大概内容，如「问 5.5 m 灯杆有没有专门图纸」' },
          contact: { ...str, description: '对方联系人姓名（我方回复时写发给谁）' },
          address: { ...str, description: '邮箱地址、WhatsApp / 电话号码或微信号' },
          logId: { ...str, description: '传了就修改这一条已有的往来（只改传入的字段），不新增' }
        },
        ['inquiryId', 'companyId']
      ),
      run: (a) =>
        mutateInquiry(a.inquiryId, 'add_send_log', (x) => {
          if (a.direction && !['对方', '我方'].includes(a.direction)) throw new Error('direction 只能是「对方」或「我方」')
          if (a.time && !/^\d{1,2}:\d{2}$/.test(a.time)) throw new Error('time 要写成 HH:MM')
          const s = (x.sends || []).find((y: any) => y.companyId === a.companyId)
          if (!s) throw new Error(`「${x.name}」里还没有发给 ${coName(a.companyId)} 的记录，先用 add_send 记发包`)
          const patch: any = {
            ...(a.date ? { date: a.date } : {}),
            ...(a.time ? { time: a.time.padStart(5, '0') } : {}),
            ...(a.direction ? { dir: a.direction } : {}),
            ...(a.channel !== undefined ? { channel: a.channel } : {}),
            ...(a.contact !== undefined ? { who: String(a.contact).trim() } : {}),
            ...(a.address !== undefined ? { addr: String(a.address).trim() } : {}),
            ...(a.content !== undefined ? { content: String(a.content).trim() } : {})
          }
          if (a.logId) {
            const e = (s.log || []).find((y: any) => y.id === a.logId)
            if (!e) throw new Error('找不到这条往来：' + a.logId + '。get_inquiry 的发包里 log 有每条的 id')
            Object.assign(e, patch)
            return `改往来：「${x.name}」${coName(a.companyId)}`  
          }
          if (!a.direction || !String(a.content || '').trim()) throw new Error('新记一条往来要有 direction 和 content')
          s.log = [...(s.log || []), { id: newId(), date: new Date().toISOString().slice(0, 10), channel: '', ...patch }]
          return `记往来：「${x.name}」${coName(a.companyId)}（${a.direction === '对方' ? '对方来信' : '我方回复'}）`
        })
    },
    {
      name: 'add_quote',
      write: true,
      description:
        '记录一家单位的回价（录入前先读 get_procurement_guide）。amount 填不含税净价；不含税时用 taxRate（如土耳其 KDV 20）和 amountWithTax（含税总价）。有效期写成天数时用 validDays + validDaysType，自动算出 validTo。files 是回价原件的绝对路径，会复制到项目文件夹「04 回价与比价/<询价名>/<单位名>/第N轮」，一轮可附多个文件，新一轮的文件不要并进上一轮的回价记录。没有发包记录时自动补一条，对应发包改为「已回价」，全部回齐后询价改为「比价中」。同一家同一日期同一金额的报价已录过时不会重复录。有疑点（大小写金额不符、抬头客户不是我方、条款与别家雷同等）照常录入，verify 填「待核实」、issues 写明。',
      inputSchema: obj(quoteSchema(true), ['inquiryId', 'companyId', 'amount']),
      run: (a) => mutateInquiry(a.inquiryId, 'add_quote', (x) => {
        const co = store.companies.find((c) => c.id === a.companyId)
        if (!co) throw new Error('找不到单位：' + a.companyId + '。先用 list_companies 查，没有就用 add_company 新建')
        if (!(Number(a.amount) > 0)) throw new Error('报价金额要大于 0')
        x.sends = x.sends || []
        x.quotes = x.quotes || []
        const date = a.date || new Date().toISOString().slice(0, 10)
        const dup = x.quotes.find((r: any) => r.companyId === co.id && Number(r.amount) === Number(a.amount) && r.date === date && (r.quoteNo || '') === (a.quoteNo || ''))
        if (dup) throw new Error(`这条回价已经录过了（${co.name} ${date} ${Number(a.amount).toLocaleString()}，id=${dup.id}）。要改内容请用 update_quote`)
        if (!x.sends.some((s: any) => s.companyId === co.id)) x.sends.push({ id: newId(), companyId: co.id, date, channel: a.channel || '', deadline: x.deadline || '', status: '已发送', note: '录回价时自动补的发包记录' })
        const files = a.files?.length ? storeInquiryFiles(store, x, 'quote', co.name, a.files) : []
        const round = Number(a.round) || x.quotes.filter((r: any) => r.companyId === co.id).length + 1
        const q: any = { id: newId(), companyId: co.id, sendId: x.sends.find((s: any) => s.companyId === co.id)?.id, round, date, currency: x.currency || 'USD', tax: '未说明', files }
        applyQuote(q, { ...a, date })
        x.quotes.push(q)
        afterQuote(x, co.id)
        return `记录回价：「${x.name}」${co.name} 第 ${round} 轮 ${q.amount.toLocaleString()} ${q.currency}${q.verify === '待核实' ? '（待核实）' : ''}`
      })
    },
    {
      name: 'update_quote',
      write: true,
      description: '修改一条已录的回价（quoteId 用 get_inquiry 查）。只改传入的字段；files 会追加（复制进项目文件夹），不会删原有附件。核实完疑点后把 verify 改为「已核实」。',
      inputSchema: obj({ quoteId: str, ...quoteSchema(false) }, ['inquiryId', 'quoteId']),
      run: (a) => mutateInquiry(a.inquiryId, 'update_quote', (x) => {
        const q = (x.quotes || []).find((r: any) => r.id === a.quoteId)
        if (!q) throw new Error('这条询价里找不到回价：' + a.quoteId)
        applyQuote(q, a)
        if (a.files?.length) q.files = [...new Set([...(q.files || []), ...storeInquiryFiles(store, x, 'quote', coName(q.companyId), a.files)])]
        return `修改回价：「${x.name}」${coName(q.companyId)} 第 ${q.round} 轮`
      })
    },
    {
      name: 'get_procurement_guide',
      description: '【录询价 / 回价前先读】采购录入指南：数据结构、标准流程、怎样判断询价文件和回价、回价各字段怎么填（不含税净价、KDV、有效期工作日）、常见疑点，以及供应商与入库资料的规则。',
      inputSchema: obj({}),
      run: () => PROCUREMENT_GUIDE
    }
  ]
}
