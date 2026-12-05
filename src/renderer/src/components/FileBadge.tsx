import { catOf, extOf } from '../lib'

// 文件类型色块、文件夹图标

export function FileBadge({ name, stack }: { name: string; stack?: boolean }) {
  const c = catOf(name)
  const e = extOf(name).slice(0, 4).toUpperCase() || 'FILE'
  return (
    <span className={'ext' + (stack ? ' stack' : '')} style={{ background: c?.color || '#94a3b8' }}>
      {e}
    </span>
  )
}

export function FolderIcon({ color }: { color?: string }) {
  return (
    <span className="folder-ico">
      <svg width="22" height="18" viewBox="0 0 22 18">
        <path d="M1 3a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" fill={color || '#f5b942'} />
      </svg>
    </span>
  )
}
