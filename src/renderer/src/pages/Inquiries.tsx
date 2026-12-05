import { useMemo, useState } from 'react'
import { uid, useApp, useRemember, ymd } from '../lib'
import { ask, Empty } from '../ui'
import { checkInquiry, problemCount, purposeOf } from '../../../shared/compliance'
import { INQ, statusCls } from './inquiries/shared'
import { InquiryDetail } from './inquiries/Detail'
import { ExportDialog } from './inquiries/ExportDialog'
import { awaitingReply } from './inquiries/SendLog'

// 询价：参照飞书「供应商库与询价台账」——项目 → 专业包（这里的一条询价）→ 询价包版本 → 发包记录 → 供应商回价。
// 一条询价里记：询价文件的版次、发给了哪些单位、各家回价，以及比价和定标。

export default function Inquiries({ focusId }: { focusId?: string }) {
  const { data, saveItem } = useApp()
  const [sel, setSel] = useState<string | null>(focusId || null)
  useRemember({ inquiryId: sel || undefined })
  const [q, setQ] = useState('')
  const [st, setSt] = useState('')
  const [pid, setPid] = useState('')
  const [exp, setExp] = useState<{ projectId: string; ids: string[] | null } | null>(null)

  const list = data.inquiries
    .filter((x) => !st || x.status === st)
    .filter((x) => !pid || x.projectId === pid)
    .filter((x) => !q.trim() || [x.name, x.discipline, x.scope].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
    // 星标的排在前面，其余按最近修改
    .sort((a, b) => Number(!!b.starred) - Number(!!a.starred) || String(b.updatedAt).localeCompare(String(a.updatedAt)))
  // 履约采购的合规问题数（列表上标出来）
  const probs = useMemo(() => {
    const today = ymd()
    return new Map(data.inquiries.map((x) => [x.id, problemCount(checkInquiry(x, { project: data.projects.find((p) => p.id === x.projectId), settings: data.settings, companies: data.companies, today }))]))
  }, [data.inquiries, data.projects, data.settings, data.companies])
  // 没选的时候默认打开列表第一条，不让右边空着
  const cur = data.inquiries.find((x) => x.id === sel) || (sel === null ? list[0] : undefined)

  const add = async () => {
    const name = await ask('新建询价（专业包）', '', '如：1# 楼桩基工程、钢结构材料')
    if (!name) return
    const purpose = purposeOf({}, data.projects.find((p) => p.id === pid), data.settings)
    const x = await saveItem('inquiries', { id: uid(), name, projectId: pid || null, purpose, status: '编制中', startDate: ymd(), currency: 'CNY', versions: [], sends: [], quotes: [] })
    setSel(x.id)
  }

  return (
    <>
      <div className="topbar">
        <h1>询价</h1>
        <input className="input" style={{ width: 220 }} placeholder="搜索询价、专业、范围…" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" style={{ width: 'auto' }} value={st} onChange={(e) => setSt(e.target.value)}>
          <option value="">全部状态</option>
          {INQ.status.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <select className="input" style={{ width: 180 }} value={pid} onChange={(e) => setPid(e.target.value)}>
          <option value="">全部项目</option>
          {data.projects.map((p) => (
            <option key={p.id} value={p.id}>{p.name}</option>
          ))}
        </select>
        <span className="spacer" />
        <button className="btn" onClick={() => setExp({ projectId: pid || cur?.projectId || '', ids: null })} disabled={!data.inquiries.length} title="导出一个项目全部（或选中几条）询价的汇总表">导出汇总</button>
        <button className="btn primary" onClick={add}>+ 新建询价</button>
      </div>
      {exp && <ExportDialog init={exp} onClose={() => setExp(null)} />}
      <div className="lib-wrap">
        <div className="lib-types" style={{ width: 300 }}>
          {data.inquiries.length === 0 && <div className="faint" style={{ fontSize: 12, padding: 8, lineHeight: 1.7 }}>一条询价对应一个专业包（如「1# 楼桩基」）。发给几家供应商，记下各家回价，自动比价、定标，可以导出比价表。</div>}
          {list.map((x) => {
            const quoted = new Set((x.quotes || []).map((r: any) => r.companyId)).size
            return (
              <div key={x.id} className={'tpl-item' + (cur?.id === x.id ? ' on' : '')} onClick={() => setSel(x.id)}>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    className={'star inq-star' + (x.starred ? ' on' : '')}
                    title={x.starred ? '取消星标' : '加星标（排在最前，侧栏「星标询价」里点一下就能打开）'}
                    onClick={(e) => {
                      e.stopPropagation()
                      saveItem('inquiries', { id: x.id, starred: !x.starred })
                    }}
                  >
                    {x.starred ? '★' : '☆'}
                  </button>
                  <b style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{x.name}</b>
                  {(x.sends || []).filter(awaitingReply).length ? <span className="tag amber" title="对方来信还没回复的单位数">待回 {(x.sends || []).filter(awaitingReply).length}</span> : null}
                  {probs.get(x.id) ? <span className="tag red" title="履约采购的合规提示，打开看详情">⚠ {probs.get(x.id)}</span> : null}
                  <span className={'tag ' + statusCls(x.status)}>{x.status}</span>
                </div>
                <div className="faint" style={{ fontSize: 11 }}>
                  {data.projects.find((p) => p.id === x.projectId)?.name || '未关联项目'} · 发 {(x.sends || []).length} 家 · 回 {quoted} 家
                  {x.deadline ? (
                    <span className={x.deadline < ymd() && ['编制中', '询价中'].includes(x.status) ? 'red-text' : ''}>
                      {' · '}截止 {x.deadline.slice(5)}
                      {x.deadline < ymd() && ['编制中', '询价中'].includes(x.status) ? '（已过）' : ''}
                    </span>
                  ) : (
                    ''
                  )}
                </div>
              </div>
            )
          })}
        </div>
        <div className="lib-list">{cur ? <InquiryDetail key={cur.id} x={cur} onDeleted={() => setSel(null)} onExport={() => setExp({ projectId: cur.projectId || '', ids: [cur.id] })} /> : data.inquiries.length ? <Empty title="没有符合筛选条件的询价" /> : <Empty title="还没有询价"><button className="btn primary" onClick={add}>+ 新建询价</button></Empty>}</div>
      </div>
    </>
  )
}
