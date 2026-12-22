import type { Kind } from '../store'
import { organizeCompanyDocFiles, organizeQuoteFiles } from '../procure'
import { upsert } from '../shared'
import { attachTodoFiles, type TodoDrop } from '../todoFiles'
import type { IpcCtx } from './ctx'

// 待办、便签、专注、联系人、单位、询价、流程、成本的保存和删除
export function registerRecords({ store, h, all }: IpcCtx) {
  h('todos:save', (t: any) => {
    upsert(store.todos, t)
    store.save('todos')
    return store.todos
  })
  // 拖到待办上的文件（含从微信拖来的）：返回要关联的文件
  h('todos:attach', (todoId: string, items: TodoDrop[]) => attachTodoFiles(store, todoId, items))
  h('todos:delete', (id: string) => {
    store.todos = store.todos.filter((t) => t.id !== id)
    store.save('todos')
    return store.todos
  })
  h('stickies:save', (s: any) => {
    upsert(store.stickies, s)
    store.save('stickies')
    return store.stickies
  })
  h('stickies:delete', (id: string) => {
    store.stickies = store.stickies.filter((s) => s.id !== id)
    store.save('stickies')
    return store.stickies
  })

  h('focus:delete', (id: string) => {
    store.focus = store.focus.filter((f) => f.id !== id)
    store.save('focus')
    return store.focus
  })

  for (const kind of ['companies', 'inquiries', 'flows', 'costs'] as Kind[]) {
    h(`${kind}:delete`, (id: string) => {
      ;(store as any)[kind] = (store[kind] as any[]).filter((x) => x.id !== id)
      store.save(kind)
      if (kind === 'companies') {
        // 单位删掉后，联系人解除绑定
        store.contacts = store.contacts.map((c) => (c.companyId === id ? { ...c, companyId: null } : c))
        store.save('contacts')
      }
      return all()
    })
  }

  for (const kind of ['contacts', 'focus', 'companies', 'inquiries', 'flows', 'costs'] as Kind[]) {
    h(`${kind}:save`, (x: any) => {
      // 联系人的 org 字段跟着所属单位名走，搜索和 AI 助手直接用
      if (kind === 'contacts' && x.companyId) x = { ...x, org: store.companies.find((c) => c.id === x.companyId)?.name || x.org || '' }
      if (!x?.id) throw new Error('数据缺少 id，没有保存')
      upsert(store[kind] as any[], x)
      store.save(kind)
      if (kind === 'inquiries') organizeQuoteFiles(store, [x.id]) // 回价文件挪到「第N轮」文件夹
      if (kind === 'companies' && x.docs) organizeCompanyDocFiles(store, [x.id]) // 资料文件按类型挪到「入库资料 / 其他资料」
      // 界面可能只传改动的字段，按合并后的记录来判断
      const merged = (store[kind] as any[]).find((y) => y.id === x.id)
      if (kind === 'companies' && merged?.name && store.contacts.some((c) => c.companyId === x.id && c.org !== merged.name)) {
        store.contacts = store.contacts.map((c) => (c.companyId === x.id ? { ...c, org: merged.name } : c))
        store.save('contacts')
      }
      return store[kind]
    })
  }
  // 删除联系人时，从项目联系人里一并去掉
  h('contacts:delete', (id: string) => {
    store.contacts = store.contacts.filter((c) => c.id !== id)
    store.projects = store.projects.map((p) => (p.contacts ? { ...p, contacts: p.contacts.filter((x: any) => x.contactId !== id) } : p))
    store.save('contacts')
    store.save('projects')
    return all()
  })
}
