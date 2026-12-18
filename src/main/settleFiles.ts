import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import type { CostPackage, FileLink } from '../shared/types'
import { uniqueTarget } from './files'
import { assertUnlocked } from './shared'
import { clean, cleanFileName } from './procure'

// 结算单归档：复制到项目文件夹里这个合同包的文件夹下「结算/<期次>」，界面和 AI 接口共用。

const inside = (dir: string, p: string) => {
  const a = path.resolve(dir).toLowerCase()
  const b = path.resolve(p).toLowerCase()
  return b === a || b.startsWith(a + path.sep)
}

/**
 * 合同包的文件夹：看合同包引用的文件（合同、采购报告…）落在项目里哪个文件夹，取项目下两层（如「04 采购流程及分包合同/土耳其SIRO电气工程」），
 * 引用最多的那个；没有引用文件时，放到项目里名字带「合同」或「采购」的文件夹下，以合同包名称建一个。
 */
export function pkgFolder(root: string, k: CostPackage) {
  const count = new Map<string, number>()
  for (const f of k.files || []) {
    if (!f?.path || !inside(root, f.path)) continue
    const rel = path.relative(root, f.dir ? f.path : path.dirname(f.path)).split(path.sep).filter(Boolean)
    if (rel.length < 2) continue
    const key = path.join(root, rel[0], rel[1])
    count.set(key, (count.get(key) || 0) + 1)
  }
  const best = [...count.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]
  if (best && fs.existsSync(best)) return best
  const top = fs.existsSync(root) ? fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()) : []
  const hit = top.find((d) => /合同/.test(d.name)) || top.find((d) => /采购/.test(d.name))
  return path.join(root, hit ? hit.name : '结算', clean(k.name || '未命名合同包'))
}

/** 合同包文件夹里的「结算」文件夹：已有名字带「结算」的就用它；其他子文件夹按「01采购申请…05合同签订」编号时，接着编号（如「06结算」） */
export function settleFolder(root: string, k: CostPackage) {
  const base = pkgFolder(root, k)
  const subs = fs.existsSync(base) ? fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name) : []
  const has = subs.find((n) => /结算/.test(n))
  if (has) return path.join(base, has)
  const nums = subs.map((n) => /^(\d{2})\D/.exec(n)?.[1]).filter(Boolean).map(Number)
  return path.join(base, nums.length ? String(Math.max(...nums) + 1).padStart(2, '0') + '结算' : '结算')
}

/** 一期结算单的文件夹名：期次，没有期次用日期 */
const periodName = (no?: string, date?: string) => clean([no, date].filter(Boolean).join(' ') || '未编号')

/** 把文件复制进这一期的结算文件夹，返回文件引用；已经在结算文件夹里的不再复制 */
export function storeSettleFiles(store: Store, projectId: string, k: CostPackage, period: { no?: string; date?: string }, paths: string[]): FileLink[] {
  assertUnlocked(store, projectId)
  const p = store.projects.find((x) => x.id === projectId)
  const root = p?.rootPath && fs.existsSync(p.rootPath) ? p.rootPath : null
  const sdir = root ? settleFolder(root, k) : path.join(store.libraryDir, '结算单', clean(k.name || '未命名合同包'))
  const dir = path.join(sdir, periodName(period.no, period.date))
  const out: FileLink[] = []
  const missing: string[] = []
  for (const src of paths || []) {
    if (!src || !fs.existsSync(src) || !fs.statSync(src).isFile()) {
      missing.push(src)
      continue
    }
    if (inside(sdir, src)) {
      out.push({ path: src, name: path.basename(src) })
      continue
    }
    fs.mkdirSync(dir, { recursive: true })
    const target = uniqueTarget(dir, cleanFileName(path.basename(src)))
    fs.copyFileSync(src, target)
    out.push({ path: target, name: path.basename(target) })
  }
  if (missing.length && !out.length) throw new Error('找不到文件：' + missing.join('、'))
  return out
}

/** 打开这个合同包的结算文件夹（没有就先建） */
export function settleDirOf(store: Store, projectId: string, k: CostPackage) {
  const p = store.projects.find((x) => x.id === projectId)
  const dir = p?.rootPath && fs.existsSync(p.rootPath) ? settleFolder(p.rootPath, k) : path.join(store.libraryDir, '结算单', clean(k.name || '未命名合同包'))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}
