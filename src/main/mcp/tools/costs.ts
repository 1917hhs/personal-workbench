import fs from 'fs'
import path from 'path'
import type { Store } from '../../store'
import { record, type Tool } from '../core'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'
import { fillSettlement, onlyFinal, settleSummary, sortSettlements, statusAfterSettle } from '../../../shared/settle'
import type { Settlement } from '../../../shared/types'
import { storeSettleFiles } from '../../settleFiles'

// 履约成本：查成本表和合同包，记录给分包 / 供应商的结算
export default function costsTools(store: Store, c: Ctx): Tool[] {
  const { str, obj, coName } = c
  const num = { type: 'number' }
  const projName = (id: string) => store.projects.find((p) => p.id === id)?.name || ''
  const money = (m: any) => (m && m.amount !== null && m.amount !== undefined && m.amount !== '' ? { amount: Number(m.amount), currency: m.currency || 'USD' } : null)
  return [
    {
      name: 'list_costs',
      description: '列出履约成本表：每个项目一张，里面是合同包（分包 / 采购合同）的名称、单位、合同编号、责任成本、签订价，以及结算情况（累计结算、保留金、各期应付、最近一期）。记录结算前先用它拿到 costId 和 packageId。',
      inputSchema: obj({ projectId: { ...str, description: '只看这个项目' }, query: { ...str, description: '按合同包名称、单位、合同编号找' } }),
      run: ({ projectId, query }) => {
        const q = String(query || '').trim().toLowerCase()
        return store.costs
          .filter((r: any) => !projectId || r.projectId === projectId)
          .map((r: any) => ({
            costId: r.id,
            project: projName(r.projectId),
            projectId: r.projectId,
            packages: (r.packages || [])
              .filter((k: any) => !q || [k.name, coName(k.companyId), k.contractNo, k.bidNo].join(' ').toLowerCase().includes(q))
              .map((k: any) => {
                const s = settleSummary(k)
                return {
                  packageId: k.id,
                  name: k.name,
                  company: coName(k.companyId),
                  contractNo: k.contractNo || '',
                  status: k.status || '',
                  procurement: Object.fromEntries(['category', 'method', 'bidNo', 'nature', 'handler', 'applyDate', 'docDate', 'tenderDate', 'openDate', 'awardDate', 'signDate'].filter((f) => k[f]).map((f) => [f, k[f]])),
                  budget: money(k.budget),
                  contract: money(k.contract),
                  settlement: s ? { periods: s.count, currency: s.currency, cumTotal: s.cumDone, variation: s.variation, final: s.final, retention: s.retention, payableTotal: s.payable, last: { no: s.last.no || '', date: s.last.date || '' } } : null,
                  settlements: sortSettlements(k.settlements).map(({ files, ...x }) => ({ ...x, files: (files || []).map((f) => f.path) }))
                }
              })
          }))
          .filter((r: any) => !q || r.packages.length)
      }
    },
    {
      name: 'save_settlement',
      write: true,
      description:
        '给成本表里的一个合同包记一期结算（如期中付款证书 IPC），传 settlementId 就修改已有的那一期（只改传入的字段）。金额按结算单原币填、不含税的照实填：' +
        'cumDone 累计完成（不含税，合同内）、variation 累计变更（不含税，减项为负）、retention 累计保留金、deduct 累计预付款扣回及其他扣款、prevPaid 以前已付（不含税）、net 本期净额（不含税）、vat 本期增值税、withholding 增值税预扣（填正数）、payable 本期应付（含税）。' +
        'net、payable 不填会按公式算：net = cumDone + variation − retention − deduct − prevPaid，payable = net + vat − withholding。' +
        'final=true 表示这一期是最终结算：它的累计结算（cumDone + variation）就是结算价，合同包状态改为「已结算」，成本对比改按结算价算节超；同一合同包只能有一期是最终结算。files 填结算单及相关文件的绝对路径，会复制到项目文件夹里这个合同包的结算文件夹（如「…/土耳其SIRO电气工程/06结算/IPC02 2026-11-16」），已在结算文件夹里的不再复制。',
      inputSchema: obj(
        {
          costId: str,
          packageId: str,
          settlementId: { ...str, description: '修改已有的一期时传' },
          no: { ...str, description: '期次 / 编号，如 IPC02' },
          date: { ...str, description: '结算日期 YYYY-MM-DD' },
          currency: { ...str, description: '如 USD、EUR、TRY；不填用签订价币种' },
          cumDone: num,
          variation: num,
          final: { type: 'boolean', description: '最终结算' },
          retention: num,
          deduct: num,
          prevPaid: num,
          net: num,
          vat: num,
          withholding: num,
          payable: num,
          files: { type: 'array', items: str, description: '结算单及相关文件的绝对路径' },
          copy: { type: 'boolean', description: '默认 true：文件复制进项目文件夹的结算文件夹；false = 只引用原位置（文件已在项目里时用）' },
          note: str
        },
        ['costId', 'packageId']
      ),
      run: (a) => {
        const i = store.costs.findIndex((r: any) => r.id === a.costId)
        if (i < 0) throw new Error('找不到成本表：' + a.costId + '。先用 list_costs 查')
        const before = structuredClone(store.costs[i])
        const rec = structuredClone(store.costs[i]) as any
        const k = (rec.packages || []).find((x: any) => x.id === a.packageId)
        if (!k) throw new Error('这张成本表里没有合同包：' + a.packageId)
        const list: Settlement[] = k.settlements || []
        const old = a.settlementId ? list.find((s) => s.id === a.settlementId) : null
        if (a.settlementId && !old) throw new Error('找不到这一期结算：' + a.settlementId)
        const s: any = old ? { ...old } : { id: newId(), currency: k.contract?.currency || 'USD', files: [] }
        for (const f of ['no', 'date', 'currency', 'note']) if (a[f] !== undefined) s[f] = String(a[f])
        for (const f of ['cumDone', 'variation', 'retention', 'deduct', 'prevPaid', 'net', 'vat', 'withholding', 'payable']) if (a[f] !== undefined) s[f] = a[f] === null || a[f] === '' ? null : Number(a[f])
        if (s.currency === 'TL') s.currency = 'TRY'
        if (a.final !== undefined) s.final = !!a.final
        // 改了组成部分、没重新给净额 / 应付时，重新按公式算
        if (old && a.net === undefined && ['cumDone', 'variation', 'retention', 'deduct', 'prevPaid'].some((f) => a[f] !== undefined)) s.net = null
        if (old && a.payable === undefined && ['cumDone', 'variation', 'retention', 'deduct', 'prevPaid', 'net', 'vat', 'withholding'].some((f) => a[f] !== undefined)) s.payable = null
        if (Array.isArray(a.files) && a.files.length) {
          for (const p of a.files) if (!fs.existsSync(String(p))) throw new Error('文件不存在：' + p)
          // 复制进项目里这个合同包的「结算/<期次>」文件夹统一存放
          const links = a.copy === false ? a.files.map((p: string) => ({ path: String(p), name: path.basename(String(p)) })) : storeSettleFiles(store, rec.projectId, k, { no: s.no, date: s.date }, a.files.map(String))
          const have = s.files || []
          s.files = [...have, ...links.filter((l: any) => !have.some((f: any) => path.resolve(f.path).toLowerCase() === path.resolve(l.path).toLowerCase()))]
        }
        const done = fillSettlement(s)
        const next = sortSettlements(old ? list.map((x) => (x.id === done.id ? done : x)) : [...list, done])
        k.settlements = done.final ? onlyFinal(next, done.id) : next
        k.status = statusAfterSettle(k, k.settlements)
        rec.updatedAt = new Date().toISOString()
        store.costs[i] = rec
        store.save('costs')
        const summary = `${old ? '修改' : '记录'}「${projName(rec.projectId)} · ${k.name}」结算 ${done.no || done.date || ''}${done.final ? '（最终结算）' : ''}：本期应付 ${done.payable ?? '—'} ${done.currency}`
        record(store, 'save_settlement', summary, () => {
          store.costs = store.costs.map((r: any) => (r.id === before.id ? before : r))
          store.save('costs')
        })
        return { settlementId: done.id, ...done, files: (done.files || []).map((f) => f.path) }
      }
    },
    {
      name: 'update_cost_package',
      write: true,
      description:
        '改成本表里一个合同包的招采过程信息（只改传入的字段，传空字符串 = 清空）：品类、招标方式、招标编号、单位性质、经办人、合同编号，' +
        '以及各节点日期 YYYY-MM-DD：applyDate 招采申请（招标请示）审批完成、docDate 采购文件审批完成、tenderDate 招标文件发出、openDate 开标、awardDate 定标审批完成、signDate 合同签订。金额和结算不在这里改。',
      inputSchema: obj(
        {
          costId: str,
          packageId: str,
          category: str,
          method: str,
          bidNo: str,
          nature: str,
          handler: str,
          contractNo: str,
          applyDate: str,
          docDate: str,
          tenderDate: str,
          openDate: str,
          awardDate: str,
          signDate: str
        },
        ['costId', 'packageId']
      ),
      run: (a) => {
        const i = store.costs.findIndex((r: any) => r.id === a.costId)
        if (i < 0) throw new Error('找不到成本表：' + a.costId + '。先用 list_costs 查')
        const before = structuredClone(store.costs[i])
        const rec = structuredClone(store.costs[i]) as any
        const k = (rec.packages || []).find((x: any) => x.id === a.packageId)
        if (!k) throw new Error('这张成本表里没有合同包：' + a.packageId)
        const DATES = ['applyDate', 'docDate', 'tenderDate', 'openDate', 'awardDate', 'signDate']
        const changed: string[] = []
        for (const f of ['category', 'method', 'bidNo', 'nature', 'handler', 'contractNo', ...DATES]) {
          if (a[f] === undefined) continue
          const v = String(a[f] ?? '').trim()
          if (v && DATES.includes(f) && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error(f + ' 要写成 YYYY-MM-DD：' + v)
          if (v) k[f] = v
          else delete k[f]
          changed.push(f)
        }
        if (!changed.length) throw new Error('没有要改的字段')
        rec.updatedAt = new Date().toISOString()
        store.costs[i] = rec
        store.save('costs')
        record(store, 'update_cost_package', `修改「${projName(rec.projectId)} · ${k.name}」招采信息：${changed.join('、')}`, () => {
          store.costs = store.costs.map((r: any) => (r.id === before.id ? before : r))
          store.save('costs')
        })
        return Object.fromEntries(['name', 'category', 'method', 'bidNo', 'nature', 'handler', 'contractNo', ...DATES].map((f) => [f, k[f] ?? '']))
      }
    }
  ]
}
