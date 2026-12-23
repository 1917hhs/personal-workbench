import { useEffect, useMemo, useState } from 'react'
import { api, useApp, ymd } from '../lib'
import { Modal } from '../ui'
import { buildReminders, reminderDigest, LEVEL_LABEL, type ReminderItem, type ReminderLevel } from '../../../shared/reminders'

// 提醒中心（效率助手）：把逾期、快到期、未回价、报价有效期、待核实和快过期的资料汇总到首页；
// 每天到设定时间由主进程弹系统通知；可以一键复制今日摘要发到微信 / Lark / 邮件给自己。

const TONE: Record<ReminderLevel, string> = { danger: 'red', warn: 'amber', info: 'blue' }

function useReminderOpen() {
  const [open, setOpenRaw] = useState(false)
  const setOpen = (v: boolean) => {
    setOpenRaw(v)
    try {
      if (v) localStorage.setItem('home.remindersOpen', '1')
      else localStorage.removeItem('home.remindersOpen')
    } catch {}
  }
  useEffect(() => {
    try {
      if (localStorage.getItem('home.remindersOpen') === '1') setOpenRaw(true)
    } catch {}
    const onOpen = () => setOpenRaw(true)
    const off = api.on('reminders:open', onOpen as any)
    window.addEventListener('reminders:open-ui', onOpen)
    return () => {
      off?.()
      window.removeEventListener('reminders:open-ui', onOpen)
    }
  }, [])
  return [open, setOpen] as const
}

export default function ReminderCenter() {
  const { data, go, toast } = useApp()
  const today = ymd()
  const items = useMemo(
    () => buildReminders({ todos: data.todos, inquiries: data.inquiries, companies: data.companies }, today, data.settings.reminders || {}),
    [data.todos, data.inquiries, data.companies, data.settings.reminders, today]
  )
  const [open, setOpen] = useReminderOpen()
  const counts = useMemo(() => {
    const c: Record<ReminderLevel, number> = { danger: 0, warn: 0, info: 0 }
    for (const r of items) c[r.level]++
    return c
  }, [items])

  const jump = (r: ReminderItem) => {
    setOpen(false)
    if (r.nav) go(r.nav as any)
  }
  const copy = async () => {
    await api.call('clipboard:text', reminderDigest(items, today))
    toast(items.length ? `今日摘要已复制（${items.length} 项），可直接粘贴到微信 / Lark / 邮件` : '今日没有待处理提醒，已复制摘要')
  }
  const notify = async () => {
    try {
      const ok = await api.call('reminders:notify')
      toast(ok ? '已弹系统通知' : '系统通知不可用（检查 Windows 通知设置）')
    } catch (e: any) {
      toast('通知失败：' + String(e?.message || e))
    }
  }

  return (
    <>
      <div className="card home-card reminder-card">
        <div className="card-head">
          <span>提醒中心</span>
          <span className="faint" style={{ fontWeight: 400, fontSize: 12 }}>
            {items.length ? `紧急 ${counts.danger} · 待处理 ${counts.warn} · 提醒 ${counts.info}` : '今天没有需要处理的提醒'}
          </span>
          <span className="spacer" />
          <button className="btn small" onClick={copy} title="复制成纯文本，发到微信 / Lark / 邮件给自己">复制今日摘要</button>
          <button className="btn small" onClick={() => setOpen(true)}>
            查看全部{items.length ? `（${items.length}）` : ''}
          </button>
        </div>
        {items.length > 0 && (
          <div className="card-body reminder-home-body">
            {items.slice(0, 4).map((r) => (
              <div key={r.id} className="list-row click reminder-row" onClick={() => jump(r)} title={r.detail}>
                <span className={'tag ' + TONE[r.level]}>{r.kindLabel}</span>
                <span className="grow reminder-row-text">
                  <span className="reminder-title">{r.title}</span>
                  <span className="faint reminder-detail">{r.detail}</span>
                </span>
              </div>
            ))}
            {items.length > 4 && (
              <button className="link-btn reminder-more" onClick={() => setOpen(true)}>
                还有 {items.length - 4} 项，点开看全部 ›
              </button>
            )}
          </div>
        )}
      </div>

      {open && (
        <Modal title={`提醒中心 · ${today}`} width={760} onClose={() => setOpen(false)}>
          <div className="row reminder-modal-bar">
            <span className="faint" style={{ fontSize: 12 }}>
              {items.length ? `紧急 ${counts.danger} · 待处理 ${counts.warn} · 提醒 ${counts.info} · 点击一条直达对应询价 / 待办 / 资料` : '今天没有需要处理的提醒'}
            </span>
            <span className="spacer" />
            <button className="btn small" onClick={copy}>复制今日摘要</button>
            <button className="btn small" onClick={notify}>现在提醒一次</button>
            <button className="btn small" onClick={() => { setOpen(false); go({ page: 'settings', settingsSection: 'reminders' }) }}>提醒设置</button>
          </div>
          {items.length === 0 ? (
            <div className="empty">今天没有需要处理的提醒。</div>
          ) : (
            <div className="reminder-list">
              {items.map((r) => (
                <div key={r.id} className="list-row click reminder-row" onClick={() => jump(r)}>
                  <span className={'tag ' + TONE[r.level]}>{r.kindLabel}</span>
                  <div className="grow reminder-row-text">
                    <div className="reminder-title">{r.title}</div>
                    <div className="faint reminder-detail">{r.detail}</div>
                  </div>
                  <span className="faint" style={{ fontSize: 11 }}>{LEVEL_LABEL[r.level]}</span>
                </div>
              ))}
            </div>
          )}
        </Modal>
      )}
    </>
  )
}
