import type { Store } from '../../store'
import { upsert } from '../../shared'
import { normName } from '../../procure'
import { record, type Tool } from '../core'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'

// 待办与通讯录
export default function peopleTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  return [
    {
      name: 'list_todos',
      description: '列出待办。默认只列未完成的。',
      inputSchema: obj({ projectId: { ...str, description: '只看某个项目的待办' }, includeDone: { type: 'boolean' } }),
      run: ({ projectId, includeDone }) =>
        store.todos
          .filter((t) => (!projectId || t.projectId === projectId) && (includeDone || !t.done))
          .map((t) => ({ id: t.id, title: t.title, due: t.due || '', done: !!t.done, project: store.projects.find((p) => p.id === t.projectId)?.name || '' }))
    },
    {
      name: 'list_contacts',
      description: '查询通讯录（姓名、单位、职务、电话、标签、参与的项目及角色）。',
      inputSchema: obj({ query: str }),
      run: ({ query }) => {
        const has = (s: any) => !query || String(s || '').toLowerCase().includes(String(query).toLowerCase())
        return store.contacts
          .filter((c) => has(c.name) || has(c.org) || has(c.title) || (c.tags || []).some(has))
          .map((c) => ({
            id: c.id,
            name: c.name,
            org: c.org,
            title: c.title,
            phone: c.phone,
            email: c.email,
            tags: c.tags,
            projects: store.projects.filter((p) => (p.contacts || []).some((x: any) => x.contactId === c.id)).map((p) => ({ name: p.name, role: (p.contacts || []).find((x: any) => x.contactId === c.id)?.role || '' }))
          }))
      }
    },
    {
      name: 'add_todo',
      write: true,
      description: '添加一条待办，可设截止日期（YYYY-MM-DD）并关联项目。',
      inputSchema: obj({ title: str, due: { ...str, description: 'YYYY-MM-DD' }, projectId: str }, ['title']),
      run: ({ title, due, projectId }) => {
        if (projectId && !store.projects.some((p) => p.id === projectId)) throw new Error('找不到项目：' + projectId)
        const t = { id: newId(), title, due: due || null, projectId: projectId || null, done: false }
        upsert(store.todos, t)
        store.save('todos')
        record(store, 'add_todo', `添加待办「${title}」`, () => {
          store.todos = store.todos.filter((x) => x.id !== t.id)
          store.save('todos')
        })
        return '已添加待办'
      }
    },
    {
      name: 'add_contact',
      write: true,
      description: '在通讯录里添加联系人。companyId 绑定到单位（用 list_companies 查 id）；只给 org 时按单位名自动匹配。给了 projectId 时同时关联到项目并设置角色。',
      inputSchema: obj({ name: str, companyId: str, org: str, title: str, phone: str, email: str, primary: { type: 'boolean', description: '是否该单位的主要联系人' }, tags: { type: 'array', items: str }, projectId: str, role: str }, ['name']),
      run: ({ name, companyId, org, title, phone, email, primary, tags, projectId, role }) => {
        const co = companyId ? store.companies.find((x) => x.id === companyId) : org ? store.companies.find((x) => normName(x.name) === normName(org)) : null
        if (companyId && !co) throw new Error('找不到单位：' + companyId)
        const c = { id: newId(), name, companyId: co?.id || null, org: co?.name || org || '', title: title || '', phone: phone || '', email: email || '', primary: !!primary, tags: tags || [], note: '' }
        upsert(store.contacts, c)
        store.save('contacts')
        const p = projectId ? store.projects.find((x) => x.id === projectId) : null
        if (p) {
          p.contacts = [...(p.contacts || []), { contactId: c.id, role: role || '' }]
          store.save('projects')
        }
        record(store, 'add_contact', `添加联系人「${name}」${p ? `，关联到「${p.name}」` : ''}`, () => {
          store.contacts = store.contacts.filter((x) => x.id !== c.id)
          store.projects = store.projects.map((x) => (x.contacts ? { ...x, contacts: x.contacts.filter((y: any) => y.contactId !== c.id) } : x))
          store.save('contacts')
          store.save('projects')
        })
        return '已添加联系人'
      }
    },
    {
      name: 'update_contact',
      write: true,
      description:
        '修改通讯录里已有的联系人（用 list_contacts 查 id）。只改传入的非空字段；tags 与已有的合并；appendNote 追加到备注末尾（不覆盖原备注）；companyId 改绑单位时单位名一并更新。补电话、邮箱、职务时用它，不要再 add_contact 建重复的人。',
      inputSchema: obj(
        {
          contactId: str,
          name: str,
          companyId: str,
          title: str,
          phone: str,
          email: str,
          primary: { type: 'boolean', description: '是否该单位的主要联系人' },
          tags: { type: 'array', items: str },
          appendNote: str
        },
        ['contactId']
      ),
      run: (a) => {
        const before = store.contacts.find((x) => x.id === a.contactId)
        if (!before) throw new Error('找不到联系人：' + a.contactId)
        const c = structuredClone(before)
        if (a.companyId !== undefined && a.companyId !== '') {
          const co = store.companies.find((x) => x.id === a.companyId)
          if (!co) throw new Error('找不到单位：' + a.companyId)
          c.companyId = co.id
          c.org = co.name
        }
        for (const k of ['name', 'title', 'phone', 'email']) if (a[k] !== undefined && a[k] !== '') c[k] = String(a[k])
        if (typeof a.primary === 'boolean') c.primary = a.primary
        if (Array.isArray(a.tags)) c.tags = [...new Set([...(c.tags || []), ...a.tags.map(String)])]
        if (a.appendNote) c.note = [c.note, String(a.appendNote)].filter(Boolean).join('\n')
        const prev = structuredClone(before)
        upsert(store.contacts, c)
        store.save('contacts')
        record(store, 'update_contact', `修改联系人「${c.name}」`, () => {
          store.contacts = store.contacts.map((x) => (x.id === prev.id ? prev : x))
          store.save('contacts')
        })
        return '已修改联系人'
      }
    },
  ]
}
