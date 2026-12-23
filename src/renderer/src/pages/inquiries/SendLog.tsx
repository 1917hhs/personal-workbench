import { useMemo, useState } from 'react'
import { api, uid, useApp, ymd } from '../../lib'
import { INQ } from './shared'
import { parseMessageText } from '../../../../shared/correspondence'

// 和一家单位的往来记录（邮件、电话、微信……），以及「等对方回复」的判断

/** who：对方 / 我方的联系人姓名；addr：邮箱、WhatsApp / 电话号码、微信号等 */
type LogEntry = { id: string; date: string; time?: string; dir: '对方' | '我方'; channel?: string; who?: string; addr?: string; content: string }

/**
 * 排序用的时间：没填时间的往来不再一律排到当天最前面，而是跟在它前一条记录（同一天、按记录先后）后面——
 * 往来基本是按发生先后记的，「已回复，记一下」这类没写时间的就落在对方来信之后。
 */
type Ord = { date: string; at: string; seq: number }
const ordOf = (log: LogEntry[]) => {
  const m = new Map<string, Ord>()
  let prev: Ord | null = null
  log.forEach((e, i) => {
    const date = e.date || ''
    const at: string = e.time ? e.time : prev && prev.date === date ? prev.at : ''
    prev = { date, at, seq: i }
    m.set(e.id, prev)
  })
  return m
}
const cmpOrd = (a: Ord, b: Ord) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at) || a.seq - b.seq

const sortedLog = (s: any): LogEntry[] => {
  const log: LogEntry[] = s.log || []
  const o = ordOf(log)
  return [...log].sort((a, b) => cmpOrd(o.get(a.id)!, o.get(b.id)!))
}

/** 回价没有单独的时间字段，备注里写了「2026-12-04 20:43」这种的取出来 */
const timeInNote = (date: string, note?: string) => {
  const m = date && String(note || '').match(new RegExp(date + '\\s+(\\d{1,2}:\\d{2})'))
  return m ? m[1].padStart(5, '0') : ''
}

/** 最后一条往来 */
export const lastLog = (s: any) => sortedLog(s).slice(-1)[0]

/** 对方最后来信之后我方还没回：返回那条来信 */
export const awaitingReply = (s: any): LogEntry | null => {
  const last = lastLog(s)
  return last && last.dir === '对方' ? last : null
}

const nowHM = () => {
  const d = new Date()
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** 一家的往来时间线：发出询价、各轮回价自动列出，加上手动记的来往 */
export function SendLog({ x, s, quotes, onSave }: { x: any; s: any; quotes: any[]; onSave: (log: LogEntry[]) => any }) {
  const { data, toast } = useApp()
  const log: LogEntry[] = s.log || []
  // 联系人候选：这家单位在通讯录里的人，加上往来里出现过的
  const people = useMemo(() => {
    const m = new Map<string, { name: string; email: string; phone: string }>()
    for (const c of data.contacts.filter((c) => c.companyId === s.companyId)) m.set(c.name, { name: c.name, email: c.email || '', phone: c.phone || '' })
    for (const e of log) if (e.who && !m.has(e.who)) m.set(e.who, { name: e.who, email: e.addr && e.addr.includes('@') ? e.addr : '', phone: e.addr && !e.addr.includes('@') ? e.addr : '' })
    return [...m.values()]
  }, [data.contacts, s.companyId, log])
  const addrs = useMemo(() => [...new Set([...people.flatMap((p) => [p.email, p.phone]), ...log.map((e) => e.addr || '')].flatMap((v) => String(v).split(/[；;,，]/)).map((v) => v.trim()).filter(Boolean))], [people, log])
  const [edit, setEdit] = useState<LogEntry | null>(null)
  const blank = (): LogEntry => {
    // 默认方向：最后一条是对方来的，这次多半是我方回复；反过来也一样
    const last = lastLog(s)
    // 联系人、地址沿用这家最近一次对方来信的（回复时多半还是发给同一个人）
    const lastIn = sortedLog(s).filter((y) => y.dir === '对方').slice(-1)[0]
    return { id: uid(), date: ymd(), time: nowHM(), dir: last?.dir === '对方' ? '我方' : '对方', channel: last?.channel || s.channel || '邮件', who: lastIn?.who || '', addr: lastIn?.addr || '', content: '' }
  }
  type Item = { key: string; date: string; time?: string; dir: '对方' | '我方'; channel?: string; who?: string; addr?: string; text: string; auto: boolean; e?: LogEntry; o: Ord }
  const ord = ordOf(log)
  const items: Item[] = [
    ...(s.date ? [{ key: 'send', date: s.date, dir: '我方' as const, channel: s.channel, text: `发出询价${x.deadline || s.deadline ? `，回价截止 ${s.deadline || x.deadline}` : ''}`, auto: true, o: { date: s.date, at: '', seq: -1 } }] : []),
    ...quotes.map((r, i) => {
      // 自己备注里没写时间的，用同一天另一份回价的时间（同一封邮件的几个方案）
      const time = timeInNote(r.date || '', r.note) || quotes.filter((y) => y.date === r.date).map((y) => timeInNote(y.date || '', y.note)).find(Boolean) || ''
      // 同一时刻的往来（如「发来报价」）排在回价前面
      return { key: r.id, date: r.date || '', time, dir: '对方' as const, channel: r.channel, text: `回价 第 ${r.round || 1} 轮：${Number(r.amount).toLocaleString()} ${r.currency || ''}${r.note ? '，' + r.note : ''}`, auto: true, o: { date: r.date || '', at: time, seq: 100000 + i } }
    }),
    ...log.map((e) => ({ key: e.id, date: e.date, time: e.time, dir: e.dir, channel: e.channel, who: e.who, addr: e.addr, text: e.content, auto: false, e, o: ord.get(e.id)! }))
  ].sort((a, b) => cmpOrd(a.o, b.o))

  const save = (raw: LogEntry) => {
    if (!raw.content.trim()) return
    const e: LogEntry = { ...raw, content: raw.content.trim(), who: (raw.who || '').trim(), addr: (raw.addr || '').trim() }
    const next = log.some((y) => y.id === e.id) ? log.map((y) => (y.id === e.id ? e : y)) : [...log, e]
    onSave(next)
    setEdit(null)
  }
  return (
    <div className="send-log">
      {items.length === 0 && <div className="faint" style={{ fontSize: 12 }}>还没有往来</div>}
      {items.map((it) => (
        <div key={it.key} className={'log-item ' + (it.dir === '对方' ? 'in' : 'out') + (it.auto ? ' auto' : '')}>
          <span className="log-when">
            {it.date}
            {it.time ? (
              ' ' + it.time
            ) : it.e ? (
              <span className="faint" title="没记时间，按记录先后排在前一条后面；点 ✎ 可以补上"> --:--</span>
            ) : null}
          </span>
          <span className={'tag ' + (it.dir === '对方' ? 'blue' : '')}>{it.dir === '对方' ? '对方来' : '我方'}</span>
          {it.channel && <span className="faint log-ch">{it.channel}</span>}
          <span className="log-text">
            {(it.who || it.addr) && (
              <span className="log-who" title={it.addr ? '点一下复制：' + it.addr : ''} onClick={() => it.addr && api.call('clipboard:text', it.addr).then(() => toast('已复制 ' + it.addr))}>
                {[it.who, it.addr].filter(Boolean).join(' · ')}
              </span>
            )}
            {it.text}
          </span>
          {it.e && (
            <span className="log-ops">
              <button className="icon-btn" title="修改" onClick={() => setEdit(it.e!)}>✎</button>
              <button className="icon-btn" title="删除" onClick={() => confirm('删除这条往来记录？') && onSave(log.filter((y) => y.id !== it.e!.id))}>×</button>
            </span>
          )}
        </div>
      ))}
      {edit ? (
        <LogForm key={edit.id} init={edit} people={people} addrs={addrs} listId={'log-' + s.id} onCancel={() => setEdit(null)} onSave={save} />
      ) : (
        <div className="row" style={{ gap: 6, marginTop: 6 }}>
          <button className="btn small primary" onClick={() => setEdit({ ...blank(), dir: '对方' })}>+ 对方来信</button>
          <button className="btn small" onClick={() => setEdit({ ...blank(), dir: '我方' })}>+ 我方回复</button>
          <span className="faint" style={{ fontSize: 11.5 }}>发出询价和各轮回价会自动列在这里；对方来信后还没记回复的，会标「待我回复」。</span>
        </div>
      )}
    </div>
  )
}

function LogForm({ init, people, addrs, listId, onSave, onCancel }: { init: LogEntry; people: { name: string; email: string; phone: string }[]; addrs: string[]; listId: string; onSave: (e: LogEntry) => void; onCancel: () => void }) {
  const { toast } = useApp()
  const [e, setE] = useState<LogEntry>(init)
  const set = (k: keyof LogEntry, v: any) => setE((y) => ({ ...y, [k]: v }))
  // 效率助手：把复制来的邮件原文（或聊天文字）识别成往来记录草稿，只填表单，用户核对后再保存
  const [showRaw, setShowRaw] = useState(false)
  const [raw, setRaw] = useState('')
  const applyRaw = () => {
    const p = parseMessageText(raw, people)
    const patch: any = {}
    for (const k of ['date', 'time', 'dir', 'channel', 'who', 'addr', 'content'] as const) if (p[k]) patch[k] = p[k]
    if (!Object.keys(patch).length) {
      toast('没识别到可用的内容，请直接把要点写进下面的内容框')
      return
    }
    setE((y) => ({ ...y, ...patch }))
    setRaw('')
    setShowRaw(false)
    toast('已识别并填入，请核对后保存' + (p.notes?.[0] ? '（' + p.notes[0] + '）' : ''))
  }
  // 选了通讯录里的人：按渠道带出邮箱或电话（地址框还空着、或者是别人的地址时才换）
  const pickWho = (name: string) => {
    const p = people.find((x) => x.name === name)
    setE((y) => {
      if (!p) return { ...y, who: name }
      const want = (y.channel === '邮件' ? p.email || p.phone : p.phone || p.email).split(/[；;,，]/)[0].trim()
      const others = people.filter((x) => x.name !== name).flatMap((x) => [x.email, x.phone]).join(' ')
      return { ...y, who: name, addr: !y.addr || others.includes(y.addr) ? want : y.addr }
    })
  }
  return (
    <div className="log-form">
      {showRaw ? (
        <div className="assist-paste" style={{ marginBottom: 8 }}>
          <div className="faint" style={{ fontSize: 12, marginBottom: 4 }}>把邮件原文（带 From: / Sent: / Subject: 最好）或聊天文字粘进来，点「识别并填入」；只填草稿，不会自动保存。</div>
          <textarea className="input" rows={3} autoFocus value={raw} onChange={(v) => setRaw(v.target.value)} placeholder="例如：From: Supplier Contact <sales@example.com>&#10;Sent: 2026-01-15 09:30&#10;Subject: RE: RFQ ...&#10;&#10;正文……" />
          <div className="row" style={{ gap: 6, marginTop: 4, flexWrap: 'wrap' }}>
            <button className="btn small primary" disabled={!raw.trim()} onClick={applyRaw}>识别并填入</button>
            <button
              className="btn small"
              onClick={async () => {
                try {
                  const f = await api.call('assistant:pickEmailFile')
                  if (f?.text) setRaw(f.text)
                } catch (err: any) {
                  toast('读取邮件文件失败：' + String(err?.message || err))
                }
              }}
            >
              选择 .eml / .txt 文件
            </button>
            <button className="btn small" onClick={() => { setShowRaw(false); setRaw('') }}>取消</button>
            <span className="faint" style={{ fontSize: 11.5 }}>识别结果是草稿，要点可再改；不会替你保存，也不会对外发送。</span>
          </div>
        </div>
      ) : (
        <button className="btn small" style={{ marginBottom: 6 }} onClick={() => setShowRaw(true)} title="把 Outlook / Lark / 微信里复制来的原文变成往来记录草稿">从邮件原文识别往来</button>
      )}
      <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
        <div className="seg">
          {(['对方', '我方'] as const).map((d) => (
            <button key={d} className={e.dir === d ? 'on' : ''} onClick={() => set('dir', d)}>{d === '对方' ? '对方来信' : '我方回复'}</button>
          ))}
        </div>
        <input type="date" className="input" style={{ width: 150 }} value={e.date} onChange={(v) => set('date', v.target.value)} />
        <input type="time" className="input" style={{ width: 110 }} value={e.time || ''} onChange={(v) => set('time', v.target.value)} />
        <select className="input" style={{ width: 'auto' }} value={e.channel || ''} onChange={(v) => set('channel', v.target.value)}>
          <option value="">渠道</option>
          {INQ.channels.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </select>
      </div>
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <input className="input" style={{ width: 200 }} list={listId + '-who'} placeholder={e.dir === '对方' ? '对方联系人' : '发给谁'} value={e.who || ''} onChange={(v) => pickWho(v.target.value)} />
        <datalist id={listId + '-who'}>
          {people.map((p) => (
            <option key={p.name} value={p.name}>{[p.email, p.phone].filter(Boolean).join(' · ')}</option>
          ))}
        </datalist>
        <input className="input" style={{ flex: 1 }} list={listId + '-addr'} placeholder={e.channel === '邮件' ? '邮箱地址' : e.channel === '微信' ? '微信号' : e.channel === 'WhatsApp' || e.channel === '电话' ? '号码，如 +90 532 …' : '邮箱 / 号码 / 微信号'} value={e.addr || ''} onChange={(v) => set('addr', v.target.value)} />
        <datalist id={listId + '-addr'}>
          {addrs.map((a) => (
            <option key={a} value={a} />
          ))}
        </datalist>
      </div>
      <textarea
        autoFocus
        className="input"
        rows={3}
        style={{ marginTop: 6 }}
        placeholder={e.dir === '对方' ? '对方说了什么，如：问 5.5 m 灯杆有没有专门图纸；要求延期到 12-08' : '我方怎么回的，如：没有专门图纸，满足询价要求即可；截止时间不变'}
        value={e.content}
        onChange={(v) => set('content', v.target.value)}
        onKeyDown={(v) => v.key === 'Enter' && (v.ctrlKey || v.metaKey) && onSave(e)}
      />
      <div className="row" style={{ gap: 6, marginTop: 6 }}>
        <button className="btn small primary" disabled={!e.content.trim()} onClick={() => onSave(e)}>保存</button>
        <button className="btn small" onClick={onCancel}>取消</button>
        <span className="faint" style={{ fontSize: 11.5 }}>Ctrl + 回车 保存</span>
      </div>
    </div>
  )
}
