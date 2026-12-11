import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import { compileHide, scanTree } from './files'
import { listPages } from './kb'
import { flowText } from './flow'

// 界面（ipc.ts）和 AI 接口（mcp.ts）共用的辅助函数

/** 每个项目的文件名清单，用于全局搜索 */
export const fileIndex = new Map<string, { rel: string; name: string; dir: boolean }[]>()

export function hidePatterns(store: Store) {
  const s = store.settings
  return [...s.hideGroups.filter((g: any) => g.enabled).flatMap((g: any) => g.patterns), ...(s.customHide || [])]
}

export function upsert(list: any[], item: any) {
  const now = new Date().toISOString()
  const i = list.findIndex((x) => x.id === item.id)
  if (i >= 0) list[i] = { ...list[i], ...item, updatedAt: now }
  else list.push({ createdAt: now, ...item, updatedAt: now })
}

export function projectRoot(store: Store, id: string) {
  const p = store.projects.find((x) => x.id === id)
  if (!p) throw new Error('找不到项目：' + id)
  if (!p.rootPath) throw new Error('项目还没有关联文件夹')
  return p.rootPath as string
}

/**
 * 引用指向的文件现在还在不在、多大、什么时候改的。
 * 引用的是文件夹时，把里面的子文件夹和文件也读出来（tree），导图里可以一层层展开
 */
export function refStatus(refs: any[], isHidden: (name: string, isDir: boolean) => boolean = () => false) {
  return refs.map((r) => {
    try {
      const st = fs.statSync(r.path)
      if (!st.isDirectory()) return { ...r, exists: true, dir: false, size: st.size, mtime: st.mtimeMs }
      const t = scanTree(r.path, isHidden, {}, false, 3000)
      return { ...r, exists: true, dir: true, size: 0, mtime: t.tree.mtime, fileCount: t.tree.fileCount, tree: t.tree.children, truncated: t.truncated }
    } catch {
      return { ...r, exists: false }
    }
  })
}

/** 所有项目里加了星标的文件 / 文件夹（侧栏「星标文件」） */
export function listStars(store: Store) {
  const out: { projectId: string; projectName: string; rel: string; name: string; dir: boolean; exists: boolean }[] = []
  for (const p of store.projects) {
    const m = store.metaView(p.id)
    for (const [rel, n] of Object.entries<any>(m.nodes || {})) {
      if (!n?.starred || !rel) continue
      let dir = false
      let exists = false
      if (p.rootPath) {
        try {
          dir = fs.statSync(path.join(p.rootPath, rel)).isDirectory()
          exists = true
        } catch {}
      }
      out.push({ projectId: p.id, projectName: p.name, rel, name: rel.split('/').pop()!, dir, exists })
    }
  }
  return out
}

export function scanProject(store: Store, id: string, showHidden = false) {
  const p = store.projects.find((x) => x.id === id)
  let relinked = false
  if (p?.rootPath && !fs.existsSync(p.rootPath)) {
    const r = relinkProject(store, p)
    if (!r.relinked) return { exists: false, root: p.rootPath, candidates: r.candidates }
    relinked = true
  }
  const root = projectRoot(store, id)
  if (!fs.existsSync(root)) return { exists: false, root, candidates: [] }
  // 记下文件夹身份，以后在资源管理器里改了名也能自动找回
  if (p && !p.rootId) {
    p.rootId = folderId(root)
    if (p.rootId) store.save('projects')
  }
  const meta = store.meta(id)
  const isHidden = compileHide(hidePatterns(store))
  const r = scanTree(root, isHidden, meta.nodes, showHidden)
  fileIndex.set(id, r.flat)
  return { exists: true, root, relinked, meta, refs: refStatus(meta.refs, isHidden), ...r }
}

export const norm = (p: string) => path.resolve(p).toLowerCase()

/**
 * 项目锁定（合同签完、资料归档后防误操作）：锁定的项目里不能新建、改名、移动、删除、拖入文件，
 * 也不能改引用；打开、查看、备注、星标照常。界面和 AI 接口改文件前都先过这一关。
 */
export function assertUnlocked(store: Store, id?: string | null) {
  const p = id ? store.projects.find((x) => x.id === id) : null
  if (p?.locked) throw new Error(`项目「${p.name}」已锁定，只能查看。要修改请先到项目页点「已锁定」解锁`)
}
/** 这个绝对路径落在哪个已锁定项目的文件夹里（没有就是 undefined） */
export function lockedProjectOf(store: Store, absPath: string) {
  const a = norm(absPath)
  return store.projects.find((p) => p.locked && p.rootPath && (a === norm(p.rootPath) || a.startsWith(norm(p.rootPath) + path.sep)))
}

/** 删除 / 改名 / 移动前的检查：不能是项目根文件夹本身（「.」「a/..」这类写法也会解析成根目录） */
export function assertNotRoot(store: Store, id: string, absPath: string) {
  if (norm(absPath) === norm(projectRoot(store, id))) throw new Error('不能对项目根文件夹本身做这个操作')
}

/**
 * 项目里的文件 / 文件夹改名或移动之后：备注、颜色、挂在它下面的引用跟着走，
 * 所有项目里指向它的引用改路径，备忘录和流程里的引用也改过去。
 */
export function afterProjectRename(store: Store, id: string, oldRel: string, newRel: string, fromAbs: string, toAbs: string) {
  const meta = store.meta(id)
  for (const k of Object.keys(meta.nodes)) {
    if (k === oldRel || k.startsWith(oldRel + '/')) {
      meta.nodes[newRel + k.slice(oldRel.length)] = meta.nodes[k]
      delete meta.nodes[k]
    }
  }
  for (const r of meta.refs) {
    if (r.parentRel === oldRel || String(r.parentRel).startsWith(oldRel + '/')) r.parentRel = newRel + r.parentRel.slice(oldRel.length)
  }
  store.saveMeta(id, meta)
  retargetAbs(store, fromAbs, toAbs)
}

/**
 * 某个文件夹换了位置（改名 / 移动 / 项目文件夹重新关联）后，把记着它绝对路径的地方一起改掉：
 * 各项目里挂的引用、询价里的询价文件和回价文件
 */
export function retargetAbs(store: Store, fromAbs: string, toAbs: string) {
  const a = norm(fromAbs)
  if (!a || a === norm(toAbs)) return
  const fix = (s: string) => {
    const n = norm(s)
    return n === a || n.startsWith(a + path.sep) ? path.join(toAbs, path.resolve(s).slice(path.resolve(fromAbs).length)) : s
  }
  for (const p of store.projects) {
    const m = store.meta(p.id)
    let changed = false
    for (const r of m.refs) {
      const nw = fix(r.path)
      if (nw !== r.path) {
        r.path = nw
        r.name = path.basename(nw)
        changed = true
      }
    }
    if (changed) store.saveMeta(p.id, m)
  }
  let inqChanged = false
  const walk = (o: any): any => {
    if (typeof o === 'string') {
      if (!/^[a-z]:[\\/]|^\\\\/i.test(o)) return o
      const nw = fix(o)
      if (nw !== o) inqChanged = true
      return nw
    }
    if (Array.isArray(o)) return o.map(walk)
    if (o && typeof o === 'object') {
      for (const k of Object.keys(o)) o[k] = walk(o[k])
      return o
    }
    return o
  }
  store.inquiries = store.inquiries.map(walk)
  if (inqChanged) store.save('inquiries')
  /** 一组关联文件（{ path, name }）里指向旧位置的改过去，返回有没有改动 */
  const fixLinks = (files: { path: string; name: string }[] | undefined) => {
    let changed = false
    for (const f of files || []) {
      const nw = fix(f.path)
      if (nw !== f.path) {
        f.path = nw
        f.name = path.basename(nw)
        changed = true
      }
    }
    return changed
  }
  // 待办里关联的文件 / 文件夹
  let todoChanged = false
  for (const t of store.todos) if (fixLinks(t.files)) todoChanged = true
  if (todoChanged) {
    store.save('todos')
    onDataChanged()
  }
  // 履约成本里合同包引用的文件 / 文件夹
  let costChanged = false
  for (const c of store.costs) for (const pk of c.packages || []) if (fixLinks(pk.files)) costChanged = true
  if (costChanged) {
    store.save('costs')
    onDataChanged()
  }
  // 资料库里引用的原文件
  let libChanged = false
  for (const x of store.library) {
    if (!x.ref) continue
    const nw = fix(x.ref)
    if (nw !== x.ref) {
      x.ref = nw
      libChanged = true
    }
  }
  if (libChanged) {
    store.save('library')
    onDataChanged()
  }
}

/** 主进程里改了界面正在显示的数据（如待办里的文件路径）时通知界面重新读取；ipc.ts 里接上 */
export let onDataChanged = () => {}
export function setOnDataChanged(f: () => void) {
  onDataChanged = f
}

/** 文件夹的身份（Windows 上改名、同盘移动都不变），用来找回被改名的项目文件夹 */
export function folderId(dir: string) {
  try {
    const st = fs.statSync(dir, { bigint: true })
    return st.isDirectory() ? `${st.dev}:${st.ino}` : ''
  } catch {
    return ''
  }
}

/**
 * 项目文件夹找不到时：在原来的上级文件夹里按身份找（在资源管理器里改了名）。找到就自动改过来。
 * 找不到时返回同级的几个候选文件夹（没被别的项目用的、最近改过的在前），给界面让用户点选。
 */
export function relinkProject(store: Store, p: any): { relinked: boolean; candidates: string[] } {
  const old = p?.rootPath
  if (!old || fs.existsSync(old)) return { relinked: false, candidates: [] }
  const parent = path.dirname(old)
  const used = new Set(store.projects.filter((x) => x.id !== p.id && x.rootPath).map((x) => norm(x.rootPath)))
  const subdirs = (base: string) => {
    try {
      return fs
        .readdirSync(base, { withFileTypes: true })
        .filter((d) => d.isDirectory() && !used.has(norm(path.join(base, d.name))))
        .map((d) => path.join(base, d.name))
    } catch {
      return []
    }
  }
  // 候选只列原来的上级文件夹里的；按身份找时再加上设置里的「项目根目录」（挪到那里也能找回）
  const dirs = subdirs(parent)
  if (p.rootId) {
    const root = store.settings?.projectsRoot
    const more = root && norm(root) !== norm(parent) ? subdirs(root) : []
    const hit = [...dirs, ...more].find((d) => folderId(d) === p.rootId)
    if (hit) {
      p.rootPath = hit
      store.save('projects')
      retargetAbs(store, old, hit)
      return { relinked: true, candidates: [] }
    }
  }
  const mtime = (d: string) => {
    try {
      return fs.statSync(d).mtimeMs
    } catch {
      return 0
    }
  }
  return { relinked: false, candidates: dirs.sort((x, y) => mtime(y) - mtime(x)).slice(0, 6) }
}

export const stripHtml = (h: string) =>
  String(h || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

export function searchAll(store: Store, query: string) {
  const q = (query || '').trim().toLowerCase()
  if (!q) return { projects: [], todos: [], files: [], notes: [], contacts: [], library: [], pages: [], flows: [], companies: [], inquiries: [] }
  const has = (s: any) => String(s || '').toLowerCase().includes(q)
  const projects = store.projects.filter((p) => has(p.name) || has(p.code) || has(p.client) || has(p.location) || has(p.description)).slice(0, 10)
  const todos = store.todos.filter((t) => has(t.title) || has(t.note)).slice(0, 10)
  const contacts = store.contacts.filter((c) => has(c.name) || has(c.org) || has(c.title) || has(c.phone) || (c.tags || []).some(has)).slice(0, 10)
  const files: any[] = []
  const notes: any[] = []
  for (const p of store.projects) {
    for (const f of fileIndex.get(p.id) || []) {
      if (files.length >= 40) break
      if (has(f.name)) files.push({ projectId: p.id, projectName: p.name, ...f })
    }
    const meta = store.metaView(p.id)
    for (const [rel, m] of Object.entries<any>(meta.nodes || {})) {
      if (m.note && has(m.note)) notes.push({ projectId: p.id, projectName: p.name, rel, note: m.note })
    }
  }
  // 单位：中英文名、产品、专业、城市；询价：名称、专业、项目、范围
  const companies = store.companies
    .filter((c) => has(c.name) || has(c.enName) || has(c.shortName) || has(c.products) || has(c.city) || (c.specialties || []).some(has))
    .slice(0, 10)
    .map((c) => ({ id: c.id, name: c.name, sub: [c.unitType, c.category, (c.specialties || []).slice(0, 3).join('、'), c.city].filter(Boolean).join(' · ') }))
  const inquiries = store.inquiries
    .filter((x) => has(x.name) || has(x.discipline) || has(x.projectName) || has(x.scope))
    .slice(0, 10)
    .map((x) => ({ id: x.id, name: x.name, sub: [x.status, x.projectName || store.projects.find((p) => p.id === x.projectId)?.name, x.deadline && '截止 ' + x.deadline].filter(Boolean).join(' · ') }))
  const library = store.library.filter((x) => has(x.name) || has(x.code) || has(x.note) || (x.tags || []).some(has)).slice(0, 10)
  const pages = listPages(store)
    .filter((p) => !p.deletedAt)
    .map((p) => ({ id: p.id, title: p.title, text: stripHtml(p.html) }))
    .filter((p) => has(p.title) || has(p.text))
    .slice(0, 10)
    .map((p) => {
      const i = p.text.toLowerCase().indexOf(q)
      return { id: p.id, title: p.title, snippet: i >= 0 ? p.text.slice(Math.max(0, i - 15), i + 40).trim() : '' }
    })
  const flows = store.flows
    .map((f) => ({ f, text: flowText(f) }))
    .filter((x) => has(x.text))
    .slice(0, 10)
    .map(({ f, text }) => {
      const i = text.toLowerCase().indexOf(q)
      return { id: f.id, name: f.name || '未命名流程', snippet: i >= 0 ? text.slice(Math.max(0, i - 15), i + 40).trim() : '' }
    })
  return { projects, todos, files, notes: notes.slice(0, 20), contacts, library, pages, flows, companies, inquiries }
}
