import { api, FileLink, navOfPath, useApp } from '../../lib'

// 合同包里关联的文件

/** 引用的文件：点名字跳到它在软件里的位置（项目导图、资料库），找不到位置就直接打开 */
export function FileChips({ files, onRemove, compact }: { files: FileLink[]; onRemove?: (i: number) => void; compact?: boolean }) {
  const { data, go, toast } = useApp()
  if (!files.length) return compact ? <span className="faint">—</span> : null
  const open = async (f: FileLink) => {
    const err = await api.call('shell:openPath', f.path)
    if (err) toast('打不开：' + err)
  }
  const jump = (f: FileLink) => {
    const n = navOfPath(data, f.path, f.libId)
    if (n) go(n)
    else open(f)
  }
  if (compact)
    return (
      <span className="cost-files" title={files.map((f) => f.name).join('\n')}>
        {files.slice(0, 2).map((f, i) => (
          <button key={f.path + i} className="cost-file" onClick={() => jump(f)} title={'跳到它所在的位置\n' + f.path}>
            {f.dir ? '📁' : '📄'} {f.name}
          </button>
        ))}
        {files.length > 2 && <span className="faint" style={{ fontSize: 11 }}>+{files.length - 2}</span>}
      </span>
    )
  return (
    <div className="todo-files" style={{ marginTop: 6 }}>
      {files.map((f, i) => (
        <span key={f.path + i} className="todo-file" title={f.path}>
          <button className="tf-main" onClick={() => jump(f)}>
            <span>{f.dir ? '📁' : '📄'}</span>
            <span>{f.name}</span>
          </button>
          <button className="tf-act" title="直接打开" onClick={() => open(f)}>↗</button>
          {onRemove && (
            <button className="tf-act" title="取消引用（文件不动）" onClick={() => onRemove(i)}>×</button>
          )}
        </span>
      ))}
    </div>
  )
}
