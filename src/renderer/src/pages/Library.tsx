import { useEffect, useMemo, useRef, useState } from 'react'
import { api, clip, errMsg, extOf, fmtSize, uid, useApp, useRemember, refWarn } from '../lib'
import { ask, ContextMenu, Empty, MenuItem, LazyList } from '../ui'
import { FileBadge } from '../components/FileBadge'
import { Preview } from '../components/Preview'
import { Files } from '../components/Files'
import { safeFileName } from '../../../shared/util'

const STATUSES = ['现行', '待实施', '已废止']
const DRAG = 'application/x-lib-ids'

// 文件夹名和类型名的对应：类型名去掉文件名里不能用的字符就是它在资料库里的顶层文件夹
/** 资料挂在哪个文件夹：复制进来的看文件路径，引用看 dir */
export const folderOf = (x: any) => {
  if (x.ref) return String(x.dir || '')
  const f = String(x.file || '')
  return f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : ''
}
const under = (f: string, d: string) => f === d || f.startsWith(d + '/')
const leaf = (rel: string) => rel.slice(rel.lastIndexOf('/') + 1)
const parentOf = (rel: string) => (rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '')
const fileOf = (x: any) => String(x.ref || x.file || '')

export default function Library({ focusId }: { focusId?: string }) {
  const { data, setData, saveSettings, toast } = useApp()
  const { library, settings, projects } = data
  const types = settings.libraryTypes
  const typeDirs = useMemo(() => types.map((t: any) => ({ t, rel: safeFileName(t.name) })), [types])
  const typeOfFolder = (rel: string) => typeDirs.find((d: any) => d.rel.toLowerCase() === (rel.split('/')[0] || '').toLowerCase())?.t
  // 当前打开的文件夹（空串 = 全部资料）
  const [folder, setFolder] = useState<string>('')
  const [q, setQ] = useState('')
  const [sel, setSel] = useState<string | null>(focusId || null)
  useRemember({ libraryId: sel || undefined })
  const [dragging, setDragging] = useState(false)
  const [dropOn, setDropOn] = useState<string | null>(null)
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null)
  const [folders, setFolders] = useState<string[]>([])
  const [open, setOpen] = useState<Set<string>>(new Set())
  const loadFolders = () => api.call('library:folders').then(setFolders).catch(() => {})

  // 只显示类型下面的文件夹（顶层 = 类型）
  const allFolders = useMemo(() => {
    const s = new Set<string>(typeDirs.map((d: any) => d.rel))
    for (const f of folders) if (typeOfFolder(f)) s.add(f)
    for (const x of library) {
      const f = folderOf(x)
      for (let p = f; p && typeOfFolder(p); p = parentOf(p)) s.add(p)
    }
    return [...s]
  }, [folders, typeDirs, library])
  const kidsOf = (rel: string) =>
    allFolders
      .filter((f) => parentOf(f) === rel && f !== rel)
      .sort((a, b) => leaf(a).localeCompare(leaf(b), 'zh'))
  const countIn = useMemo(() => {
    const m = new Map<string, number>()
    for (const x of library) for (let p = folderOf(x); p; p = parentOf(p)) m.set(p, (m.get(p) || 0) + 1)
    return m
  }, [library])

  // 打开某个文件夹时，左边树展开到它
  const goFolder = (rel: string) => {
    setFolder(rel)
    if (rel)
      setOpen((s) => {
        const n = new Set(s)
        for (let p = parentOf(rel); p; p = parentOf(p)) n.add(p)
        return n
      })
  }
  useEffect(() => {
    const it = focusId && library.find((x) => x.id === focusId)
    if (it) goFolder(folderOf(it))
  }, [focusId])

  // ---------- 文件夹操作 ----------
  const renameType = async (t: any) => {
    const name = (await ask('重命名类型', t.name))?.trim()
    if (!name || name === t.name) return
    try {
      const r = await api.call('library:renameType', t.id, name)
      setData({ settings: r.settings, library: r.library })
      const from = safeFileName(t.name)
      if (under(folder, from)) setFolder(safeFileName(name) + folder.slice(from.length))
      loadFolders()
      toast(`已改名为「${name}」`)
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const removeType = (t: any) => {
    const n = library.filter((x) => x.type === t.id).length
    if (n) return toast(`「${t.name}」下还有 ${n} 份资料，先把它们挪到别的文件夹再删`)
    if (types.length <= 1) return toast('至少要留一个类型')
    if (under(folder, safeFileName(t.name))) setFolder('')
    saveSettings({ ...settings, libraryTypes: types.filter((x: any) => x.id !== t.id) })
  }
  const newFolder = async (parent: string) => {
    const name = (await ask('新建子文件夹', '', '如：ACWA 项目、2026 年'))?.trim()
    if (!name) return
    try {
      const r = await api.call('library:mkdir', parent, name)
      setFolders(r.folders)
      goFolder(r.rel)
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const renameFolder = async (rel: string) => {
    if (!rel.includes('/')) {
      const t = typeOfFolder(rel)
      return t && renameType(t)
    }
    const name = (await ask('重命名文件夹', leaf(rel)))?.trim()
    if (!name || name === leaf(rel)) return
    try {
      const r = await api.call('library:renameFolder', rel, name)
      setData({ library: r.library })
      setFolders(r.folders)
      if (under(folder, rel)) setFolder(r.rel + folder.slice(rel.length))
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const removeFolder = async (rel: string) => {
    if (!rel.includes('/')) {
      const t = typeOfFolder(rel)
      return t && removeType(t)
    }
    if (!confirm(`删除文件夹「${leaf(rel)}」？\n（文件夹里要是空的）`)) return
    try {
      setFolders(await api.call('library:rmdir', rel))
      if (under(folder, rel)) setFolder(parentOf(rel))
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const folderMenu = (e: React.MouseEvent, rel: string) => {
    e.preventDefault()
    e.stopPropagation()
    const top = !rel.includes('/')
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        { label: '新建子文件夹', onClick: () => newFolder(rel) },
        { label: '重命名', onClick: () => renameFolder(rel) },
        { label: '在资源管理器中打开', onClick: () => api.call('library:openDir', rel).catch((err: any) => toast(errMsg(err))) },
        'sep',
        { label: top ? '删除类型' : '删除文件夹', danger: true, onClick: () => removeFolder(rel) }
      ]
    })
  }

  // ---------- 列表 ----------
  const listRef = useRef<HTMLDivElement>(null)
  const list = useMemo(() => {
    const has = (s: any) => String(s || '').toLowerCase().includes(q.trim().toLowerCase())
    return library
      .filter((x) => !folder || (q ? under(folderOf(x), folder) : folderOf(x) === folder))
      .filter((x) => !q || has(x.name) || has(x.code) || has(x.note) || (x.tags || []).some(has))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  }, [library, folder, q])
  const subDirs = folder && !q ? kidsOf(folder) : []

  const cur = library.find((x) => x.id === sel)

  // 对照资料库文件夹：文件被删了的标红，在文件夹里挪动 / 改名的自动更新路径
  const [missing, setMissing] = useState<Set<string>>(new Set())
  const [untracked, setUntracked] = useState<string[]>([])
  const scan = async () => {
    const r = await api.call('library:scan')
    if (r.moved.length) setData({ library: r.library })
    setMissing(new Set(r.missing.map((x: any) => x.id)))
    setUntracked(r.untracked)
    loadFolders()
    return r
  }
  useEffect(() => {
    scan().catch(() => {})
    // 从资源管理器切回来时再查一次
    const f = () => scan().catch(() => {})
    window.addEventListener('focus', f)
    return () => window.removeEventListener('focus', f)
  }, [data.libraryDir])

  const refresh = async () => {
    try {
      const r = await scan()
      const done: string[] = []
      if (r.moved.length) done.push(`${r.moved.length} 份在文件夹里被挪动或改名，已更新位置`)
      let removeIds: string[] = []
      if (r.missing.length) {
        const refs = (await Promise.all(r.missing.map((x: any) => api.call('memo:findRefs', { kind: 'lib', id: x.id }).catch(() => [])))).flat()
        const names = r.missing.slice(0, 10).map((x: any) => `· ${x.code ? x.code + ' ' : ''}${x.name}${x.ref ? '（引用，原文件已不在）' : ''}`).join('\n') + (r.missing.length > 10 ? `\n…等 ${r.missing.length} 份` : '')
        if (confirm(`下面 ${r.missing.length} 份资料的文件已经找不到了：\n${names}\n\n从资料库列表里移除它们？${refWarn(refs)}`)) removeIds = r.missing.map((x: any) => x.id)
      }
      let addRels: string[] = []
      if (r.untracked.length) {
        const names = r.untracked.slice(0, 10).map((x: string) => '· ' + x).join('\n') + (r.untracked.length > 10 ? `\n…等 ${r.untracked.length} 个` : '')
        if (confirm(`资料库文件夹里有 ${r.untracked.length} 个文件还没登记在资料库里：\n${names}\n\n把它们加进资料库？（按所在的子文件夹归类）`)) addRels = r.untracked
      }
      let retypeIds: string[] = []
      if (r.retype?.length) {
        const names = r.retype.slice(0, 10).map((x: any) => `· ${x.name}：${x.from} → ${x.to}`).join('\n') + (r.retype.length > 10 ? `\n…等 ${r.retype.length} 份` : '')
        if (confirm(`下面 ${r.retype.length} 份资料放在别的类型的文件夹里，和登记的类型对不上：\n${names}\n\n按所在文件夹改成对应的类型？`)) retypeIds = r.retype.map((x: any) => x.id)
      }
      if (removeIds.length || addRels.length || retypeIds.length) {
        setData({ library: await api.call('library:applyScan', removeIds, addRels, retypeIds) })
        if (removeIds.length) done.push(`移除 ${removeIds.length} 份`)
        if (addRels.length) done.push(`新加入 ${addRels.length} 份`)
        if (retypeIds.length) done.push(`改了 ${retypeIds.length} 份的类型`)
        if (removeIds.includes(sel || '')) setSel(null)
        await scan()
      }
      toast(done.length ? done.join('；') : r.missing.length || r.untracked.length || r.retype?.length ? '没有改动' : '资料库和文件夹一致，没有需要更新的')
    } catch (e) {
      toast(errMsg(e))
    }
  }

  // 导入 / 引用的目标文件夹：当前打开的文件夹，没打开就是第一个类型
  const destDir = (rel?: string) => rel || folder || typeDirs[0]?.rel || ''
  const destType = (rel?: string) => typeOfFolder(destDir(rel))?.id || types[0]?.id
  const dropPaths = async (paths: string[], rel?: string) => {
    if (!paths.length) return
    try {
      const r = await api.call('library:drop', paths, destType(rel), destDir(rel))
      setData({ library: r.library })
      loadFolders()
      const parts = [r.ref && `引用 ${r.ref} 个`, r.copy && `导入 ${r.copy} 个`].filter(Boolean)
      if (parts.length) toast(`已${parts.join('，')}到「${destDir(rel).replace(/\//g, ' / ')}」`)
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const pickRefs = async () => {
    try {
      const r = await api.call('library:pickRefs', destType(), destDir())
      setData({ library: r.library })
      if (r.n) toast(`已引用 ${r.n} 个文件到「${destDir().replace(/\//g, ' / ')}」，原文件不复制`)
    } catch (e) {
      toast(errMsg(e))
    }
  }
  const moveTo = async (ids: string[], rel: string) => {
    try {
      setData({ library: await api.call('library:move', ids, rel) })
      toast(`已挪到「${rel.replace(/\//g, ' / ')}」`)
    } catch (e) {
      toast(errMsg(e))
      api.call('library:scan').then((r: any) => setData({ library: r.library })).catch(() => {})
    }
  }
  // 文件夹接收拖放：列表里拖来的资料 = 挪过去；从外面拖来的文件 = 导入 / 引用到这个文件夹
  const dropProps = (rel: string) => ({
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes(DRAG) || e.dataTransfer.types.includes('Files')) {
        e.preventDefault()
        e.stopPropagation()
        if (dropOn !== rel) setDropOn(rel)
      }
    },
    onDragLeave: () => setDropOn((d) => (d === rel ? null : d)),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault()
      e.stopPropagation()
      setDropOn(null)
      setDragging(false)
      const ids = e.dataTransfer.getData(DRAG)
      if (ids) moveTo(JSON.parse(ids), rel)
      else dropPaths(Array.from(e.dataTransfer.files).map((f) => api.pathForFile(f)).filter(Boolean), rel)
    }
  })

  const save = async (patch: any) => {
    try {
      setData({ library: await api.call('library:save', { ...cur, ...patch }) })
    } catch (e) {
      toast(errMsg(e))
      api.call('library:scan').then((r: any) => setData({ library: r.library })).catch(() => {})
    }
  }

  const remove = async () => {
    if (!cur) return
    if (cur.ref) {
      if (!confirm(`从资料库移除「${cur.name}」这条引用？\n原文件不动，还在：\n${cur.ref}`)) return
    } else {
      const refs: any[] = await api.call('memo:findRefs', { kind: 'lib', id: cur.id }).catch(() => [])
      if (!confirm(`删除「${cur.name}」？\n资料库里的这份文件会移到系统回收站。${refWarn(refs)}`)) return
    }
    setData({ library: await api.call('library:delete', cur.id) })
    setSel(null)
  }

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable="true"]')) return
    const i = list.findIndex((x) => x.id === sel)
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setSel(list[Math.min(list.length - 1, i + 1)]?.id || null)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setSel(list[Math.max(0, i - 1)]?.id || null)
    } else if (e.key === 'Enter' && cur) {
      api.call('library:abs', cur.id).then((p) => p && api.call('shell:openPath', p))
    } else if (e.key === 'Backspace' && folder) {
      goFolder(parentOf(folder))
    }
  }

  const pathLabel = (rel: string) => rel.replace(/\//g, ' / ')
  const tree = (rel: string, depth: number): React.ReactNode => {
    const kids = kidsOf(rel)
    const isOpen = open.has(rel)
    const t = depth === 0 ? typeOfFolder(rel) : null
    return (
      <div key={rel}>
        <button
          className={'nav' + (folder === rel ? ' on' : '') + (dropOn === rel ? ' drop' : '')}
          style={{ paddingLeft: 6 + depth * 14, width: '100%' }}
          title={(t ? t.name : pathLabel(rel)) + '\n双击重命名，右键新建子文件夹；可把资料或文件拖到这里'}
          onClick={() => goFolder(rel)}
          onDoubleClick={() => renameFolder(rel)}
          onContextMenu={(e) => folderMenu(e, rel)}
          {...dropProps(rel)}
        >
          <span
            className="tw"
            onClick={(e) => {
              if (!kids.length) return
              e.stopPropagation()
              setOpen((s) => {
                const n = new Set(s)
                n.has(rel) ? n.delete(rel) : n.add(rel)
                return n
              })
            }}
          >
            {kids.length ? (isOpen ? '▾' : '▸') : ''}
          </span>
          <span className="fn">{t ? t.name : leaf(rel)}</span>
          <span className="count">{countIn.get(rel) || ''}</span>
        </button>
        {isOpen && kids.map((k) => tree(k, depth + 1))}
      </div>
    )
  }

  return (
    <>
      <div className="topbar">
        <h1>资料库</h1>
        <input className="input" style={{ width: 280 }} placeholder={folder ? `在「${leaf(folder)}」里搜索…` : '搜索名称、编号、标签、备注…'} value={q} onChange={(e) => setQ(e.target.value)} />
        <span className="spacer" />
        <button className="btn" title="对照资料库文件夹：移除文件已被删除的资料，登记直接放进文件夹的新文件" onClick={refresh}>
          ⟳ 刷新
        </button>
        <button className="btn" onClick={() => (folder ? api.call('library:openDir', folder) : api.call('shell:openPath', data.libraryDir))}>
          {folder ? '打开这个文件夹' : '打开资料库文件夹'}
        </button>
        <button className="btn" title="不复制，资料库里记原文件的位置（比如询价里的回价文件）。原文件在工作台里改名、挪动会跟着更新，删除时会提示这里在用" onClick={pickRefs}>
          🔗 引用文件
        </button>
        <button className="btn primary" title="复制一份进资料库" onClick={async () => {
          setData({ library: await api.call('library:pickImport', destType(), destDir()) })
          loadFolders()
        }}>
          + 导入资料
        </button>
      </div>
      <div
        className="lib-wrap"
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            setDragging(true)
          }
        }}
        onDragLeave={(e) => e.currentTarget === e.target && setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          if (e.dataTransfer.getData(DRAG)) return
          dropPaths(Array.from(e.dataTransfer.files).map((f) => api.pathForFile(f)).filter(Boolean))
        }}
      >
        <div className="lib-types">
          <button className={'nav' + (!folder ? ' on' : '')} onClick={() => setFolder('')}>
            <span className="tw" />
            <span className="fn">全部资料</span>
            <span className="count">{library.length}</span>
          </button>
          <div className="side-sub">文件夹</div>
          {typeDirs.map((d: any) => tree(d.rel, 0))}
          <button
            className="nav faint"
            onClick={async () => {
              const name = await ask('新建顶层文件夹（资料类型）', '', '如：价格资料、地方标准')
              if (name) saveSettings({ ...settings, libraryTypes: [...types, { id: uid(), name }] })
            }}
          >
            <span className="tw" />+ 新建顶层文件夹
          </button>
          {folder && (
            <button className="nav faint" onClick={() => newFolder(folder)}>
              <span className="tw" />+ 在「{folder.includes('/') ? leaf(folder) : typeOfFolder(folder)?.name || folder}」下新建
            </button>
          )}
        </div>

        <div className="lib-list" tabIndex={0} onKeyDown={onKey} ref={listRef}>
          {(missing.size > 0 || untracked.length > 0) && (
            <div className="lib-sync">
              {missing.size > 0 && <span>⚠ {missing.size} 份资料的文件已经不在了</span>}
              {untracked.length > 0 && <span>📥 文件夹里有 {untracked.length} 个新文件没登记</span>}
              <button className="btn small primary" onClick={refresh}>刷新整理</button>
            </div>
          )}
          {folder && (
            <div className="lib-crumb">
              <span className="click" onClick={() => setFolder('')}>全部资料</span>
              {folder.split('/').map((seg, i, arr) => {
                const rel = arr.slice(0, i + 1).join('/')
                return (
                  <span key={rel}>
                    {' / '}
                    <span className="click" style={i === arr.length - 1 ? { color: 'var(--text)', fontWeight: 600 } : undefined} onClick={() => goFolder(rel)} {...dropProps(rel)}>
                      {i === 0 ? typeOfFolder(rel)?.name || seg : seg}
                    </span>
                  </span>
                )
              })}
              {q && <span style={{ marginLeft: 8 }}>（含子文件夹）</span>}
            </div>
          )}
          {dragging && <div className="drop-hint">松开即可加到「{pathLabel(destDir())}」（项目文件夹里的文件可以选择引用）</div>}
          {subDirs.map((rel) => (
            <div key={rel} className={'lib-row' + (dropOn === rel ? ' drop' : '')} onClick={() => goFolder(rel)} onContextMenu={(e) => folderMenu(e, rel)} {...dropProps(rel)}>
              <span className="lib-dir-badge">📁</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="nm">{leaf(rel)}</div>
                <div className="sub">{countIn.get(rel) ? `${countIn.get(rel)} 份资料` : '空文件夹'}{kidsOf(rel).length ? ` · ${kidsOf(rel).length} 个子文件夹` : ''}</div>
              </div>
            </div>
          ))}
          {library.length === 0 ? (
            <Empty title="规范、模板、收集的数据，放一处，所有项目都能用" text="点右上角「导入资料」，或者直接把文件、文件夹拖到这里。文件会复制进资料库文件夹，原文件以后移动、删除都不影响。项目里已有的文件（如回价文件）可以「引用」，不复制。" />
          ) : list.length === 0 ? (
            !subDirs.length && <Empty title={folder && !q ? '这个文件夹是空的' : '没有符合条件的资料'} text={folder && !q ? '把文件拖进来，或者用右上角「引用文件」「导入资料」。' : undefined} />
          ) : (
            <LazyList items={list} mustIndex={sel ? list.findIndex((x) => x.id === sel) : -1}>{(x) => (
              <div
                className={'lib-row' + (sel === x.id ? ' on' : '') + (missing.has(x.id) ? ' gone' : '')}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(DRAG, JSON.stringify([x.id]))
                  e.dataTransfer.effectAllowed = 'move'
                }}
                onClick={() => setSel(x.id)}
                onDoubleClick={() => api.call('library:abs', x.id).then((p) => p && api.call('shell:openPath', p))}
              >
                <FileBadge name={fileOf(x)} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="nm">
                    {x.code && <b style={{ marginRight: 6 }}>{x.code}</b>}
                    {x.name}
                  </div>
                  <div className="sub">
                    {x.ref && <span className="tag" style={{ marginRight: 6 }} title={'引用（不复制）：' + x.ref}>🔗 引用</span>}
                    {[!folder || q ? pathLabel(folderOf(x)) : '', x.date, ...(x.tags || [])].filter(Boolean).join(' · ')}
                    {x.status === '已废止' && <span className="tag red" style={{ marginLeft: 6 }}>已废止{x.supersededBy ? `，被 ${x.supersededBy} 替代` : ''}</span>}
                    {x.status === '待实施' && <span className="tag amber" style={{ marginLeft: 6 }}>待实施</span>}
                    {missing.has(x.id) && <span className="tag red" style={{ marginLeft: 6 }}>{x.ref ? '原文件已不在' : '文件已不在'}</span>}
                  </div>
                </div>
              </div>
            )}</LazyList>
          )}
          <div className="faint" style={{ fontSize: 11, padding: '10px 4px' }}>
            共 {list.length} 份{subDirs.length ? ` · ${subDirs.length} 个子文件夹` : ''} · 拖入文件即可导入或引用 · 资料可拖到左边文件夹 · ↑↓ 选择 · 回车打开{folder ? ' · 退格返回上级' : ''}
          </div>
        </div>

        {cur && <LibraryPanel key={cur.id} item={cur} save={save} remove={remove} projects={projects} folders={allFolders} typeName={(rel: string) => typeOfFolder(rel)?.name} moveTo={moveTo} />}
      </div>
      {menu && <ContextMenu {...menu} onClose={() => setMenu(null)} />}
    </>
  )
}

function LibraryPanel({ item, save, remove, projects, folders, typeName, moveTo }: any) {
  const { toast, go } = useApp()
  const [preview, setPreview] = useState<any>(null)
  const [abs, setAbs] = useState('')
  const [pid, setPid] = useState('')
  useEffect(() => {
    let alive = true
    setPreview({ kind: 'loading' })
    api.call('library:abs', item.id).then((p) => {
      if (!alive) return
      setAbs(p)
      api
        .call('previewAbs', p)
        .then((r) => alive && setPreview(r))
        .catch((e) => alive && setPreview({ kind: 'error', error: errMsg(e) }))
    })
    return () => {
      alive = false
    }
  }, [item.id, item.file, item.ref])

  const field = (label: string, key: string, placeholder = '') => (
    <div className="field">
      <label>{label}</label>
      <input className="input" defaultValue={item[key] || ''} placeholder={placeholder} onBlur={(e) => e.target.value !== (item[key] || '') && save({ [key]: e.target.value.trim() })} />
    </div>
  )

  const useTpl = async () => {
    if (!pid) return toast('先选一个项目')
    try {
      const rel = await api.call('library:useTemplate', item.id, pid)
      if (rel) go({ page: 'project', projectId: pid, select: rel })
    } catch (e) {
      toast(errMsg(e))
    }
  }

  const label = (rel: string) => {
    const segs = rel.split('/')
    return [typeName(rel) || segs[0], ...segs.slice(1)].join(' / ')
  }
  const here = folderOf(item)

  return (
    <div className="panel">
      <div className="panel-head">
        <div className="row">
          <FileBadge name={fileOf(item)} />
          <div className="panel-title">{item.code ? item.code + ' ' : ''}{item.name}</div>
        </div>
        <div className="faint" style={{ fontSize: 12, marginTop: 4, wordBreak: 'break-all' }}>
          {item.ref ? (
            <>
              🔗 引用（不复制），原文件：{item.ref}
            </>
          ) : (
            item.file
          )}{' '}
          · {fmtSize(item.size)}
        </div>
      </div>
      <div className="panel-body">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button className="btn small primary" onClick={() => api.call('shell:openPath', abs)}>打开</button>
          <button className="btn small" onClick={() => api.call('shell:reveal', abs)}>{item.ref ? '打开原文件所在文件夹' : '在资源管理器中显示'}</button>
          <button
            className="btn small"
            onClick={() => {
              clip.ref = abs
              clip.dir = false
              toast('已复制。到项目导图的文件夹上右键「粘贴引用」')
            }}
          >
            复制为引用
          </button>
          <button className="btn small danger" onClick={remove}>{item.ref ? '取消引用' : '删除'}</button>
        </div>
        <div className="grid2">
          {field('名称', 'name')}
          {field('编号', 'code', '如 GB 50201-2014')}
          <div className="field" style={{ gridColumn: '1 / -1' }}>
            <label>所在文件夹{item.ref ? '（只改资料库里挂的位置，原文件不动）' : '（文件会跟着挪）'}</label>
            <select className="input" value={here} onChange={(e) => e.target.value !== here && moveTo([item.id], e.target.value)}>
              {!folders.includes(here) && <option value={here}>{here || '（资料库根目录）'}</option>}
              {[...folders]
                .sort((a: string, b: string) => label(a).localeCompare(label(b), 'zh'))
                .map((f: string) => (
                  <option key={f} value={f}>{label(f)}</option>
                ))}
            </select>
          </div>
          <div className="field">
            <label>日期</label>
            <input type="date" className="input" defaultValue={item.date || ''} onBlur={(e) => e.target.value !== (item.date || '') && save({ date: e.target.value })} />
          </div>
          <div className="field">
            <label>状态</label>
            <select className="input" value={item.status || '现行'} onChange={(e) => save({ status: e.target.value })}>
              {STATUSES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </div>
          {field('被哪个版本替代', 'supersededBy', '如 GB 50180-2018')}
        </div>
        <div className="field">
          <label>标签（逗号分隔）</label>
          <input
            className="input"
            defaultValue={(item.tags || []).join('，')}
            onBlur={(e) => save({ tags: e.target.value.split(/[，,、\s]+/).filter(Boolean) })}
          />
        </div>
        <div className="field">
          <label>备注</label>
          <textarea className="input" rows={2} defaultValue={item.note || ''} onBlur={(e) => e.target.value !== (item.note || '') && save({ note: e.target.value })} />
        </div>
        <div className="field">
          <label>用这份资料（如报告模板）在项目里新建文件</label>
          <div className="row">
            <select className="input" value={pid} onChange={(e) => setPid(e.target.value)}>
              <option value="">选择项目…</option>
              {projects
                .filter((p: any) => p.rootPath)
                .map((p: any) => (
                  <option key={p.id} value={p.id}>{p.name}</option>
                ))}
            </select>
            <button className="btn small" disabled={!pid} onClick={useTpl}>新建…</button>
          </div>
        </div>
        <div>
          <div className="faint" style={{ marginBottom: 4 }}>预览</div>
          <Preview p={preview} ext={extOf(fileOf(item))} />
        </div>
      </div>
    </div>
  )
}
