import { useState } from 'react'
import { api, errMsg, uid, useApp } from '../lib'
import { ask } from '../ui'
import AiProfile from './AiProfile'
import AsrSettings from './AsrSettings'
import { TemplatesEditor } from './settings/Templates'
import { AiSection } from './settings/Ai'
import { StorageSection } from './settings/Storage'
import { PackSection } from './settings/Pack'
import { SupplierOptions, ListEditor } from './settings/SupplierOptions'
import { ComplianceSettings } from './settings/Compliance'

const SECTIONS = [
  ['stages', '项目阶段'],
  ['statuses', '项目状态'],
  ['members', '团队成员'],
  ['template', '项目目录模板'],
  ['files', '文件显示'],
  ['colors', '颜色含义'],
  ['look', '外观'],
  ['focus', '番茄钟'],
  ['reminders', '提醒中心'],
  ['asr', '语音识别'],
  ['map', '地图'],
  ['ai', '智能体（AI）'],
  ['aiProfile', 'AI 用户档案'],
  ['librarySet', '资料库'],
  ['supplier', '单位与供应商选项'],
  ['compliance', '采购合规'],
  ['storage', '存储位置'],
  ['pack', '备份与分享']
] as const

export default function Settings({ section }: { section?: string }) {
  const { data, saveSettings, setData, toast } = useApp()
  const s = data.settings
  const [sec, setSec] = useState<string>(section || 'stages')
  const save = (patch: any) => saveSettings({ ...s, ...patch })

  const move = <T,>(arr: T[], i: number, d: number) => {
    const a = [...arr]
    const j = i + d
    if (j < 0 || j >= a.length) return a
    ;[a[i], a[j]] = [a[j], a[i]]
    return a
  }

  return (
    <>
      <div className="topbar">
        <h1>设置</h1>
      </div>
      <div className="page">
        <div className="set-wrap">
          <div className="set-nav">
            {SECTIONS.map(([id, name]) => (
              <button key={id} className={'nav' + (sec === id ? ' on' : '')} onClick={() => setSec(id)}>
                {name}
              </button>
            ))}
          </div>
          <div className="set-body set-sec">
            {sec === 'stages' && (
              <>
                <h2>项目阶段</h2>
                <div className="desc">按实际工作流程设置阶段和顺序。点击色块换颜色，直接改名。最后一个阶段视为「已完成」。删除阶段后，原来在该阶段的项目会显示为第一个阶段。</div>
                <div className="set-list">
                  {s.stages.map((st: any, i: number) => (
                    <div key={st.id} className="set-item">
                      <span className="faint" style={{ width: 16 }}>{i + 1}</span>
                      <input type="color" value={st.color} onChange={(e) => save({ stages: s.stages.map((x: any) => (x.id === st.id ? { ...x, color: e.target.value } : x)) })} />
                      <input className="input" defaultValue={st.name} onBlur={(e) => e.target.value.trim() && save({ stages: s.stages.map((x: any) => (x.id === st.id ? { ...x, name: e.target.value.trim() } : x)) })} />
                      {i === s.stages.length - 1 && <span className="tag">完成阶段</span>}
                      <button className="icon-btn" onClick={() => save({ stages: move(s.stages, i, -1) })}>↑</button>
                      <button className="icon-btn" onClick={() => save({ stages: move(s.stages, i, 1) })}>↓</button>
                      <button
                        className="icon-btn"
                        onClick={() => {
                          const used = data.projects.filter((p) => p.stage === st.id).length
                          if (s.stages.length <= 2) return toast('至少保留两个阶段')
                          if (used && !confirm(`有 ${used} 个项目在「${st.name}」阶段，仍然删除？`)) return
                          save({ stages: s.stages.filter((x: any) => x.id !== st.id) })
                        }}
                      >
                        🗑
                      </button>
                    </div>
                  ))}
                  <div className="set-item">
                    <button
                      className="btn small"
                      onClick={async () => {
                        const name = await ask('新阶段名称')
                        if (name) save({ stages: [...s.stages.slice(0, -1), { id: uid(), name, color: '#0ea5e9' }, s.stages[s.stages.length - 1]] })
                      }}
                    >
                      + 添加阶段
                    </button>
                    <span className="faint">新加的阶段排在完成阶段前面</span>
                  </div>
                </div>
              </>
            )}

            {sec === 'statuses' && (
              <ListEditor title="项目状态" desc="项目在当前阶段的状态，例如洽谈中、已签约、暂停。「暂停」和「未成交」的项目不计入进行中。" items={s.statuses} onChange={(statuses) => save({ statuses })} />
            )}

            {sec === 'members' && (
              <>
                <h2>团队成员</h2>
                <div className="desc">可以被指定为项目负责人或参与人的成员。</div>
                <div className="set-list">
                  {s.members.length === 0 && <div className="set-item faint">还没有成员</div>}
                  {s.members.map((m: any) => (
                    <div key={m.id} className="set-item">
                      <input className="input" defaultValue={m.name} onBlur={(e) => e.target.value.trim() && save({ members: s.members.map((x: any) => (x.id === m.id ? { ...x, name: e.target.value.trim() } : x)) })} />
                      <input className="input" placeholder="职务（可选）" defaultValue={m.title || ''} onBlur={(e) => save({ members: s.members.map((x: any) => (x.id === m.id ? { ...x, title: e.target.value.trim() } : x)) })} />
                      <button className="icon-btn" onClick={() => save({ members: s.members.filter((x: any) => x.id !== m.id) })}>🗑</button>
                    </div>
                  ))}
                  <div className="set-item">
                    <button
                      className="btn small"
                      onClick={async () => {
                        const name = await ask('成员姓名')
                        if (name) save({ members: [...s.members, { id: uid(), name }] })
                      }}
                    >
                      + 添加成员
                    </button>
                  </div>
                </div>
              </>
            )}

            {sec === 'template' && (
              <>
                <h2>项目目录模板</h2>
                <div className="desc">
                  可以存多套模板，应对不同类型的工作（规划设计、工程咨询、施工图……）。新建项目时选用哪一套；已有项目可以在项目页点「按模板补齐目录」，只补缺的文件夹，不动已有内容；先选中某个子文件夹（或在它上面右键）就补到它下面。
                </div>
                <div className="field">
                  <label>项目根目录（新项目的文件夹建在这里）</label>
                  <div className="row">
                    <div className="path-box" style={{ flex: 1 }}>{s.projectsRoot || '未设置'}</div>
                    <button
                      className="btn"
                      onClick={async () => {
                        const d = await api.call('dialog:pickFolder', '选择项目根目录')
                        if (d) save({ projectsRoot: d })
                      }}
                    >
                      选择…
                    </button>
                  </div>
                </div>
                <TemplatesEditor />
              </>
            )}

            {sec === 'files' && (
              <>
                <h2>文件显示</h2>
                <div className="set-list" style={{ marginBottom: 20 }}>
                  <div className="set-item">
                    <div style={{ flex: 1 }}>
                      <div>自动归组版本</div>
                      <div className="faint" style={{ fontSize: 12 }}>
                        同一文件夹里「方案.docx」「方案最终版.docx」「方案修改稿 v3.docx」这类文件，自动收进一个版本组节点，按修改时间编号。只影响显示，不改动文件。
                      </div>
                    </div>
                    <button className={'switch' + (s.autoGroupVersions !== false ? ' on' : '')} onClick={() => save({ autoGroupVersions: s.autoGroupVersions === false })} />
                  </div>
                </div>
                <div className="desc">下面这些文件不会出现在项目导图上，但不会被删除。需要时可以在项目页勾选「显示隐藏文件」。在节点上右键「隐藏」只影响那一个文件。</div>
                <div className="set-list">
                  {s.hideGroups.map((g: any) => (
                    <div key={g.id} className="set-item" style={{ alignItems: 'flex-start' }}>
                      <div style={{ flex: 1 }}>
                        <div>{g.name}</div>
                        <div className="faint" style={{ fontSize: 12 }}>{g.desc}</div>
                        <div>
                          {g.patterns.map((p: string) => (
                            <span key={p} className="pat">{p}</span>
                          ))}
                        </div>
                      </div>
                      <button className={'switch' + (g.enabled ? ' on' : '')} onClick={() => save({ hideGroups: s.hideGroups.map((x: any) => (x.id === g.id ? { ...x, enabled: !x.enabled } : x)) })} />
                    </div>
                  ))}
                </div>
                <div style={{ marginTop: 20 }}>
                  <ListEditor title="自定义规则" desc="*.bak 隐藏所有 bak 文件；备份/ 隐藏名为「备份」的文件夹；也可以直接填完整文件名。" items={s.customHide || []} onChange={(customHide) => save({ customHide })} />
                </div>
              </>
            )}

            {sec === 'colors' && (
              <>
                <h2>颜色含义</h2>
                <div className="desc">导图节点可以着色，这里定义每种颜色代表什么（右键菜单和侧栏里会显示）。</div>
                <div className="set-list">
                  {s.colorLegend.map((c: any, i: number) => (
                    <div key={i} className="set-item">
                      <input type="color" value={c.color} onChange={(e) => save({ colorLegend: s.colorLegend.map((x: any, j: number) => (j === i ? { ...x, color: e.target.value } : x)) })} />
                      <input className="input" defaultValue={c.label} onBlur={(e) => save({ colorLegend: s.colorLegend.map((x: any, j: number) => (j === i ? { ...x, label: e.target.value.trim() } : x)) })} />
                      <button className="icon-btn" onClick={() => save({ colorLegend: s.colorLegend.filter((_: any, j: number) => j !== i) })}>🗑</button>
                    </div>
                  ))}
                  <div className="set-item">
                    <button className="btn small" onClick={() => save({ colorLegend: [...s.colorLegend, { color: '#64748b', label: '新颜色' }] })}>+ 添加颜色</button>
                  </div>
                </div>
              </>
            )}

            {sec === 'look' && (
              <>
                <h2>外观</h2>
                <div className="desc">选择浅色或深色界面。</div>
                <div className="row">
                  {[
                    ['system', '跟随系统'],
                    ['light', '浅色'],
                    ['dark', '深色']
                  ].map(([id, name]) => (
                    <button key={id} className={'btn' + (s.theme === id ? ' primary' : '')} onClick={() => save({ theme: id })}>
                      {name}
                    </button>
                  ))}
                </div>
              </>
            )}

            {sec === 'storage' && <StorageSection />}

            {sec === 'supplier' && <SupplierOptions />}
            {sec === 'aiProfile' && <AiProfile />}
            {sec === 'librarySet' && (
              <>
                <h2>资料库</h2>
                <div className="desc">
                  导入资料库的文件会复制到这个文件夹，按类型放在子文件夹里，原文件以后移动、删除都不影响。可以放在公司共享盘上，方便备份和大家查阅。
                </div>
                <div className="field">
                  <label>资料库文件夹</label>
                  <div className="row">
                    <div className="path-box" style={{ flex: 1 }}>{data.libraryDir}</div>
                    <button className="btn" onClick={() => api.call('shell:openPath', data.libraryDir)}>打开</button>
                    <button
                      className="btn"
                      onClick={async () => {
                        const d = await api.call('dialog:pickFolder', '选择新的资料库文件夹')
                        if (d && confirm(`把资料库改到：\n${d}\n现有 ${data.library.length} 份资料的文件会复制过去，原文件夹保留不动。`)) setData(await api.call('library:setDir', d))
                      }}
                    >
                      更改位置…
                    </button>
                  </div>
                </div>
                <ListEditor
                  title="资料类型"
                  desc="资料库左侧的分类，每个类型对应资料库里的一个子文件夹。双击改名时，子文件夹和里面的资料会跟着改名。"
                  items={s.libraryTypes.map((t: any) => t.name)}
                  onRename={async (old, nw) => {
                    const t = s.libraryTypes.find((x: any) => x.name === old)
                    if (!t) return true
                    try {
                      const r = await api.call('library:renameType', t.id, nw)
                      setData({ settings: r.settings, library: r.library })
                    } catch (e) {
                      alert(errMsg(e))
                    }
                    return false
                  }}
                  onRemove={(name) => {
                    const t = s.libraryTypes.find((x: any) => x.name === name)
                    const n = t ? data.library.filter((x) => x.type === t.id).length : 0
                    if (n) {
                      alert(`「${name}」下还有 ${n} 份资料，先在资料库里把它们改成别的类型再删`)
                      return false
                    }
                  }}
                  onChange={(names) =>
                    save({
                      libraryTypes: names.map((n) => s.libraryTypes.find((t: any) => t.name === n) || { id: uid(), name: n })
                    })
                  }
                />
              </>
            )}

            {sec === 'pack' && <PackSection />}

            {sec === 'ai' && <AiSection />}
            {sec === 'asr' && <AsrSettings />}
            {sec === 'compliance' && <ComplianceSettings key={JSON.stringify(s.compliance || {})} />}

            {sec === 'focus' && (
              <>
                <h2>番茄钟</h2>
                <div className="desc">侧栏左下角「开始专注」。专注结束后自动进入休息，每 4 个番茄一次长休息。每段专注都会记下来，可关联项目和待办，在工作台和项目详情里统计。</div>
                <div className="grid3">
                  {[
                    ['work', '专注（分钟）'],
                    ['shortBreak', '短休息（分钟）'],
                    ['longBreak', '长休息（分钟）']
                  ].map(([k, label]) => (
                    <div key={k} className="field">
                      <label>{label}</label>
                      <input type="number" min={1} max={240} className="input" defaultValue={s.focus[k]} onBlur={(e) => save({ focus: { ...s.focus, [k]: Math.max(1, Math.min(240, Number(e.target.value) || s.focus[k])) } })} />
                    </div>
                  ))}
                </div>
                <label className="row" style={{ cursor: 'pointer' }}>
                  <button className={'switch' + (s.focus.sound ? ' on' : '')} onClick={() => save({ focus: { ...s.focus, sound: !s.focus.sound } })} />
                  结束时响提示音
                </label>
              </>
            )}

            {sec === 'reminders' && (() => {
              const r: any = s.reminders || {}
              const setR = (k: string, v: any) => save({ reminders: { ...r, [k]: v } })
              const numVal = (e: any, old: number) => {
                const n = Number(e.target.value)
                return isFinite(n) && n >= 0 && n <= 365 ? Math.round(n) : old
              }
              const numField = (k: string, label: string, old: number, unit: string) => (
                <div className="set-item">
                  <label style={{ width: 250 }}>{label}</label>
                  <input type="number" min={0} max={365} className="input" style={{ width: 80 }} defaultValue={r[k] ?? old} onBlur={(e) => setR(k, numVal(e, r[k] ?? old))} />
                  <span className="faint" style={{ fontSize: 12 }}>{unit}</span>
                </div>
              )
              return (
                <>
                  <h2>提醒中心</h2>
                  <div className="desc">
                    首页的「提醒中心」自动汇总逾期和快到期的事情：待办、回价截止、发出多天还没回价的单位、报价有效期、待核实的回价、快到期的供应商资料。点一条可以直达对应询价 / 待办 / 资料。
                    软件开着时，每天到设定时间弹一次 Windows 系统通知；也可以随时「复制今日摘要」发到微信 / Lark / 邮件。
                  </div>
                  <div className="set-list" style={{ marginBottom: 16 }}>
                    <div className="set-item">
                      <div style={{ flex: 1 }}>
                        <div>启用每日系统通知</div>
                        <div className="faint" style={{ fontSize: 12 }}>到设定时间自动弹一条；点击通知切回工作台并打开提醒中心。</div>
                      </div>
                      <button className={'switch' + (r.enabled !== false ? ' on' : '')} onClick={() => setR('enabled', r.enabled === false)} />
                    </div>
                    <div className="set-item">
                      <label style={{ width: 250 }}>每天提醒时间</label>
                      <input type="time" className="input" style={{ width: 120 }} value={r.dailyTime || '08:30'} onChange={(e) => setR('dailyTime', e.target.value || '08:30')} />
                      <span className="faint" style={{ fontSize: 12 }}>电脑本地时间；到点时软件要开着</span>
                    </div>
                    {numField('deadlineDays', '待办 / 回价截止提前提醒', 3, '天（0 = 只提醒今天和逾期）')}
                    {numField('quoteDays', '报价有效期提前提醒', 10, '天')}
                    {numField('docDays', '供应商资料到期提前提醒', 30, '天')}
                    {numField('silenceDays', '发出几天未回价开始催', 3, '天')}
                    {numField('activeDays', '多少天没动静的询价不再提醒', 21, '天')}
                  </div>
                  <div className="row">
                    <button className="btn" onClick={() => api.call('reminders:notify').then((ok: boolean) => toast(ok ? '已弹一条系统通知' : '系统通知不可用，请检查 Windows 通知设置')).catch((e: any) => toast('通知失败：' + String(e?.message || e)))}>
                      现在弹一条通知试试
                    </button>
                    <button className="btn" onClick={() => api.call('reminders:text').then((t: string) => api.call('clipboard:text', t)).then(() => toast('今日摘要已复制，可粘贴到微信 / Lark / 邮件'))}>
                      复制今日摘要
                    </button>
                  </div>
                  <div className="desc" style={{ marginTop: 10 }}>「多少天没动静的询价不再提醒」是为了不把几个月前还在「比价中」的旧询价反复翻出来；觉得漏了可以调大。</div>
                </>
              )
            })()}

            {sec === 'map' && (
              <>
                <h2>地图</h2>
                <div className="desc">
                  默认底图不需要任何 Key：卫星图用 Esri World Imagery（叠加地名和边界），道路图用 OpenStreetMap，地形图用 Esri 地形图，全球覆盖。
                  地名搜索用 OpenStreetMap 的 Nominatim。坐标统一按 WGS-84（经纬度）保存，这几种底图都没有偏移。
                  <br />
                  国内项目也可以改用国家官方的「天地图」（需要免费 Key，国内访问更快、地名更全）。没有网络时可以选「不用底图」，只标注位置。
                  <br />
                  Esri 影像供个人和非商业使用免费；商业用途请留意 Esri 的使用条款。
                </div>
                <div className="field">
                  <label>底图</label>
                  <div className="row">
                    {[
                      ['esri', 'Esri 卫星图 + OpenStreetMap'],
                      ['tianditu', '天地图'],
                      ['none', '不用底图']
                    ].map(([id, name]) => (
                      <button
                        key={id}
                        className={'btn' + ((s.map.provider === 'osm' ? 'esri' : s.map.provider) === id ? ' primary' : '')}
                        onClick={() => save({ map: { ...s.map, provider: id } })}
                      >
                        {name}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="field">
                  <label>天地图 Key（只有选天地图时需要）</label>
                  <input className="input" defaultValue={s.map.key} placeholder="粘贴天地图控制台里的 Key" onBlur={(e) => e.target.value.trim() !== s.map.key && save({ map: { ...s.map, key: e.target.value.trim() } })} />
                </div>
                <div className="desc">
                  如何申请：
                  <br />1. 打开天地图控制台（console.tianditu.gov.cn），用手机号注册并登录（免费）
                  <br />2. 进入「应用管理」→「创建新应用」，应用类型选「浏览器端」，白名单留空
                  <br />3. 创建后复制 Key，粘贴到上面
                </div>
                <button className="btn" onClick={() => window.open('https://console.tianditu.gov.cn/', '_blank')}>打开天地图控制台</button>
              </>
            )}
          </div>
        </div>
      </div>
    </>
  )
}
