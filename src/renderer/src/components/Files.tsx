import { useState } from 'react'
import { api } from '../lib'

// 附件列表和拖放区域（询价版次、回价、单位入库资料等共用）

export function DropZone({ onPaths, children, className = '', hint }: { onPaths: (paths: string[]) => void; children: any; className?: string; hint?: string }) {
  const [over, setOver] = useState(0)
  const has = (e: React.DragEvent) => e.dataTransfer.types.includes('Files')
  return (
    <div
      className={'dropzone ' + className + (over ? ' over' : '')}
      data-hint={hint || '松开鼠标，添加这些文件'}
      onDragEnter={(e) => has(e) && (e.preventDefault(), e.stopPropagation(), setOver((n) => n + 1))}
      onDragOver={(e) => has(e) && (e.preventDefault(), e.stopPropagation(), (e.dataTransfer.dropEffect = 'copy'))}
      onDragLeave={(e) => has(e) && (e.stopPropagation(), setOver((n) => Math.max(0, n - 1)))}
      onDrop={(e) => {
        if (!has(e)) return
        e.preventDefault()
        e.stopPropagation()
        setOver(0)
        const paths = Array.from(e.dataTransfer.files)
          .map((f) => api.pathForFile(f))
          .filter(Boolean)
        if (paths.length) onPaths(paths)
      }}
    >
      {children}
    </div>
  )
}

export function Files({ files, onAdd, onRemove, onDropPaths, dropHint }: { files?: string[]; onAdd: () => void; onRemove: (f: string) => void; onDropPaths?: (paths: string[]) => void; dropHint?: string }) {
  const body = (
    <div style={{ fontSize: 12 }}>
      {(files || []).map((f) => (
        <div key={f} className="row" style={{ gap: 4 }}>
          <span
            className="click"
            style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
            title={f + '\n单击打开，可直接拖到微信 / 邮件里'}
            draggable
            onDragStart={(e) => (e.preventDefault(), api.startDragAbs(f))}
            onClick={() => api.call('shell:openPath', f)}
          >
            📎 {f.split(/[\\/]/).pop()}
          </span>
          <button className="icon-btn" style={{ width: 18, height: 18, fontSize: 11 }} title="在资源管理器中显示" onClick={() => api.call('shell:reveal', f)}>📂</button>
          <button className="icon-btn" style={{ width: 18, height: 18 }} title="移除" onClick={() => onRemove(f)}>×</button>
        </div>
      ))}
      <div className="row" style={{ gap: 8, marginTop: 2 }}>
        <button className="btn small" onClick={onAdd}>+ 附件</button>
        {onDropPaths && <span className="faint" style={{ fontSize: 11.5 }}>{dropHint || '或把文件拖到这里'}</span>}
      </div>
    </div>
  )
  return onDropPaths ? <DropZone onPaths={onDropPaths}>{body}</DropZone> : body
}
