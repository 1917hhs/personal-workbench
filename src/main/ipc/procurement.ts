import { dialog, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import { clean as cleanName, storeCompanyFiles, storeInquiryFiles, trashInquiryFiles } from '../procure'
import { assertUnlocked, lockedProjectOf } from '../shared'
import { buildInquiryBook, exportOptions, type ExportReq } from '../inqExport'
import { buildCostBook, buildLedgerBook } from '../costExport'
import { settleDirOf, storeSettleFiles } from '../settleFiles'
import type { IpcCtx } from './ctx'

// 采购：询价 / 回价 / 单位附件的文件、比价表与成本表导出、单位选项改名
export function registerProcurement({ store, getWin, h, all }: IpcCtx) {
  // ---------- 询价 ----------
  // 询价文件 / 回价文件「上传」：复制进项目文件夹（见 procure.ts）
  h('inquiry:trashFiles', (paths: string[]) => {
    const lp = paths.map((p) => lockedProjectOf(store, p)).find(Boolean)
    if (lp) throw new Error(`项目「${lp.name}」已锁定，里面的询价 / 回价文件不能删除，先解锁`)
    return trashInquiryFiles(store, paths)
  })
  h('company:storeFiles', (name: string, kind: 'docs' | 'experience', paths: string[], docType?: string) => storeCompanyFiles(store, name, kind, paths, docType))
  h('company:openFolder', (name: string) => {
    const dir = path.join(store.companyDir, cleanName(name))
    fs.mkdirSync(dir, { recursive: true })
    return shell.openPath(dir)
  })
  h('inquiry:storeFiles', (inquiry: { projectId?: string; name: string }, kind: 'version' | 'quote', sub: string, paths: string[]) => {
    assertUnlocked(store, inquiry.projectId)
    return storeInquiryFiles(store, inquiry, kind, sub, paths)
  })

  // 导出：一条询价的比价表，或同一项目几条询价的汇总表（工作表、回价字段可选，见 inqExport.ts）
  h('inquiry:exportOptions', () => exportOptions())
  h('inquiry:export', async (req: ExportReq | string) => {
    const r0 = typeof req === 'string' ? { inquiryIds: [req] } : req
    const { buffer, fileName } = buildInquiryBook(store, r0)
    const r = await dialog.showSaveDialog(getWin()!, { title: r0.inquiryIds.length > 1 ? '导出询价汇总' : '导出比价表', defaultPath: fileName, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (r.canceled || !r.filePath) return null
    try {
      fs.writeFileSync(r.filePath, buffer)
    } catch (e: any) {
      throw new Error(e.code === 'EBUSY' || e.code === 'EPERM' ? '这个文件正被 Excel 打开着，请先关掉再导出' : '导出失败：' + e.message)
    }
    const m = await dialog.showMessageBox(getWin()!, { type: 'info', message: '已导出', detail: r.filePath, buttons: ['打开', '在资源管理器中显示', '关闭'], cancelId: 2 })
    if (m.response === 0) shell.openPath(r.filePath)
    if (m.response === 1) shell.showItemInFolder(r.filePath)
    return r.filePath
  })

  // 结算单：复制进项目里合同包的「结算/<期次>」文件夹；打开结算文件夹（见 settleFiles.ts）
  h('cost:storeSettleFiles', (projectId: string, pkg: any, period: { no?: string; date?: string }, paths: string[]) => storeSettleFiles(store, projectId, pkg, period, paths))
  h('cost:openSettleDir', (projectId: string, pkg: any) => shell.openPath(settleDirOf(store, projectId, pkg)))

  // 履约成本表导出 Excel（见 costExport.ts）
  h('cost:export', async (arg: string | { ledger: any }) => {
    const { buffer, fileName } = typeof arg === 'string' ? buildCostBook(store, arg) : buildLedgerBook(store, arg.ledger)
    const r = await dialog.showSaveDialog(getWin()!, { title: typeof arg === 'string' ? '导出履约成本' : '导出合同台账', defaultPath: fileName, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (r.canceled || !r.filePath) return null
    try {
      fs.writeFileSync(r.filePath, buffer)
    } catch (e: any) {
      throw new Error(e.code === 'EBUSY' || e.code === 'EPERM' ? '这个文件正被 Excel 打开着，请先关掉再导出' : '导出失败：' + e.message)
    }
    const m = await dialog.showMessageBox(getWin()!, { type: 'info', message: '已导出', detail: r.filePath, buttons: ['打开', '在资源管理器中显示', '关闭'], cancelId: 2 })
    if (m.response === 0) shell.openPath(r.filePath)
    if (m.response === 1) shell.showItemInFolder(r.filePath)
    return r.filePath
  })

  // 单位与供应商选项改名 / 删除：同步改已有单位上的值（nw 为 null 表示删除，币种删除时不动已有记录）
  h('supplierOption:apply', (key: string, old: string, nw: string | null) => {
    const one = (v: any) => (v === old ? nw || '' : v)
    const many = (a: any) => (Array.isArray(a) ? [...new Set(a.map((v) => (v === old ? nw : v)).filter(Boolean))] : a)
    const field: Record<string, string> = { unitTypes: 'unitType', category: 'category', role: 'role', status: 'status', stage: 'stage', grade: 'grade' }
    let n = 0
    store.companies = store.companies.map((c) => {
      let x = { ...c }
      if (field[key]) x[field[key]] = one(c[field[key]])
      if (key === 'specialties') x.specialties = many(c.specialties)
      if (key === 'countries') x = { ...x, serviceCountries: many(c.serviceCountries), regCountry: one(c.regCountry) }
      if (key === 'docTypes') x.docs = (c.docs || []).map((d: any) => ({ ...d, type: one(d.type) }))
      if (key === 'currencies' && nw) x.experience = (c.experience || []).map((d: any) => ({ ...d, currency: one(d.currency) }))
      if (JSON.stringify(x) !== JSON.stringify(c)) n++
      return x
    })
    store.save('companies')
    if (nw && (key === 'specialties' || key === 'currencies')) {
      store.inquiries = store.inquiries.map((q) =>
        key === 'specialties' ? { ...q, discipline: one(q.discipline) } : { ...q, currency: one(q.currency), quotes: (q.quotes || []).map((r: any) => ({ ...r, currency: one(r.currency) })) }
      )
      store.save('inquiries')
    }
    return { changed: n, data: all() }
  })
}
