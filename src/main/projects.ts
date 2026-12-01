import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import { clean as cleanName } from './procure'
import { folderId, norm, upsert } from './shared'

/** 目录模板：按 id 找，找不到用默认模板，再不行用第一套 */
export function templateOf(store: Store, templateId?: string) {
  const list = store.settings.templates || []
  const t = list.find((x: any) => x.id === templateId) || list.find((x: any) => x.id === store.settings.defaultTemplateId) || list[0]
  if (!t) throw new Error('还没有目录模板，请先在 设置 → 项目目录模板 里添加')
  return t
}

/** 按模板建文件夹（支持「a/b」多层），返回新建了几个 */
export function makeFolders(root: string, folders: string[]) {
  let n = 0
  for (const f of folders) {
    const parts = String(f)
      .split(/[\\/]+/)
      .map((s) => s.trim().replace(/[:*?"<>|]/g, '_'))
      .filter((s) => s && s !== '.' && s !== '..')
    if (!parts.length) continue
    const dir = path.join(root, ...parts)
    if (!fs.existsSync(dir)) n++
    fs.mkdirSync(dir, { recursive: true })
  }
  return n
}

export type FolderMode = 'template' | 'empty' | 'existing' | 'none'

/**
 * 新建项目：template 在项目根目录下按模板建文件夹；empty 只建一个以项目命名的空文件夹；
 * existing 关联已有文件夹（调用方先校验）；none 不关联。
 */
export function createProject(store: Store, p: any, folder: { mode: FolderMode; path?: string; templateId?: string }) {
  if (!String(p.name || '').trim()) throw new Error('请先填写项目名称')
  if (folder.mode === 'template' || folder.mode === 'empty') {
    const base = store.settings.projectsRoot
    if (!base) throw new Error('请先在设置里指定「项目根目录」')
    const name = cleanName([p.code, p.name].filter(Boolean).join(' '))
    const dir = path.join(base, name)
    if (store.projects.some((x) => x.rootPath && norm(x.rootPath) === norm(dir))) throw new Error(`「${name}」文件夹已经是别的项目的文件夹了，换个名字`)
    fs.mkdirSync(dir, { recursive: true })
    if (folder.mode === 'template') {
      const t = templateOf(store, folder.templateId)
      makeFolders(dir, t.folders)
      p.templateId = t.id
    }
    p.rootPath = dir
  } else if (folder.mode === 'existing') {
    p.rootPath = folder.path
  }
  if (p.rootPath) p.rootId = folderId(p.rootPath)
  upsert(store.projects, p)
  store.save('projects')
  return p
}
