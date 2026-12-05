import { useState } from 'react'
import { api, errMsg, useApp } from '../../lib'

// 数据存放位置、错误日志

/** 存储位置：全部数据都在一个根目录下，方便打包、备份、分享 */
export function StorageSection() {
  const { data, setData, toast } = useApp()
  const [busy, setBusy] = useState(false)
  const row = (label: string, p: string) => (
    <div className="set-item">
      <span style={{ width: 90 }}>{label}</span>
      <div className="path-box" style={{ flex: 1 }}>{p || '—'}</div>
      {p && <button className="btn small" onClick={() => api.call('shell:openPath', p)}>打开</button>}
    </div>
  )
  const sep = data.root.includes('\\') ? '\\' : '/'
  const under = (p: string) => p && p.toLowerCase().startsWith(data.root.toLowerCase())
  const moveRoot = async () => {
    const d = await api.call('dialog:pickFolder', '选择新的根目录（会在里面建 数据/资料库/项目/备份/供应商与联系人）')
    if (!d) return
    if (!confirm(`把全部数据搬到：\n${d}\n\n会复制 数据、资料库、项目、备份、供应商与联系人 五个文件夹过去，并改写项目路径。原位置的文件保留不动，确认无误后可以自己删除。\n项目文件多时需要一点时间。继续？`)) return
    setBusy(true)
    try {
      setData(await api.call('workspace:move', d))
      toast('已搬到新位置')
    } catch (e) {
      toast('搬移失败：' + errMsg(e))
    }
    setBusy(false)
  }
  return (
    <>
      <h2>存储位置</h2>
      <div className="desc">
        软件的全部内容默认放在同一个根目录下：<b>数据</b>（项目信息、待办、备忘录、通讯录、询价……）、<b>资料库</b>、<b>项目</b>（新建项目的文件夹）、<b>供应商与联系人</b>（单位附件）、<b>备份</b>。
        整个根目录拷走就是完整的一份，也可以在「备份与分享」里按类别打包。
      </div>
      <div className="field">
        <label>根目录</label>
        <div className="row">
          <div className="path-box" style={{ flex: 1 }}>{data.root}</div>
          <button className="btn" onClick={() => api.call('shell:openPath', data.root)}>打开</button>
          <button className="btn" disabled={busy} onClick={moveRoot}>{busy ? '正在搬移…' : '更改根目录…'}</button>
        </div>
      </div>
      <div className="set-list">
        {row('数据', data.dataDir)}
        {row('资料库', data.libraryDir)}
        {row('项目', data.settings.projectsRoot)}
        {row('供应商与联系人', data.companyDir)}
        {row('备份', data.backupDir)}
      </div>
      {(!under(data.libraryDir) || !under(data.settings.projectsRoot)) && (
        <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>
          资料库或项目文件夹不在根目录{sep}下（之前单独改过）。可以在「资料库」「项目目录模板」里改回来。
        </div>
      )}
      {data.migratedFrom && (
        <div className="faint" style={{ fontSize: 12, marginTop: 10 }}>
          数据已从旧位置复制过来：{data.migratedFrom}。确认这里一切正常后，旧位置的数据文件可以自己删除。
        </div>
      )}
      <ErrorLog />
    </>
  )
}

/** 错误日志：软件里没接住的错误都记在这里，出问题时把内容发给帮你改软件的人（或 AI） */
function ErrorLog() {
  const { toast } = useApp()
  const [text, setText] = useState<string | null>(null)
  const load = () => api.call('log:read').then((t: string) => setText(t || ''))
  return (
    <>
      <h2 style={{ fontSize: 14, marginTop: 20 }}>错误日志</h2>
      <div className="desc">软件运行中出的错会自动记下来。遇到功能失灵、白屏时，把这里的内容复制给帮你改软件的人或 AI，能很快找到原因。</div>
      <div className="row">
        <button className="btn" onClick={load}>{text === null ? '查看错误日志' : '刷新'}</button>
        {text && <button className="btn" onClick={() => api.call('clipboard:text', text).then(() => toast('已复制'))}>复制全部</button>}
        <button className="btn" onClick={() => api.call('log:reveal')}>打开所在文件夹</button>
      </div>
      {text !== null && <pre className="err-log">{text || '没有错误记录'}</pre>}
    </>
  )
}
