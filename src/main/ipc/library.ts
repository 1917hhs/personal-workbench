import { dialog, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import { addLibraryRefs, applyLibraryScan, createLibraryFolder, deleteLibraryFolder, importToLibrary, libAbs, libDir, libraryTypeDir, listLibraryFolders, moveLibraryDir, moveLibraryItems, moveToTypeDir, renameLibraryFolder, renameLibraryType, scanLibrary } from '../library'
import { norm, projectRoot, upsert } from '../shared'
import type { IpcCtx } from './ctx'

// 资料库
export function registerLibrary({ store, getWin, h, all, abs }: IpcCtx) {
  // ---------- 资料库 ----------
  h('library:import', (paths: string[], typeId: string, dir?: string) => {
    importToLibrary(store, paths, typeId, dir)
    return store.library
  })
  h('library:pickImport', async (typeId: string, dir?: string) => {
    const r = await dialog.showOpenDialog(getWin()!, { title: '导入资料（复制一份进资料库）', properties: ['openFile', 'multiSelections'] })
    if (r.canceled || !r.filePaths.length) return store.library
    importToLibrary(store, r.filePaths, typeId, dir)
    return store.library
  })
  // 引用：选文件，不复制，资料库里记原文件的位置
  h('library:pickRefs', async (typeId: string, dir?: string) => {
    const r = await dialog.showOpenDialog(getWin()!, { title: '引用文件（不复制，原文件关联）', defaultPath: store.root, properties: ['openFile', 'multiSelections'] })
    if (r.canceled || !r.filePaths.length) return { library: store.library, n: 0 }
    const n = addLibraryRefs(store, r.filePaths, typeId, dir).length
    return { library: store.library, n }
  })
  // 拖进来的文件：在项目文件夹（工作台管理的文件）里的，问一下是引用还是复制；别处的直接复制
  h('library:drop', async (paths: string[], typeId: string, dir?: string) => {
    const roots = [store.root, ...store.projects.map((p) => p.rootPath)].filter(Boolean).map((r) => norm(r) + path.sep)
    const lib = norm(store.libraryDir) + path.sep
    const inProj = paths.filter((p) => roots.some((r) => (norm(p) + path.sep).startsWith(r)) && !(norm(p) + path.sep).startsWith(lib))
    let mode: 'copy' | 'ref' = 'copy'
    if (inProj.length) {
      const m = await dialog.showMessageBox(getWin()!, {
        type: 'question',
        message: `${inProj.length === paths.length ? '这些文件' : `其中 ${inProj.length} 个文件`}在项目文件夹里，要怎么加进资料库？`,
        detail: '引用：不复制，资料库里点开的就是项目里的原文件；原文件在工作台里改名、挪动会跟着更新，删除时会提示这里在用。\n复制：资料库里另存一份，和原文件互不影响。',
        buttons: ['引用（推荐）', '复制一份', '取消'],
        defaultId: 0,
        cancelId: 2
      })
      if (m.response === 2) return { library: store.library, ref: 0, copy: 0 }
      mode = m.response === 0 ? 'ref' : 'copy'
    }
    const refs = mode === 'ref' ? inProj : []
    const copies = paths.filter((p) => !refs.includes(p))
    const ref = refs.length ? addLibraryRefs(store, refs, typeId, dir).length : 0
    const copy = copies.length ? importToLibrary(store, copies, typeId, dir).length : 0
    return { library: store.library, ref, copy }
  })
  h('library:folders', () => listLibraryFolders(store))
  h('library:mkdir', (parent: string, name: string) => ({ rel: createLibraryFolder(store, parent, name), folders: listLibraryFolders(store) }))
  h('library:renameFolder', (rel: string, name: string) => ({ rel: renameLibraryFolder(store, rel, name), folders: listLibraryFolders(store), library: store.library, settings: store.settings }))
  h('library:rmdir', (rel: string) => {
    deleteLibraryFolder(store, rel)
    return listLibraryFolders(store)
  })
  h('library:openDir', (rel: string) => {
    const d = libDir(store, rel)
    fs.mkdirSync(d.abs, { recursive: true })
    return shell.openPath(d.abs)
  })
  h('library:move', (ids: string[], dir: string) => {
    moveLibraryItems(store, ids, dir)
    return store.library
  })
  h('library:save', (item: any) => {
    const old = store.library.find((x) => x.id === item.id)
    const oldType = old?.type
    upsert(store.library, item)
    // 改了类型：文件跟着挪到新类型的子文件夹
    const cur = store.library.find((x) => x.id === item.id)
    let moveErr = ''
    if (old && cur && item.type !== undefined && item.type !== oldType) {
      try {
        moveToTypeDir(store, cur, oldType)
      } catch (e: any) {
        moveErr = e?.code === 'EBUSY' || e?.code === 'EPERM' ? '文件正被别的程序打开' : String(e?.message || e)
      }
    }
    store.save('library')
    if (moveErr) throw new Error(`类型已改，但文件没能挪到新类型的文件夹（${moveErr}）。关掉文件后在资料库点「刷新」可按文件夹重新归类。`)
    return store.library
  })
  h('library:delete', async (id: string) => {
    const item = store.library.find((x) => x.id === id)
    // 引用只从资料库移除，原文件不动
    if (item && !item.ref) {
      try {
        await shell.trashItem(libAbs(store, item))
      } catch {}
    }
    store.library = store.library.filter((x) => x.id !== id)
    store.save('library')
    return store.library
  })
  h('library:scan', () => scanLibrary(store))
  h('library:applyScan', (removeIds: string[], addRels: string[], retypeIds?: string[]) => applyLibraryScan(store, removeIds, addRels, retypeIds))
  h('library:abs', (id: string) => {
    const item = store.library.find((x) => x.id === id)
    return item ? libAbs(store, item) : null
  })
  h('library:renameType', (id: string, name: string) => renameLibraryType(store, id, name))
  h('library:openTypeDir', (id: string) => shell.openPath(libraryTypeDir(store, id)))
  h('library:setDir', (dir: string) => {
    moveLibraryDir(store, dir)
    return all()
  })
  // 用模板在项目里新建文件：选项目里的文件夹和文件名，复制过去
  h('library:useTemplate', async (id: string, projectId: string) => {
    const item = store.library.find((x) => x.id === id)
    if (!item) throw new Error('找不到这份资料')
    const root = projectRoot(store, projectId)
    const src = libAbs(store, item)
    const r = await dialog.showSaveDialog(getWin()!, {
      title: '用模板新建文件（选择放在项目的哪个文件夹）',
      defaultPath: path.join(root, path.basename(src)),
      filters: [{ name: '同类型文件', extensions: [path.extname(src).slice(1) || '*'] }]
    })
    if (r.canceled || !r.filePath) return null
    const base = norm(root)
    if (norm(r.filePath) !== base && !norm(r.filePath).startsWith(base + path.sep)) throw new Error('请把新文件放在这个项目的文件夹里')
    fs.copyFileSync(src, r.filePath)
    const m = await dialog.showMessageBox(getWin()!, { type: 'info', message: '已新建文件', detail: r.filePath, buttons: ['打开', '在资源管理器中显示', '关闭'], cancelId: 2 })
    if (m.response === 0) shell.openPath(r.filePath)
    if (m.response === 1) shell.showItemInFolder(r.filePath)
    return path.relative(root, r.filePath).split(path.sep).join('/')
  })
}
