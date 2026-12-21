import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import { renameProjectRefs } from './memo'
import { afterProjectRename, norm, onDataChanged, relinkProject, retargetAbs } from './shared'

// 附件记的是完整路径。上级文件夹在资源管理器里改了名，路径就失效了；
// 打开附件时在原来的位置旁边找改名后的文件夹，认准了就把记着旧路径的地方一起改过去。

const under = (p: string, dir: string) => {
  const a = norm(p)
  const b = norm(dir)
  return a === b || a.startsWith(b.endsWith(path.sep) ? b : b + path.sep)
}

/** 数据里记着的所有本地完整路径（询价、待办、履约成本、资料库、项目引用） */
function storedPaths(store: Store) {
  const out = new Set<string>()
  const walk = (o: any) => {
    if (typeof o === 'string') {
      if (/^[a-z]:[\\/]|^\\\\/i.test(o) && !o.includes('\n')) out.add(path.resolve(o))
    } else if (o && typeof o === 'object') Object.values(o).forEach(walk)
  }
  walk(store.inquiries)
  for (const t of store.todos) walk((t as any).files)
  for (const c of store.costs) for (const k of (c as any).packages || []) walk(k.files)
  for (const x of store.library) walk((x as any).ref)
  for (const p of store.projects) walk(store.meta(p.id).refs)
  return [...out]
}

/**
 * 找回一个失效的路径，返回现在的路径；认不准时返回 null（宁可提示找不到，也不接错文件）。
 * 认准的条件：改名的那一层旁边，只有一个文件夹里有同样的文件，而且它没有被别的记录用着。
 */
export function locateMoved(store: Store, p: string): string | null {
  if (!p || !path.isAbsolute(p)) return null
  const file = path.resolve(p)
  if (fs.existsSync(file)) return file

  // 整个项目文件夹改了名：走项目自己的找回办法
  const proj = store.projects.find((x) => x.rootPath && under(file, x.rootPath))
  if (proj && !fs.existsSync(proj.rootPath)) {
    const oldRoot = path.resolve(proj.rootPath)
    if (!relinkProject(store, proj).relinked) return null
    onDataChanged()
    return locateMoved(store, path.join(proj.rootPath, file.slice(oldRoot.length)))
  }

  // 从下往上找到第一层还在的文件夹，它下面那一层就是被改名的
  let gone = file
  while (!fs.existsSync(path.dirname(gone))) {
    const up = path.dirname(gone)
    if (up === gone) return null
    gone = up
  }
  // 文件自己改了名，没有可靠的依据认出来
  if (gone === file) return null

  const parent = path.dirname(gone)
  const stored = storedPaths(store)
  // 只找回软件里记着的路径，别的不猜
  if (!stored.some((x) => norm(x) === norm(file))) return null
  const wanted = stored.filter((x) => x !== gone && under(x, gone)).map((x) => x.slice(gone.length))
  const rest = file.slice(gone.length)
  let dirs: string[]
  try {
    dirs = fs.readdirSync(parent, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(parent, d.name))
  } catch {
    return null
  }
  const hits = dirs
    .filter((d) => fs.existsSync(d + rest) && !stored.some((x) => under(x, d)))
    .map((d) => ({ d, n: wanted.filter((w) => fs.existsSync(d + w)).length }))
    .sort((a, b) => b.n - a.n)
  if (!hits.length || (hits[1] && hits[1].n === hits[0].n)) return null

  const to = hits[0].d
  if (proj) {
    const rel = (x: string) => path.relative(proj.rootPath, x).split(path.sep).join('/')
    const [a, b] = [rel(gone), rel(to)]
    renameProjectRefs(store, proj.id, a, b)
    // 新文件夹上已经写了备注的，不用旧备注盖掉
    const noted = Object.keys(store.meta(proj.id).nodes).some((k) => k === b || k.startsWith(b + '/'))
    if (noted) retargetAbs(store, gone, to)
    else afterProjectRename(store, proj.id, a, b, gone, to)
  } else retargetAbs(store, gone, to)
  onDataChanged()
  return to + rest
}

/** 打开 / 定位附件前用：失效了先试着找回，找不到就报清楚 */
export function mustLocate(store: Store, p: string) {
  const r = locateMoved(store, p)
  if (!r) throw new Error('找不到：' + p + '（可能在资源管理器里改了名、挪走或删除了）')
  return r
}
