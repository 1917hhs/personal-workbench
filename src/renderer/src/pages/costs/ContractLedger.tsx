import { useState } from 'react'
import { api, useApp } from '../../lib'
import { Empty } from '../../ui'
import { useSup } from '../../components/company'
import { CostRec, statusCls, fmt, hasAmt, countryOf, SIGNED, splitNo, cmpNo } from './shared'

// 合同台账：所有项目的合同包汇总

/**
 * 合同台账：所有履约项目里的合同，按国别分组、按招标编号排序。
 * 看签约对象、合同额、招标编号、签订日期；同一编号分签的几个合同标「共用」；点一行回到那个项目打开合同包。
 */
export function ContractLedger({ recs, onOpen }: { recs: CostRec[]; onOpen: (projectId: string, pkgId: string) => void }) {
  const { data, toast } = useApp()
  const sup = useSup()
  const [q, setQ] = useState('')
  const [signedOnly, setSignedOnly] = useState(true)
  const [ctry, setCtry] = useState('')
  const all = recs.flatMap((r) => {
    const p = data.projects.find((x) => x.id === r.projectId)
    if (!p) return []
    const c = countryOf(r, p, sup.countries) || '未设国别'
    return (r.packages || []).map((k) => ({ k, p, country: c }))
  })
  const countries = [...new Set(all.map((x) => x.country))].sort((a, b) => Number(a === '未设国别') - Number(b === '未设国别') || a.localeCompare(b))
  const co = (id?: string | null) => data.companies.find((c) => c.id === id)?.name || ''
  const s = q.trim().toLowerCase()
  const rows = all
    .filter((x) => !signedOnly || SIGNED.includes(x.k.status || ''))
    .filter((x) => !ctry || x.country === ctry)
    .filter((x) => !s || [x.k.bidNo, x.k.name, x.k.contractNo, co(x.k.companyId), x.p.name].some((v) => String(v || '').toLowerCase().includes(s)))
  const count = new Map<string, number>()
  for (const x of all) if (x.k.bidNo) count.set(x.country + '|' + x.k.bidNo, (count.get(x.country + '|' + x.k.bidNo) || 0) + 1)
  const groups = countries
    .filter((c) => rows.some((x) => x.country === c))
    .map((c) => ({
      c,
      rows: rows
        .filter((x) => x.country === c)
        .sort((a, b) => Number(!a.k.bidNo) - Number(!b.k.bidNo) || cmpNo(a.k.bidNo, b.k.bidNo) || String(a.k.signDate || '').localeCompare(String(b.k.signDate || '')))
    }))
  // 每个国别、每种编号前缀用到的最大号
  const lastNos = (c: string) => {
    const by = new Map<string, { num: number; raw: string }>()
    for (const x of all.filter((y) => y.country === c && y.k.bidNo)) {
      const v = splitNo(x.k.bidNo!)
      if (v && (!by.has(v.prefix) || v.num > by.get(v.prefix)!.num)) by.set(v.prefix, { num: v.num, raw: x.k.bidNo! })
    }
    return [...by.values()].map((v) => v.raw)
  }
  const exportIt = () => api.call('cost:export', { ledger: { country: ctry, signedOnly, q: q.trim() } }).catch((e: any) => toast(e.message || String(e)))

  return (
    <div className="cost-page">
      <div className="cost-head">
        <div>
          <div className="cost-title">合同台账</div>
          <div className="faint" style={{ fontSize: 12 }}>所有履约项目的合同 · 招标编号在同一国别内连续编号，点一行打开合同包</div>
        </div>
        <span className="spacer" />
        <input className="input" style={{ width: 240 }} placeholder="搜编号、合同包、单位、合同号、项目…" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="tc-opt">
          <input type="checkbox" checked={signedOnly} onChange={(e) => setSignedOnly(e.target.checked)} />
          只看已签约
        </label>
        <button className="btn" disabled={!rows.length} onClick={exportIt}>导出 Excel</button>
      </div>
      <div className="cost-bar-row">
        <div className="seg">
          <button className={!ctry ? 'on' : ''} onClick={() => setCtry('')}>全部</button>
          {countries.map((c) => (
            <button key={c} className={ctry === c ? 'on' : ''} onClick={() => setCtry(c)}>
              {c}
            </button>
          ))}
        </div>
        <span className="faint" style={{ fontSize: 12 }}>{rows.length} 个合同</span>
      </div>
      {rows.length === 0 ? (
        <Empty title="没有符合条件的合同" text={signedOnly ? '只列状态为「已签约」「已结算」的合同包，可以取消「只看已签约」看全部。' : '在各项目的履约成本里添加合同包。'} />
      ) : (
        <div className="card cost-table-wrap">
          <table className="cost-table ledger">
            <thead>
              <tr>
                <th style={{ textAlign: 'left' }}>招标编号</th>
                <th style={{ textAlign: 'left' }}>合同包（工程名称）</th>
                <th style={{ textAlign: 'left' }}>项目</th>
                <th style={{ textAlign: 'left' }}>签约对象</th>
                <th>品类</th>
                <th className="num">合同额</th>
                <th>签订日期</th>
                <th style={{ textAlign: 'left' }}>合同编号</th>
                <th>状态</th>
              </tr>
            </thead>
            {groups.map((g) => {
              const last = lastNos(g.c)
              return (
                <tbody key={g.c}>
                  <tr className="cost-group">
                    <td colSpan={9}>
                      {g.c} <span className="faint">{g.rows.length} 个合同{last.length ? ' · 已编到 ' + last.join('、') : ''}</span>
                    </td>
                  </tr>
                  {g.rows.map(({ k, p, country }) => {
                    const n = k.bidNo ? count.get(country + '|' + k.bidNo) || 0 : 0
                    return (
                      <tr key={k.id} className="click" onClick={() => onOpen(p.id, k.id)}>
                        <td className="mono" style={{ whiteSpace: 'nowrap' }}>
                          {k.bidNo || <span className="faint">未填</span>}
                          {n > 1 && <span className="cost-share" title="同一次招标分签的合同共用这个编号">共用 ×{n}</span>}
                        </td>
                        <td>
                          <div className="cost-name">{k.name || '未命名合同包'}</div>
                        </td>
                        <td className="faint" style={{ fontSize: 12 }}>{p.name}</td>
                        <td>
                          {co(k.companyId) || <span className="faint">—</span>}
                          {k.nature && <div className="faint cost-sub">{k.nature}</div>}
                        </td>
                        <td className="ctr">{k.category || '—'}</td>
                        <td className="num" style={{ whiteSpace: 'nowrap' }}>
                          {hasAmt(k.contract) ? fmt(Number(k.contract!.amount), 2) : '—'}
                          {hasAmt(k.contract) && <span className="faint cost-cur"> {k.contract!.currency || 'USD'}</span>}
                        </td>
                        <td className="ctr">{k.signDate || '—'}</td>
                        <td className="mono" style={{ fontSize: 12 }}>{k.contractNo || '—'}</td>
                        <td className="ctr">
                          <span className={'tag ' + statusCls(k.status)}>{k.status || '—'}</span>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              )
            })}
          </table>
        </div>
      )}
      <div className="cost-foot faint">合同额按原币显示（各合同币种不同，不做合计）。招标编号、国别在各项目的合同包里修改。</div>
    </div>
  )
}
