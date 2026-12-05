import { uid, useApp, ymd } from '../../lib'
import { checkInquiry, METHODS, problemCount, purposeOf, PURPOSES, SUPPLY_TYPES } from '../../../../shared/compliance'

// 履约采购的采购方式、类别和合规检查

/** 询价用途，以及履约采购才需要的字段：采购方式、采购类别、拟成交数量、计划进场 */
export function ProcurementFields({ x, save }: { x: any; save: (p: any) => any }) {
  const { data } = useApp()
  const project = data.projects.find((p) => p.id === x.projectId)
  const auto = purposeOf({ ...x, purpose: undefined }, project, data.settings)
  const purpose = purposeOf(x, project, data.settings)
  return (
    <div className="proc-fields">
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <span className="faint" style={{ fontSize: 12 }}>询价用途</span>
        <div className="seg">
          {PURPOSES.map((p) => (
            <button key={p} className={purpose === p ? 'on' : ''} onClick={() => p !== purpose && save({ purpose: p })}>{p}</button>
          ))}
        </div>
        <span className="faint" style={{ fontSize: 12 }}>
          {purpose === '投标询价'
            ? '投标阶段摸市场价、做报价参考：不做采购合规检查。'
            : '项目中标后的采购：按公司采购制度检查家数、轮次、时限和是否上会（只提示，不拦操作）。'}
          {x.purpose && x.purpose !== auto ? `（按项目阶段本应是「${auto}」，已手动改）` : ''}
        </span>
      </div>
      {purpose === '履约采购' && (
        <div className="grid3" style={{ marginTop: 10 }}>
          <div className="field">
            <label>采购方式</label>
            <select className="input" value={x.method || ''} onChange={(e) => save({ method: e.target.value })}>
              <option value="">未选</option>
              {METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>采购类别</label>
            <select className="input" value={x.supplyType || ''} onChange={(e) => save({ supplyType: e.target.value })}>
              <option value="">未选</option>
              {SUPPLY_TYPES.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label>拟成交单位数（N）</label>
            <input type="number" min={1} className="input" defaultValue={x.awardCount || 1} onBlur={(e) => Number(e.target.value) !== (Number(x.awardCount) || 1) && save({ awardCount: Math.max(1, Number(e.target.value) || 1) })} />
          </div>
          <div className="field">
            <label>计划进场 / 到货</label>
            <input type="date" className="input" defaultValue={x.entryDate || ''} onBlur={(e) => e.target.value !== (x.entryDate || '') && save({ entryDate: e.target.value })} />
          </div>
        </div>
      )}
    </div>
  )
}

const LEVEL_ICON: Record<string, string> = { error: '✕', warn: '!', info: 'i', ok: '✓' }

/** 合规检查结果（只对履约采购显示） */
export function ComplianceCard({ x }: { x: any }) {
  const { data, saveTodo, toast } = useApp()
  const r = checkInquiry(x, { project: data.projects.find((p) => p.id === x.projectId), settings: data.settings, companies: data.companies, today: ymd() })
  if (!r) return null
  const n = problemCount(r)
  const todoTitle = `提报采购申请：${x.name}`
  const hasTodo = data.todos.some((t) => t.title === todoTitle && !t.done)
  return (
    <div className="card" style={{ marginBottom: 12 }}>
      <div className="card-head">
        合规检查
        <span className="faint">{n ? `${n} 项需要处理` : '没有发现问题'} · 依据公司采购制度，只提示不拦操作</span>
        <span className="spacer" />
        {r.applyBy && x.status === '编制中' && (
          <button
            className="btn small"
            disabled={hasTodo}
            title={hasTodo ? '待办里已经有了' : `在待办里加一条，截止 ${r.applyBy}`}
            onClick={() => saveTodo({ id: uid(), title: todoTitle, due: r.applyBy, projectId: x.projectId || null, done: false, createdAt: new Date().toISOString() }).then(() => toast('已加到待办，截止 ' + r.applyBy))}
          >
            {hasTodo ? '已在待办' : '申请截止加到待办'}
          </button>
        )}
      </div>
      <div className="card-body">
        {r.checks.map((c, i) => (
          <div key={i} className={'chk chk-' + c.level}>
            <span className="chk-ic">{LEVEL_ICON[c.level]}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div className="chk-title">
                {c.title}
                {c.rule && <span className="chk-rule">{c.rule}</span>}
              </div>
              {c.detail && <div className="chk-detail">{c.detail}</div>}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}

// ---------- 往来记录：每家发包下记对方每次来信、我方每次回复（时间、渠道、大概内容） ----------
