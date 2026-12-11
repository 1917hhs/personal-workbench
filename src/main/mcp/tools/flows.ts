import type { Store } from '../../store'
import { flowSteps, flowText } from '../../flow'
import { record, type Tool } from '../core'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'

// 工作流程
export default function flowsTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  return [
    {
      name: 'list_flows',
      description: '列出用户记录的工作流程 / 审批流程（如采购付款审批、合同用印、报销）。返回名称、说明、步骤数。用户问「XX 要找谁审批」「要交什么材料」时先用它找到流程，再用 get_flow 看详情。',
      inputSchema: obj({ query: { ...str, description: '关键词，会在分类、流程名、步骤名、审批人、附件名里找' }, category: { ...str, description: '只看这个分类（如「中建沙特」）' } }),
      run: ({ query, category }) => {
        const q = String(query || '').trim().toLowerCase()
        const c = String(category || '').trim()
        return store.flows
          .filter((f) => !q || ((f.category || '') + ' ' + flowText(f)).toLowerCase().includes(q))
          .filter((f) => !c || (f.category || '').trim() === c)
          .map((f) => ({ id: f.id, category: f.category || '', name: f.name || '', desc: f.desc || '', steps: flowSteps(f).length, updatedAt: f.updatedAt || '' }))
      }
    },
    {
      name: 'get_flow',
      description:
        '查看一个工作流程的完整步骤清单（按先后顺序）：每一步属于哪个分组、找谁审批（姓名、岗位，通讯录里有的附电话）、要交哪些附件（是否必交、模板文件）、时限、注意事项，以及下一步和走向下一步的条件。' +
        '传 layout=true 时另外返回画布上的原始节点和连线（含坐标），改完可原样交给 save_flow 保存（节点 key 用原 id，id 不变）。',
      inputSchema: obj({ flowId: str, layout: { type: 'boolean', description: '是否附带原始节点、连线和坐标' } }, ['flowId']),
      run: ({ flowId, layout }) => {
        const f = store.flows.find((x) => x.id === flowId)
        if (!f) throw new Error('找不到流程：' + flowId + '。先用 list_flows 查')
        const who = (p: any) => {
          const c = p.contactId ? store.contacts.find((x) => x.id === p.contactId) : null
          return { name: p.name, role: p.role, ...(c ? { org: c.org || '', phone: c.phone || '', email: c.email || '' } : {}) }
        }
        return {
          name: f.name || '',
          category: f.category || '',
          desc: f.desc || '',
          steps: flowSteps(f).map((s) => ({ ...s, approvers: s.approvers.map(who), next: s.next.map((n) => ({ ...n, approvers: n.approvers.map(who) })) })),
          ...(layout
            ? {
                nodes: (f.nodes || []).map(({ id, ...n }: any) => ({ key: id, ...n })),
                edges: (f.edges || []).map((e: any) => ({ from: e.from, to: e.to, label: e.label || '', note: e.note || '' }))
              }
            : {})
        }
      }
    },
    {
      name: 'save_flow',
      write: true,
      description:
        '新建或整体替换一个工作流程图（传 flowId 就替换该流程的全部节点和连线，不传就新建）。只改某一步的审批人、附件、时限、说明，用 update_flow_step，不要整张重画。\n' +
        '【推荐：按行列摆】节点给 col（列，0 起）和 row（行，0 起，全图统一编号），不用算坐标：每列宽 320、步骤默认 200×50；' +
        'title 参数会在最上方画深色标题栏；sections 按行号范围自动画带名字的分组框（如 [{title:"编制", fromRow:0, toRow:3}]），分组之间自动留出间距。' +
        '也可以直接给 x、y（像素，x 向右、y 向下）。\n' +
        '节点 type：step = 步骤（算进步骤清单，默认），group = 分组框，title = 标题栏（深色 teal / 浅色 light）。step 的 color：空 = 白，blue 重点，green，amber 注意，red 风险，purple。\n' +
        '连线是横竖折线：起止节点水平或竖直方向有重叠时走直线，否则拐一次弯。摆放时注意：同一列隔行相连会穿过中间的步骤；分支目标放在相邻列（左一列、同列、右一列）最清楚。连线 from / to 写节点 key，label 写条件（如「金额 ≥ 1000 万沙」），尽量短。\n' +
        '审批人会显示在步骤下方：每步只写 1～2 个简短角色（如「项目负责人」），完整的会签名单写进 note。',
      inputSchema: obj(
        {
          flowId: { ...str, description: '要替换的流程 id；新建时不传' },
          name: str,
          desc: str,
          category: { ...str, description: '分类（如「中建沙特」），流程列表按它分组；替换时不传就保留原分类。先 list_flows 看已有分类，尽量沿用' },
          title: { ...str, description: '图最上方的标题栏文字（按行列摆时用）' },
          sections: { type: 'array', items: obj({ title: str, fromRow: { type: 'number' }, toRow: { type: 'number' } }, ['title', 'fromRow', 'toRow']) },
          nodes: {
            type: 'array',
            items: obj(
              {
                key: { ...str, description: '本次调用内唯一的节点代号，连线用它；用 get_flow(layout) 拿到的原 id 时保留该 id' },
                type: { type: 'string', enum: ['step', 'group', 'title'] },
                col: { type: 'number' },
                row: { type: 'number' },
                span: { type: 'number', description: '按行列摆时横跨几列，默认 1' },
                x: { type: 'number' },
                y: { type: 'number' },
                w: { type: 'number' },
                h: { type: 'number' },
                label: str,
                color: str,
                approvers: { type: 'array', items: obj({ name: str, role: str }) },
                attachments: { type: 'array', items: obj({ name: str, required: { type: 'boolean' }, note: str }) },
                duration: str,
                note: str
              },
              ['key']
            )
          },
          edges: { type: 'array', items: obj({ from: str, to: str, label: str, note: str }, ['from', 'to']) }
        },
        ['name', 'nodes']
      ),
      run: (a) => {
        const i = a.flowId ? store.flows.findIndex((x) => x.id === a.flowId) : -1
        if (a.flowId && i < 0) throw new Error('找不到流程：' + a.flowId)
        const before = i >= 0 ? structuredClone(store.flows[i]) : null
        const oldIds = new Set((before?.nodes || []).map((n: any) => n.id))
        const ids = new Map<string, string>()
        const num = (v: any, d: number) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : d)
        const list = Array.isArray(a.nodes) ? a.nodes : []
        const sections = (Array.isArray(a.sections) ? a.sections : []).map((s: any) => ({ title: String(s.title || ''), from: num(s.fromRow, 0), to: num(s.toRow, 0) }))

        // 行列 → 坐标：逐行往下排，分组开头留出组名的位置，分组结尾留出徽标和间距
        // 列间留 120 宽，分支连线上的条件文字放得下，不压到步骤框
        const COLW = 320, NW = 200, NH = 50, ROWH = 100, PADX = 20
        const gridded = list.filter((n: any) => n.col !== undefined || n.row !== undefined)
        const maxRow = Math.max(-1, ...gridded.map((n: any) => num(n.row, 0)), ...sections.map((s) => s.to))
        const maxCol = Math.max(0, ...gridded.map((n: any) => num(n.col, 0) + Math.max(1, num(n.span, 1)) - 1))
        const W = PADX * 2 + maxCol * COLW + NW
        const rowY: number[] = []
        let y = a.title ? 60 : 0
        for (let r = 0; r <= maxRow; r++) {
          if (sections.some((s) => s.from === r)) y += 36
          rowY[r] = y
          y += ROWH
          if (sections.some((s) => s.to === r)) y += 54 - (ROWH - NH)
        }
        const extra: any[] = []
        if (a.title && gridded.length) extra.push({ key: '_title_' + newId(), type: 'title', x: 0, y: 0, w: W, h: 44, label: String(a.title), color: 'teal' })
        for (const s of sections) {
          if (rowY[s.from] === undefined || rowY[s.to] === undefined) continue
          const top = rowY[s.from] - 36
          extra.push({ key: '_sec_' + newId(), type: 'group', x: 0, y: top, w: W, h: rowY[s.to] + NH + 34 - top, label: s.title })
        }

        const people = (ps: any) => (Array.isArray(ps) ? ps : []).map((p: any) => ({ name: String(p?.name || ''), role: String(p?.role || '') })).filter((p: any) => p.name || p.role)
        const atts = (xs: any) => (Array.isArray(xs) ? xs : []).map((x: any) => ({ name: String(x?.name || ''), required: !!x?.required, note: String(x?.note || ''), ...(x?.ref ? { ref: x.ref } : {}) })).filter((x: any) => x.name)
        const nodes = [...extra, ...list].map((n: any) => {
          const key = String(n.key || '')
          if (!key || ids.has(key)) throw new Error('节点 key 为空或重复：' + key)
          const id = oldIds.has(key) ? key : newId()
          ids.set(key, id)
          const type = ['step', 'group', 'title'].includes(n.type) ? n.type : 'step'
          const grid = n.col !== undefined || n.row !== undefined
          const span = Math.max(1, num(n.span, 1))
          return {
            id,
            type,
            x: grid ? PADX + num(n.col, 0) * COLW : num(n.x, 0),
            y: grid ? rowY[num(n.row, 0)] ?? 0 : num(n.y, 0),
            w: Math.max(20, num(n.w, grid ? NW + (span - 1) * COLW : 120)),
            h: Math.max(20, num(n.h, grid ? NH : 44)),
            label: String(n.label || ''),
            ...(n.color ? { color: String(n.color) } : {}),
            approvers: people(n.approvers),
            attachments: atts(n.attachments),
            duration: String(n.duration || ''),
            note: String(n.note || '')
          }
        })
        // 分组框放最前面，画在最底层
        nodes.sort((x: any, y: any) => Number(y.type === 'group') - Number(x.type === 'group'))
        const edges = (Array.isArray(a.edges) ? a.edges : []).map((e: any) => {
          const from = ids.get(String(e.from))
          const to = ids.get(String(e.to))
          if (!from || !to) throw new Error(`连线的节点不存在：${e.from} → ${e.to}`)
          return { id: newId(), from, to, label: String(e.label || ''), approvers: [], attachments: [], note: String(e.note || '') }
        })
        const time = new Date().toISOString()
        const name = String(a.name || '').trim() || '新流程'
        const category = String(a.category ?? before?.category ?? '').trim()
        const f = { ...(before || { id: newId(), createdAt: time }), name, desc: String(a.desc ?? before?.desc ?? ''), category, nodes, edges, updatedAt: time }
        if (i >= 0) store.flows[i] = f
        else store.flows.push(f)
        store.save('flows')
        record(store, 'save_flow', `${before ? '重画' : '新建'}流程图「${name}」`, () => {
          store.flows = before ? store.flows.map((x) => (x.id === f.id ? before : x)) : store.flows.filter((x) => x.id !== f.id)
          store.save('flows')
        })
        return { id: f.id, steps: flowSteps(f).length }
      }
    },
    {
      name: 'update_flow',
      write: true,
      description: '改流程的名称、分类、说明，不动流程图（节点和连线不变）。整理分类、批量归类用它，不要用 save_flow 整张重画。',
      inputSchema: obj({ flowId: str, name: str, category: { ...str, description: '分类，传空字符串 = 移到未分类' }, desc: str }, ['flowId']),
      run: (a) => {
        const i = store.flows.findIndex((x) => x.id === a.flowId)
        if (i < 0) throw new Error('找不到流程：' + a.flowId + '。先用 list_flows 查')
        const before = structuredClone(store.flows[i])
        const f = { ...before, updatedAt: new Date().toISOString() }
        if (a.name !== undefined && String(a.name).trim()) f.name = String(a.name).trim()
        if (a.category !== undefined) f.category = String(a.category).trim()
        if (a.desc !== undefined) f.desc = String(a.desc)
        store.flows[i] = f
        store.save('flows')
        const what = [a.name !== undefined && '名称', a.category !== undefined && '分类', a.desc !== undefined && '说明'].filter(Boolean).join('、') || '信息'
        record(store, 'update_flow', `修改流程「${f.name}」的${what}`, () => {
          store.flows = store.flows.map((x) => (x.id === before.id ? before : x))
          store.save('flows')
        })
        return { id: f.id, name: f.name, category: f.category || '' }
      }
    },
    {
      name: 'update_flow_step',
      write: true,
      description: '只改流程图里的一个步骤，不动版面：改名称、颜色、审批人、附件、时限、注意事项。step 填步骤 id 或步骤名称。approvers / attachments 传了就整体替换；appendNote 追加到注意事项末尾。',
      inputSchema: obj(
        {
          flowId: str,
          step: { ...str, description: '步骤 id 或名称' },
          label: str,
          color: str,
          approvers: { type: 'array', items: obj({ name: str, role: str }) },
          attachments: { type: 'array', items: obj({ name: str, required: { type: 'boolean' }, note: str }) },
          duration: str,
          note: { ...str, description: '替换注意事项' },
          appendNote: str
        },
        ['flowId', 'step']
      ),
      run: (a) => {
        const i = store.flows.findIndex((x) => x.id === a.flowId)
        if (i < 0) throw new Error('找不到流程：' + a.flowId)
        const before = structuredClone(store.flows[i])
        const key = String(a.step || '').trim()
        const steps = (before.nodes || []).filter((n: any) => (n.type || 'step') === 'step')
        const hits = steps.filter((n: any) => n.id === key || (n.label || '').trim() === key)
        if (hits.length !== 1) throw new Error(hits.length ? `有 ${hits.length} 个步骤叫「${key}」，请用步骤 id（get_flow 里有）` : '找不到步骤：' + key)
        const f = structuredClone(before)
        const n = f.nodes.find((x: any) => x.id === hits[0].id)
        if (a.label !== undefined) n.label = String(a.label)
        if (a.color !== undefined) n.color = String(a.color)
        if (Array.isArray(a.approvers)) n.approvers = a.approvers.map((p: any) => ({ name: String(p?.name || ''), role: String(p?.role || '') })).filter((p: any) => p.name || p.role)
        if (Array.isArray(a.attachments)) n.attachments = a.attachments.map((x: any) => ({ name: String(x?.name || ''), required: !!x?.required, note: String(x?.note || '') })).filter((x: any) => x.name)
        if (a.duration !== undefined) n.duration = String(a.duration)
        if (a.note !== undefined) n.note = String(a.note)
        if (a.appendNote) n.note = [n.note, String(a.appendNote)].filter(Boolean).join('\n')
        f.updatedAt = new Date().toISOString()
        store.flows[i] = f
        store.save('flows')
        record(store, 'update_flow_step', `修改流程「${f.name}」的步骤「${n.label}」`, () => {
          store.flows = store.flows.map((x) => (x.id === before.id ? before : x))
          store.save('flows')
        })
        return '已修改'
      }
    },
  ]
}
