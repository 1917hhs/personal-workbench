import { useEffect, useMemo, useState } from 'react'
import { api, uid, useApp } from '../../lib'
import { Empty } from '../../ui'
import { useSup } from '../../components/company'
import type { Money } from '../../../../shared/types'
import { Pkg, CATS, dayGap, CostRec, rateSetsOf, setLabel, statusCls, makeFx, fmt, pct, hasAmt, countryOf, SIGNED } from './shared'
import { RateDialog } from './RateDialog'
import { PkgDialog } from './PkgDialog'
import { FileChips } from './FileChips'

// 一个项目的成本表：合同包列表、汇总指标

export function CostDetail({ rec, allRecs, openPkgId, onOpened, onRemove }: { rec: CostRec; allRecs: CostRec[]; openPkgId: string | null; onOpened: () => void; onRemove: () => void }) {
  const { data, saveItem, go, toast } = useApp()
  const sup = useSup()
  const p = data.projects.find((x) => x.id === rec.projectId)!
  const pkgs = rec.packages || []
  const { sets, active } = rateSetsOf(rec)
  // 换算方式：统一用默认方案；或每个合同包用自己选的方案（如签订时的汇率），没选的用默认方案
  const perPkg = rec.rateMode === 'pkg' && sets.length > 1
  const setOf = (k: Pkg) => (perPkg && sets.find((s) => s.id === k.rateSetId)) || active
  const used = useMemo(() => [...new Set(pkgs.flatMap((k) => [k.budget?.currency, k.contract?.currency, k.income?.currency]).filter(Boolean) as string[])], [pkgs])
  const currencies = [...new Set(['USD', ...used, ...sup.currencies])]
  const disp = rec.displayCurrency || 'USD'
  const missing: string[] = []
  for (const k of pkgs) {
    const r = setOf(k)?.rates || {}
    for (const c of [k.budget?.currency, k.contract?.currency, k.income?.currency, disp]) if (c && c !== 'USD' && !(r[c] > 0) && !missing.includes(c)) missing.push(c)
  }
  if (!pkgs.length && disp !== 'USD' && !((active?.rates || {})[disp] > 0)) missing.push(disp)
  const [edit, setEdit] = useState<Pkg | null>(null)
  const [rateOpen, setRateOpen] = useState(false)
  // 从合同台账点进来：打开那个合同包
  useEffect(() => {
    if (!openPkgId) return
    const k = pkgs.find((x) => x.id === openPkgId)
    if (k) setEdit(k)
    onOpened()
  }, [openPkgId])
  // 国别：同一国别的招标编号连续编，编号提示只看同国别
  const country = countryOf(rec, p, sup.countries)
  const peers = allRecs
    .filter((r) => countryOf(r, data.projects.find((x) => x.id === r.projectId), sup.countries) === country)
    .flatMap((r) => (r.packages || []).map((k) => ({ k, projectId: r.projectId, projectName: data.projects.find((x) => x.id === r.projectId)?.name || '' })))
    .filter((x) => x.k.bidNo)
  // 视图：成本对比 / 招采过程；是否按品类分组。记住上次的选择
  const pref = (k: string, d: string) => {
    try {
      return localStorage.getItem(k) || d
    } catch {
      return d
    }
  }
  const [view, setViewRaw] = useState<'cost' | 'proc'>(() => (pref('costs.view', 'cost') === 'proc' ? 'proc' : 'cost'))
  const [groupOn, setGroupRaw] = useState(() => pref('costs.group', '1') === '1')
  const setView = (v: 'cost' | 'proc') => {
    setViewRaw(v)
    try {
      localStorage.setItem('costs.view', v)
    } catch {}
  }
  const setGroup = (v: boolean) => {
    setGroupRaw(v)
    try {
      localStorage.setItem('costs.group', v ? '1' : '0')
    } catch {}
  }

  const save = (patch: Partial<CostRec>) => saveItem('costs', { id: rec.id, ...patch })
  const applySet = (v: string) => {
    if (v === '__pkg') return save({ rateMode: 'pkg' })
    const s = sets.find((x) => x.id === v)!
    save({ rateMode: 'unified', rateSetId: s.id, rates: s.rates, rateDate: s.date })
  }
  const savePkg = (k: Pkg) => save({ packages: pkgs.some((x) => x.id === k.id) ? pkgs.map((x) => (x.id === k.id ? k : x)) : [...pkgs, k] })
  const delPkg = (id: string) => save({ packages: pkgs.filter((x) => x.id !== id) })

  // 每行算好的数（显示币种）
  const rows = pkgs.map((k) => {
    const rs = setOf(k)
    const fx = makeFx(rs?.rates || {})
    const b = fx(k.budget, disp)
    const c = fx(k.contract, disp)
    const i = fx(k.income, disp)
    const save_ = b !== null && c !== null ? b - c : null // 节超：正数节约，负数超支
    return {
      k,
      rs,
      b,
      c,
      i,
      diff: save_,
      diffRate: save_ !== null && b ? save_ / b : null,
      ratio: b && c !== null ? c / b : null,
      profit: i !== null && c !== null ? i - c : null,
      margin: i && c !== null ? (i - c) / i : null,
      procDays: dayGap(k.tenderDate, k.awardDate), // 招采时效：招标文件发出 → 定标
      contractDays: dayGap(k.awardDate, k.signDate) // 合同时效：定标 → 合同签订
    }
  })
  type Row = (typeof rows)[number]
  // 按品类分组（有合同包填了品类才分组）
  const canGroup = pkgs.some((k) => k.category)
  const grouped = groupOn && canGroup
  const groups: { name: string; rows: Row[] }[] = grouped
    ? [...CATS, ...new Set(pkgs.map((k) => k.category || '').filter((c) => c && !CATS.includes(c))), '']
        .map((name) => ({ name: name || '未分类', rows: rows.filter((r) => (r.k.category || '') === name) }))
        .filter((g) => g.rows.length)
    : [{ name: '', rows }]
  const avg = (xs: (number | null)[]) => {
    const v = xs.filter((x): x is number => x !== null && x >= 0) // 日期填反的不算
    return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null
  }
  const procAvg = avg(rows.map((r) => r.procDays))
  const contractAvg = avg(rows.map((r) => r.contractDays))
  // 各合同包用的都是同一套时不逐行标，表头说一句就行
  const sameRate = new Set(rows.map((r) => r.rs?.id)).size <= 1
  const sum = (f: (r: (typeof rows)[number]) => number | null, only?: (r: (typeof rows)[number]) => boolean) => rows.filter((r) => (only ? only(r) : true)).reduce((s, r) => s + (f(r) ?? 0), 0)
  const signed = rows.filter((r) => r.c !== null && r.b !== null)
  const tot = {
    budget: sum((r) => r.b),
    contract: sum((r) => r.c),
    signedBudget: sum((r) => r.b, (r) => r.c !== null && r.b !== null),
    diff: sum((r) => r.diff, (r) => r.diff !== null),
    income: sum((r) => r.i),
    profitIncome: sum((r) => r.i, (r) => r.i !== null && r.c !== null),
    profit: sum((r) => r.profit, (r) => r.profit !== null),
    over: rows.filter((r) => r.diff !== null && r.diff < 0).length
  }
  const totDiffRate = tot.signedBudget ? tot.diff / tot.signedBudget : null
  const totMargin = tot.profitIncome ? tot.profit / tot.profitIncome : null
  const hasIncome = rows.some((r) => hasAmt(r.k.income))
  const co = (id?: string | null) => data.companies.find((c) => c.id === id)?.name || ''
  const signedN = pkgs.filter((k) => SIGNED.includes(k.status || '')).length

  return (
    <div className="cost-page">
      <div className="cost-head">
        <div>
          <div className="cost-title click" onClick={() => go({ page: 'project', projectId: p.id })} title="打开项目">
            {p.name}
          </div>
          <div className="faint" style={{ fontSize: 12 }}>
            <select className="cost-country" value={country} title="国别：招标编号在同一国别内连续编号，合同台账按国别分组" onChange={(e) => save({ country: e.target.value })}>
              <option value="">未设国别</option>
              {sup.countries.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            {' · '}
            {pkgs.length} 个合同包 · 已签约 {signedN} 个{tot.over ? ` · ` : ''}
            {tot.over > 0 && <span className="red-text">{tot.over} 个超出责任成本</span>}
            {perPkg && sameRate && rows[0]?.rs && <span title={setLabel(rows[0].rs)}> · 各合同包都按 {(rows[0].rs.date || '').slice(5)} 汇率</span>}
          </div>
        </div>
        <span className="spacer" />
        <label className="cost-disp">
          显示币种
          <select className="input" value={disp} onChange={(e) => save({ displayCurrency: e.target.value })}>
            {currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        {sets.length > 1 && (
          <label className="cost-disp" title="统一：整个项目按同一套汇率对比；各合同包：每个合同包按自己选的汇率（如签订时），在合同包里选，没选的用默认方案">
            汇率
            <select className="input" style={{ maxWidth: 240 }} value={perPkg ? '__pkg' : active?.id || ''} onChange={(e) => applySet(e.target.value)}>
              <option value="__pkg">各合同包用自己的汇率</option>
              <optgroup label="整个项目统一用">
                {sets.map((s) => (
                  <option key={s.id} value={s.id}>{setLabel(s)}</option>
                ))}
              </optgroup>
            </select>
          </label>
        )}
        <button className={'btn' + (missing.length ? ' warn-btn' : '')} onClick={() => setRateOpen(true)} title="保存几套汇率（可备注），一键切换">
          {missing.length ? `缺 ${missing.join('、')} 汇率` : sets.length > 1 ? '汇率方案…' : active ? `汇率 · ${setLabel(active)}` : '汇率方案…'}
        </button>
        <button className="btn" disabled={!pkgs.length} onClick={() => api.call('cost:export', rec.id).catch((e: any) => toast(e.message || String(e)))} title="按当前币种和汇率方案导出 Excel">
          导出 Excel
        </button>
        <button className="btn primary" onClick={() => setEdit({ id: uid(), name: '', status: '已签约', budget: { currency: disp }, contract: { currency: disp }, files: [] })}>
          + 合同包
        </button>
      </div>

      <div className="cost-kpis">
        <Kpi label="责任成本合计" value={rows.some((r) => r.b !== null) ? fmt(tot.budget) : '—'} unit={disp} sub={rows.some((r) => r.b !== null) ? `${rows.filter((r) => r.b !== null).length} 个合同包已填` : '合同包里填「责任成本」'} />
        <Kpi label="签订价合计" value={rows.some((r) => r.c !== null) ? fmt(tot.contract, 2) : '—'} unit={disp} sub={signed.length ? `${signed.length} 个可对比 · 对应责任成本 ${fmt(tot.signedBudget)}` : rows.some((r) => r.c !== null) ? '缺责任成本，暂不能对比' : '还没有填签订价'} />
        <Kpi
          label={!signed.length ? '节超' : tot.diff >= 0 ? '节约（责任成本 − 签订价）' : '超支（签订价 − 责任成本）'}
          value={signed.length ? fmt(Math.abs(tot.diff)) : '—'}
          unit={disp}
          sub={totDiffRate === null ? '责任成本和签订价都填了才能对比' : `${tot.diff >= 0 ? '节约率' : '超支率'} ${pct(Math.abs(totDiffRate))}`}
          tone={signed.length ? (tot.diff >= 0 ? 'good' : 'bad') : undefined}
        />
        {hasIncome ? (
          <Kpi label="毛利（收入 − 签订价）" value={fmt(tot.profit)} unit={disp} sub={`毛利率 ${pct(totMargin)}`} tone={tot.profit >= 0 ? 'good' : 'bad'} />
        ) : (
          <Kpi label="毛利" value="—" sub="合同包里填「对应收入」后显示" />
        )}
        {(procAvg !== null || contractAvg !== null) && (
          <Kpi label="招采时效（平均）" value={procAvg === null ? '—' : procAvg.toFixed(0)} unit="天" sub={`发标 → 定标 · 合同时效 ${contractAvg === null ? '—' : contractAvg.toFixed(0) + ' 天'}`} />
        )}
      </div>

      {pkgs.length > 0 && (
        <div className="cost-bar-row">
          <div className="seg">
            <button className={view === 'cost' ? 'on' : ''} onClick={() => setView('cost')}>成本对比</button>
            <button className={view === 'proc' ? 'on' : ''} onClick={() => setView('proc')}>招采过程</button>
          </div>
          {canGroup && (
            <label className="tc-opt">
              <input type="checkbox" checked={groupOn} onChange={(e) => setGroup(e.target.checked)} />
              按品类分组
            </label>
          )}
          {tot.over > 0 && rows.some((r) => r.diff !== null && r.diff < 0 && !r.k.reason) && <span className="red-text" style={{ fontSize: 12 }}>有超支合同包还没写原因</span>}
        </div>
      )}

      {missing.length > 0 && (
        <div className="cost-warn" onClick={() => setRateOpen(true)}>
          还没有 {missing.join('、')} 的汇率，这些金额暂时不能换算成 {disp}（显示为「—」）。点这里填写。
        </div>
      )}

      {pkgs.length === 0 ? (
        <Empty title="还没有合同包" text="每签一个分包或采购合同，就加一个合同包：填责任成本和签订价（各自的币种），可以引用项目里的合同文件。">
          <button className="btn primary" onClick={() => setEdit({ id: uid(), name: '', status: '已签约', budget: { currency: disp }, contract: { currency: disp }, files: [] })}>+ 合同包</button>
        </Empty>
      ) : (
        <div className="card cost-table-wrap">
          {view === 'cost' ? (
            <table className="cost-table">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>合同包</th>
                  <th>状态</th>
                  <th className="num">责任成本</th>
                  <th className="num">签订价</th>
                  <th style={{ width: 150 }}>签订价 / 责任成本</th>
                  <th className="num" title="责任成本降低额 = 责任成本 − 签订价">节超</th>
                  {hasIncome && <th className="num">毛利率</th>}
                  <th>文件</th>
                </tr>
              </thead>
              {groups.map((g) => {
                const gb = g.rows.reduce((s, r) => s + (r.diff !== null ? r.b! : 0), 0)
                const gc = g.rows.reduce((s, r) => s + (r.diff !== null ? r.c! : 0), 0)
                const gd = gb - gc
                return (
                  <tbody key={g.name || '_'}>
                    {grouped && (
                      <tr className="cost-group">
                        <td colSpan={2}>
                          {g.name} <span className="faint">{g.rows.length} 个</span>
                        </td>
                        <td className="num">{fmt(g.rows.some((r) => r.b !== null) ? g.rows.reduce((s, r) => s + (r.b ?? 0), 0) : null)}</td>
                        <td className="num">{fmt(g.rows.some((r) => r.c !== null) ? g.rows.reduce((s, r) => s + (r.c ?? 0), 0) : null, 2)}</td>
                        <td>{gb ? <span className="faint">{pct(gc / gb)}</span> : null}</td>
                        <td className={'num ' + (gb ? (gd < 0 ? 'red-text' : 'green-text') : '')}>{gb ? (gd < 0 ? '超 ' : '省 ') + fmt(Math.abs(gd)) : '—'}</td>
                        {hasIncome && <td />}
                        <td />
                      </tr>
                    )}
                    {g.rows.map((r) => (
                      <CostRow key={r.k.id} r={r} disp={disp} showRate={perPkg && !sameRate} hasIncome={hasIncome} grouped={grouped} onEdit={() => setEdit(r.k)} />
                    ))}
                  </tbody>
                )
              })}
              <tfoot>
                <tr>
                  <td>合计（{disp}）</td>
                  <td />
                  <td className="num">{rows.some((r) => r.b !== null) ? fmt(tot.budget) : '—'}</td>
                  <td className="num">{rows.some((r) => r.c !== null) ? fmt(tot.contract, 2) : '—'}</td>
                  <td>{tot.signedBudget ? <span className="faint" style={{ fontSize: 12 }} title="只算责任成本和签订价都有的合同包">可对比部分 {pct(sum((r) => r.c, (r) => r.c !== null && r.b !== null) / tot.signedBudget)}</span> : null}</td>
                  <td className={'num ' + (tot.diff < 0 ? 'red-text' : 'green-text')}>{signed.length ? (tot.diff < 0 ? '超 ' : '省 ') + fmt(Math.abs(tot.diff)) : '—'}</td>
                  {hasIncome && <td className="num">{pct(totMargin)}</td>}
                  <td />
                </tr>
              </tfoot>
            </table>
          ) : (
            <table className="cost-table proc">
              <thead>
                <tr>
                  <th style={{ textAlign: 'left' }}>合同包</th>
                  <th>招标方式</th>
                  <th>招标编号</th>
                  <th>单位性质</th>
                  <th>招文发出</th>
                  <th>开标</th>
                  <th>定标</th>
                  <th>签约</th>
                  <th className="num" title="招标文件发出 → 定标审批完成">招采时效</th>
                  <th className="num" title="定标审批完成 → 合同签订">合同时效</th>
                  <th>经办人</th>
                </tr>
              </thead>
              {groups.map((g) => (
                <tbody key={g.name || '_'}>
                  {grouped && (
                    <tr className="cost-group">
                      <td colSpan={11}>
                        {g.name} <span className="faint">{g.rows.length} 个</span>
                      </td>
                    </tr>
                  )}
                  {g.rows.map((r) => (
                    <tr key={r.k.id} className="click" onClick={() => setEdit(r.k)}>
                      <td>
                        <div className="cost-name">{r.k.name || '未命名合同包'}</div>
                        <div className="faint cost-sub">{co(r.k.companyId) || ' '}</div>
                      </td>
                      <td className="ctr">{r.k.method || '—'}</td>
                      <td className="ctr mono">{r.k.bidNo || '—'}</td>
                      <td className="ctr">{r.k.nature || '—'}</td>
                      <td className="ctr">{r.k.tenderDate || '—'}</td>
                      <td className="ctr">{r.k.openDate || '—'}</td>
                      <td className="ctr">{r.k.awardDate || '—'}</td>
                      <td className="ctr">{r.k.signDate || '—'}</td>
                      <td className={'num' + (r.procDays !== null && r.procDays < 0 ? ' red-text' : r.procDays !== null && r.procDays > 30 ? ' amber-text' : '')} title={r.procDays !== null && r.procDays < 0 ? '定标日期早于发标日期，请检查' : ''}>{r.procDays === null ? '—' : r.procDays + ' 天'}</td>
                      <td className={'num' + (r.contractDays !== null && r.contractDays < 0 ? ' red-text' : r.contractDays !== null && r.contractDays > 15 ? ' amber-text' : '')} title={r.contractDays !== null && r.contractDays < 0 ? '签订日期早于定标日期，请检查' : ''}>{r.contractDays === null ? '—' : r.contractDays + ' 天'}</td>
                      <td className="ctr">{r.k.handler || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              ))}
              <tfoot>
                <tr>
                  <td colSpan={8}>平均</td>
                  <td className="num">{procAvg === null ? '—' : procAvg.toFixed(1) + ' 天'}</td>
                  <td className="num">{contractAvg === null ? '—' : contractAvg.toFixed(1) + ' 天'}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          )}
        </div>
      )}
      <div className="cost-foot faint">
        节超 = 责任成本 − 签订价，正数为节约、负数为超支；按「{disp}」显示，原币金额写在下方小字里。点一行编辑。
        <span className="spacer" />
        <button className="btn small" onClick={onRemove}>移除这张成本表</button>
      </div>

      {rateOpen && (
        <RateDialog
          sets={sets}
          usage={Object.fromEntries(sets.map((s) => [s.id, pkgs.filter((k) => k.rateSetId === s.id).map((k) => k.name)]))}
          activeId={active?.id || null}
          need={[...new Set([...used.filter((c) => c !== 'USD'), ...(disp !== 'USD' ? [disp] : [])])]}
          all={sup.currencies.filter((c) => c !== 'USD')}
          onSave={(list, id) => {
            const a = list.find((s) => s.id === id) || list[0]
            // 删掉的方案：选了它的合同包改回默认
            const ids = new Set(list.map((s) => s.id))
            const fixed = pkgs.some((k) => k.rateSetId && !ids.has(k.rateSetId)) ? pkgs.map((k) => (k.rateSetId && !ids.has(k.rateSetId) ? { ...k, rateSetId: null } : k)) : undefined
            save({ rateSets: list, rateSetId: a?.id, rates: a?.rates || {}, rateDate: a?.date, ...(fixed ? { packages: fixed } : {}) })
            setRateOpen(false)
          }}
          onClose={() => setRateOpen(false)}
        />
      )}
      {edit && <PkgDialog pkg={edit} project={p} country={country} peers={peers} currencies={currencies} sets={sets} defaultSet={active} perPkg={perPkg} onClose={() => setEdit(null)} onSave={(k) => (savePkg(k), setEdit(null))} onDelete={pkgs.some((x) => x.id === edit.id) ? () => (delPkg(edit.id), setEdit(null)) : undefined} />}
    </div>
  )
}

/** 成本对比里的一行：名字（品类、招标方式、单位、合同号）、金额、节超；超支的写原因，没写就提示 */
function CostRow({ r, disp, showRate, hasIncome, grouped, onEdit }: { r: any; disp: string; showRate: boolean; hasIncome: boolean; grouped: boolean; onEdit: () => void }) {
  const { data } = useApp()
  const k: Pkg = r.k
  const over = r.diff !== null && r.diff < 0
  const co = data.companies.find((c) => c.id === k.companyId)?.name || ''
  const orig = (m?: Money, d = 0) => (hasAmt(m) && m!.currency !== disp ? `${fmt(Number(m!.amount), d)} ${m!.currency}` : '')
  return (
    <tr className="click" onClick={onEdit}>
      <td>
        <div className="cost-name">
          {k.name || '未命名合同包'}
          {showRate && r.rs && (
            <span className={'cost-rate-tag' + (k.rateSetId && r.rs.id === k.rateSetId ? ' own' : '')} title={(k.rateSetId && r.rs.id === k.rateSetId ? '这个合同包选的汇率' : '没单独选，用默认方案') + '：' + setLabel(r.rs) + '\n' + Object.entries<number>(r.rs.rates).map(([c, v]) => `1 USD = ${v} ${c}`).join('\n')}>
              {(r.rs.date || '').slice(5) || '未填日期'} 汇率
            </span>
          )}
        </div>
        <div className="faint cost-sub">
          {!grouped && k.category && <span className="cost-cat">{k.category}</span>}
          {[k.method, co, k.contractNo, k.signDate].filter(Boolean).join(' · ') || ' '}
        </div>
        {over && (
          <div className={'cost-reason' + (k.reason ? '' : ' no-reason')} title={k.reason || ''}>
            {k.reason ? '超支原因：' + k.reason : '⚠ 还没写超支原因'}
          </div>
        )}
      </td>
      <td style={{ textAlign: 'center' }}>
        <span className={'tag ' + statusCls(k.status)}>{k.status || '—'}</span>
      </td>
      <td className="num">
        {fmt(r.b)}
        {orig(k.budget) && <div className="faint cost-sub">{orig(k.budget)}</div>}
      </td>
      <td className="num">
        {fmt(r.c, 2)}
        {orig(k.contract) && <div className="faint cost-sub">{orig(k.contract, 2)}</div>}
      </td>
      <td>
        {r.ratio !== null ? (
          <div className="cost-bar" title={`签订价是责任成本的 ${pct(r.ratio)}`}>
            <div className="cost-bar-track">
              <div className={'cost-bar-fill' + (over ? ' over' : '')} style={{ width: Math.min(100, (r.ratio / 1.25) * 100) + '%' }} />
              <div className="cost-bar-mark" style={{ left: (1 / 1.25) * 100 + '%' }} />
            </div>
            <span className={over ? 'red-text' : ''}>{pct(r.ratio)}</span>
          </div>
        ) : (
          <span className="faint" style={{ fontSize: 12 }}>{!hasAmt(k.contract) ? '未签' : !hasAmt(k.budget) ? '缺责任成本' : '缺汇率'}</span>
        )}
      </td>
      <td className={'num ' + (r.diff === null ? '' : over ? 'red-text' : 'green-text')}>
        {r.diff === null ? '—' : (over ? '超 ' : '省 ') + fmt(Math.abs(r.diff))}
        {r.diffRate !== null && <div className="cost-sub">{pct(Math.abs(r.diffRate))}</div>}
      </td>
      {hasIncome && <td className={'num ' + (r.margin === null ? '' : r.margin < 0 ? 'red-text' : '')}>{pct(r.margin)}</td>}
      <td style={{ textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
        <FileChips files={k.files || []} compact />
      </td>
    </tr>
  )
}

function Kpi({ label, value, unit, sub, tone }: { label: string; value: string; unit?: string; sub?: string; tone?: 'good' | 'bad' }) {
  return (
    <div className={'card cost-kpi' + (tone ? ' ' + tone : '')}>
      <div className="stat-label">{label}</div>
      <div className="cost-kpi-v">
        {value}
        {unit && value !== '—' && <span className="cost-kpi-u">{unit}</span>}
      </div>
      {sub && <div className="stat-sub">{sub}</div>}
    </div>
  )
}
