import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import { uniqueTarget } from './files'
import { newId, safeFileName } from '../shared/util'

// 资料库：跨项目的规范标准、报告模板、收集的数据、影像资料。
// 导入时把文件复制进「资料库文件夹」，按类型放在子文件夹里；原文件以后移动、删除都不影响。

const STD_RE =
  /^\s*((?:GB\/T|GB\/Z|GB|CJJ\/T|CJJ|JGJ\/T|JGJ|SL\/T|SL|DB\d*\/T|DB\d*|CJ\/T|CJ|HJ|JTG\/T|JTG|JTJ|TB|DL\/T|DL|NB\/T|NB|CECS|T\/[A-Z]+)\s*[\d.]+\s*[-—–]\s*(?:\d{4}|\d{2}))(?!\d)\s*[-_—]?\s*(.*)$/i

/** 从文件名里认出规范编号，如「GB 50201-2014 防洪标准.pdf」 */
export function parseName(filename: string) {
  const stem = filename.replace(/\.[^.]+$/, '')
  const m = STD_RE.exec(stem)
  if (!m) return { code: '', name: stem }
  return { code: m[1].replace(/\s+/g, ' ').replace(/[—–]/g, '-').trim(), name: m[2].trim() || m[1].trim() }
}


function walkFiles(p: string, out: string[] = []) {
  const st = fs.statSync(p)
  if (st.isFile()) out.push(p)
  else if (st.isDirectory()) for (const e of fs.readdirSync(p)) walkFiles(path.join(p, e), out)
  return out
}

// 资料有两种：
// - 复制进来的：file 是资料库文件夹里的相对路径（a/b/c.pdf），所在文件夹就是它的目录
// - 引用：ref 是原文件的完整路径（如项目里的回价文件），文件不复制；dir 是它挂在资料库哪个文件夹下
export function libAbs(store: Store, item: any) {
  return item.ref ? String(item.ref) : path.join(store.libraryDir, item.file)
}

/** 资料挂在哪个文件夹（相对资料库文件夹，用 / 分隔；根目录是空串） */
export function folderOf(item: any) {
  if (item.ref) return String(item.dir || '')
  const f = String(item.file || '')
  return f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''
}


/** 检查并规范资料库里的文件夹相对路径，返回 { rel, abs } */
export function libDir(store: Store, rel: string) {
  const r = String(rel || '')
    .split(/[\\/]+/)
    .map((s) => s.trim())
    .filter(Boolean)
  if (r.some((s) => s === '.' || s === '..')) throw new Error('文件夹路径不对')
  if (r.length && MANAGED.test(r[0])) throw new Error(`「${r[0]}」是别的功能在用的文件夹`)
  const abs = path.resolve(store.libraryDir, ...r)
  const root = path.resolve(store.libraryDir)
  if (abs !== root && !abs.toLowerCase().startsWith(root.toLowerCase() + path.sep)) throw new Error('文件夹不在资料库里')
  return { rel: r.join('/'), abs }
}

const typeOfDir = (store: Store, dir: string) => typeOfRel(store, dir + '/x')

/** 导入的目标：指定了文件夹就放进那个文件夹（类型按顶层文件夹认），否则放进类型的文件夹 */
function target(store: Store, typeId: string, dir?: string) {
  const types = store.settings.libraryTypes || []
  if (dir) {
    const d = libDir(store, dir)
    const t = typeOfDir(store, d.rel) || types.find((x: any) => x.id === typeId) || types[0]
    return { ...d, type: t }
  }
  const t = types.find((x: any) => x.id === typeId) || types[0]
  return { ...libDir(store, safeFileName(t?.name || '其他资料')), type: t }
}

function newItem(store: Store, srcName: string, type: any, extra: any) {
  const { code, name } = parseName(srcName)
  const now = new Date().toISOString()
  return { id: newId(), name, code, type: type?.id, date: '', tags: [], status: '现行', supersededBy: '', note: '', createdAt: now, updatedAt: now, ...extra }
}

/** 复制进资料库。拖进来的文件夹保留里面的子文件夹结构 */
export function importToLibrary(store: Store, paths: string[], typeId: string, dir?: string) {
  const t = target(store, typeId, dir)
  fs.mkdirSync(t.abs, { recursive: true })
  const added: any[] = []
  const add = (src: string, dest: string) => {
    fs.copyFileSync(src, dest)
    added.push(newItem(store, path.basename(src), t.type, { file: path.relative(store.libraryDir, dest).split(path.sep).join('/'), size: fs.statSync(dest).size }))
  }
  for (const p of paths) {
    const st = fs.statSync(p)
    if (st.isFile()) add(p, uniqueTarget(t.abs, path.basename(p)))
    else if (st.isDirectory()) {
      const base = uniqueTarget(t.abs, path.basename(p))
      for (const f of walkFiles(p)) {
        if (JUNK.test(path.basename(f))) continue
        const dest = path.join(base, path.relative(p, f))
        fs.mkdirSync(path.dirname(dest), { recursive: true })
        add(f, dest)
      }
    }
  }
  store.library.push(...added)
  store.save('library')
  return added
}

/** 引用：不复制，记原文件的路径（原文件改名 / 挪动由工作台做时会跟着改；被删了会标「原文件已不在」） */
export function addLibraryRefs(store: Store, paths: string[], typeId: string, dir?: string) {
  const t = target(store, typeId, dir)
  const added: any[] = []
  for (const p of paths.flatMap((x) => walkFiles(x))) {
    const abs = path.resolve(p)
    if (JUNK.test(path.basename(abs))) continue
    // 已经是资料库里的文件，或者同一个文件夹下已经引用过，就不重复加
    const inLib = abs.toLowerCase().startsWith(path.resolve(store.libraryDir).toLowerCase() + path.sep)
    if (inLib) throw new Error(`「${path.basename(abs)}」本来就在资料库文件夹里，不用引用`)
    if (store.library.some((x) => x.ref && path.resolve(x.ref).toLowerCase() === abs.toLowerCase() && folderOf(x) === t.rel)) continue
    added.push(newItem(store, path.basename(abs), t.type, { ref: abs, dir: t.rel, file: '', size: fs.statSync(abs).size }))
  }
  store.library.push(...added)
  store.save('library')
  return added
}

/** 资料库里的所有文件夹（相对路径，含各类型的文件夹，不含别的功能管理的文件夹） */
export function listLibraryFolders(store: Store) {
  const out = new Set<string>()
  for (const t of store.settings.libraryTypes || []) out.add(safeFileName(t.name))
  const root = store.libraryDir
  const walk = (rel: string) => {
    let es: fs.Dirent[] = []
    try {
      es = fs.readdirSync(path.join(root, rel), { withFileTypes: true })
    } catch {
      return
    }
    for (const e of es) {
      if (!e.isDirectory() || JUNK.test(e.name)) continue
      if (!rel && MANAGED.test(e.name)) continue
      const r = rel ? rel + '/' + e.name : e.name
      out.add(r)
      walk(r)
    }
  }
  if (fs.existsSync(root)) walk('')
  // 引用挂在的文件夹（文件夹被删了也要能看到这些引用）
  for (const x of store.library) if (x.ref && x.dir) out.add(String(x.dir))
  return [...out].sort((a, b) => a.localeCompare(b, 'zh'))
}

export function createLibraryFolder(store: Store, parent: string, name: string) {
  const n = safeFileName(String(name || '').trim())
  if (!n) throw new Error('文件夹名不能为空')
  const p = libDir(store, parent)
  if (!p.rel) throw new Error('请在某个类型下建文件夹')
  const d = libDir(store, p.rel + '/' + n)
  if (fs.existsSync(d.abs)) throw new Error(`已经有「${n}」了`)
  fs.mkdirSync(d.abs, { recursive: true })
  return d.rel
}

const under = (f: string, dir: string) => f.toLowerCase() === dir.toLowerCase() || f.toLowerCase().startsWith(dir.toLowerCase() + '/')

/** 子文件夹改名：资料的路径、引用挂的位置一起改。顶层文件夹是类型，走 renameLibraryType */
export function renameLibraryFolder(store: Store, rel: string, name: string) {
  const from = libDir(store, rel)
  if (!from.rel.includes('/')) {
    const t = typeOfDir(store, from.rel)
    if (!t) throw new Error('找不到这个文件夹对应的类型')
    renameLibraryType(store, t.id, name)
    return safeFileName(String(name).trim())
  }
  const n = safeFileName(String(name || '').trim())
  if (!n) throw new Error('文件夹名不能为空')
  const to = libDir(store, from.rel.slice(0, from.rel.lastIndexOf('/')) + '/' + n)
  if (to.rel === from.rel) return to.rel
  if (fs.existsSync(to.abs) && to.rel.toLowerCase() !== from.rel.toLowerCase()) throw new Error(`已经有「${n}」了`)
  if (fs.existsSync(from.abs)) fs.renameSync(from.abs, to.abs)
  for (const x of store.library) {
    if (x.ref) {
      if (under(String(x.dir || ''), from.rel)) x.dir = to.rel + String(x.dir).slice(from.rel.length)
    } else if (under(String(x.file), from.rel)) x.file = to.rel + String(x.file).slice(from.rel.length)
  }
  store.save('library')
  return to.rel
}

/** 删子文件夹：里面不能还有资料（含引用）或没登记的文件 */
export function deleteLibraryFolder(store: Store, rel: string) {
  const d = libDir(store, rel)
  if (!d.rel.includes('/')) throw new Error('顶层文件夹是资料类型，在类型上右键「删除类型」')
  const n = store.library.filter((x) => under(folderOf(x), d.rel)).length
  if (n) throw new Error(`文件夹里还有 ${n} 份资料，先挪走或删掉`)
  if (fs.existsSync(d.abs)) {
    const left = walkFiles(d.abs).filter((f) => !JUNK.test(path.basename(f)))
    if (left.length) throw new Error(`文件夹里还有 ${left.length} 个没登记的文件，先点「刷新」登记或在资源管理器里处理`)
    fs.rmSync(d.abs, { recursive: true, force: true })
  }
}

/** 把资料挪到另一个文件夹：复制进来的文件跟着挪，引用只改挂的位置；类型按顶层文件夹改 */
export function moveLibraryItems(store: Store, ids: string[], dir: string) {
  const d = libDir(store, dir)
  if (!d.rel) throw new Error('请选一个类型下的文件夹')
  const t = typeOfDir(store, d.rel)
  const errs: string[] = []
  for (const id of ids) {
    const x = store.library.find((i) => i.id === id)
    if (!x || folderOf(x) === d.rel) continue
    if (x.ref) x.dir = d.rel
    else {
      const src = libAbs(store, x)
      try {
        fs.mkdirSync(d.abs, { recursive: true })
        const dest = uniqueTarget(d.abs, path.basename(src))
        fs.renameSync(src, dest)
        x.file = path.relative(store.libraryDir, dest).split(path.sep).join('/')
      } catch (e: any) {
        errs.push(`${x.name}（${e?.code === 'EBUSY' || e?.code === 'EPERM' ? '文件正被别的程序打开' : e?.message || e}）`)
        continue
      }
    }
    if (t) x.type = t.id
    x.updatedAt = new Date().toISOString()
  }
  store.save('library')
  if (errs.length) throw new Error('下面几份没挪动：' + errs.join('；'))
}

// 资料库文件夹里不算资料的文件：系统文件、Office 临时文件、下载 / 上传中的半成品
const JUNK = /^(desktop\.ini|thumbs\.db|\.ds_store)$|^~\$|^\.|\.(tmp|partial|crdownload|part)$|\.baiduyun\.(uploading|downloading)\.cfg$/i

// 资料库文件夹下由别的功能管理的子文件夹：没关联项目的询价 / 回价文件、旧版的供应商资料。不算资料库的资料
const MANAGED = /^(询价文件|回价文件|供应商资料)$/

function listLibraryFiles(root: string) {
  const out: { rel: string; size: number }[] = []
  if (!fs.existsSync(root)) return out
  const walk = (rel: string) => {
    for (const e of fs.readdirSync(path.join(root, rel), { withFileTypes: true })) {
      if (JUNK.test(e.name)) continue
      if (!rel && e.isDirectory() && MANAGED.test(e.name)) continue
      const r = rel ? rel + '/' + e.name : e.name
      if (e.isDirectory()) walk(r)
      else if (e.isFile()) out.push({ rel: r, size: fs.statSync(path.join(root, r)).size })
    }
  }
  walk('')
  return out
}

/** 文件所在的顶层子文件夹对应哪个类型（不在类型文件夹里返回 null） */
export function typeOfRel(store: Store, rel: string) {
  const r = String(rel || '')
  if (!r.includes('/')) return null
  const top = r.slice(0, r.indexOf('/')).toLowerCase()
  return (store.settings.libraryTypes || []).find((t: any) => safeFileName(t.name).toLowerCase() === top) || null
}
const typeName = (store: Store, id: string) => (store.settings.libraryTypes || []).find((t: any) => t.id === id)?.name || '（无类型）'

/**
 * 对照资料库文件夹检查列表：
 * - 文件在资料库文件夹里被挪动 / 改名（同名或同大小只有一个能对上）→ 直接更新路径
 * - 文件找不到了 → missing，交给界面问要不要从列表里移除
 * - 文件夹里有、列表里没有的文件 → untracked，交给界面问要不要加进来
 */
export function scanLibrary(store: Store) {
  const files = listLibraryFiles(store.libraryDir)
  const known = new Set(store.library.filter((x) => !x.ref).map((x) => String(x.file).toLowerCase()))
  let untracked = files.filter((f) => !known.has(f.rel.toLowerCase()))
  const moved: string[] = []
  const missing: any[] = []
  for (const item of store.library) {
    if (fs.existsSync(libAbs(store, item))) continue
    // 引用的原文件不在了：不猜，交给界面
    if (item.ref) {
      missing.push({ id: item.id, name: item.name, code: item.code || '', file: item.ref, ref: true })
      continue
    }
    const base = path.posix.basename(String(item.file)).toLowerCase()
    const byName = untracked.filter((f) => path.posix.basename(f.rel).toLowerCase() === base)
    // 只按大小认：文件太小容易撞上别的文件，认错了以后删这条资料会把别的文件删掉，所以小文件不按大小认
    const bySize = item.size >= 8192 ? untracked.filter((f) => f.size === item.size && path.extname(f.rel).toLowerCase() === path.extname(base)) : []
    const hit = byName.length === 1 ? byName[0] : bySize.length === 1 ? bySize[0] : null
    if (hit) {
      item.file = hit.rel
      item.updatedAt = new Date().toISOString()
      untracked = untracked.filter((f) => f !== hit)
      moved.push(item.name)
    } else missing.push({ id: item.id, name: item.name, code: item.code || '', file: item.file })
  }
  if (moved.length) store.save('library')
  // 文件放在某个类型的子文件夹里，但登记的类型是别的（在资源管理器里挪过、或者归类时还没有这个类型）
  const retype: any[] = []
  for (const item of store.library) {
    if (missing.some((m) => m.id === item.id)) continue
    const t = typeOfDir(store, folderOf(item))
    if (t && t.id !== item.type) retype.push({ id: item.id, name: item.name, code: item.code || '', from: typeName(store, item.type), to: t.name })
  }
  return { missing, untracked: untracked.map((f) => f.rel), moved, retype, library: store.library }
}

/** 按检查结果整理：移除文件已不在的条目；把文件夹里新放进来的文件登记成资料（不再复制） */
export function applyLibraryScan(store: Store, removeIds: string[], addRels: string[], retypeIds?: string[]) {
  const rm = new Set(removeIds || [])
  store.library = store.library.filter((x) => !rm.has(x.id))
  // 类型改成文件所在子文件夹对应的类型
  for (const id of retypeIds || []) {
    const item = store.library.find((x) => x.id === id)
    const t = item && typeOfDir(store, folderOf(item))
    if (item && t) {
      item.type = t.id
      item.updatedAt = new Date().toISOString()
    }
  }
  const types = store.settings.libraryTypes || []
  const now = new Date().toISOString()
  for (const rel of addRels || []) {
    const abs = path.resolve(store.libraryDir, rel)
    if (!abs.toLowerCase().startsWith(path.resolve(store.libraryDir).toLowerCase() + path.sep)) continue
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile() || store.library.some((x) => !x.ref && String(x.file).toLowerCase() === rel.toLowerCase())) continue
    // 放在哪个类型的子文件夹里，就算哪个类型
    const top = rel.includes('/') ? rel.slice(0, rel.indexOf('/')) : ''
    const type = typeOfRel(store, rel) || types.find((t: any) => t.name === '其他资料') || types[0]
    const { code, name } = parseName(path.basename(rel))
    store.library.push({
      id: newId(),
      name,
      code,
      type: type?.id,
      date: '',
      tags: [],
      status: '现行',
      supersededBy: '',
      note: '',
      file: rel,
      size: fs.statSync(abs).size,
      createdAt: now,
      updatedAt: now
    })
  }
  store.save('library')
  return store.library
}

/**
 * 在界面上改了资料的类型：文件原来在旧类型的子文件夹（或资料库根目录）里，就挪到新类型的子文件夹，
 * 保持「文件夹 = 类型」。文件放在别的自建文件夹里的不动。
 */
export function moveToTypeDir(store: Store, item: any, oldType: string) {
  const t = (store.settings.libraryTypes || []).find((x: any) => x.id === item.type)
  if (!t || item.type === oldType) return
  if (item.ref) {
    if (typeOfDir(store, folderOf(item))?.id === oldType || !item.dir) item.dir = safeFileName(t.name)
    return
  }
  const cur = typeOfRel(store, item.file)
  const atRoot = !String(item.file).includes('/')
  if (!atRoot && cur?.id !== oldType) return
  const src = libAbs(store, item)
  if (!fs.existsSync(src) || !fs.statSync(src).isFile()) return
  const dir = path.join(store.libraryDir, safeFileName(t.name))
  fs.mkdirSync(dir, { recursive: true })
  const target = uniqueTarget(dir, path.basename(src))
  fs.renameSync(src, target)
  item.file = path.relative(store.libraryDir, target).split(path.sep).join('/')
}

/** 资料类型改名：类型名同时也是资料库里的子文件夹名，文件夹跟着改，资料的路径一起更新 */
export function renameLibraryType(store: Store, id: string, newName: string) {
  const types = store.settings.libraryTypes || []
  const t = types.find((x: any) => x.id === id)
  if (!t) throw new Error('找不到这个类型')
  const name = String(newName || '').trim()
  if (!name) throw new Error('类型名不能为空')
  if (types.some((x: any) => x.id !== id && x.name === name)) throw new Error(`已经有「${name}」了`)
  const from = safeFileName(t.name)
  const to = safeFileName(name)
  if (!to) throw new Error('类型名不能只有特殊字符')
  if (MANAGED.test(to)) throw new Error(`「${to}」是别的功能在用的文件夹名，换一个`)
  const fromAbs = path.join(store.libraryDir, from)
  const toAbs = path.join(store.libraryDir, to)
  const sameFolder = from.toLowerCase() === to.toLowerCase()
  if (from !== to && fs.existsSync(fromAbs)) {
    if (!sameFolder && fs.existsSync(toAbs)) throw new Error(`资料库里已经有「${to}」文件夹了，先把它挪走或换个名字`)
    fs.renameSync(fromAbs, toAbs)
    const pre = from.toLowerCase() + '/'
    for (const item of store.library) {
      const f = String(item.file)
      if (f.toLowerCase().startsWith(pre)) item.file = to + f.slice(from.length)
    }
  }
  // 引用挂的位置也跟着改（文件夹在磁盘上不存在时也要改）
  if (from !== to)
    for (const item of store.library) {
      const d = String(item.dir || '')
      if (item.ref && (d.toLowerCase() === from.toLowerCase() || d.toLowerCase().startsWith(from.toLowerCase() + '/'))) item.dir = to + d.slice(from.length)
    }
  store.save('library')
  t.name = name
  store.save('settings')
  return { settings: store.settings, library: store.library }
}

/** 某个类型在资料库里的子文件夹（没有就建一个） */
export function libraryTypeDir(store: Store, id: string) {
  const t = (store.settings.libraryTypes || []).find((x: any) => x.id === id)
  if (!t) throw new Error('找不到这个类型')
  const dir = path.join(store.libraryDir, safeFileName(t.name))
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 换资料库文件夹：现有文件复制到新位置，原文件夹保留不动 */
export function moveLibraryDir(store: Store, dir: string) {
  const from = store.libraryDir
  const a = path.resolve(from).toLowerCase() + path.sep
  const b = path.resolve(dir).toLowerCase() + path.sep
  if (a !== b && (b.startsWith(a) || a.startsWith(b))) throw new Error('新的资料库文件夹不能放在原资料库文件夹里面，也不能是它的上级文件夹')
  fs.mkdirSync(dir, { recursive: true })
  if (fs.existsSync(from) && path.resolve(from) !== path.resolve(dir)) fs.cpSync(from, dir, { recursive: true, force: false })
  store.settings.libraryDir = dir
  store.save('settings')
}

/** 增量镜像：只复制新增或变化的文件，不删除目标里多出来的文件 */
export async function mirrorDir(src: string, dest: string) {
  if (!fs.existsSync(src)) return 0
  let n = 0
  const walk = async (rel: string) => {
    const s = path.join(src, rel)
    for (const e of await fs.promises.readdir(s, { withFileTypes: true })) {
      const r = path.join(rel, e.name)
      if (e.isDirectory()) {
        await walk(r)
        continue
      }
      const a = await fs.promises.stat(path.join(src, r))
      const t = path.join(dest, r)
      try {
        const b = await fs.promises.stat(t)
        if (b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 2000) continue
      } catch {}
      await fs.promises.mkdir(path.dirname(t), { recursive: true })
      await fs.promises.copyFile(path.join(src, r), t + '.partial')
      await fs.promises.rename(t + '.partial', t)
      await fs.promises.utimes(t, a.atime, a.mtime)
      n++
    }
  }
  await walk('')
  return n
}
