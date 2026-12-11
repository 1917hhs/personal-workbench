import type { Store } from '../../store'
import fs from 'fs'
import path from 'path'
import { companyStats, normName, organizeCompanyDocFiles, storeCompanyFiles } from '../../procure'
import { dialog } from 'electron'
import { record, session, type Tool } from '../core'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'
import { onboardingChecklist } from '../../../shared/onboarding'

// 单位 / 供应商
export default function companiesTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  // 考察进度只能取设置里已有的选项
  const checkStage = (v: unknown) => {
    if (v === undefined || v === '') return
    const all: string[] = store.settings.supplierOptions?.stage || []
    if (!all.includes(String(v))) throw new Error(`没有「${v}」这个考察进度，可选：${all.join('、')}`)
  }
  return [
    {
      name: 'list_companies',
      description:
        '查单位库（供应商、业主、设计咨询、施工单位等）。可按关键词（名称 / 英文名 / 产品 / 专业）、单位类型、专业、服务国家、入库状态筛选。返回 id、类别、专业、入库状态、考察进度、等级、联系方式、发包 / 回价次数。录回价前先用它确认供应商是否已存在。',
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
            stage: c.stage || '',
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
          stage: { ...str, description: '考察进度，取设置里已有的值，如 名录收集、已接洽、已询价／回价、已考察、已履约' },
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
        checkStage(a.stage)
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
        for (const k of ['enName', 'category', 'role', 'regCountry', 'status', 'stage', 'phone', 'email', 'website', 'city', 'address', 'products', 'source', 'note']) if (a[k]) c[k] = String(a[k])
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
          stage: { ...str, description: '考察进度，取设置里已有的值，如 名录收集、已接洽、已询价／回价、已考察、已履约' },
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
        checkStage(a.stage)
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
        for (const k of ['enName', 'category', 'role', 'regCountry', 'status', 'stage', 'grade', 'phone', 'email', 'website', 'city', 'address', 'products']) if (a[k] !== undefined && a[k] !== '') c[k] = String(a[k])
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
        '给单位添加资料或项目经验的附件。files 是本机文件的绝对路径，会复制到「供应商与联系人/<单位>/入库资料|其他资料|项目经验」统一存放（入库资料模板里的类型进「入库资料」，其余进「其他资料」，改了类型文件会跟着挪）。' +
        '资料分两种，用 type 区分：入库资料 = 营业执照 / 分供方资料审查表 / 实地考察报告（按资料库「入库资料模板」填的那几样）；其他资料 = 公司简介、宣传册、体系认证、业绩证明等，不算入库资料。供应商发来的介绍 PPT、产品手册按「公司简介」或「其他」记，不要记成入库资料。规则见 get_procurement_guide 的「单位与入库资料」。' +
        '传 docId 是往已有的那条资料里追加文件（用 get_company 查 id）；不传就新建一条资料，核实状态默认「待核实」。',
      inputSchema: obj(
        {
          companyId: str,
          files: { type: 'array', items: str, description: '本机文件绝对路径' },
          kind: { type: 'string', enum: ['docs', 'experience'], description: 'docs = 入库资料（默认）；experience = 项目经验，只能配合 docId 往已有经验里加文件' },
          docId: str,
          type: { ...str, description: '资料类型。入库资料：营业执照（只认政府登记机关出具的执照，土耳其只认 Ticaret Sicil Tasdiknamesi，样本见资料库「入库资料模板/5、营业执照.pdf」）/ 分供方资料审查表 / 实地考察报告；其他：税务登记 / 公司简介 / 体系认证 / 行业许可 / 业绩证明 / 财务资料 / 其他（商会证明、商业登记公报记这里）' },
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
        if (kind === 'experience' && !a.docId) throw new Error('项目经验请先用 add_company_experience 建好那条经验，再传 docId 追加文件')
        const list: any[] = (co as any)[kind] || []
        const target = a.docId ? list.find((d) => d.id === a.docId) : null
        if (a.docId && !target) throw new Error('这家单位下找不到这条资料：' + a.docId)
        const missing = (a.files || []).filter((f: string) => !f || !fs.existsSync(f) || !fs.statSync(f).isFile())
        if (missing.length) throw new Error('找不到文件：' + missing.join('；'))
        const stored = storeCompanyFiles(store, co.name, kind, a.files || [], target ? target.type : a.type || '其他')
        if (!stored.length) throw new Error('没有可添加的文件')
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
        if (kind === 'docs') organizeCompanyDocFiles(store, [co.id]) // 单位文件夹里已有的文件也按类型归位
        const now = (((store.companies.find((x) => x.id === co.id) as any)?.[kind] || []) as any[]).find((d) => d.id === row.id) || row
        const added = (now.files || []).filter((f: string) => !(target?.files || []).includes(f))
        // 撤销：新建的整条去掉，追加的只去掉这次加的文件（文件可能已被挪过，按现在的路径去）
        record(store, 'add_company_doc', `给单位「${co.name}」${target ? '追加' : '添加'}资料「${row.name}」`, () => {
          store.companies = store.companies.map((x: any) =>
            x.id !== co.id ? x : { ...x, [kind]: target ? (x[kind] || []).map((d: any) => (d.id === row.id ? { ...d, files: (d.files || []).filter((f: string) => !added.includes(f)) } : d)) : (x[kind] || []).filter((d: any) => d.id !== row.id) }
          )
          store.save('companies')
        })
        return { docId: row.id, name: row.name, files: now.files || stored }
      }
    },
    {
      name: 'add_company_experience',
      write: true,
      description:
        '给单位批量添加项目经验（业绩）：每条写项目名称、业主、国家、城市、合同金额、币种、承担角色、工作范围、起止日期，可带附件。' +
        '同一家单位下项目名称相同（忽略大小写和空格）的会跳过，不重复添加。一次调用算一步操作，可整体撤销。' +
        '资料里没写的字段留空，不要猜（比如作品集没写年份就不填日期）。',
      inputSchema: obj(
        {
          companyId: str,
          items: {
            type: 'array',
            items: obj(
              {
                projectName: str,
                owner: { ...str, description: '业主 / 委托方' },
                country: str,
                city: str,
                amount: { type: 'number', description: '合同金额' },
                currency: str,
                role: { ...str, description: '承担角色，如 总包、专业分包、劳务分包' },
                scope: { ...str, description: '工作范围' },
                start: { ...str, description: 'YYYY-MM-DD 或 YYYY' },
                end: { ...str, description: 'YYYY-MM-DD 或 YYYY；在建的留空' },
                files: { type: 'array', items: str, description: '本机文件绝对路径，会复制到「供应商与联系人/<单位>/项目经验」' }
              },
              ['projectName']
            )
          }
        },
        ['companyId', 'items']
      ),
      run: (a) => {
        const i = store.companies.findIndex((x) => x.id === a.companyId)
        if (i < 0) throw new Error('找不到单位：' + a.companyId)
        const co = store.companies[i]
        const items: any[] = Array.isArray(a.items) ? a.items : []
        if (!items.length) throw new Error('items 不能为空')
        const missing = items.flatMap((it) => it.files || []).filter((f: string) => !f || !fs.existsSync(f) || !fs.statSync(f).isFile())
        if (missing.length) throw new Error('找不到文件：' + missing.join('；'))
        const key = (s: unknown) => String(s || '').toLowerCase().replace(/\s+/g, '')
        const list: any[] = co.experience || []
        const seen = new Set(list.map((e) => key(e.projectName)))
        const added: any[] = []
        const skipped: string[] = []
        for (const it of items) {
          const name = String(it.projectName || '').trim()
          if (!name || seen.has(key(name))) {
            skipped.push(name)
            continue
          }
          seen.add(key(name))
          const row: any = { id: newId(), projectName: name, files: it.files?.length ? storeCompanyFiles(store, co.name, 'experience', it.files) : [] }
          for (const k of ['owner', 'country', 'city', 'currency', 'role', 'scope', 'start', 'end']) if (it[k]) row[k] = String(it[k])
          if (typeof it.amount === 'number' && isFinite(it.amount)) row.amount = it.amount
          added.push(row)
        }
        if (added.length) {
          const before = structuredClone(co)
          store.companies[i] = { ...co, experience: [...list, ...added] }
          store.save('companies')
          record(store, 'add_company_experience', `给单位「${co.name}」添加 ${added.length} 条项目经验`, () => {
            store.companies = store.companies.map((x) => (x.id === before.id ? before : x))
            store.save('companies')
          })
        }
        return { added: added.length, skipped, ids: added.map((r) => r.id) }
      }
    },
    {
      name: 'update_company_doc',
      write: true,
      description:
        '修改单位下一条资料的信息（不动附件）：资料类型、名称、核实状态、证书编号、发证机构、日期、范围、备注。只改传入的字段。' +
        '常用于纠正资料类型，比如商会证明、公报、税务证明被误记成「营业执照」时改成「其他」/「税务登记」。' +
        'kind = experience 时改一条项目经验：projectName、owner、country、city、amount、currency、role、scope、start、end（拿到业绩证明后补金额、角色、日期）。',
      inputSchema: obj(
        {
          companyId: str,
          docId: str,
          kind: { type: 'string', enum: ['docs', 'experience'], description: 'docs = 资料（默认）；experience = 项目经验' },
          type: { ...str, description: '资料类型，取值同 add_company_doc' },
          name: str,
          verify: { type: 'string', enum: ['待核实', '已核实', '存疑'] },
          certNo: str,
          issuer: str,
          issueDate: { ...str, description: 'YYYY-MM-DD' },
          expireDate: { ...str, description: 'YYYY-MM-DD' },
          scope: str,
          note: str,
          projectName: { ...str, description: '项目经验：项目名称' },
          owner: { ...str, description: '项目经验：业主 / 委托方' },
          country: str,
          city: str,
          amount: { type: 'number', description: '项目经验：合同金额' },
          currency: str,
          role: { ...str, description: '项目经验：承担角色' },
          start: { ...str, description: '项目经验：开始日期 YYYY-MM-DD' },
          end: { ...str, description: '项目经验：结束日期 YYYY-MM-DD' }
        },
        ['companyId', 'docId']
      ),
      run: (a) => {
        const i = store.companies.findIndex((x) => x.id === a.companyId)
        if (i < 0) throw new Error('找不到单位：' + a.companyId)
        const co = store.companies[i]
        const kind: 'docs' | 'experience' = a.kind === 'experience' ? 'experience' : 'docs'
        const list: any[] = (co as any)[kind] || []
        const target = list.find((d) => d.id === a.docId)
        if (!target) throw new Error('这家单位下找不到这条资料：' + a.docId)
        const prev = structuredClone(target)
        const row = { ...target }
        const keys = kind === 'experience' ? ['projectName', 'owner', 'country', 'city', 'currency', 'role', 'scope', 'start', 'end'] : ['type', 'name', 'verify', 'certNo', 'issuer', 'issueDate', 'expireDate', 'scope', 'note']
        for (const k of keys) if (a[k] !== undefined && a[k] !== '') row[k] = String(a[k])
        if (kind === 'experience' && typeof a.amount === 'number' && isFinite(a.amount)) row.amount = a.amount
        store.companies[i] = { ...co, [kind]: list.map((d) => (d.id === target.id ? row : d)) }
        store.save('companies')
        // 类型变了，文件跟着挪到「入库资料 / 其他资料」
        if (kind === 'docs') organizeCompanyDocFiles(store, [co.id])
        const what = row.type !== target.type ? `类型「${target.type}」→「${row.type}」` : '信息'
        // 撤销：字段改回去，文件用现在的路径，再按原类型挪回去
        record(store, 'update_company_doc', `修改单位「${co.name}」的${kind === 'experience' ? '项目经验' : '资料'}「${row.name || row.projectName}」${what}`, () => {
          store.companies = store.companies.map((x: any) =>
            x.id !== co.id ? x : { ...x, [kind]: (x[kind] || []).map((d: any) => (d.id === prev.id ? { ...prev, files: d.files } : d)) }
          )
          store.save('companies')
          if (kind === 'docs') organizeCompanyDocFiles(store, [co.id])
        })
        const now = (((store.companies.find((x) => x.id === co.id) as any)?.[kind] || []) as any[]).find((d) => d.id === row.id) || row
        return { docId: row.id, name: row.name, type: row.type, verify: row.verify, files: now.files }
      }
    },
    {
      name: 'remove_company_doc',
      write: true,
      description:
        '删除单位下的资料：传 files 只删这条资料里的这几个附件（完整路径或文件名，用 get_company 查），不传 files 就删掉整条资料。' +
        '执行前软件会弹窗让用户确认，用户不同意就不删（会返回「用户没有同意」，不要换个方式再删）。' +
        '附件文件不会直接删掉，而是移到工作台数据文件夹的 ai-backup 里；还被别的资料用着的文件只解除关联、不动文件。可以在「设置 → 智能体（AI）」的操作记录里撤销。',
      inputSchema: obj(
        {
          companyId: str,
          docId: str,
          kind: { type: 'string', enum: ['docs', 'experience'], description: 'docs = 资料（默认）；experience = 项目经验' },
          files: { type: 'array', items: str, description: '只删这些附件；不传就删整条' },
          reason: { ...str, description: '为什么删，会显示在确认弹窗里' }
        },
        ['companyId', 'docId']
      ),
      run: async (a) => {
        const i = store.companies.findIndex((x) => x.id === a.companyId)
        if (i < 0) throw new Error('找不到单位：' + a.companyId)
        const co = store.companies[i]
        const kind: 'docs' | 'experience' = a.kind === 'experience' ? 'experience' : 'docs'
        const list: any[] = (co as any)[kind] || []
        const target = list.find((d) => d.id === a.docId)
        if (!target) throw new Error('这家单位下找不到这条资料：' + a.docId)
        const own: string[] = target.files || []
        const wanted: string[] = (a.files || []).map((f: string) => String(f).trim()).filter(Boolean)
        const same = (p: string, w: string) => path.resolve(p).toLowerCase() === path.resolve(w).toLowerCase() || path.basename(p).toLowerCase() === w.toLowerCase()
        const unknown = wanted.filter((w) => !own.some((p) => same(p, w)))
        if (unknown.length) throw new Error('这条资料里没有这些附件：' + unknown.join('；') + '。现有附件：' + own.map((p) => path.basename(p)).join('；'))
        const whole = !wanted.length
        const drop = whole ? own : own.filter((p) => wanted.some((w) => same(p, w)))
        const label = target.name || target.type || '资料'

        // 先征得用户同意
        const win = session.win()
        if (win) {
          if (win.isMinimized()) win.restore()
          win.show()
          win.focus()
        }
        const opts = {
          type: 'warning' as const,
          title: 'AI 请求删除资料',
          message: `${session.clientName || 'AI'} 想删除单位「${co.name}」的${whole ? `整条资料「${label}」` : `资料「${label}」里的 ${drop.length} 个附件`}，同意吗？`,
          detail: [a.reason ? '原因：' + a.reason : '', drop.length ? '附件：\n' + drop.map((p) => '· ' + path.basename(p)).join('\n') : '（没有附件）', '', '文件会移到数据文件夹的 ai-backup 里，可以在 AI 操作记录里撤销。'].filter((s, k) => s || k > 1).join('\n'),
          buttons: ['同意删除', '不同意'],
          defaultId: 1,
          cancelId: 1,
          noLink: true
        }
        const r = win ? await dialog.showMessageBox(win, opts) : await dialog.showMessageBox(opts)
        if (r.response !== 0) return '用户没有同意，没有删除。不要再用别的方式删除这些资料。'

        // 还被别的资料引用的文件只解除关联
        const before = structuredClone(co)
        const rest = whole ? list.filter((d) => d.id !== target.id) : list.map((d) => (d.id === target.id ? { ...d, files: own.filter((p) => !drop.includes(p)) } : d))
        ;(co as any)[kind] = rest
        const inUse = new Set<string>()
        for (const c2 of store.companies) for (const k of ['docs', 'experience']) for (const d of ((c2 as any)[k] || []) as any[]) for (const f of d.files || []) inUse.add(path.resolve(f).toLowerCase())
        const moved: { from: string; to: string }[] = []
        const bakDir = path.join(store.dataDir, 'ai-backup')
        for (const p of drop) {
          if (inUse.has(path.resolve(p).toLowerCase()) || !fs.existsSync(p)) continue
          fs.mkdirSync(bakDir, { recursive: true })
          const to = path.join(bakDir, newId() + '-' + path.basename(p))
          fs.renameSync(p, to)
          moved.push({ from: p, to })
        }
        store.companies[i] = { ...co }
        store.save('companies')
        record(store, 'remove_company_doc', `删除了单位「${co.name}」的${whole ? `资料「${label}」` : `资料「${label}」里的 ${drop.length} 个附件`}（用户已同意）`, () => {
          for (const m of moved) if (fs.existsSync(m.to) && !fs.existsSync(m.from)) {
            fs.mkdirSync(path.dirname(m.from), { recursive: true })
            fs.renameSync(m.to, m.from)
          }
          store.companies = store.companies.map((x) => (x.id === before.id ? before : x))
          store.save('companies')
        })
        return { removed: whole ? 'doc' : 'files', name: label, files: drop.map((p) => path.basename(p)), movedToBackup: moved.length }
      }
    }
  ]
}
