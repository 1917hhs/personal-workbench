import { useEffect, useState } from 'react'
import { api, errMsg, useApp } from '../../lib'

// 数据包：导出 / 导入（换电脑、给同事）

const PACK_CATS: [string, string, string][] = [
  ['projects', '项目信息', '项目、阶段、导图备注与引用'],
  ['projectFiles', '项目文件夹', '每个项目文件夹里的图纸、报告、照片原样复制，文件多时会很大'],
  ['tasks', '待办与便签', '待办、便签、专注记录'],
  ['kb', '备忘录', '备忘录正文和里面的图片、录音、视频（历史版本可另选）'],
  ['flows', '工作流程', '审批流程图、审批人、所需附件'],
  ['contacts', '通讯录与询价', '联系人、单位与供应商、询价记录。有别人的电话，建议设密码'],
  ['library', '资料库', '资料目录和文件本身'],
  ['settings', '设置', '阶段、模板、外观等']
]

const PRESETS: [string, string[]][] = [
  ['全部', PACK_CATS.map((c) => c[0])],
  ['全部（不含项目文件）', PACK_CATS.map((c) => c[0]).filter((c) => c !== 'projectFiles')],
  ['只要项目', ['projects', 'projectFiles', 'tasks']],
  ['备忘录与资料库', ['kb', 'flows', 'library']]
]

/** 备份与分享：按类别一键备份，或导出给别人 / 带到另一台电脑 */
export function PackSection() {
  const { data, setData, toast } = useApp()
  const [cats, setCats] = useState<string[]>(PRESETS[1][1])
  const [kbHistory, setKbHistory] = useState(false)
  const [zip, setZip] = useState(false)
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState<any>(null)
  const [incoming, setIncoming] = useState<any>(null)

  useEffect(() => api.on('pack:progress', (d: number, t: number) => setBusy(`正在导出 ${d} / ${t}`)), [])

  const doExport = async (pick: boolean) => {
    if (!cats.length) return toast('请至少选一类')
    if (pw !== pw2) return toast('两次输入的密码不一致')
    let dest: string | undefined
    if (pick) {
      dest = await api.call('dialog:pickFolder', '导出到哪里（选已有的数据包文件夹则只更新改动过的文件）')
      if (!dest) return
    }
    setBusy('正在导出…')
    setResult(null)
    try {
      const r = await api.call('pack:export', { dest, categories: cats, includeKbHistory: kbHistory, zip, password: pw || undefined })
      setResult(r)
      toast(`已导出 ${r.total} 个文件${r.failedCount ? `，${r.failedCount} 个失败` : ''}`)
    } catch (e) {
      toast('导出失败：' + errMsg(e))
    }
    setBusy('')
  }

  const pickImport = async () => {
    try {
      const r = await api.call('pack:pick')
      if (r) setIncoming({ ...r, password: '', target: data.settings.projectsRoot || '' })
    } catch (e) {
      toast(errMsg(e))
    }
  }

  const doImport = async () => {
    if (!confirm(`导入会用数据包替换这几类数据：\n${incoming.info.categoryLabels.join('、')}\n\n其余数据不动；被替换的部分会先另存到「备份」文件夹。继续？`)) return
    setBusy('正在导入…')
    try {
      const r = await api.call('pack:import', incoming.dir, { password: incoming.password || undefined, projectsTarget: incoming.target || undefined })
      setData(r.data)
      setIncoming(null)
      toast('导入完成。导入前的数据另存在：' + r.savedTo)
    } catch (e) {
      toast('导入失败：' + errMsg(e))
    }
    setBusy('')
  }

  const toggle = (c: string, on: boolean) => setCats((x) => (on ? [...new Set([...x, c])] : x.filter((y) => y !== c)))
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x))

  return (
    <>
      <h2>备份与分享</h2>
      <div className="desc">
        选好要带的数据类别，一键备份到「备份」文件夹（{data.backupDir}），或者导出到 U 盘、移动硬盘、共享盘，交给同事或带到另一台电脑导入。导出的是一个文件夹，也可以顺带压成 .zip。
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
        <span className="faint">常用：</span>
        {PRESETS.map(([name, list]) => (
          <button key={name} className={'btn small' + (same(cats, list) ? ' primary' : '')} onClick={() => setCats(list)}>{name}</button>
        ))}
      </div>
      <div className="pack-cats">
        {PACK_CATS.map(([id, label, desc]) => (
          <label key={id} className="set-item" style={{ cursor: 'pointer', alignItems: 'flex-start' }}>
            <input type="checkbox" checked={cats.includes(id)} onChange={(e) => toggle(id, e.target.checked)} style={{ marginTop: 3 }} />
            <div>
              <div>
                {label}
                {id === 'projects' && <span className="faint"> · {data.projects.length} 个</span>}
                {id === 'library' && <span className="faint"> · {data.library.length} 份</span>}
              </div>
              {desc && <div className="faint" style={{ fontSize: 12 }}>{desc}</div>}
            </div>
          </label>
        ))}
      </div>
      <div className="row" style={{ gap: 16, margin: '8px 0 12px' }}>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={kbHistory} disabled={!cats.includes('kb')} onChange={(e) => setKbHistory(e.target.checked)} />
          带上备忘录历史版本
        </label>
        <label className="row" style={{ cursor: 'pointer' }}>
          <input type="checkbox" checked={zip} onChange={(e) => setZip(e.target.checked)} />
          另外压缩成 .zip（方便发给别人）
        </label>
      </div>
      <div className="grid2">
        <div className="field">
          <label>密码（可不设）</label>
          <input type="password" className="input" value={pw} onChange={(e) => setPw(e.target.value)} placeholder="设了密码，U 盘丢了别人也打不开" />
        </div>
        <div className="field">
          <label>再输一遍</label>
          <input type="password" className="input" value={pw2} onChange={(e) => setPw2(e.target.value)} />
        </div>
      </div>
      <div className="row" style={{ marginBottom: 6 }}>
        <button className="btn primary" disabled={!!busy} onClick={() => doExport(false)}>一键备份</button>
        <button className="btn" disabled={!!busy} onClick={() => doExport(true)}>导出到…</button>
        <button className="btn" onClick={() => api.call('shell:openPath', data.backupDir)}>打开备份文件夹</button>
        <span className="faint">{busy}</span>
      </div>
      <div className="faint" style={{ fontSize: 12, marginBottom: 12 }}>忘了密码就导入不了，软件也找不回。选已有的数据包文件夹时，只写入改动过的文件。</div>
      {result && (
        <div className="set-list" style={{ marginBottom: 24 }}>
          <div className="set-item">
            <div style={{ flex: 1 }}>
              <div>已导出：{result.path}</div>
              <div className="faint" style={{ fontSize: 12 }}>
                共 {result.total} 个文件，本次写入 {result.copied} 个{result.skipped ? `，跳过 ${result.skipped} 个` : ''}
                {result.zipPath ? ` · 压缩包：${result.zipPath}` : ''}
              </div>
            </div>
            <button className="btn small" onClick={() => api.call('shell:reveal', result.zipPath || result.path)}>打开位置</button>
          </div>
          {result.failedCount > 0 && (
            <div className="set-item" style={{ display: 'block' }}>
              <div style={{ color: 'var(--danger)' }}>{result.failedCount} 个文件没导出（可能被其他软件占用，关掉后再导出一次即可补上）：</div>
              {result.failed.map((f: any, i: number) => (
                <div key={i} className="faint" style={{ fontSize: 12 }}>{typeof f === 'string' ? f : `${f.rel || f.path}：${f.error || ''}`}</div>
              ))}
            </div>
          )}
        </div>
      )}

      <h2 style={{ fontSize: 14, marginTop: 20 }}>导入数据包</h2>
      <div className="desc">选择数据包文件夹（.zip 请先解压）。只替换数据包里带了的那几类数据，其余不动；被替换的部分先另存到「备份」文件夹。</div>
      {!incoming ? (
        <button className="btn" onClick={pickImport}>选择数据包…</button>
      ) : (
        <div className="set-list">
          <div className="set-item">
            <div style={{ flex: 1 }}>
              <div>{incoming.dir}</div>
              <div className="faint" style={{ fontSize: 12 }}>
                导出于 {new Date(incoming.info.createdAt).toLocaleString('zh-CN')} · {incoming.info.projects.length} 个项目 · {incoming.info.fileCount} 个文件
                {incoming.info.encrypted ? ' · 已加密' : ''}
              </div>
              <div className="faint" style={{ fontSize: 12 }}>包含：{incoming.info.categoryLabels.join('、')}</div>
            </div>
            <button className="btn small" onClick={() => setIncoming(null)}>换一个</button>
          </div>
          {incoming.info.encrypted && (
            <div className="set-item">
              <span style={{ width: 120 }}>数据包密码</span>
              <input type="password" className="input" value={incoming.password} onChange={(e) => setIncoming({ ...incoming, password: e.target.value })} />
            </div>
          )}
          {incoming.info.categories.includes('projectFiles') && (
            <div className="set-item">
              <span style={{ width: 120 }}>项目文件夹放到</span>
              <div className="path-box" style={{ flex: 1 }}>{incoming.target || '未选择'}</div>
              <button
                className="btn small"
                onClick={async () => {
                  const d = await api.call('dialog:pickFolder', '项目文件夹放在哪里')
                  if (d) setIncoming({ ...incoming, target: d })
                }}
              >
                选择…
              </button>
            </div>
          )}
          <div className="set-item">
            <button className="btn primary" disabled={!!busy} onClick={doImport}>开始导入</button>
            <span className="faint">{busy}</span>
          </div>
        </div>
      )}
    </>
  )
}
