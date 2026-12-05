import { Fragment, useMemo, useState } from 'react'
import { api, errMsg, refWarn, uid, useApp, ymd } from '../../lib'
import { useSup } from '../../components/company'
import { DropZone, Files } from '../../components/Files'
import { toUsd } from '../../../../shared/util'
import { INQ, money } from './shared'
import { SendDialog } from './SendDialog'
import { QuoteDialog } from './QuoteDialog'
import { ProcurementFields, ComplianceCard } from './Compliance'
import { lastLog, awaitingReply, SendLog } from './SendLog'

// 一条询价的详情：基本信息、询价文件版次、发包与回价、比价

export function InquiryDetail({ x, onDeleted, onExport }: { x: any; onDeleted: () => void; onExport: () => void }) {
  const sup = useSup()
  const { data, saveItem, deleteItem, go, toast } = useApp()
  const [sending, setSending] = useState(false)
  const [quoteFor, setQuoteFor] = useState<any>(null)
  // 只传改动的字段，避免慢操作（复制文件）结束时把这期间改的其他字段用旧值盖回去
  const save = (patch: any) => saveItem('inquiries', { id: x.id, ...patch })
  const co = (id: string) => data.companies.find((c) => c.id === id)
  const sends: any[] = x.sends || []
  const quotes: any[] = x.quotes || []
  const versions: any[] = x.versions || []

  const fld = (k: string, label: string, type = 'text', wide = false) => (
    <div className="field" style={wide ? { gridColumn: '1 / -1' } : undefined}>
      <label>{label}</label>
      {type === 'area' ? (
        <textarea className="input" rows={2} defaultValue={x[k] || ''} onBlur={(e) => e.target.value !== (x[k] || '') && save({ [k]: e.target.value })} />
      ) : (
        <input type={type} className="input" defaultValue={x[k] ?? ''} onBlur={(e) => e.target.value !== String(x[k] ?? '') && save({ [k]: type === 'number' ? (e.target.value === '' ? null : Number(e.target.value)) : e.target.value })} />
      )}
    </div>
  )

  // 比价：每家取最新一轮回价
  const latest = useMemo(() => {
    const m = new Map<string, any>()
    for (const r of [...quotes].sort((a, b) => (Number(a.round) || 0) - (Number(b.round) || 0) || String(a.date).localeCompare(String(b.date)))) m.set(r.companyId, r)
    return [...m.values()]
  }, [quotes])
  const usdList = latest.map((r) => toUsd(r)).filter((v) => v !== null) as number[]
  const sameCur = new Set(latest.map((r) => r.currency)).size === 1
  const minVal = sameCur ? Math.min(...latest.map((r) => Number(r.amount) || Infinity)) : usdList.length ? Math.min(...usdList) : null
  const isMin = (r: any) => (sameCur ? Number(r.amount) === minVal : toUsd(r) === minVal)

  // 「上传」文件：复制进项目文件夹（询价文件按版次、回价文件按单位分开放）
  const storeFiles = (kind: 'version' | 'quote', sub: string, paths: string[]): Promise<string[]> =>
    api.call('inquiry:storeFiles', { projectId: x.projectId, name: x.name }, kind, sub, paths).catch((e: any) => (toast(errMsg(e)), []))
  // 删除文件：工作台复制进项目「03 询价文件 / 04 回价与比价」的文件移到回收站；别处的原文件只取消关联
  const trash = async (files: string[]) => {
    if (!files?.length) return
    try {
      // 别处（资料库引用、待办、其他询价…）还关联着这个文件：先问，取消就只从这里移除、文件保留
      const refs = (await Promise.all(files.map((f) => api.call('memo:findRefs', { kind: 'abs', path: f }).catch(() => []))))
        .flat()
        .filter((r: any) => !(r.where === '询价' && r.id === x.id))
      if (refs.length && !confirm(`已从这里移除。要不要把文件也移到回收站？${refWarn(refs)}\n\n确定 = 移到回收站；取消 = 文件保留`)) return
      const n = await api.call('inquiry:trashFiles', files)
      if (n) toast(`已把 ${n} 个文件移到回收站`)
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const fname = (f: string) => f.split(/[\\/]/).pop()
  const newVersion = async (paths: string[]) => {
    const v = (versions.reduce((m, y) => Math.max(m, Number(y.version) || 0), 0) || 0) + 1
    const files = await storeFiles('version', 'V' + v, paths)
    if (!files.length) return
    save({ versions: [{ id: uid(), version: v, date: ymd(), author: '', summary: '', files, status: '当前版本' }, ...versions.map((y) => ({ ...y, status: '已作废' }))] })
    toast(`已新建第 ${v} 版，${files.length} 个文件`)
  }
  const addToVersion = async (v: any, paths: string[]) => {
    const files = await storeFiles('version', 'V' + v.version, paths)
    if (files.length) save({ versions: versions.map((y) => (y.id === v.id ? { ...y, files: [...new Set([...(y.files || []), ...files])] } : y)) })
  }
  // 回价文件拖到某一家那一行：直接打开「记录回价」，文件已附上，收到日期默认今天
  const [dragRow, setDragRow] = useState<string | null>(null)
  const dropQuote = async (s: any, e: React.DragEvent) => {
    e.preventDefault()
    setDragRow(null)
    const paths = Array.from(e.dataTransfer.files).map((f) => api.pathForFile(f)).filter(Boolean)
    if (!paths.length) return
    const files = await storeFiles('quote', co(s.companyId)?.name || '未知单位', paths)
    if (files.length) setQuoteFor({ send: s, files })
  }

  const [openLog, setOpenLog] = useState<string | null>(null)
  const updSend = (id: string, patch: any) => save({ sends: sends.map((s) => (s.id === id ? { ...s, ...patch } : s)) })
  const award = (companyId: string | null) => save({ awardedCompanyId: companyId, status: companyId ? '已定标' : '比价中' })

  // 推荐供应商：专业标签包含询价专业的
  const recommend = data.companies.filter((c) => c.unitType === '供应商' && x.discipline && (c.specialties || []).includes(x.discipline) && !sends.some((s) => s.companyId === c.id))

  return (
    <div style={{ maxWidth: 1000 }}>
      <div className="row" style={{ marginBottom: 10 }}>
        <input className="input" style={{ fontSize: 16, fontWeight: 700, flex: 1 }} defaultValue={x.name} onBlur={(e) => e.target.value.trim() && e.target.value !== x.name && save({ name: e.target.value.trim() })} />
        <select className="input" style={{ width: 'auto' }} value={x.status} onChange={(e) => save({ status: e.target.value })}>
          {INQ.status.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <button className="btn" onClick={onExport} title="导出这条询价的比价表，可选工作表和字段">导出比价表</button>
        <button className="btn danger" onClick={async () => confirm(`删除询价「${x.name}」？`) && (await deleteItem('inquiries', x.id), onDeleted())}>删除</button>
      </div>

      <div className="card card-body" style={{ marginBottom: 12 }}>
        <div className="grid3">
          <div className="field">
            <label>所属项目</label>
            <select className="input" value={x.projectId || ''} onChange={(e) => save({ projectId: e.target.value || null })}>
              <option value="">未关联</option>
              {data.projects.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>询价专业</label>
            <input className="input" list="inq-disc" defaultValue={x.discipline || ''} onBlur={(e) => e.target.value !== (x.discipline || '') && save({ discipline: e.target.value.trim() })} />
            <datalist id="inq-disc">
              {sup.specialties.map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </div>
          <div className="field">
            <label>币种</label>
            <select className="input" value={x.currency || 'CNY'} onChange={(e) => save({ currency: e.target.value })}>
              {sup.currencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </div>
          {fld('startDate', '启动时间', 'date')}
          {fld('deadline', '回价截止', 'date')}
          {fld('buyer', '采购负责人')}
          {fld('location', '交货地点')}
          {fld('budget', `控制价 / 测算价（不含税，${x.currency || 'CNY'}）`, 'number')}
          {fld('budgetNote', '控制价说明')}
          {fld('scope', '工作范围简介', 'area', true)}
        </div>
        <ProcurementFields x={x} save={save} />
      </div>

      <ComplianceCard x={x} />

      {/* 询价文件版次 */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-head">
          询价文件版次 <span className="faint">{versions.length}</span>
          <span className="spacer" />
          <button
            className="btn small"
            onClick={async () => {
              const files: string[] = await api.call('dialog:pickFiles', '选择询价文件（清单、图纸、技术要求）')
              if (files.length) newVersion(files)
            }}
          >
            + 新版次
          </button>
        </div>
        <DropZone className="card-body" onPaths={newVersion} hint="松开鼠标：用这些文件新建一版询价文件">
          {versions.length === 0 ? (
            <div className="drop-empty">把工程量清单、图纸、技术要求等文件拖到这里，就建好第 1 版；也可以点「+ 新版次」选择文件。改版时再拖一次，旧版自动标为作废。</div>
          ) : (
            <div className="faint" style={{ fontSize: 11.5, marginBottom: 6 }}>文件拖到某一版上是补充到这一版；拖到空白处是新建一版。文件会复制到项目文件夹里保存。</div>
          )}
          {versions.map((v) => (
            <div key={v.id} className="sub-card">
              <div className="row">
                <b>第 {v.version} 版</b>
                <span className={'tag' + (v.status === '当前版本' ? ' good' : '')}>{v.status}</span>
                <input type="date" className="input" style={{ width: 150 }} defaultValue={v.date} onBlur={(e) => save({ versions: versions.map((y) => (y.id === v.id ? { ...y, date: e.target.value } : y)) })} />
                <input className="input" placeholder="编制人" defaultValue={v.author} style={{ width: 100 }} onBlur={(e) => save({ versions: versions.map((y) => (y.id === v.id ? { ...y, author: e.target.value } : y)) })} />
                <input className="input" placeholder="清单内容简介 / 改了什么" defaultValue={v.summary} onBlur={(e) => save({ versions: versions.map((y) => (y.id === v.id ? { ...y, summary: e.target.value } : y)) })} />
                <button className="icon-btn" title="删除这一版" onClick={async () => confirm(`删除第 ${v.version} 版？${v.files?.length ? `其中 ${v.files.length} 个文件会移到回收站。` : ''}`) && (await save({ versions: versions.filter((y) => y.id !== v.id) }), trash(v.files || []))}>×</button>
              </div>
              <Files
                files={v.files}
                onAdd={async () => {
                  const fs: string[] = await api.call('dialog:pickFiles', '添加询价文件')
                  if (fs.length) addToVersion(v, fs)
                }}
                onDropPaths={(ps) => addToVersion(v, ps)}
                dropHint="或把文件拖到这一版"
                onRemove={async (f) => confirm(`删除文件「${fname(f)}」？会移到回收站。`) && (await save({ versions: versions.map((y) => (y.id === v.id ? { ...y, files: y.files.filter((z: string) => z !== f) } : y)) }), trash([f]))}
              />
            </div>
          ))}
        </DropZone>
      </div>

      {/* 发包与回价 */}
      <div className="card" style={{ marginBottom: 12 }}>
        <div className="card-head">
          发包与回价 <span className="faint">发 {sends.length} 家 · 已回 {sends.filter((s) => s.status === '已回价').length} 家</span>
          <span className="spacer" />
          <button className="btn small primary" onClick={() => setSending(true)}>+ 发给单位</button>
        </div>
        <div className="card-body">
          {sends.length === 0 && <div className="faint" style={{ fontSize: 12 }}>点「+ 发给单位」选择要询价的供应商。{x.discipline ? `专业标签含「${x.discipline}」的供应商会排在前面。` : '先填「询价专业」，可以按专业推荐供应商。'}</div>}
          {sends.length > 0 && <div className="faint" style={{ fontSize: 11.5, marginBottom: 6 }}>收到回价文件时，直接拖到对应单位那一行，就会打开「记录回价」并附上文件，收到日期默认今天。</div>}
          {sends.length > 0 && (
            <div className="tbl-wrap"><table className="tbl sends-tbl">
              <thead>
                <tr>
                  <th>单位</th>
                  <th>发送日期</th>
                  <th>渠道</th>
                  <th>回价截止</th>
                  <th>状态</th>
                  <th>回价</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {sends.map((s) => {
                  const rs = quotes.filter((r) => r.companyId === s.companyId)
                  const c = co(s.companyId)
                  const logs: any[] = s.log || []
                  const waiting = awaitingReply(s)
                  return (
                    <Fragment key={s.id}>
                    <tr
                      key={s.id}
                      className={'drop-row' + (dragRow === s.id ? ' over' : '')}
                      title="把这家的回价文件拖到这一行，直接记录回价"
                      onDragOver={(e) => e.dataTransfer.types.includes('Files') && (e.preventDefault(), dragRow !== s.id && setDragRow(s.id))}
                      onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDragRow(null)}
                      onDrop={(e) => dropQuote(s, e)}
                    >
                      <td style={{ minWidth: 150 }}>
                        <span className="click" onClick={() => c && go({ page: 'contacts', companyId: c.id })}>{c?.name || '（已删除的单位）'}</span>
                        {c?.grade && c.grade !== '待评价' && <span className="tag" style={{ marginLeft: 4 }}>{c.grade}</span>}
                        <div className="row" style={{ gap: 6, marginTop: 3 }}>
                          <button className={'btn small log-toggle' + (openLog === s.id ? ' on' : '')} onClick={() => setOpenLog(openLog === s.id ? null : s.id)} title="这家的往来记录：对方每次回复、我方每次回复的时间、渠道和内容">
                            往来 {logs.length || ''}
                          </button>
                          {waiting && <span className="tag amber" title={'对方 ' + waiting.date + ' 来信，还没记我方回复'}>待我回复</span>}
                        </div>
                        {!openLog && logs.length > 0 && <div className="faint log-last" title={lastLog(s).content}>{lastLog(s).date.slice(5)} {lastLog(s).dir === '对方' ? '对方' : '我方'}：{lastLog(s).content}</div>}
                      </td>
                      <td><input type="date" className="input" style={{ width: '100%', minWidth: 118 }} defaultValue={s.date} onBlur={(e) => updSend(s.id, { date: e.target.value })} /></td>
                      <td>
                        <select className="input" style={{ width: '100%', minWidth: 76 }} value={s.channel || ''} onChange={(e) => updSend(s.id, { channel: e.target.value })}>
                          <option value="">—</option>
                          {INQ.channels.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </td>
                      <td><input type="date" className="input" style={{ width: '100%', minWidth: 118 }} defaultValue={s.deadline || x.deadline || ''} onBlur={(e) => updSend(s.id, { deadline: e.target.value })} /></td>
                      <td>
                        <select className="input" style={{ width: '100%', minWidth: 76 }} value={s.status} onChange={(e) => updSend(s.id, { status: e.target.value })}>
                          {INQ.sendStatus.map((o) => (
                            <option key={o}>{o}</option>
                          ))}
                        </select>
                      </td>
                      <td>
                        {rs
                          .slice()
                          .sort((a, b) => (Number(a.round) || 0) - (Number(b.round) || 0))
                          .map((r) => (
                            <div key={r.id} className="round-line">
                              <span className="click" title="打开这一轮回价" onClick={() => setQuoteFor({ quote: r })}>
                                第 {r.round || 1} 轮 · <b>{money(r.amount)}</b> {r.currency}
                              </span>
                              {r.verify === '待核实' && <span className="tag red" style={{ marginLeft: 4 }} title={r.issues || ''}>待核实</span>}
                              {(r.files || []).map((f: string) => (
                                <div
                                  key={f}
                                  className="click round-file"
                                  title={f + '\n单击打开，右键在文件夹中显示，可直接拖到微信 / 邮件里'}
                                  draggable
                                  onDragStart={(e) => (e.preventDefault(), api.startDragAbs(f))}
                                  onClick={() => api.call('shell:openPath', f)}
                                  onContextMenu={(e) => (e.preventDefault(), api.call('shell:reveal', f))}
                                >
                                  📎 {fname(f)}
                                </div>
                              ))}
                            </div>
                          ))}
                        <button className="btn small" onClick={() => setQuoteFor({ send: s })}>
                          {rs.length ? `+ 第 ${Math.max(...rs.map((r) => Number(r.round) || 1)) + 1} 轮` : '+ 回价'}
                        </button>
                      </td>
                      <td>
                        <button
                          className="icon-btn"
                          title="移除"
                          onClick={async () => confirm(`移除这家？${rs.length ? `它的 ${rs.length} 轮回价也会一起删除，回价文件移到回收站。` : ''}`) && (await save({ sends: sends.filter((y) => y.id !== s.id), quotes: quotes.filter((r) => r.companyId !== s.companyId) }), trash(rs.flatMap((r) => r.files || [])))}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                    {openLog === s.id && (
                      <tr className="log-row">
                        <td colSpan={7}>
                          <SendLog x={x} s={s} quotes={rs} onSave={(log) => updSend(s.id, { log })} />
                        </td>
                      </tr>
                    )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table></div>
          )}
        </div>
      </div>

      {/* 比价 */}
      {latest.length > 0 && (
        <div className="card" style={{ marginBottom: 12 }}>
          <div className="card-head">
            比价 <span className="faint">每家取最新一轮，按不含税价比{!sameCur ? '；币种不同时按折合 USD 比较（回价里填汇率）' : ''}{x.budget ? `；控制价 ${money(x.budget)} ${x.currency || ''}` : ''}</span>
          </div>
          <div className="card-body">
            <table className="tbl">
              <thead>
                <tr>
                  <th>单位</th>
                  <th>轮次</th>
                  <th>报价（不含税）</th>
                  <th>含税总价</th>
                  <th>折合 USD</th>
                  {x.budget ? <th>比控制价</th> : null}
                  <th>工期/交货期（天）</th>
                  <th>付款条件</th>
                  <th>有效期至</th>
                  <th>范围 / 偏差</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {latest
                  .slice()
                  .sort((a, b) => (toUsd(a) ?? Number(a.amount)) - (toUsd(b) ?? Number(b.amount)))
                  .map((r) => (
                    <tr key={r.id} className={isMin(r) ? 'best' : ''}>
                      <td>
                        <span className="click" onClick={() => setQuoteFor({ quote: r })}>{co(r.companyId)?.name}</span>
                        {isMin(r) && <span className="tag good" style={{ marginLeft: 4 }}>最低</span>}
                        {x.awardedCompanyId === r.companyId && <span className="tag amber" style={{ marginLeft: 4 }}>定标</span>}
                        {r.verify === '待核实' && (
                          <span className="tag red" style={{ marginLeft: 4 }} title={r.issues || ''}>
                            待核实
                          </span>
                        )}
                        {r.quoteNo && <div className="faint" style={{ fontSize: 11 }}>{r.quoteNo}</div>}
                        {r.issues && <div className="red-text" style={{ fontSize: 11, maxWidth: 220 }}>{r.issues}</div>}
                      </td>
                      <td>{r.round || 1}{r.versionNo ? <div className="faint" style={{ fontSize: 11 }}>回应 V{r.versionNo}</div> : null}</td>
                      <td>
                        <b>{money(r.amount)}</b> {r.currency}
                        <div className="faint" style={{ fontSize: 11 }}>{r.tax}{r.taxRate ? ` · 税率 ${r.taxRate}%` : ''}</div>
                      </td>
                      <td className="muted">{r.amountWithTax ? `${money(r.amountWithTax)} ${r.currency}` : ''}</td>
                      <td className="muted">{toUsd(r) !== null ? money(toUsd(r)) : ''}</td>
                      {x.budget ? (
                        <td className={Number(r.amount) > x.budget ? 'red-text' : 'muted'}>
                          {(((Number(r.amount) - x.budget) / x.budget) * 100).toFixed(1)}%
                        </td>
                      ) : null}
                      <td className="muted">{r.leadDays}</td>
                      <td className="muted">{r.payment}</td>
                      <td className={r.validTo && r.validTo < ymd() ? 'red-text' : 'muted'}>{r.validTo}{r.validTo && r.validTo < ymd() ? <div style={{ fontSize: 11 }}>已过期</div> : null}</td>
                      <td className="muted" style={{ maxWidth: 220, fontSize: 12 }}>{[r.scopeNote, r.deviation].filter(Boolean).join('；')}</td>
                      <td>
                        {x.awardedCompanyId === r.companyId ? (
                          <button className="btn small" onClick={() => award(null)}>取消定标</button>
                        ) : (
                          <button className="btn small" onClick={() => award(r.companyId)}>定标</button>
                        )}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
            <div className="field" style={{ marginTop: 10 }}>
              <label>比选结论</label>
              <textarea className="input" rows={2} defaultValue={x.conclusion || ''} onBlur={(e) => e.target.value !== (x.conclusion || '') && save({ conclusion: e.target.value })} />
            </div>
          </div>
        </div>
      )}

      {sending && (
        <SendDialog
          x={x}
          recommend={recommend}
          onClose={() => setSending(false)}
          onSend={(ids) => {
            const add = ids.filter((id) => !sends.some((s) => s.companyId === id)).map((id) => ({ id: uid(), companyId: id, date: ymd(), channel: '邮件', deadline: x.deadline || '', status: '已发送' }))
            save({ sends: [...sends, ...add], status: x.status === '编制中' ? '询价中' : x.status })
            setSending(false)
          }}
        />
      )}
      {quoteFor && (
        <QuoteDialog
          x={x}
          send={quoteFor.send}
          quote={quoteFor.quote}
          initialFiles={quoteFor.files}
          storeFiles={(paths, company) => storeFiles('quote', company, paths)}
          onClose={(added) => (trash(added), setQuoteFor(null))}
          onSave={async (r, del, removed) => {
            const others = quotes.filter((y) => y.id !== r.id)
            const nextQuotes = del ? others : [...others, r]
            // 收到回价：把对应发包状态改为「已回价」
            const nextSends = sends.map((s) => (s.companyId === r.companyId && !del && s.status !== '已回价' ? { ...s, status: '已回价' } : s))
            const allIn = nextSends.length && nextSends.every((s) => s.status !== '已发送')
            setQuoteFor(null)
            // 先保存再删文件：删的时候主进程会跳过别处还在用的文件
            await save({ quotes: nextQuotes, sends: nextSends, status: allIn && x.status === '询价中' ? '比价中' : x.status })
            trash(del ? r.files || [] : removed || [])
          }}
        />
      )}
    </div>
  )
}
