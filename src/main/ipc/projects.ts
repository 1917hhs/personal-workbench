import { app, dialog, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import chokidar from 'chokidar'
import { safeJoin } from '../files'
import { clean as cleanName } from '../procure'
import { assertUnlocked, fileIndex, folderId, listStars, norm, projectRoot, relinkProject, retargetAbs, scanProject, upsert } from '../shared'
import { createProject, makeFolders, templateOf as templateOfStore, type FolderMode } from '../projects'
import type { IpcCtx } from './ctx'

// 项目：保存、新建、锁定、改名、模板、删除，项目导图（引用、节点备注、监听文件夹变化）
export function registerProjects({ store, getWin, h, all }: IpcCtx) {
  /** 项目文件夹不能是磁盘根目录、系统文件夹，也不能包含工作台自己的数据 */
  const checkProjectFolder = (dir?: string) => {
    if (!dir) return
    const d = norm(dir)
    if (path.parse(d).root === d || d === path.parse(d).root.replace(/\\$/, '')) throw new Error('不能把整个磁盘当作项目文件夹，请选具体的项目文件夹')
    const sys = [app.getPath('home'), app.getPath('desktop'), app.getPath('documents'), app.getPath('downloads'), process.env.WINDIR || 'C:\\Windows', process.env.ProgramFiles || 'C:\\Program Files'].map(norm)
    if (sys.includes(d)) throw new Error('不能把整个「' + dir + '」当作项目文件夹，请在里面选具体的项目文件夹')
    const mine = [store.root, store.dataDir, store.libraryDir, store.companyDir, store.backupDir].map(norm)
    if (mine.some((m) => m === d || m.startsWith(d + path.sep))) throw new Error('这个文件夹里有工作台自己的数据，不能当作项目文件夹')
  }

  h('projects:save', (p: any) => {
    const old = store.projects.find((x) => x.id === p.id)
    const moved = p.rootPath && p.rootPath !== old?.rootPath
    if (moved) checkProjectFolder(p.rootPath)
    upsert(store.projects, p)
    if (moved) {
      const cur = store.projects.find((x) => x.id === p.id)
      const oldId = old?.rootId || (old?.rootPath ? folderId(old.rootPath) : '')
      cur.rootId = folderId(p.rootPath)
      // 重新关联到改了名 / 挪了位置的同一个文件夹：引用、询价文件路径跟着改
      //（原文件夹还在、换成了另一个文件夹时不动，免得把指向原文件夹的引用改错）
      if (old?.rootPath && (!fs.existsSync(old.rootPath) || (oldId && oldId === cur.rootId))) retargetAbs(store, old.rootPath, p.rootPath)
    }
    store.save('projects')
    return store.projects
  })

  const templateOf = (templateId?: string) => templateOfStore(store, templateId)

  // ---------- 项目锁定 ----------
  /** 项目文件夹里的所有文件（相对路径），跳过 node_modules / .git */
  const allFiles = (root: string) => {
    const out: string[] = []
    const walk = (dir: string, rel: string) => {
      let list: fs.Dirent[] = []
      try {
        list = fs.readdirSync(dir, { withFileTypes: true })
      } catch {
        return
      }
      for (const d of list) {
        if (d.name === 'node_modules' || d.name === '.git') continue
        const r = rel ? rel + '/' + d.name : d.name
        if (d.isDirectory()) walk(path.join(dir, d.name), r)
        else if (d.isFile()) out.push(r)
      }
    }
    walk(root, '')
    return out
  }
  const isReadonly = (f: string) => (fs.statSync(f).mode & 0o200) === 0
  // 锁定：记下时间和原因；readonly 时把还可写的文件设成只读（记下是哪些，解锁时只恢复这些）
  h('projects:lock', (id: string, opt: { note?: string; readonly?: boolean } = {}) => {
    const p = store.projects.find((x) => x.id === id)
    if (!p) throw new Error('找不到项目')
    let changed = 0
    const failed: string[] = []
    const made: string[] = []
    if (opt.readonly && p.rootPath && fs.existsSync(p.rootPath)) {
      for (const r of allFiles(p.rootPath)) {
        const f = path.join(p.rootPath, r)
        try {
          if (isReadonly(f)) continue
          fs.chmodSync(f, 0o444)
          made.push(r)
          changed++
        } catch {
          failed.push(r)
        }
      }
      const meta = store.meta(id)
      meta.lockReadonly = [...new Set([...(meta.lockReadonly || []), ...made])]
      store.saveMeta(id, meta)
    }
    p.locked = { at: new Date().toISOString(), note: (opt.note || '').trim(), readonly: !!opt.readonly }
    store.save('projects')
    return { projects: store.projects, changed, failed: failed.slice(0, 20), failedCount: failed.length }
  })
  // 解锁：恢复锁定时设成只读的那些文件（原来就只读的不动）
  h('projects:unlock', (id: string) => {
    const p = store.projects.find((x) => x.id === id)
    if (!p) throw new Error('找不到项目')
    const meta = store.meta(id)
    let restored = 0
    const missing: string[] = []
    for (const r of meta.lockReadonly || []) {
      const f = p.rootPath ? path.join(p.rootPath, r) : ''
      try {
        if (f && fs.existsSync(f)) {
          if (isReadonly(f)) fs.chmodSync(f, 0o666)
          restored++
        } else missing.push(r)
      } catch {
        missing.push(r)
      }
    }
    delete meta.lockReadonly
    store.saveMeta(id, meta)
    delete p.locked
    store.save('projects')
    return { projects: store.projects, restored, missing: missing.length }
  })

  // 新建项目的文件夹：template 按模板建；empty 只建一个以项目命名的空文件夹；existing 关联已有；none 不关联
  h('projects:create', (p: any, folder: { mode: FolderMode; path?: string; templateId?: string }) => {
    if (folder.mode === 'existing') checkProjectFolder(folder.path)
    createProject(store, p, folder)
    return store.projects
  })

  // 在软件里给项目文件夹改名：文件夹改名，项目路径、引用、询价文件路径一起改
  h('projects:renameFolder', async (id: string, name: string) => {
    assertUnlocked(store, id)
    const p = store.projects.find((x) => x.id === id)
    if (!p?.rootPath) throw new Error('项目还没有关联文件夹')
    if (!fs.existsSync(p.rootPath)) throw new Error('找不到项目文件夹：' + p.rootPath)
    const nm = cleanName(name)
    if (!nm) throw new Error('名字不能为空')
    const to = path.join(path.dirname(p.rootPath), nm)
    if (to === p.rootPath) return store.projects
    if (norm(to) !== norm(p.rootPath) && fs.existsSync(to)) throw new Error(`同一位置已经有「${nm}」了`)
    const from = p.rootPath
    // 先停掉监听再改名，改完（或失败）按当时的路径接着监听
    const wasWatching = watchedId
    await stopWatch()
    try {
      fs.renameSync(from, to)
    } catch (e: any) {
      await startWatch(wasWatching)
      if (e?.code === 'EPERM' || e?.code === 'EBUSY' || e?.code === 'EACCES')
        throw new Error('文件夹里有文件正被别的程序打开（Word、Excel、资源管理器预览窗格等），关掉后再试')
      throw e
    }
    p.rootPath = to
    store.save('projects')
    retargetAbs(store, from, to)
    if (wasWatching) await startWatch(wasWatching)
    return store.projects
  })
  h('projects:openFolder', (id: string) => {
    const p = store.projects.find((x) => x.id === id)
    if (!p?.rootPath) throw new Error('项目还没有关联文件夹')
    if (!fs.existsSync(p.rootPath)) {
      relinkProject(store, p)
      if (!fs.existsSync(p.rootPath)) throw new Error('找不到项目文件夹（可能在资源管理器里改了名或挪走了）：' + p.rootPath)
    }
    return shell.openPath(p.rootPath)
  })

  // rel 为空：补到项目根目录；否则补到项目里的这个子文件夹
  h('projects:applyTemplate', (id: string, templateId?: string, rel?: string) => {
    assertUnlocked(store, id)
    const root = projectRoot(store, id)
    const t = templateOf(templateId)
    const target = rel ? safeJoin(root, rel) : root
    if (!fs.existsSync(target) || !fs.statSync(target).isDirectory()) throw new Error('选中的不是文件夹：' + rel)
    const created = makeFolders(target, t.folders)
    const p = store.projects.find((x) => x.id === id)
    if (!rel && p && p.templateId !== t.id) {
      p.templateId = t.id
      store.save('projects')
    }
    return { created, name: t.name, projects: store.projects }
  })

  // 从一个整理好的文件夹生成模板：读出它的子文件夹（最多两层）
  h('templates:fromFolder', async () => {
    const r = await dialog.showOpenDialog(getWin()!, { title: '选择一个整理好的项目文件夹，按它的子文件夹生成模板', properties: ['openDirectory'] })
    if (r.canceled) return null
    const root = r.filePaths[0]
    const out: string[] = []
    const subdirs = (d: string) =>
      fs
        .readdirSync(d, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    for (const a of subdirs(root)) {
      const kids = subdirs(path.join(root, a))
      if (!kids.length) out.push(a)
      else for (const b of kids) out.push(a + '/' + b)
    }
    return { name: path.basename(root), folders: out }
  })

  h('projects:delete', (id: string) => {
    assertUnlocked(store, id)
    store.projects = store.projects.filter((p) => p.id !== id).map((p) => (p.parentId === id ? { ...p, parentId: null } : p))
    store.todos = store.todos.map((t) => (t.projectId === id ? { ...t, projectId: null } : t))
    // 询价保留，改成「未关联项目」，不留指向已删项目的 id
    store.inquiries = store.inquiries.map((x) => (x.projectId === id ? { ...x, projectId: null } : x))
    store.save('projects')
    store.save('todos')
    store.save('inquiries')
    fileIndex.delete(id)
    return all()
  })

  // ---------- 项目导图 ----------
  h('project:tree', (id: string, showHidden: boolean) => scanProject(store, id, showHidden))

  h('project:addRefs', (id: string, parentRel: string, paths: string[]) => {
    assertUnlocked(store, id)
    const meta = store.meta(id)
    for (const p of paths) {
      if (meta.refs.some((r) => r.parentRel === parentRel && norm(r.path) === norm(p))) continue
      meta.refs.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), parentRel, path: p, name: path.basename(p) })
    }
    store.saveMeta(id, meta)
    return meta
  })

  h('project:removeRef', (id: string, refId: string) => {
    assertUnlocked(store, id)
    const meta = store.meta(id)
    meta.refs = meta.refs.filter((r) => r.id !== refId)
    store.saveMeta(id, meta)
    return meta
  })

  const patchNode = (meta: any, rel: string, patch: any) => {
    const cur = { ...(meta.nodes[rel] || {}), ...patch }
    for (const k of Object.keys(cur)) if (cur[k] === null || cur[k] === '' || cur[k] === undefined) delete cur[k]
    if (Object.keys(cur).length) meta.nodes[rel] = cur
    else delete meta.nodes[rel]
  }
  h('project:meta', (id: string, rel: string, patch: any) => {
    const meta = store.meta(id)
    patchNode(meta, rel, patch)
    store.saveMeta(id, meta)
    return meta
  })
  // 一次改多个节点（如收起 / 展开所有子文件夹），只写一次文件
  h('stars:list', () => listStars(store))
  h('project:metaMany', (id: string, list: { rel: string; patch: any }[]) => {
    const meta = store.meta(id)
    for (const x of list || []) patchNode(meta, x.rel, x.patch)
    store.saveMeta(id, meta)
    return meta
  })

  // 用系统自带的递归监听：只占项目文件夹一个句柄，资源管理器里照样能给项目文件夹 / 子文件夹改名、删除
  //（chokidar 会给每个子文件夹各开一个句柄，Windows 就提示「文件夹正在使用」不让改名）
  let watcher: { close(): any } | null = null
  let watchedId: string | null = null
  let debounce: NodeJS.Timeout | null = null
  const stopWatch = async () => {
    try {
      await watcher?.close()
    } catch {}
    watcher = null
  }
  const startWatch = async (id: string | null) => {
    await stopWatch()
    watchedId = id
    if (!id) return
    const root = projectRoot(store, id)
    if (!fs.existsSync(root)) return
    const notify = () => {
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(() => getWin()?.webContents.send('project:changed', id), 400)
    }
    try {
      const w = fs.watch(root, { recursive: true }, (_e, f) => {
        if (f && /(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(String(f))) return
        notify()
      })
      w.on('error', notify) // 文件夹被改名 / 删除：让界面重新读一遍（会自动找回）
      watcher = w
    } catch {
      const w = chokidar.watch(root, { ignoreInitial: true, depth: 30, ignored: /node_modules|\.git[\\/]/ })
      w.on('all', notify)
      watcher = w
    }
  }
  h('project:watch', (id: string | null) => startWatch(id))
}
