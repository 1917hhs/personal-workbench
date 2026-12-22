import fs from 'fs'
import path from 'path'
import type { Store } from './store'
import { uniqueTarget } from './files'
import { norm } from './shared'

// 拖到待办上的文件：项目文件夹、资料库里的只记位置；别处来的（微信、下载、桌面）复制一份
// 放进 数据/todo-files/<待办 id>/，微信清了缓存、原文件被删也还在。

export const TODO_FILES_DIR = 'todo-files'

const safe = (s: string) => String(s || '').replace(/[\\/:*?"<>|]/g, '_').trim() || '未命名'

export type TodoDrop = { path?: string; name?: string; data?: ArrayBuffer | Uint8Array }

/** 这个路径在不在软件管着的地方（项目文件夹、资料库） */
function managed(store: Store, p: string) {
  const a = norm(p)
  const roots = [...store.projects.map((x) => x.rootPath).filter(Boolean), store.libraryDir].filter(Boolean) as string[]
  return roots.some((r) => a === norm(r) || a.startsWith(norm(r) + path.sep))
}

export function attachTodoFiles(store: Store, todoId: string, items: TodoDrop[]) {
  if (!todoId) throw new Error('缺少待办 id')
  const dir = path.join(store.dataDir, TODO_FILES_DIR, safe(todoId))
  const out: { path: string; name: string; dir?: boolean }[] = []
  for (const it of items || []) {
    if (it.path) {
      const st = fs.statSync(it.path)
      // 文件夹、项目里 / 资料库里的文件：只关联，不复制
      if (st.isDirectory() || managed(store, it.path)) {
        out.push({ path: it.path, name: path.basename(it.path), ...(st.isDirectory() ? { dir: true } : {}) })
        continue
      }
      fs.mkdirSync(dir, { recursive: true })
      const target = uniqueTarget(dir, safe(path.basename(it.path)))
      fs.copyFileSync(it.path, target)
      out.push({ path: target, name: path.basename(target) })
    } else if (it.data) {
      // 没有磁盘路径的（截图、部分软件拖出来的内容）：按内容保存
      fs.mkdirSync(dir, { recursive: true })
      const target = uniqueTarget(dir, safe(it.name || '附件'))
      fs.writeFileSync(target, Buffer.from(it.data as any))
      out.push({ path: target, name: path.basename(target) })
    }
  }
  if (!out.length) throw new Error('没拿到文件。微信里的文件请先点开下载完成，再拖过来')
  return out
}
