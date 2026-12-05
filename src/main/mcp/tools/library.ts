import fs from 'fs'
import path from 'path'
import { shell } from 'electron'
import type { Store } from '../../store'
import { addLibraryRefs, createLibraryFolder, deleteLibraryFolder, folderOf, importToLibrary, libAbs, listLibraryFolders } from '../../library'
import { record, type Tool } from '../core'
import { extractText } from '../text'
import type { Ctx } from '../ctx'

// 资料库：资料、文件夹、引用
export default function libraryTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  return [
    {
      name: 'list_library',
      description: '列出资料库里的资料（规范标准、报告模板、收集的数据等），含编号、状态（现行 / 已废止）和替代版本。',
      inputSchema: obj({
        query: str,
        type: { ...str, description: '资料类型名称，如「规范标准」' },
        folder: { ...str, description: '只看这个文件夹（含子文件夹）里的，相对路径' }
      }),
      run: ({ query, type, folder }) => {
        const has = (s: any) => !query || String(s || '').toLowerCase().includes(String(query).toLowerCase())
        const tname = (id: string) => store.settings.libraryTypes.find((t: any) => t.id === id)?.name || ''
        const f = String(folder || '')
        return store.library
          .filter((x) => (has(x.name) || has(x.code) || (x.tags || []).some(has)) && (!type || tname(x.type) === type))
          .filter((x) => !f || folderOf(x) === f || folderOf(x).startsWith(f + '/'))
          .map((x) => ({
            id: x.id,
            code: x.code,
            name: x.name,
            type: tname(x.type),
            folder: folderOf(x),
            isRef: !!x.ref,
            status: x.status,
            supersededBy: x.supersededBy,
            date: x.date,
            tags: x.tags,
            file: libAbs(store, x)
          }))
      }
    },
    {
      name: 'list_library_folders',
      description: '列出资料库的文件夹（相对路径，顶层是资料类型），以及每个文件夹里直接放着几份资料。',
      inputSchema: obj({}),
      run: () => listLibraryFolders(store).map((rel) => ({ folder: rel, items: store.library.filter((x) => folderOf(x) === rel).length }))
    },
    {
      name: 'read_library_item',
      description: '读取资料库里一份资料的文字内容（支持格式同 read_file，含 PDF；压缩包先列清单，再用 inner 读包里的文件）。',
      inputSchema: obj({ id: str, inner: { ...str, description: '压缩包内的文件路径（只对 zip / rar 有用）' }, maxChars: { type: 'number' } }, ['id']),
      run: ({ id, inner, maxChars = 20000 }) => {
        const x = store.library.find((i) => i.id === id)
        if (!x) throw new Error('找不到资料：' + id)
        return extractText(libAbs(store, x), Math.min(200000, maxChars), inner)
      }
    },
    {
      name: 'add_library_item',
      write: true,
      description: '把电脑上的一个文件（绝对路径）导入资料库，文件会被复制进资料库文件夹。',
      inputSchema: obj(
        {
          path: { ...str, description: '文件的绝对路径' },
          type: { ...str, description: '资料类型名称，如「规范标准」，默认第一个类型' },
          folder: { ...str, description: '放进哪个文件夹（list_library_folders 里的相对路径，如「价格数据/ACWA」）；传了就不看 type' }
        },
        ['path']
      ),
      run: ({ path: p, type, folder }) => {
        if (!fs.existsSync(p) || !fs.statSync(p).isFile()) throw new Error('找不到文件：' + p)
        const t = store.settings.libraryTypes.find((x: any) => x.name === type) || store.settings.libraryTypes[0]
        const added = importToLibrary(store, [p], t?.id, folder || undefined)
        record(store, 'add_library_item', `导入资料「${added.map((a) => a.name).join('、')}」`, async () => {
          for (const a of added) {
            try {
              await shell.trashItem(libAbs(store, a))
            } catch {}
          }
          store.library = store.library.filter((x) => !added.some((a) => a.id === x.id))
          store.save('library')
        })
        return '已导入资料库'
      }
    },
    {
      name: 'add_library_ref',
      write: true,
      description:
        '在资料库里引用文件（不复制，原文件关联）：比如把询价里的回价文件挂到资料库的价格资料文件夹。原文件在工作台里改名 / 挪动会跟着更新，删除原文件时会提示资料库在引用。',
      inputSchema: obj(
        {
          paths: { type: 'array', items: str, description: '文件的绝对路径' },
          folder: { ...str, description: '挂在哪个文件夹（list_library_folders 里的相对路径）' },
          tags: { type: 'array', items: str },
          note: str
        },
        ['paths', 'folder']
      ),
      run: ({ paths, folder, tags, note }) => {
        for (const p of paths || []) if (!fs.existsSync(p)) throw new Error('找不到文件：' + p)
        const added = addLibraryRefs(store, paths, '', folder)
        for (const a of added) {
          if (Array.isArray(tags)) a.tags = tags.map(String)
          if (note) a.note = String(note)
        }
        if (added.length) store.save('library')
        record(store, 'add_library_ref', `资料库引用「${added.map((a) => a.name).join('、')}」`, () => {
          store.library = store.library.filter((x) => !added.some((a) => a.id === x.id))
          store.save('library')
        })
        return added.length ? `已在「${folder}」引用 ${added.length} 个文件` : '这些文件在这个文件夹里已经引用过了'
      }
    },
    {
      name: 'create_library_folder',
      write: true,
      description: '在资料库某个文件夹下新建子文件夹（parent 是 list_library_folders 里的相对路径，顶层是资料类型）。',
      inputSchema: obj({ parent: str, name: str }, ['parent', 'name']),
      run: ({ parent, name }) => {
        const rel = createLibraryFolder(store, parent, name)
        record(store, 'create_library_folder', `资料库新建文件夹「${rel}」`, () => {
          try {
            deleteLibraryFolder(store, rel)
          } catch {}
        })
        return '已新建文件夹：' + rel
      }
    },
  ]
}
