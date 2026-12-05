import { useState } from 'react'
import { uid, ymd } from '../../lib'
import { Modal } from '../../ui'
import type { RateSet } from '../../../../shared/types'
import { setLabel } from './shared'

// 汇率方案：新建、修改、切换

/**
 * 汇率方案：可以存好几套（如「合同签订时」「本月」「预算口径」），每套有日期和备注；
 * 汇率一律写成「1 USD = ? 外币」。保存时选中的那套就是当前用来换算的。
 */
type EditSet = { id: string; date: string; note: string; rates: Record<string, string> }

export function RateDialog({ sets, activeId, need, all, usage, onSave, onClose }: { sets: RateSet[]; activeId: string | null; need: string[]; all: string[]; usage: Record<string, string[]>; onSave: (list: RateSet[], activeId: string) => void; onClose: () => void }) {
  const blank = (from?: EditSet): EditSet => ({ id: uid(), date: ymd(), note: '', rates: from ? { ...from.rates } : Object.fromEntries(need.map((c) => [c, ''])) })
  const [list, setList] = useState<EditSet[]>(() => {
    const l = sets.map((s) => ({ id: s.id === 'legacy' ? uid() : s.id, date: s.date || '', note: s.note || '', rates: Object.fromEntries([...new Set([...need, ...Object.keys(s.rates || {})])].map((c) => [c, s.rates?.[c] ? String(s.rates[c]) : ''])) }))
    return l.length ? l : [blank()]
  })
  const initActive = sets.findIndex((s) => s.id === activeId)
  const [act, setAct] = useState(list[Math.max(0, initActive)].id) // 当前使用
  const [cur, setCur] = useState(act) // 正在编辑
  const [extra, setExtra] = useState('')
  const s = list.find((x) => x.id === cur) || list[0]
  const patch = (p: Partial<EditSet>) => setList(list.map((x) => (x.id === s.id ? { ...x, ...p } : x)))
  const codes = Object.keys(s.rates)
  const more = all.filter((c) => !codes.includes(c))
  const lack = (x: EditSet) => need.filter((c) => !(Number(x.rates[c]) > 0))
  const add = () => {
    const n = blank(s)
    setList([...list, n])
    setCur(n.id)
  }
  const del = () => {
    if (list.length <= 1) return
    const users = usage[s.id] || []
    if (!confirm(`删除汇率方案「${setLabel({ ...s, rates: {} })}」？${users.length ? `\n\n有 ${users.length} 个合同包选了这套（${users.join('、')}），删除后它们改用默认方案。` : ''}`)) return
    const rest = list.filter((x) => x.id !== s.id)
    setList(rest)
    setCur(rest[0].id)
    if (act === s.id) setAct(rest[0].id)
  }
  const ok = () => {
    const out: RateSet[] = list.map((x) => ({ id: x.id, date: x.date, note: x.note.trim(), rates: Object.fromEntries(Object.entries(x.rates).filter(([, v]) => Number(v) > 0).map(([c, v]) => [c, Number(v)])) }))
    onSave(out, act)
  }
  return (
    <Modal
      title="汇率方案"
      width={720}
      onClose={onClose}
      footer={
        <>
          <span className="faint" style={{ fontSize: 12, marginRight: 'auto' }}>默认方案：整个项目统一对比时用它，合同包没单独选汇率时也用它。</span>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" onClick={ok}>保存</button>
        </>
      }
    >
      <div className="rate-mgr">
        <div className="rate-sets">
          {list.map((x) => (
            <div key={x.id} className={'rate-set' + (x.id === cur ? ' on' : '')} onClick={() => setCur(x.id)}>
              <div className="rate-set-top">
                <b>{x.date || '未填日期'}</b>
                {x.id === act && <span className="tag good">默认</span>}
              </div>
              <div className="faint rate-set-note">{x.note || '无备注'}</div>
              <div className="faint rate-set-vals">
                {Object.entries(x.rates)
                  .filter(([, v]) => Number(v) > 0)
                  .map(([c, v]) => `${c} ${v}`)
                  .join(' · ') || '还没填汇率'}
                {lack(x).length > 0 && <span className="red-text"> · 缺 {lack(x).join('、')}</span>}
              </div>
            </div>
          ))}
          <button className="btn small" style={{ marginTop: 6 }} onClick={add} title="复制当前这套的汇率作为起点">
            + 新建方案
          </button>
        </div>
        <div className="rate-edit">
          <div className="row" style={{ gap: 8, marginBottom: 10 }}>
            <div className="field" style={{ flex: '0 0 150px', margin: 0 }}>
              <label>确认日期</label>
              <input className="input" type="date" value={s.date} onChange={(e) => patch({ date: e.target.value })} />
            </div>
            <div className="field" style={{ flex: 1, margin: 0 }}>
              <label>备注</label>
              <input className="input" value={s.note} placeholder="如：合同签订时、月底结算、预算口径" onChange={(e) => patch({ note: e.target.value })} />
            </div>
          </div>
          <div className="faint" style={{ fontSize: 12, marginBottom: 8 }}>按「1 美元可以换多少外币」填写，任意两种币种经美元互相换算。</div>
          {codes.length === 0 && <div className="faint" style={{ marginBottom: 8 }}>合同包都是美元，不需要汇率。</div>}
          {codes.map((c) => (
            <div key={c} className="rate-row">
              <span>1 USD =</span>
              <input className="input" type="number" step="any" min="0" value={s.rates[c]} placeholder="填汇率" onChange={(e) => patch({ rates: { ...s.rates, [c]: e.target.value } })} />
              <b>{c}</b>
              <span className="faint" style={{ fontSize: 12 }}>{Number(s.rates[c]) > 0 ? `1 ${c} ≈ ${(1 / Number(s.rates[c])).toPrecision(4)} USD` : need.includes(c) ? '合同包用到，需要填' : ''}</span>
            </div>
          ))}
          {more.length > 0 && (
            <div className="row" style={{ marginTop: 8, gap: 6 }}>
              <select className="input" style={{ width: 'auto' }} value={extra} onChange={(e) => setExtra(e.target.value)}>
                <option value="">再加一种币种…</option>
                {more.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <button className="btn small" disabled={!extra} onClick={() => (patch({ rates: { ...s.rates, [extra]: '' } }), setExtra(''))}>添加</button>
            </div>
          )}
          <div className="row" style={{ marginTop: 14, gap: 6 }}>
            <button className="btn small primary" disabled={act === s.id} onClick={() => setAct(s.id)}>
              {act === s.id ? '✓ 默认方案' : '设为默认'}
            </button>
            <span className="spacer" />
            <button className="btn small danger" disabled={list.length <= 1} onClick={del}>删除这套</button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
