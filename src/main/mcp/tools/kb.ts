import type { Store } from '../../store'
import { listPages, purgePage, savePage } from '../../kb'
import { record, type Tool } from '../core'
import { htmlToText, markdownToHtml } from '../text'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'

// 知识库（备忘录）页面
export default function kbTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  return [
    {
      name: 'list_kb_pages',
      description: '列出知识库的页面（标题、上级页面、更新时间）。',
      inputSchema: obj({}),
      run: () => listPages(store).filter((p) => !p.deletedAt).map((p) => ({ id: p.id, title: p.title, parentId: p.parentId || null, updatedAt: p.updatedAt }))
    },
    {
      name: 'read_kb_page',
      description: '读取一个知识库页面的正文（转成 Markdown 风格的文本）。',
      inputSchema: obj({ id: str }, ['id']),
      run: ({ id }) => {
        const p = listPages(store).find((x) => x.id === id)
        if (!p) throw new Error('找不到页面：' + id)
        return `# ${p.title || '无标题'}\n\n${htmlToText(p.html)}`
      }
    },
    {
      name: 'create_kb_page',
      write: true,
      description: '在知识库里新建页面，正文用 Markdown（# 标题、- 列表、- [ ] 待办、> 引用）。可指定上级页面 parentId。',
      inputSchema: obj({ title: str, markdown: str, parentId: str }, ['title', 'markdown']),
      run: ({ title, markdown, parentId }) => {
        const p = savePage(store, { id: newId(), title, parentId: parentId || null, html: markdownToHtml(markdown), order: Date.now() })
        record(store, 'create_kb_page', `在知识库新建页面「${title}」`, () => purgePage(store, p.id))
        return '已新建页面，id=' + p.id
      }
    },
  ]
}
