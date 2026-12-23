import { useState } from 'react'
import { api, uid, useApp, ymd } from '../../lib'
import { Modal } from '../../ui'
import { useSup } from '../../components/company'
import { Files } from '../../components/Files'
import { INQ, money } from './shared'
import { parseQuoteText } from '../../../../shared/correspondence'

// 记录 / 修改一轮回价

export function QuoteDialog({
  x,
  send,
  quote,
  initialFiles,
  storeFiles,
  onClose,
  onSave
}: {
  x: any
  send?: any
  quote?: any
  initialFiles?: string[]
  storeFiles: (paths: string[], company: string) => Promise<string[]>
  onClose: (added: string[]) => void
  onSave: (r: any, del?: boolean, removed?: string[]) => void
}) {
  const sup = useSup()
  const { data, toast } = useApp()
  const companyId = quote?.companyId || send?.companyId
  const rounds = (x.quotes || []).filter((r: any) => r.companyId === companyId).length
  const [r, setR] = useState<any>(
    quote || { id: uid(), companyId, sendId: send?.id, date: ymd(), round: rounds + 1, amount: '', currency: x.currency || 'CNY', rate: '', tax: '含税', leadDays: '', payment: '', validTo: '', deviation: '', channel: send?.channel || '', files: initialFiles || [], note: '' }
  )
  const set = (k: string, v: any) => setR((y: any) => ({ ...y, [k]: v }))
  // 效率助手：粘贴邮件 / 报价函文字，提出金额、币种、税率、交期、有效期等建议值；只预填、不保存
  const [showRaw, setShowRaw] = useState(false)
  const [raw, setRaw] = useState('')
  const [rawNotes, setRawNotes] = useState<string[]>([])
  const applyRaw = () => {
    const p = parseQuoteText(raw, x.currency || '')
    const patch: any = {}
    for (const k of ['amount', 'currency', 'tax', 'taxRate', 'amountWithTax', 'leadDays', 'validTo', 'quoteNo'] as const) if ((p as any)[k] !== undefined && (p as any)[k] !== null) patch[k] = (p as any)[k]
    setRawNotes(p.notes || [])
    if (!Object.keys(patch).length) {
      toast('没识别到金额、交期等字段，请手动填写')
      return
    }
    setR((y: any) => ({ ...y, ...patch }))
    setRaw('')
    setShowRaw(false)
    toast('已识别并预填，请核对后再保存')
  }
  // 这次新复制进来的文件（点取消就删掉，不留垃圾）；要删的文件（点保存才移到回收站，取消就不动）
  const [added, setAdded] = useState<string[]>(quote ? [] : initialFiles || [])
  const [removed, setRemoved] = useState<string[]>([])
  const cancel = () => onClose(added)
  const name = data.companies.find((c) => c.id === companyId)?.name
  const addFiles = async (paths: string[]) => {
    const fs = await storeFiles(paths, name || '未知单位')
    if (fs.length) {
      setR((y: any) => ({ ...y, files: [...new Set([...(y.files || []), ...fs])] }))
      setAdded((a) => [...a, ...fs])
    }
  }
  return (
    <Modal
      title={`${quote ? '编辑' : '记录'}回价：${name || ''}`}
      onClose={cancel}
      width={620}
      footer={
        <>
          {quote && (
            <button className="btn danger" style={{ marginRight: 'auto' }} onClick={() => confirm(`删除第 ${r.round || 1} 轮回价？${r.files?.length ? `它的 ${r.files.length} 个回价文件会移到回收站。` : ''}`) && onSave(r, true)}>
              删除
            </button>
          )}
          <button className="btn" onClick={cancel}>取消</button>
          <button className="btn primary" disabled={r.amount === '' || isNaN(Number(r.amount))} onClick={() => onSave({ ...r, amount: Number(r.amount), rate: r.rate === '' ? null : Number(r.rate) }, false, removed)}>
            保存
          </button>
        </>
      }
    >
      {showRaw ? (
        <div className="assist-paste" style={{ marginBottom: 10 }}>
          <div className="faint" style={{ fontSize: 12, marginBottom: 4 }}>把回价邮件或报价函里的文字粘进来，点「识别并预填」；只填建议值，不保存，金额和含税口径请核对。</div>
          <textarea className="input" rows={3} autoFocus value={raw} onChange={(v) => setRaw(v.target.value)} placeholder="例如：TOPLAM 52.500,00 USD　KDV %20　GENEL TOPLAM 63.000,00 USD　Teslim süresi: 6 hafta　Geçerlilik: 31.12.2026" />
          <div className="row" style={{ gap: 6, marginTop: 4 }}>
            <button className="btn small primary" disabled={!raw.trim()} onClick={applyRaw}>识别并预填</button>
            <button className="btn small" onClick={() => { setShowRaw(false); setRaw('') }}>取消</button>
            <span className="faint" style={{ fontSize: 11.5 }}>识别不了的字段留空，要手动补；结果只是草稿。</span>
          </div>
        </div>
      ) : (
        <button className="btn small" style={{ marginBottom: 8 }} onClick={() => setShowRaw(true)} title="把邮件 / 报价函文字识别成回价字段的草稿">从回价原文识别预填</button>
      )}
      {rawNotes.length > 0 && (
        <div className="assist-notes faint" style={{ fontSize: 12, marginBottom: 8 }}>
          {rawNotes.map((n, i) => (
            <div key={i}>· {n}</div>
          ))}
        </div>
      )}
      <div className="grid3">
        <div className="field">
          <label>报价金额 *（不含税净价）</label>
          <input autoFocus type="number" className="input" value={r.amount} onChange={(e) => set('amount', e.target.value)} />
        </div>
        <div className="field">
          <label>币种</label>
          <select className="input" value={r.currency} onChange={(e) => set('currency', e.target.value)}>
            {sup.currencies.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>汇率（1 {r.currency} = ? USD）</label>
          <input type="number" className="input" value={r.rate ?? ''} disabled={r.currency === 'USD'} onChange={(e) => set('rate', e.target.value)} placeholder={r.currency === 'USD' ? '—' : '比价用，可不填'} />
        </div>
        <div className="field">
          <label>收到日期（默认今天）</label>
          <input type="date" className="input" value={r.date} onChange={(e) => set('date', e.target.value)} />
        </div>
        <div className="field">
          <label>轮次</label>
          <input type="number" className="input" value={r.round} onChange={(e) => set('round', Number(e.target.value) || 1)} />
        </div>
        <div className="field">
          <label>报价金额是否含税</label>
          <select className="input" value={r.tax} onChange={(e) => set('tax', e.target.value)}>
            {INQ.tax.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>税率 %（如 KDV 20）</label>
          <input type="number" className="input" value={r.taxRate ?? ''} onChange={(e) => set('taxRate', e.target.value === '' ? null : Number(e.target.value))} />
        </div>
        <div className="field">
          <label>含税总价</label>
          <input
            type="number"
            className="input"
            value={r.amountWithTax ?? ''}
            placeholder={r.tax === '不含税' && r.taxRate && r.amount ? `约 ${money(Number(r.amount) * (1 + r.taxRate / 100))}` : ''}
            onChange={(e) => set('amountWithTax', e.target.value === '' ? null : Number(e.target.value))}
          />
        </div>
        <div className="field">
          <label>报价编号</label>
          <input className="input" value={r.quoteNo || ''} onChange={(e) => set('quoteNo', e.target.value)} placeholder="如 DNM-2026-017 REV1" />
        </div>
        <div className="field">
          <label>回应的询价文件</label>
          <select className="input" value={r.versionNo || ''} onChange={(e) => set('versionNo', e.target.value ? Number(e.target.value) : null)}>
            <option value="">—</option>
            {(x.versions || []).map((v: any) => (
              <option key={v.id} value={v.version}>第 {v.version} 版{v.date ? `（${v.date}）` : ''}</option>
            ))}
          </select>
        </div>
        <div className="field">
          <label>工期/交货期（天）</label>
          <input type="number" className="input" value={r.leadDays} onChange={(e) => set('leadDays', e.target.value)} />
        </div>
        <div className="field">
          <label>报价有效期至</label>
          <input type="date" className="input" value={r.validTo} onChange={(e) => set('validTo', e.target.value)} />
        </div>
        <div className="field">
          <label>接收渠道</label>
          <select className="input" value={r.channel || ''} onChange={(e) => set('channel', e.target.value)}>
            <option value="">—</option>
            {INQ.channels.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </select>
        </div>
      </div>
      <div className="field">
        <label>付款条件</label>
        <input className="input" value={r.payment} onChange={(e) => set('payment', e.target.value)} placeholder="如：预付 30%，进度款 60%，质保金 10%" />
      </div>
      <div className="field">
        <label>报价范围（包含 / 不包含，与询价范围的差异）</label>
        <textarea className="input" rows={2} value={r.scopeNote || ''} onChange={(e) => set('scopeNote', e.target.value)} />
      </div>
      <div className="field">
        <label>技术偏差</label>
        <textarea className="input" rows={2} value={r.deviation} onChange={(e) => set('deviation', e.target.value)} />
      </div>
      <div className="grid3">
        <div className="field">
          <label>核实状态</label>
          <select className="input" value={r.verify || ''} onChange={(e) => set('verify', e.target.value)}>
            <option value="">—</option>
            <option>待核实</option>
            <option>已核实</option>
          </select>
        </div>
        <div className="field" style={{ gridColumn: 'span 2' }}>
          <label>待核实的疑点</label>
          <input className="input" value={r.issues || ''} onChange={(e) => set('issues', e.target.value)} placeholder="如：大写金额与数字不一致；抬头客户不是我方" />
        </div>
      </div>
      <div className="field">
        <label>运费说明 / 备注</label>
        <textarea className="input" rows={2} value={r.note} onChange={(e) => set('note', e.target.value)} />
      </div>
      <div className="field">
        <label>回价文件</label>
        <Files
          files={r.files}
          onAdd={async () => {
            const fs: string[] = await api.call('dialog:pickFiles', '选择回价文件')
            if (fs.length) addFiles(fs)
          }}
          onDropPaths={addFiles}
          dropHint="或把回价文件拖到这里"
          onRemove={(f) => {
            if (!confirm(`删除文件「${f.split(/[\\/]/).pop()}」？点保存后移到回收站。`)) return
            set('files', r.files.filter((y: string) => y !== f))
            setRemoved((x) => [...x, f])
          }}
        />
      </div>
    </Modal>
  )
}
