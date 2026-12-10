import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import { purposeOf } from '../shared/compliance'
import { uniqueTarget } from './files'
import { assertUnlocked, retargetAbs } from './shared'
import { toUsd } from '../shared/util'
import { isOnboardType } from '../shared/onboarding'

// 采购（单位 / 供应商、询价、发包、回价）在主进程里的公共逻辑：界面（ipc）和 AI 助手（mcp）共用。

export const INQ_STATUS = ['编制中', '询价中', '比价中', '已定标', '取消']
export const SEND_STATUS = ['已发送', '已回价', '未回复', '放弃报价']
export const TAX = ['含税', '不含税', '未说明']

/**
 * 做文件夹 / 文件名用：去掉 Windows 不允许的字符。末尾的「.」和空格也要去掉，
 * 否则（如单位名「XXX A.Ş.」）资源管理器打不开、删不掉这个文件夹。
 */
export const clean = (s: string) => {
  let t = String(s || '').replace(/[\\/:*?"<>|\x00-\x1f]+/g, '_').trim().slice(0, 80).replace(/[. ]+$/, '')
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(t)) t = '_' + t
  return t || '未命名'
}
/** 比较单位名用：去掉重音和附加符号（İ Ş Ç Ğ Ö Ü 等土耳其字母按拉丁字母算）、大小写、空格和标点 */
export const normName = (s: any) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/[\s.,，。·_\-()（）]+/g, '')

/**
 * 询价文件 / 回价文件「上传」：复制到项目文件夹里统一存放，返回复制后的路径。
 * 询价文件 → <项目>/03 询价文件/<询价名>/V<版次>；回价文件 → <项目>/04 回价与比价/<询价名>/<单位>（保存回价后再挪进「第N轮」，见 organizeQuoteFiles）
 * 项目没有关联文件夹时，放到资料库下的「询价文件 / 回价文件」。已经在目标文件夹里的文件不再复制。
 */
export function storeInquiryFiles(store: Store, inquiry: { projectId?: string | null; name: string }, kind: 'version' | 'quote', sub: string, paths: string[]) {
  if (paths?.length) assertUnlocked(store, inquiry.projectId) // 锁定的项目不再往里放文件
  const p = store.projects.find((x) => x.id === inquiry.projectId)
  let base: string
  if (p?.rootPath && fs.existsSync(p.rootPath)) {
    const want = kind === 'version' ? /询价文件/ : /回价/
    const hit = fs.readdirSync(p.rootPath, { withFileTypes: true }).find((d) => d.isDirectory() && want.test(d.name))
    base = path.join(p.rootPath, hit ? hit.name : kind === 'version' ? '03 询价文件' : '04 回价与比价')
  } else base = path.join(store.libraryDir, kind === 'version' ? '询价文件' : '回价文件')
  const dir = path.join(base, clean(inquiry.name), clean(sub))
  fs.mkdirSync(dir, { recursive: true })
  const out: string[] = []
  const missing: string[] = []
  for (const src of paths || []) {
    if (!src || !fs.existsSync(src)) {
      missing.push(src)
      continue
    }
    if (path.resolve(path.dirname(src)).toLowerCase() === path.resolve(dir).toLowerCase()) {
      out.push(src)
      continue
    }
    const base = path.basename(src)
    const ext = path.extname(base)
    const target = uniqueTarget(dir, ext && ext.length < base.length ? clean(base.slice(0, -ext.length)) + ext : clean(base))
    if (fs.statSync(src).isDirectory()) fs.cpSync(src, target, { recursive: true })
    else fs.copyFileSync(src, target)
    out.push(target)
  }
  if (missing.length && !out.length) throw new Error('找不到文件：' + missing.join('、'))
  return out
}

/** 单位资料按类型放的文件夹：入库资料模板里的那几样放「入库资料」，其余放「其他资料」 */
export const docFolder = (type?: string) => (isOnboardType(type) ? '入库资料' : '其他资料')

/**
 * 单位的附件「上传」：复制到「供应商与联系人/<单位名>/入库资料|其他资料|项目经验」，返回复制后的路径。
 * 资料按 docType 分：入库资料模板里的类型进「入库资料」，其他进「其他资料」。
 * 已经在这个单位文件夹里的文件不再复制（之后由 organizeCompanyDocFiles 挪到对应文件夹）。
 */
export function storeCompanyFiles(store: Store, companyName: string, kind: 'docs' | 'experience', paths: string[], docType?: string) {
  const dir = path.join(store.companyDir, clean(companyName), kind === 'docs' ? docFolder(docType) : '项目经验')
  const coRoot = path.resolve(store.companyDir, clean(companyName)).toLowerCase() + path.sep
  const out: string[] = []
  for (const src of paths || []) {
    if (!src || !fs.existsSync(src) || !fs.statSync(src).isFile()) continue
    if (path.resolve(src).toLowerCase().startsWith(coRoot)) {
      out.push(src)
      continue
    }
    fs.mkdirSync(dir, { recursive: true })
    const base = path.basename(src)
    const ext = path.extname(base)
    const target = uniqueTarget(dir, ext && ext.length < base.length ? clean(base.slice(0, -ext.length)) + ext : clean(base))
    fs.copyFileSync(src, target)
    out.push(target)
  }
  return out
}

/**
 * 旧数据迁移：从飞书导入的供应商附件原来放在「资料库/供应商资料/<单位>」，
 * 现在搬到「供应商与联系人/<单位>」（单位文件夹名去掉末尾的点），并改掉单位里记的路径。
 */
export function migrateCompanyFiles(store: Store) {
  const old = path.join(store.libraryDir, '供应商资料')
  if (!fs.existsSync(old)) return 0
  // 注意：土耳其字母「İ」转小写会变成两个字符，所以只用小写来比较，截取路径时用原来的写法
  const moves: { from: string; low: string; to: string }[] = []
  fs.mkdirSync(store.companyDir, { recursive: true })
  for (const e of fs.readdirSync(old, { withFileTypes: true })) {
    const from = path.resolve(old, e.name)
    const to = path.join(store.companyDir, e.isDirectory() ? clean(e.name) : e.name)
    if (fs.existsSync(to)) {
      fs.cpSync(from, to, { recursive: true, force: false, errorOnExist: false })
      fs.rmSync(from, { recursive: true, force: true })
    } else fs.renameSync(from, to)
    moves.push({ from, low: from.toLowerCase(), to })
  }
  const fix = (p: string) => {
    if (typeof p !== 'string') return p
    const abs = path.resolve(p)
    const low = abs.toLowerCase()
    for (const m of moves) if (low === m.low || low.startsWith(m.low + path.sep)) return m.to + abs.slice(m.from.length)
    return p
  }
  // 从飞书导入时留下的「飞书附件 → 本地文件」对照表，跟着附件一起搬，路径也改过去
  const idx = path.join(store.libraryDir, 'attachments.json')
  if (fs.existsSync(idx)) {
    try {
      const j = JSON.parse(fs.readFileSync(idx, 'utf8'))
      for (const k of Object.keys(j)) if (typeof j[k] === 'string') j[k] = fix(j[k])
      fs.writeFileSync(path.join(store.companyDir, '飞书附件对照表.json'), JSON.stringify(j, null, 2))
      fs.rmSync(idx)
    } catch (e) {
      console.error('搬飞书附件对照表失败', e)
    }
  }
  let n = 0
  store.companies = store.companies.map((c) => {
    const rows = (k: string) =>
      (c[k] || []).map((r: any) => {
        const files = (r.files || []).map(fix)
        n += files.filter((f: string, i: number) => f !== r.files[i]).length
        return { ...r, files }
      })
    return { ...c, docs: rows('docs'), experience: rows('experience') }
  })
  store.save('companies')
  if (!fs.readdirSync(old).length) fs.rmdirSync(old)
  return n
}

/** 询价 / 回价文件统一存放的文件夹（项目里的「03 询价文件」「04 回价与比价」，资料库里的「询价文件」「回价文件」），以及单位附件文件夹 */
function managedRoots(store: Store) {
  const roots = [path.join(store.libraryDir, '询价文件'), path.join(store.libraryDir, '回价文件'), store.companyDir]
  for (const p of store.projects) {
    if (!p.rootPath || !fs.existsSync(p.rootPath)) continue
    for (const d of fs.readdirSync(p.rootPath, { withFileTypes: true })) if (d.isDirectory() && /询价文件|回价/.test(d.name)) roots.push(path.join(p.rootPath, d.name))
  }
  return roots.map((r) => path.resolve(r).toLowerCase() + path.sep)
}

/**
 * 删除询价 / 回价文件：只删工作台自己复制进来、放在上面那些文件夹里的文件（移到回收站，能恢复），
 * 别处的原文件不动。删完把变空的文件夹也清掉。返回实际移到回收站的个数。
 */
/** 已保存的数据里还在用的附件（询价版次、回价、单位入库资料 / 项目经验），小写绝对路径 */
function usedFiles(store: Store) {
  const s = new Set<string>()
  const add = (fs: any) => {
    for (const f of fs || []) if (typeof f === 'string' && f) s.add(path.resolve(f).toLowerCase())
  }
  for (const x of store.inquiries) {
    for (const v of x.versions || []) add(v.files)
    for (const q of x.quotes || []) add(q.files)
  }
  for (const c of store.companies) {
    for (const d of c.docs || []) add(d.files)
    for (const e of c.experience || []) add(e.files)
  }
  return s
}

/**
 * 调用方要先保存（把记录里的文件去掉）再调这里：已保存的数据里别处还在用的文件（比如第 1 轮的回价文件又拖进了第 2 轮）一律不删。
 */
export async function trashInquiryFiles(store: Store, paths: string[]) {
  const { shell } = await import('electron')
  const roots = managedRoots(store)
  const used = usedFiles(store)
  let n = 0
  for (const p of paths || []) {
    const abs = path.resolve(String(p || ''))
    const root = roots.find((r) => abs.toLowerCase().startsWith(r))
    if (!root || !fs.existsSync(abs) || used.has(abs.toLowerCase())) continue
    if (!fs.statSync(abs).isFile()) continue // 只删文件，不整个删文件夹
    await shell.trashItem(abs)
    n++
    // 往上清空文件夹，到统一存放的根文件夹为止
    for (let d = path.dirname(abs); (d + path.sep).toLowerCase() !== root && (d + path.sep).toLowerCase().startsWith(root); d = path.dirname(d)) {
      try {
        if (fs.readdirSync(d).length) break
        fs.rmdirSync(d)
      } catch {
        break
      }
    }
  }
  return n
}

/**
 * 修复旧数据：以前按单位名建文件夹时没去掉末尾的「.」（如「XXX A.Ş.」），这种文件夹资源管理器打不开也删不掉。
 * 启动时把这类文件挪到改好名的文件夹里，并更新询价里的路径。
 */
export function repairInquiryPaths(store: Store) {
  const bad = (p: string) => p.split(/[\\/]/).slice(1, -1).some((seg) => /[. ]$/.test(seg))
  const fix = (p: string) => {
    const segs = p.split(/[\\/]/)
    return [segs[0], ...segs.slice(1, -1).map((s) => (/[. ]$/.test(s) ? clean(s) : s)), segs[segs.length - 1]].join(path.sep)
  }
  let changed = false
  const move = (p: string) => {
    if (typeof p !== 'string' || !bad(p)) return p
    const to = fix(p)
    try {
      if (fs.existsSync(p)) {
        fs.mkdirSync(path.dirname(to), { recursive: true })
        const dest = fs.existsSync(to) ? uniqueTarget(path.dirname(to), path.basename(to)) : to
        fs.renameSync(p, dest)
        for (let d = path.dirname(p); bad(d + path.sep + 'x'); d = path.dirname(d)) {
          if (fs.readdirSync(d).length) break
          fs.rmdirSync(d)
        }
        changed = true
        return dest
      }
    } catch (e) {
      console.error('修复路径失败', p, e)
      return p
    }
    changed = true
    return to
  }
  for (const x of store.inquiries) {
    for (const v of x.versions || []) v.files = (v.files || []).map(move)
    for (const q of x.quotes || []) q.files = (q.files || []).map(move)
  }
  if (changed) store.save('inquiries')
}

/**
 * 回价文件按轮次分文件夹：<回价根>/<询价>/<单位>/第N轮/文件。
 * 新拖进来的文件先放在单位文件夹，保存回价后（以及启动时整理旧数据）挪到对应轮次；改了轮次也会跟着挪。
 * 只挪工作台自己存放的文件（在「04 回价与比价」/资料库「回价文件」下，且就在单位文件夹或某一轮文件夹里）；
 * 几轮共用的同一个文件、锁定项目里的文件、挪不动（被占用）的文件都不动。返回挪动的个数。
 */
export function organizeQuoteFiles(store: Store, inquiryIds?: string[]) {
  const roots = [path.join(store.libraryDir, '回价文件')]
  for (const p of store.projects) {
    if (p.locked || !p.rootPath || !fs.existsSync(p.rootPath)) continue
    for (const d of fs.readdirSync(p.rootPath, { withFileTypes: true })) if (d.isDirectory() && /回价/.test(d.name)) roots.push(path.join(p.rootPath, d.name))
  }
  const lowRoots = roots.map((r) => path.resolve(r).toLowerCase() + path.sep)
  // 同一个文件被几条回价引用（且轮次不同）时不挪
  const rounds = new Map<string, Set<number>>()
  for (const x of store.inquiries)
    for (const q of x.quotes || [])
      for (const f of q.files || []) {
        if (typeof f !== 'string') continue
        const k = path.resolve(f).toLowerCase()
        if (!rounds.has(k)) rounds.set(k, new Set())
        rounds.get(k)!.add(Number(q.round) || 1)
      }
  const moves: { from: string; to: string }[] = []
  for (const x of store.inquiries) {
    if (inquiryIds && !inquiryIds.includes(x.id)) continue
    const p = store.projects.find((y) => y.id === x.projectId)
    if (p?.locked) continue
    for (const q of x.quotes || []) {
      const round = Number(q.round) || 1
      for (const f of q.files || []) {
        if (typeof f !== 'string' || !f) continue
        const abs = path.resolve(f)
        const low = abs.toLowerCase()
        const ri = lowRoots.findIndex((r) => low.startsWith(r))
        if (ri < 0 || (rounds.get(low)?.size || 0) > 1) continue
        const segs = abs.slice(lowRoots[ri].length).split(path.sep) // [询价, 单位, (第N轮), 文件]
        let coDir: string
        if (segs.length === 3) coDir = path.dirname(abs)
        else if (segs.length === 4 && /^第\d+轮$/.test(segs[2])) coDir = path.dirname(path.dirname(abs))
        else continue
        const dir = path.join(coDir, `第${round}轮`)
        if (path.dirname(abs).toLowerCase() === dir.toLowerCase()) continue
        try {
          if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue
          fs.mkdirSync(dir, { recursive: true })
          const to = uniqueTarget(dir, path.basename(abs))
          fs.renameSync(abs, to)
          moves.push({ from: abs, to })
          // 原来的轮次文件夹空了就删掉
          const old = path.dirname(abs)
          if (/^第\d+轮$/.test(path.basename(old)) && !fs.readdirSync(old).length) fs.rmdirSync(old)
        } catch (e) {
          console.error('按轮次整理回价文件失败', abs, e)
        }
      }
    }
  }
  // 询价、成本、项目引用、待办里记的路径一起改
  for (const m of moves) retargetAbs(store, m.from, m.to)
  return moves.length
}

/**
 * 单位资料文件按类型分文件夹：入库资料模板里的那几样（营业执照、分供方资料审查表、实地考察报告）放「入库资料」，
 * 其余（税务登记、公司简介、体系认证、商会证明……）放「其他资料」。
 * 只挪单位文件夹里「入库资料 / 其他资料 / 供应商附件（飞书导入）」下和单位根目录的文件；
 * 同一个文件被几条资料引用时，只要有一条是入库资料就放「入库资料」；项目经验或别的单位也在用的文件不挪。
 * 不传 companyIds 就整理全部（启动时跑一次，之后幂等）。返回挪动的文件数。
 */
export function organizeCompanyDocFiles(store: Store, companyIds?: string[]) {
  const base = path.resolve(store.companyDir)
  const lowBase = base.toLowerCase() + path.sep
  const managed = ['入库资料', '其他资料', '供应商附件']
  // 每个文件：被哪些单位引用、是不是入库资料、项目经验里有没有
  const refs = new Map<string, { cos: Set<string>; onboard: boolean; exp: boolean }>()
  const ref = (f: string) => {
    const k = path.resolve(f).toLowerCase()
    if (!refs.has(k)) refs.set(k, { cos: new Set(), onboard: false, exp: false })
    return refs.get(k)!
  }
  for (const c of store.companies) {
    for (const d of c.docs || [])
      for (const f of d.files || [])
        if (typeof f === 'string' && f) {
          const r = ref(f)
          r.cos.add(c.id)
          if (isOnboardType(d.type)) r.onboard = true
        }
    for (const e of c.experience || [])
      for (const f of e.files || [])
        if (typeof f === 'string' && f) {
          const r = ref(f)
          r.cos.add(c.id)
          r.exp = true
        }
  }
  const moves: { from: string; to: string }[] = []
  const oldDirs = new Set<string>()
  for (let i = 0; i < store.companies.length; i++) {
    const c = store.companies[i]
    if (companyIds && !companyIds.includes(c.id)) continue
    const map = new Map<string, string>() // 小写旧路径 → 新路径
    for (const d of c.docs || []) {
      for (const f of d.files || []) {
        if (typeof f !== 'string' || !f) continue
        const abs = path.resolve(f)
        const low = abs.toLowerCase()
        if (map.has(low) || !low.startsWith(lowBase)) continue
        const segs = abs.slice(lowBase.length).split(path.sep) // [单位文件夹, (子文件夹…), 文件]
        if (segs.length < 2 || (segs.length > 2 && !managed.includes(segs[1]))) continue
        const r = refs.get(low)!
        if (r.exp || r.cos.size > 1) continue
        const dir = path.join(base, segs[0], r.onboard ? '入库资料' : '其他资料')
        if (path.dirname(abs).toLowerCase() === dir.toLowerCase()) continue
        try {
          if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue
          fs.mkdirSync(dir, { recursive: true })
          const to = uniqueTarget(dir, path.basename(abs))
          fs.renameSync(abs, to)
          map.set(low, to)
          moves.push({ from: abs, to })
          oldDirs.add(path.dirname(abs))
        } catch (e) {
          console.error('按类型整理单位资料失败', abs, e)
        }
      }
    }
    if (!map.size) continue
    const fix = (f: any) => (typeof f === 'string' ? map.get(path.resolve(f).toLowerCase()) || f : f)
    store.companies[i] = { ...c, docs: (c.docs || []).map((d: any) => ({ ...d, files: (d.files || []).map(fix) })) }
  }
  if (!moves.length) return 0
  store.save('companies')
  // 挪空了的旧文件夹（飞书导入时一家一个子文件夹）删掉，往上清到单位文件夹为止
  for (const d of [...oldDirs].sort((a, b) => b.length - a.length)) {
    let cur = d
    while (cur.toLowerCase().startsWith(lowBase) && cur.slice(lowBase.length).split(path.sep).length > 1) {
      try {
        if (fs.readdirSync(cur).length) break
        fs.rmdirSync(cur)
      } catch {
        break
      }
      cur = path.dirname(cur)
    }
  }
  // 待办、资料库引用、询价里记的路径一起改
  for (const m of moves) retargetAbs(store, m.from, m.to)
  return moves.length
}

export { toUsd }

/** 每家取最新一轮，按价格排序（币种不同时按折合 USD） */
export function latestQuotes(x: any) {
  const m = new Map<string, any>()
  for (const r of [...(x.quotes || [])].sort((a, b) => (Number(a.round) || 0) - (Number(b.round) || 0) || String(a.date).localeCompare(String(b.date)))) m.set(r.companyId, r)
  const list = [...m.values()]
  const sameCur = new Set(list.map((r) => r.currency)).size <= 1
  const key = (r: any) => (sameCur ? Number(r.amount) : toUsd(r) ?? Infinity)
  return list.sort((a, b) => key(a) - key(b))
}

export function companyStats(store: Store, id: string) {
  let sends = 0
  let quotes = 0
  let last = ''
  for (const q of store.inquiries) {
    sends += (q.sends || []).filter((x: any) => x.companyId === id).length
    const r = (q.quotes || []).filter((x: any) => x.companyId === id)
    if (r.length) quotes++
    for (const x of r) if (x.date > last) last = x.date
  }
  return { sends, quotes, lastQuote: last }
}

/** 报价有效期：从报价日期起 n 天；工作日跳过周六、周日 */
export function validToFrom(date: string, days: number, type: '工作日' | '日历日' = '日历日') {
  const d = new Date((date || new Date().toISOString().slice(0, 10)) + 'T00:00:00Z')
  if (type === '工作日') {
    let left = days
    while (left > 0) {
      d.setUTCDate(d.getUTCDate() + 1)
      const w = d.getUTCDay()
      if (w !== 0 && w !== 6) left--
    }
  } else d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** 回价里会用到的字段（界面和 AI 共用一套） */
export const QUOTE_FIELDS = ['amount', 'currency', 'rate', 'date', 'round', 'tax', 'taxRate', 'amountWithTax', 'quoteNo', 'versionNo', 'leadDays', 'validTo', 'payment', 'scopeNote', 'deviation', 'channel', 'verify', 'issues', 'note'] as const

/** 收到回价后：对应发包改为「已回价」，全部回齐（没有「已发送」的了）时询价改为「比价中」 */
export function afterQuote(x: any, companyId: string) {
  x.sends = (x.sends || []).map((s: any) => (s.companyId === companyId && s.status !== '已回价' ? { ...s, status: '已回价' } : s))
  if (x.sends.length && x.sends.every((s: any) => s.status !== '已发送') && ['编制中', '询价中'].includes(x.status)) x.status = '比价中'
}

/**
 * 询价用途（投标询价 / 履约采购）在创建时定下来：项目后来中标进入履约，之前的投标询价也不该突然冒出合规提示。
 * 老数据没有这个字段的，按项目现在的阶段补上一次。
 */
export function ensureInquiryPurpose(store: Store) {
  let n = 0
  for (const x of store.inquiries) {
    if (x.purpose) continue
    x.purpose = purposeOf(x, store.projects.find((p) => p.id === x.projectId), store.settings)
    n++
  }
  if (n) store.save('inquiries')
  return n
}
