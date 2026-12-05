import type { Store } from '../../store'
import fs from 'fs'
import path from 'path'
import { companyStats, normName, storeCompanyFiles } from '../../procure'
import { record, type Tool } from '../core'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'
import { onboardingChecklist } from '../../../shared/onboarding'

// 单位 / 供应商
export default function companiesTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  return [
    {
      name: 'list_companies',
      description:
        '查单位库（供应商、业主、设计咨询、施工单位等）。可按关键词（名称 / 英文名 / 产品 / 专业）、单位类型、专业、服务国家、入库状态筛选。返回 id、类别、专业、入库状态、等级、联系方式、发包 / 回价次数。录回价前先用它确认供应商是否已存在。',
      inputSchema: obj({
        query: str,
        unitType: { ...str, description: '供应商 / 业主 / 设计咨询 / 施工单位 / 政府部门 / 专家单位 / 其他' },
        specialty: { ...str, description: '专业标签，如 土建、桩基' },
        country: { ...str, description: '服务国家，如 土耳其' },
        status: { ...str, description: '入库状态，如 已入库、名录收集' }
      }),
      run: ({ query, unitType, specialty, country, status }) => {
        const q = normName(query)
        return store.companies
          .filter((c) => !q || [c.name, c.enName, c.products, ...(c.specialties || [])].some((v) => normName(v).includes(q)))
          .filter((c) => (!unitType || c.unitType === unitType) && (!specialty || (c.specialties || []).includes(specialty)) && (!country || (c.serviceCountries || []).includes(country)) && (!status || c.status === status))
          .slice(0, 200)
          .map((c) => ({
            id: c.id,
            name: c.name,
            enName: c.enName || '',
            unitType: c.unitType,
            category: c.category || '',
            specialties: c.specialties || [],
            serviceCountries: c.serviceCountries || [],
            status: c.status || '',
            grade: c.grade || '',
            phone: c.phone || '',
            email: c.email || '',
            contacts: store.contacts.filter((x) => x.companyId === c.id).length,
            ...companyStats(store, c.id)
          }))
      }
    },
    {
      name: 'get_company',
      description: '查看一个单位的全部信息：基本信息、联系人、资料（docs，含到期日、核实状态、附件路径）、项目经验、参与过的询价及报价。onboarding 是入库资料清单（营业执照、分供方资料审查表、劳务分包的实地考察报告）哪些已有、哪些还缺；onboardingTemplates 是资料库里入库资料模板的位置。',
      inputSchema: obj({ companyId: str }, ['companyId']),
      run: ({ companyId }) => {
        const c = store.companies.find((x) => x.id === companyId)
        if (!c) throw new Error('找不到单位：' + companyId)
        const inq = store.inquiries
          .filter((q) => (q.sends || []).some((s: any) => s.companyId === c.id) || (q.quotes || []).some((r: any) => r.companyId === c.id))
          .map((q) => ({
            inquiryId: q.id,
            name: q.name,
            project: store.projects.find((p) => p.id === q.projectId)?.name || '',
            send: (q.sends || []).find((s: any) => s.companyId === c.id) || null,
            quotes: (q.quotes || []).filter((r: any) => r.companyId === c.id),
            awarded: q.awardedCompanyId === c.id
          }))
        const tpl = store.library.filter((x) => /入库资料模板/.test(x.file || ''))
        return {
          ...c,
          contacts: store.contacts.filter((x) => x.companyId === c.id),
          inquiries: inq,
          stats: companyStats(store, c.id),
          onboarding: onboardingChecklist(c),
          onboardingTemplates: tpl.map((x) => x.file)
        }
      }
    },
    {
      name: 'add_company',
      write: true,
      description:
        '新建单位（默认是供应商）。同名（忽略大小写、空格和标点）的单位已存在时不会重复创建，而是返回已有的 id。新供应商的入库状态默认「名录收集」、等级「待评价」。',
      inputSchema: obj(
        {
          name: str,
          enName: str,
          unitType: { ...str, description: '默认 供应商' },
          category: { ...str, description: '分包类 / 物资类 / 服务类 / 设备类' },
          role: { ...str, description: '经营角色，如 专业分包商、制造商、经销商' },
          specialties: { type: 'array', items: str },
          serviceCountries: { type: 'array', items: str },
          regCountry: str,
          status: { ...str, description: '入库状态' },
          phone: str,
          email: str,
          website: str,
          city: str,
          address: str,
          products: { ...str, description: '供应产品 / 服务' },
          source: { ...str, description: '供应商来源，如「XX 项目回价」' },
          note: str
        },
        ['name']
      ),
      run: (a) => {
        const name = String(a.name || '').trim()
        if (!name) throw new Error('单位名称不能为空')
        const exist = store.companies.find((c) => normName(c.name) === normName(name) || (a.enName && normName(c.enName) === normName(a.enName)))
        if (exist) return { created: false, id: exist.id, name: exist.name, message: '这个单位已经存在，没有重复创建' }
        const opts = store.settings.supplierOptions || {}
        const unitType = a.unitType || '供应商'
        const c: any = {
          id: newId(),
          name,
          unitType,
          createdAt: new Date().toISOString(),
          docs: [],
          experience: [],
          ...(unitType === '供应商' ? { status: (opts.status || [])[0] || '名录收集', stage: (opts.stage || [])[0] || '', grade: '待评价' } : {})
        }
        for (const k of ['enName', 'category', 'role', 'regCountry', 'status', 'phone', 'email', 'website', 'city', 'address', 'products', 'source', 'note']) if (a[k]) c[k] = String(a[k])
        for (const k of ['specialties', 'serviceCountries']) if (Array.isArray(a[k])) c[k] = a[k].map(String)
        store.companies.push(c)
        store.save('companies')
        record(store, 'add_company', `新建单位「${name}」`, () => {
          store.companies = store.companies.filter((x) => x.id !== c.id)
          store.save('companies')
        })
        return { created: true, id: c.id, name }
      }
    },
    {
      name: 'update_company',
      write: true,
      description:
        '修改单位信息。只改传入的字段；specialties / serviceCountries 会与已有的合并；appendNote 追加到备注末尾（不覆盖原备注）。name 是改单位名称（如简称改全称），联系人卡片上的单位名一起更新；不能和别的单位重名。',
      inputSchema: obj(
        {
          companyId: str,
          name: str,
          enName: str,
          category: str,
          role: str,
          specialties: { type: 'array', items: str },
          serviceCountries: { type: 'array', items: str },
          regCountry: str,
          status: str,
          grade: str,
          phone: str,
          email: str,
          website: str,
          city: str,
          address: str,
          products: str,
          appendNote: str
        },
        ['companyId']
      ),
      run: (a) => {
        const i = store.companies.findIndex((x) => x.id === a.companyId)
        if (i < 0) throw new Error('找不到单位：' + a.companyId)
        const before = structuredClone(store.companies[i])
        const c = { ...store.companies[i] }
        const newName = String(a.name ?? '').trim()
        const renamed = !!newName && newName !== c.name
        if (renamed) {
          const dup = store.companies.find((x) => x.id !== c.id && normName(x.name) === normName(newName))
          if (dup) throw new Error(`已经有叫「${dup.name}」的单位了（${dup.id}），不能重名`)
          c.name = newName
        }
        const contactsBefore = renamed ? structuredClone(store.contacts) : null
        for (const k of ['enName', 'category', 'role', 'regCountry', 'status', 'grade', 'phone', 'email', 'website', 'city', 'address', 'products']) if (a[k] !== undefined && a[k] !== '') c[k] = String(a[k])
        for (const k of ['specialties', 'serviceCountries']) if (Array.isArray(a[k])) c[k] = [...new Set([...(c[k] || []), ...a[k].map(String)])]
        if (a.appendNote) c.note = [c.note, String(a.appendNote)].filter(Boolean).join('\n')
        store.companies[i] = c
        store.save('companies')
        if (renamed) {
          store.contacts = store.contacts.map((x) => (x.companyId === c.id ? { ...x, org: c.name } : x))
          store.save('contacts')
        }
        record(store, 'update_company', renamed ? `单位「${before.name}」改名为「${c.name}」` : `修改单位「${c.name}」`, () => {
          store.companies = store.companies.map((x) => (x.id === before.id ? before : x))
          store.save('companies')
          if (contactsBefore) {
            // 只把这家单位的联系人改回原单位名，其他联系人保持现状
            const old = new Map(contactsBefore.filter((x: any) => x.companyId === before.id).map((x: any) => [x.id, x.org]))
            store.contacts = store.contacts.map((x) => (old.has(x.id) ? { ...x, org: old.get(x.id) } : x))
            store.save('contacts')
          }
        })
        return '已修改'
      }
    },
    {
      name: 'add_company_doc',
      write: true,
      description:
        '给单位添加资料或项目经验的附件。files 是本机文件的绝对路径，会复制到「供应商与联系人/<单位>/入库资料|项目经验」统一存放。' +
        '资料分两种，用 type 区分：入库资料 = 营业执照 / 分供方资料审查表 / 实地考察报告（按资料库「入库资料模板」填的那几样）；其他资料 = 公司简介、宣传册、体系认证、业绩证明等，不算入库资料。供应商发来的介绍 PPT、产品手册按「公司简介」或「其他」记，不要记成入库资料。规则见 get_procurement_guide 的「单位与入库资料」。' +
        '传 docId 是往已有的那条资料里追加文件（用 get_company 查 id）；不传就新建一条资料，核实状态默认「待核实」。',
      inputSchema: obj(
        {
          companyId: str,
          files: { type: 'array', items: str, description: '本机文件绝对路径' },
          kind: { type: 'string', enum: ['docs', 'experience'], description: 'docs = 入库资料（默认）；experience = 项目经验，只能配合 docId 往已有经验里加文件' },
          docId: str,
          type: { ...str, description: '资料类型。入库资料：营业执照 / 分供方资料审查表 / 实地考察报告；其他：税务登记 / 公司简介 / 体系认证 / 行业许可 / 业绩证明 / 财务资料 / 其他' },
          name: { ...str, description: '资料名称，默认用第一个文件名' },
          certNo: str,
          issuer: str,
          issueDate: { ...str, description: 'YYYY-MM-DD' },
          expireDate: { ...str, description: 'YYYY-MM-DD' },
          scope: str,
          note: str
        },
        ['companyId', 'files']
      ),
      run: (a) => {
        const i = store.companies.findIndex((x) => x.id === a.companyId)
        if (i < 0) throw new Error('找不到单位：' + a.companyId)
        const co = store.companies[i]
        const kind: 'docs' | 'experience' = a.kind === 'experience' ? 'experience' : 'docs'
        if (kind === 'experience' && !a.docId) throw new Error('项目经验请先在软件里建好那条经验，再传 docId 追加文件')
        const list: any[] = (co as any)[kind] || []
        const target = a.docId ? list.find((d) => d.id === a.docId) : null
        if (a.docId && !target) throw new Error('这家单位下找不到这条资料：' + a.docId)
        const missing = (a.files || []).filter((f: string) => !f || !fs.existsSync(f) || !fs.statSync(f).isFile())
        if (missing.length) throw new Error('找不到文件：' + missing.join('；'))
        const stored = storeCompanyFiles(store, co.name, kind, a.files || [])
        if (!stored.length) throw new Error('没有可添加的文件')
        const before = structuredClone(co)
        let row: any
        if (target) {
          row = { ...target, files: [...new Set([...(target.files || []), ...stored])] }
          ;(co as any)[kind] = list.map((d) => (d.id === target.id ? row : d))
        } else {
          row = { id: newId(), type: a.type || '其他', name: a.name || path.parse(stored[0]).name, verify: '待核实', files: stored }
          for (const k of ['certNo', 'issuer', 'issueDate', 'expireDate', 'scope', 'note']) if (a[k]) row[k] = String(a[k])
          ;(co as any)[kind] = [...list, row]
        }
        store.companies[i] = { ...co }
        store.save('companies')
        record(store, 'add_company_doc', `给单位「${co.name}」${target ? '追加' : '添加'}资料「${row.name}」`, () => {
          store.companies = store.companies.map((x) => (x.id === before.id ? before : x))
          store.save('companies')
        })
        return { docId: row.id, name: row.name, files: stored }
      }
    }
  ]
}
