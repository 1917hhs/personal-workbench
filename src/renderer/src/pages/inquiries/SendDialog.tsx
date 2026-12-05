import { useState } from 'react'
import { useApp } from '../../lib'
import { Modal } from '../../ui'
import { companyStats, CompanyPicker } from '../../components/company'

// 发给单位：选要询价的供应商（按专业推荐）

export function SendDialog({ x, recommend, onClose, onSend }: { x: any; recommend: any[]; onClose: () => void; onSend: (ids: string[]) => void }) {
  const { data } = useApp()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [q, setQ] = useState('')
  const [newId, setNewId] = useState<string | null>(null)
  const already = new Set((x.sends || []).map((s: any) => s.companyId))
  const sups = data.companies
    .filter((c) => !already.has(c.id))
    .filter((c) => !q.trim() || [c.name, ...(c.specialties || []), c.products].join(' ').toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => Number(recommend.includes(b)) - Number(recommend.includes(a)) || Number(b.unitType === '供应商') - Number(a.unitType === '供应商') || a.name.localeCompare(b.name, 'zh-CN'))
  const toggle = (id: string) => setPicked((s) => (s.has(id) ? new Set([...s].filter((y) => y !== id)) : new Set([...s, id])))
  return (
    <Modal
      title="发给哪些单位"
      onClose={onClose}
      width={620}
      footer={
        <>
          <span className="faint" style={{ marginRight: 'auto' }}>已选 {picked.size} 家</span>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={!picked.size} onClick={() => onSend([...picked])}>添加发包记录</button>
        </>
      }
    >
      <div className="row" style={{ marginBottom: 8 }}>
        <input autoFocus className="input" placeholder="搜索单位名称、专业、产品…" value={q} onChange={(e) => setQ(e.target.value)} />
        <div style={{ width: 220 }}>
          <CompanyPicker
            value={newId}
            filterType="供应商"
            onChange={(id) => {
              setNewId(id)
              if (id) setPicked((s) => new Set([...s, id]))
            }}
          />
        </div>
      </div>
      {recommend.length > 0 && <div className="faint" style={{ fontSize: 12, marginBottom: 4 }}>专业标签含「{x.discipline}」的供应商排在前面</div>}
      <div style={{ maxHeight: 380, overflow: 'auto' }}>
        {sups.map((c) => {
          const s = companyStats(data.inquiries, c.id)
          return (
            <label key={c.id} className="list-row" style={{ cursor: 'pointer' }}>
              <input type="checkbox" checked={picked.has(c.id)} onChange={() => toggle(c.id)} />
              <span className="grow">
                <b>{c.name}</b> <span className="faint" style={{ fontSize: 12 }}>{c.unitType}{c.category ? ' · ' + c.category : ''}</span>
                {recommend.includes(c) && <span className="tag good" style={{ marginLeft: 4 }}>推荐</span>}
              </span>
              {(c.specialties || []).slice(0, 3).map((t: string) => (
                <span key={t} className="tag">{t}</span>
              ))}
              {c.grade && c.grade !== '待评价' && <span className="tag">{c.grade}</span>}
              <span className="faint" style={{ fontSize: 11, width: 90, textAlign: 'right' }}>{s.sends ? `回价率 ${s.rate}%` : '未询过'}</span>
            </label>
          )
        })}
        {sups.length === 0 && <div className="faint">没有可选的单位。用上面的「+」新建一个供应商。</div>}
      </div>
    </Modal>
  )
}
