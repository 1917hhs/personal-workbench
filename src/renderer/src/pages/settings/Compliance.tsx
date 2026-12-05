import { useApp } from '../../lib'
import { COMPLIANCE_DEFAULT, complianceOf, isBiddingStage, SUPPLY_TYPES } from '../../../../shared/compliance'

// 采购合规规则

/** 采购合规：哪些项目阶段算投标（不检查），以及各项门槛 */
export function ComplianceSettings() {
  const { data, saveSettings } = useApp()
  const s = data.settings
  const c = complianceOf(s)
  const save = (patch: any) => saveSettings({ ...s, compliance: { ...(s.compliance || {}), ...patch } })
  // 没手动选过时，按阶段名自动判断的结果当作当前勾选
  const bidding = s.stages.filter((st: any) => isBiddingStage(s, st.id)).map((st: any) => st.id)
  const num = (k: string, label: string, hint = '') => (
    <div className="field">
      <label>{label}</label>
      <input type="number" className="input" defaultValue={(c as any)[k]} onBlur={(e) => e.target.value !== '' && Number(e.target.value) !== (c as any)[k] && save({ [k]: Number(e.target.value) })} />
      {hint && <div className="faint" style={{ fontSize: 11, marginTop: 2 }}>{hint}</div>}
    </div>
  )
  return (
    <>
      <h2>采购合规</h2>
      <div className="desc">
        询价分两种用途：<b>投标询价</b>（投标阶段摸市场价、给报价做参考）不做任何检查；<b>履约采购</b>（项目中标后的采购）按公司采购制度提示家数、轮次、时限和是否需要上会。
        所有检查都只是提示，不会拦住任何操作。新建询价时按所属项目的阶段自动定用途，之后可以在询价里手动改。
      </div>
      <h2 style={{ fontSize: 14, marginTop: 16 }}>哪些项目阶段算投标</h2>
      <div className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
        {s.stages.map((st: any) => (
          <label key={st.id} className="row" style={{ gap: 4, cursor: 'pointer' }}>
            <input type="checkbox" checked={bidding.includes(st.id)} onChange={(e) => save({ biddingStages: e.target.checked ? [...bidding, st.id] : bidding.filter((x: string) => x !== st.id) })} />
            {st.name}
          </label>
        ))}
      </div>
      <h2 style={{ fontSize: 14, marginTop: 20 }}>金额门槛</h2>
      <div className="grid3">
        <div className="field">
          <label>门槛币种</label>
          <input className="input" defaultValue={c.currency} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== c.currency && save({ currency: e.target.value.trim().toUpperCase() })} />
        </div>
        {num('rateToUsd', '1 门槛币种 = 多少 USD', '沙特里亚尔与美元挂钩，约 0.2667')}
        {num('bigSubcontract', '专业分包定标额达到（需上会）')}
        {num('overBudgetAmount', '超控制价金额超过（需上会）')}
        {num('overBudgetPct', '或超控制价比例超过 %（需上会）')}
      </div>
      <h2 style={{ fontSize: 14, marginTop: 20 }}>时限与轮次</h2>
      <div className="grid3">
        {SUPPLY_TYPES.map((k) => (
          <div key={k} className="field">
            <label>{k}：进场前几天提报采购申请</label>
            <input type="number" className="input" defaultValue={c.leadDays[k]} onBlur={(e) => e.target.value !== '' && Number(e.target.value) !== c.leadDays[k] && save({ leadDays: { ...c.leadDays, [k]: Number(e.target.value) } })} />
          </div>
        ))}
        {num('shipPlanDays', '境外采购：发运前几天交发运计划')}
        {num('minHours', '采购文件发出到截止至少几小时')}
        {num('maxTenderRounds', '招标报价原则上最多几轮')}
      </div>
      <button className="btn" style={{ marginTop: 12 }} onClick={() => confirm('把采购合规的门槛恢复成公司制度的默认值？') && saveSettings({ ...s, compliance: { ...COMPLIANCE_DEFAULT, biddingStages: s.compliance?.biddingStages || [] } })}>
        恢复默认门槛
      </button>
    </>
  )
}
