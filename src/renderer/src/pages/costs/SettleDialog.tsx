import { useState } from 'react'
import { api, FileLink, joinPath, normPath, uid, useApp } from '../../lib'
import { Modal } from '../../ui'
import RefPicker, { RefAttrs } from '../RefPicker'
import type { Settlement } from '../../../../shared/types'
import { calcNet, calcPayable, fillSettlement, onlyFinal, settleSummary, sortSettlements } from '../../../../shared/settle'
import { Pkg, fmt, pct, hasAmt } from './shared'
import { FileChips } from './FileChips'

// 一个合同包的结算记录：每期结算单一条（期次、累计完成、保留金、本期净额、增值税、应付、结算单文件）

const NUM_FIELDS: [keyof Settlement, string, string?][] = [
  ['cumDone', '累计完成（不含税）', '合同内'],
  ['variation', '累计变更（不含税）', '减项填负数'],
  ['retention', '累计保留金'],
  ['deduct', '累计扣款', '预付款扣回、其他扣款'],
  ['prevPaid', '以前已付（不含税）'],
  ['net', '本期净额（不含税）', '空着按公式算'],
  ['vat', '本期增值税'],
  ['withholding', '增值税预扣', '填正数，从应付里扣'],
  ['payable', '本期应付（含税）', '空着按公式算']
]

export function SettleDialog({ pkg, projectId, company, currencies, onSave, onClose }: { pkg: Pkg; projectId: string; company: string; currencies: string[]; onSave: (list: Settlement[]) => void; onClose: () => void }) {
  const { data, toast } = useApp()
  const [list, setList] = useState<Settlement[]>(() => sortSettlements(pkg.settlements))
  const blank = (): Settlement => {
    const last = list[list.length - 1]
    const n = /^(.*?)(\d+)$/.exec(last?.no || '')
    return {
      id: uid(),
      no: n ? n[1] + String(Number(n[2]) + 1).padStart(n[2].length, '0') : list.length ? '' : 'IPC01',
      date: '',
      currency: last?.currency || pkg.contract?.currency || 'USD',
      // 上一期的累计净额就是这一期的「以前已付」
      prevPaid: last ? Math.round(((last.prevPaid ?? 0) + (last.net ?? calcNet(last) ?? 0)) * 100) / 100 : null,
      // 累计变更、累计保留金、累计扣款都是累计数，先带上一期的，有变化再改
      variation: last?.variation ?? null,
      retention: last?.retention ?? null,
      deduct: last?.deduct ?? null,
      files: []
    }
  }
  const [cur, setCur] = useState<Settlement | null>(() => (list.length ? null : blank()))
  const [picking, setPicking] = useState(false)
  const set = (p: Partial<Settlement>) => setCur((c) => (c ? { ...c, ...p } : c))
  const sum = settleSummary({ ...pkg, settlements: list })
  const cc = sum?.currency
  const ratio = sum && hasAmt(pkg.contract) && pkg.contract!.currency === cc ? sum.cumDone / Number(pkg.contract!.amount) : null

  const addFiles = (more: FileLink[]) => {
    if (!cur) return
    const have = cur.files || []
    const add = more.filter((m) => !have.some((c) => normPath(c.path) === normPath(m.path)))
    if (!add.length) return toast('已经引用过了')
    set({ files: [...have, ...add] })
  }
  const fromPicker = (refs: RefAttrs[]) => {
    const out: FileLink[] = []
    for (const r of refs) {
      if (r['data-ref'] === 'lib') {
        const it = data.library.find((x) => x.id === r['data-id'])
        if (it) out.push({ path: it.ref || joinPath(data.libraryDir, it.file), name: it.name || r['data-name'], libId: it.id })
      } else {
        const p = data.projects.find((x) => x.id === r['data-pid'])
        if (p?.rootPath) out.push({ path: joinPath(p.rootPath, r['data-rel']), name: r['data-name'], dir: r['data-dir'] === '1' })
      }
    }
    setPicking(false)
    if (out.length) addFiles(out)
  }
  const commit = () => {
    if (!cur) return
    const s = fillSettlement({ ...cur, no: (cur.no || '').trim() })
    const next = sortSettlements(list.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? s : x)) : [...list, s])
    // 只能有一期是最终结算
    setList(s.final ? onlyFinal(next, s.id) : next)
    setCur(null)
  }
  const del = (id: string) => {
    setList(list.filter((x) => x.id !== id))
    if (cur?.id === id) setCur(null)
  }
  const n = (v: any, d = 2) => (v === null || v === undefined || v === '' ? '—' : fmt(Number(v), d))
  const dirty = JSON.stringify(list) !== JSON.stringify(sortSettlements(pkg.settlements))

  return (
    <Modal
      title={`结算记录 · ${pkg.name || '未命名合同包'}`}
      width={860}
      onClose={onClose}
      footer={
        <>
          <span className="faint" style={{ marginRight: 'auto', fontSize: 12 }}>{cur ? '先「确定」这一期，再保存' : dirty ? '有改动未保存' : ''}</span>
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={!!cur || !dirty} onClick={() => onSave(list)}>保存</button>
        </>
      }
    >
      <div className="settle-head">
        <div>
          <div className="faint">分包 / 供应商</div>
          <div>{company || '—'}</div>
        </div>
        <div>
          <div className="faint">签订价</div>
          <div>{hasAmt(pkg.contract) ? `${fmt(Number(pkg.contract!.amount), 2)} ${pkg.contract!.currency || ''}` : '—'}</div>
        </div>
        <div>
          <div className="faint">{sum?.final ? '结算价（最终，不含税）' : '累计结算（不含税）'}</div>
          <div>
            {sum ? `${fmt(sum.cumDone, 2)} ${cc}` : '—'}
            {ratio !== null && <span className="faint">（{pct(ratio)}）</span>}
          </div>
          {sum?.variation ? <div className="faint cost-sub">含变更 {fmt(sum.variation, 2)}</div> : null}
        </div>
        <div>
          <div className="faint">累计保留金</div>
          <div>{sum?.retention ? `${fmt(sum.retention, 2)} ${cc}` : '—'}</div>
        </div>
        <div>
          <div className="faint" title="各期证书上的本期应付加起来，不是实际已付">累计应付（含税）</div>
          <div>{sum ? `${fmt(sum.payable, 2)} ${cc}` : '—'}</div>
        </div>
      </div>

      {list.length > 0 && (
        <table className="cost-table settle-table">
          <thead>
            <tr>
              <th style={{ textAlign: 'left' }}>期次</th>
              <th>日期</th>
              <th className="num">累计完成</th>
              <th className="num">保留金</th>
              <th className="num">以前已付</th>
              <th className="num">本期净额</th>
              <th className="num">增值税 / 预扣</th>
              <th className="num">本期应付</th>
              <th>结算单</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((s) => (
              <tr key={s.id} className={'click' + (cur?.id === s.id ? ' on' : '')} onClick={() => setCur({ ...s })}>
                <td>
                  {s.no || '—'}
                  {s.final && <span className="tag good settle-final">最终</span>}
                </td>
                <td className="ctr">{s.date || '—'}</td>
                <td className="num">
                  {n(s.cumDone)}
                  {s.variation ? <div className="faint cost-sub">变更 {n(s.variation)}</div> : null}
                </td>
                <td className="num">{n(s.retention)}</td>
                <td className="num">{n(s.prevPaid)}</td>
                <td className="num">{n(s.net)}</td>
                <td className="num">
                  {n(s.vat)}
                  {s.withholding ? <div className="faint cost-sub">−{n(s.withholding)}</div> : null}
                </td>
                <td className="num">
                  {n(s.payable)} <span className="faint cost-sub">{s.currency}</span>
                </td>
                <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                  <FileChips files={s.files || []} compact />
                </td>
                <td onClick={(e) => e.stopPropagation()}>
                  <button className="btn small" title="删除这一期" onClick={() => confirm(`删除结算「${s.no || s.date || '未命名'}」？`) && del(s.id)}>
                    删除
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {cur ? (
        <div className="settle-form">
          <div className="pkg-sec">{list.some((x) => x.id === cur.id) ? '修改这一期' : '新增一期结算'}</div>
          <div className="settle-grid">
            <div className="field">
              <label>期次 / 编号</label>
              <input className="input" autoFocus value={cur.no || ''} placeholder="如 IPC02" onChange={(e) => set({ no: e.target.value })} />
            </div>
            <div className="field">
              <label>结算日期</label>
              <input className="input" type="date" value={cur.date || ''} onChange={(e) => set({ date: e.target.value })} />
            </div>
            <div className="field">
              <label>币种</label>
              <select className="input" value={cur.currency || 'USD'} onChange={(e) => set({ currency: e.target.value })}>
                {[...new Set([cur.currency || 'USD', ...currencies])].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
            </div>
            <label className="settle-final-opt" title="这一期的累计结算就是合同包的结算价：合同包改为「已结算」，成本对比按结算价算节超">
              <input type="checkbox" checked={!!cur.final} onChange={(e) => set({ final: e.target.checked })} />
              最终结算
            </label>
            {NUM_FIELDS.map(([f, l, hint]) => {
              const auto = f === 'net' ? calcNet(cur) : f === 'payable' ? calcPayable(cur) : null
              return (
                <div key={f} className="field">
                  <label>
                    {l} {hint && <span className="faint">{hint}</span>}
                  </label>
                  <input
                    className="input"
                    type="number"
                    step="any"
                    value={(cur as any)[f] ?? ''}
                    placeholder={auto !== null ? '= ' + fmt(auto, 2) : ''}
                    onChange={(e) => set({ [f]: e.target.value === '' ? null : Number(e.target.value) } as any)}
                  />
                </div>
              )
            })}
          </div>
          <div className="field">
            <label>结算单（付款证书、发票、对账单…）</label>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <button className="btn small" onClick={() => setPicking(true)}>🔗 从项目或资料库选择</button>
              <button
                className="btn small"
                title="复制到项目文件夹里这个合同包的「结算 / 期次」文件夹统一存放"
                onClick={async () => {
                  const paths: string[] = await api.call('dialog:pickFiles', '选择结算单（会复制到项目的结算文件夹）')
                  if (!paths.length) return
                  try {
                    const links: FileLink[] = await api.call('cost:storeSettleFiles', projectId, pkg, { no: cur?.no, date: cur?.date }, paths)
                    addFiles(links)
                    toast('已复制到项目的结算文件夹')
                  } catch (e: any) {
                    toast(e.message || String(e))
                  }
                }}
              >
                ⬆ 上传结算单…
              </button>
              <button className="btn small" title="打开这个合同包的结算文件夹" onClick={() => api.call('cost:openSettleDir', projectId, pkg).catch((e: any) => toast(e.message || String(e)))}>
                📂 结算文件夹
              </button>
            </div>
            <FileChips files={cur.files || []} onRemove={(i) => set({ files: (cur.files || []).filter((_, j) => j !== i) })} />
          </div>
          <div className="field">
            <label>备注</label>
            <textarea className="input" rows={2} value={cur.note || ''} placeholder="付款日期、扣款说明等" onChange={(e) => set({ note: e.target.value })} />
          </div>
          <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
            <button className="btn small" onClick={() => setCur(null)}>取消</button>
            <button className="btn small primary" onClick={commit}>确定</button>
          </div>
        </div>
      ) : (
        <div className="row" style={{ marginTop: 10, gap: 6 }}>
          <button className="btn" onClick={() => setCur(blank())}>
            + 结算单
          </button>
          <button className="btn" title="打开项目文件夹里这个合同包的结算文件夹" onClick={() => api.call('cost:openSettleDir', projectId, pkg).catch((e: any) => toast(e.message || String(e)))}>
            📂 结算文件夹
          </button>
        </div>
      )}
      {picking && <RefPicker title="引用结算单" okLabel="引用" onClose={() => setPicking(false)} onPick={fromPicker} />}
    </Modal>
  )
}
