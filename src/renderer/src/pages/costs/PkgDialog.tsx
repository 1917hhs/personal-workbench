import { useEffect, useState } from 'react'
import { api, FileLink, joinPath, normPath, useApp } from '../../lib'
import { Modal } from '../../ui'
import RefPicker, { RefAttrs } from '../RefPicker'
import { CompanyPicker } from '../../components/company'
import type { Money, RateSet } from '../../../../shared/types'
import { Pkg, CATS, METHODS, NATURES, dayGap, setLabel, STATUS, hasAmt, SIGNED, splitNo } from './shared'
import { FileChips } from './FileChips'

// 新建 / 修改合同包（含金额输入框）

/** 金额 + 币种 */
function MoneyInput({ value, onChange, currencies }: { value?: Money; onChange: (m: Money) => void; currencies: string[] }) {
  const v = value || {}
  return (
    <div className="money-in">
      <input className="input" type="number" step="any" placeholder="金额" value={v.amount ?? ''} onChange={(e) => onChange({ ...v, amount: e.target.value === '' ? null : Number(e.target.value) })} />
      <select className="input" value={v.currency || 'USD'} onChange={(e) => onChange({ ...v, currency: e.target.value })}>
        {currencies.map((c) => (
          <option key={c}>{c}</option>
        ))}
      </select>
    </div>
  )
}

export function PkgDialog({ pkg, project, country, peers, currencies, sets, defaultSet, perPkg, onSave, onClose, onDelete }: { pkg: Pkg; project: any; country: string; peers: { k: Pkg; projectId: string; projectName: string }[]; currencies: string[]; sets: RateSet[]; defaultSet: RateSet | null; perPkg: boolean; onSave: (k: Pkg) => void; onClose: () => void; onDelete?: () => void }) {
  const { data, toast } = useApp()
  const [k, setK] = useState<Pkg>(pkg)
  const [picking, setPicking] = useState(false)
  const set = (patch: Partial<Pkg>) => setK({ ...k, ...patch })
  const inqs = data.inquiries.filter((x) => x.projectId === project.id)
  const addFiles = (more: FileLink[]) => {
    const cur = k.files || []
    const add = more.filter((m) => !cur.some((c) => normPath(c.path) === normPath(m.path)))
    if (!add.length) return toast('已经引用过了')
    set({ files: [...cur, ...add] })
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
  // 选了询价、还没填单位时，带出定标单位
  useEffect(() => {
    const x = inqs.find((i) => i.id === k.inquiryId)
    if (x?.awardedCompanyId && !k.companyId) set({ companyId: x.awardedCompanyId })
  }, [k.inquiryId])
  /** 从关联的询价带入：发标日期（最早发出）、开标（回价截止）、定标单位及其最新报价（作签订价参考，只填空着的） */
  const fromInquiry = () => {
    const x = inqs.find((i) => i.id === k.inquiryId)
    if (!x) return
    const sends = (x.sends || []).map((s: any) => s.date).filter(Boolean).sort()
    const vdates = (x.versions || []).map((v: any) => v.date).filter(Boolean).sort()
    const p: Partial<Pkg> = {}
    if (!k.tenderDate) p.tenderDate = sends[0] || vdates[0] || x.startDate || undefined
    if (!k.openDate && x.deadline) p.openDate = x.deadline
    if (!k.companyId && x.awardedCompanyId) p.companyId = x.awardedCompanyId
    const cid = k.companyId || x.awardedCompanyId
    const q = [...(x.quotes || [])].filter((q: any) => q.companyId === cid).sort((a: any, b: any) => (Number(a.round) || 0) - (Number(b.round) || 0) || String(a.date).localeCompare(String(b.date))).pop()
    if (q && !hasAmt(k.contract) && Number(q.amount) > 0) p.contract = { amount: Number(q.amount), currency: q.currency || 'USD' }
    const n = Object.keys(p).length
    if (!n) return toast('没有可以带入的（已填的不会覆盖）')
    set(p)
    toast(`已从询价带入 ${n} 项，请核对`)
  }
  // 同国别其他合同已用的编号：同号的合同（共用），以及每种前缀的下一个号
  const others = peers.filter((x) => x.k.id !== k.id)
  const bid = (k.bidNo || '').trim()
  const same = bid ? others.filter((x) => (x.k.bidNo || '').trim() === bid) : []
  const nextNos = (() => {
    const by = new Map<string, { num: number; width: number; last: string }>()
    for (const x of others) {
      const s = splitNo(x.k.bidNo!)
      if (!s) continue
      const cur = by.get(s.prefix)
      const last = x.k.signDate || x.k.awardDate || x.k.tenderDate || ''
      if (!cur || s.num > cur.num) by.set(s.prefix, { num: s.num, width: s.width, last: cur && cur.last > last ? cur.last : last })
      else if (last > cur.last) cur.last = last
    }
    return [...by.entries()]
      .sort((a, b) => b[1].last.localeCompare(a[1].last))
      .slice(0, 4)
      .map(([pre, v]) => pre + String(v.num + 1).padStart(v.width, '0'))
  })()
  const sec = (t: string, sub?: string) => (
    <div className="pkg-sec">
      {t}
      {sub && <span className="faint">{sub}</span>}
    </div>
  )

  return (
    <Modal
      title={pkg.name ? '编辑合同包' : '新增合同包'}
      width={680}
      onClose={onClose}
      footer={
        <>
          {onDelete && (
            <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => confirm(`删除合同包「${k.name || '未命名'}」？`) && onDelete()}>
              删除
            </button>
          )}
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn primary" disabled={!k.name.trim()} onClick={() => onSave({ ...k, name: k.name.trim(), bidNo: (k.bidNo || '').trim(), contractNo: (k.contractNo || '').trim() })}>保存</button>
        </>
      }
    >
      <div className="pkg-form">
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>合同包名称（工程名称）</label>
          <input className="input" autoFocus value={k.name} placeholder="如：电气工程分包、阀门附件采购" onChange={(e) => set({ name: e.target.value })} />
        </div>
        <div className="field">
          <label>品类</label>
          <div className="chip-pick">
            {CATS.map((c) => (
              <button key={c} type="button" className={k.category === c ? 'on' : ''} onClick={() => set({ category: k.category === c ? '' : c })}>
                {c}
              </button>
            ))}
          </div>
        </div>
        <div className="field">
          <label>状态</label>
          <select className="input" value={k.status || ''} onChange={(e) => set({ status: e.target.value })}>
            {STATUS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>中标单位</label>
          <CompanyPicker value={k.companyId} onChange={(id) => set({ companyId: id })} />
        </div>
        <div className="field">
          <label>单位性质</label>
          <select className="input" value={k.nature || ''} onChange={(e) => set({ nature: e.target.value })}>
            <option value="">—</option>
            {NATURES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>

        {sec('金额', '各自选币种，按汇率方案换算')}
        <div className="field money">
          <label>责任成本</label>
          <MoneyInput value={k.budget} currencies={currencies} onChange={(m) => set({ budget: m })} />
        </div>
        <div className="field money">
          <label>签订价（分包合同额）</label>
          <MoneyInput value={k.contract} currencies={currencies} onChange={(m) => set({ contract: m })} />
        </div>
        <div className="field money">
          <label>
            对应收入 <span className="faint">（可选，算毛利）</span>
          </label>
          <MoneyInput value={k.income} currencies={currencies} onChange={(m) => set({ income: m })} />
        </div>
        {sets.length > 1 ? (
          <div className="field">
            <label>
              换算汇率 <span className="faint">{perPkg ? '（如签订时的汇率）' : '（切到「各合同包用自己的汇率」时生效）'}</span>
            </label>
            <select className="input" value={k.rateSetId || ''} onChange={(e) => set({ rateSetId: e.target.value || null })}>
              <option value="">默认方案{defaultSet ? `（${setLabel(defaultSet)}）` : ''}</option>
              {sets.map((s) => (
                <option key={s.id} value={s.id}>{setLabel(s)}</option>
              ))}
            </select>
          </div>
        ) : (
          <div />
        )}

        {sec('招采过程', '填了日期会自动算招采时效、合同时效')}
        <div className="field">
          <label>招标方式</label>
          <select className="input" value={k.method || ''} onChange={(e) => set({ method: e.target.value })}>
            <option value="">—</option>
            {METHODS.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>
            招标编号 <span className="faint">{country ? `（${country}所有合同连续编号）` : '（先在表头设国别）'}</span>
          </label>
          <input className="input" value={k.bidNo || ''} placeholder={nextNos[0] ? '下一个：' + nextNos[0] : ''} onChange={(e) => set({ bidNo: e.target.value })} />
          {!k.bidNo && nextNos.length > 0 && (
            <div className="bid-hint">
              下一个可用：
              {nextNos.map((n) => (
                <button key={n} type="button" onClick={() => set({ bidNo: n })}>{n}</button>
              ))}
            </div>
          )}
          {k.bidNo && same.length > 0 && (
            <div className="bid-hint warn" title={same.map((x) => `${x.projectName} · ${x.k.name}`).join('\n')}>
              这个编号也用在：{same.map((x) => (x.projectId === project.id ? '' : x.projectName + ' · ') + x.k.name).join('、')}（同一次招标分签多个合同可以共用）
            </div>
          )}
        </div>
        <div className="field">
          <label>来自哪条询价</label>
          <div className="row" style={{ gap: 6 }}>
            <select className="input" style={{ flex: 1, minWidth: 0 }} value={k.inquiryId || ''} onChange={(e) => set({ inquiryId: e.target.value || null })}>
              <option value="">不关联</option>
              {inqs.map((x) => (
                <option key={x.id} value={x.id}>{x.name}</option>
              ))}
            </select>
            <button className="btn small" disabled={!k.inquiryId} title="带入发标日期、开标日期、定标单位和它的报价（只填空着的）" onClick={fromInquiry}>
              带入
            </button>
          </div>
        </div>
        <div className="field">
          <label>经办人</label>
          <input className="input" value={k.handler || ''} onChange={(e) => set({ handler: e.target.value })} />
        </div>
        <div className="pkg-dates">
          {(
            [
              ['applyDate', '招采申请审批完成'],
              ['docDate', '采购文件审批完成'],
              ['tenderDate', '招标文件发出'],
              ['openDate', '开标'],
              ['awardDate', '定标审批完成'],
              ['signDate', '合同签订']
            ] as const
          ).map(([f, l]) => (
            <div key={f} className="field">
              <label>{l}</label>
              <input className="input" type="date" value={(k as any)[f] || ''} onChange={(e) => set({ [f]: e.target.value } as any)} />
            </div>
          ))}
          <div className="pkg-gaps faint">
            {dayGap(k.tenderDate, k.awardDate) !== null && (
              <span className={dayGap(k.tenderDate, k.awardDate)! < 0 ? 'red-text' : ''}>招采时效 {dayGap(k.tenderDate, k.awardDate)} 天{dayGap(k.tenderDate, k.awardDate)! < 0 ? '（定标早于发标，请检查）' : ''}</span>
            )}
            {dayGap(k.awardDate, k.signDate) !== null && (
              <span className={dayGap(k.awardDate, k.signDate)! < 0 ? 'red-text' : ''}>合同时效 {dayGap(k.awardDate, k.signDate)} 天{dayGap(k.awardDate, k.signDate)! < 0 ? '（签订早于定标，请检查）' : ''}</span>
            )}
            {dayGap(k.tenderDate, k.openDate) !== null && dayGap(k.tenderDate, k.openDate)! < 0 && <span className="red-text">开标早于发标，请检查</span>}
            {SIGNED.includes(k.status || '') && !k.signDate && <span>状态是「{k.status}」，还没填签订日期</span>}
          </div>
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>合同编号</label>
          <input className="input" value={k.contractNo || ''} onChange={(e) => set({ contractNo: e.target.value })} />
        </div>

        {sec('文件与说明')}
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>引用文件（合同、定标报告、责任成本测算表…）</label>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
            <button className="btn small" onClick={() => setPicking(true)}>🔗 从项目或资料库选择</button>
            <button
              className="btn small"
              onClick={async () => {
                const paths: string[] = await api.call('dialog:pickFiles', '选择要引用的文件')
                if (paths.length) addFiles(paths.map((p) => ({ path: p, name: p.split(/[\\/]/).pop()! })))
              }}
            >
              电脑上的文件…
            </button>
          </div>
          <FileChips files={k.files || []} onRemove={(i) => set({ files: (k.files || []).filter((_, j) => j !== i) })} />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>
            超支原因分析 <span className="faint">（签订价超过责任成本时填，会显示在表里、导出到 Excel）</span>
          </label>
          <textarea className="input" rows={2} value={k.reason || ''} placeholder="如：材料涨价、工期压缩、属地政策要求…" onChange={(e) => set({ reason: e.target.value })} />
        </div>
        <div className="field" style={{ gridColumn: '1 / -1' }}>
          <label>备注</label>
          <textarea className="input" rows={2} value={k.note || ''} placeholder="变更、扣款、结算说明等（不导出）" onChange={(e) => set({ note: e.target.value })} />
        </div>
      </div>
      {picking && <RefPicker allowDirs title="引用文件 / 文件夹" okLabel="引用" onClose={() => setPicking(false)} onPick={fromPicker} />}
    </Modal>
  )
}
