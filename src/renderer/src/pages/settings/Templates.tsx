import { useState } from 'react'
import { api, uid, useApp } from '../../lib'
import { ask } from '../../ui'
import { ListEditor } from './SupplierOptions'

// 项目文件夹模板

/** 多套项目目录模板 */
export function TemplatesEditor() {
  const { data, saveSettings, toast } = useApp()
  const s = data.settings
  const list: any[] = s.templates || []
  const [sel, setSel] = useState<string>(s.defaultTemplateId || list[0]?.id)
  const cur = list.find((t) => t.id === sel) || list[0]
  const used = (id: string) => data.projects.filter((p) => p.templateId === id).length

  const saveList = (templates: any[], extra: any = {}) => saveSettings({ ...s, templates, ...extra })
  const update = (patch: any) => saveList(list.map((t) => (t.id === cur.id ? { ...t, ...patch } : t)))

  const add = async (base?: { name: string; folders: string[] }) => {
    const name = await ask('模板名称', base?.name || '', '如：市政道路、景观设计、可研报告')
    if (!name) return
    const t = { id: uid(), name, folders: base?.folders || [] }
    await saveList([...list, t])
    setSel(t.id)
  }

  const fromFolder = async () => {
    const r = await api.call('templates:fromFolder')
    if (!r) return
    if (!r.folders.length) return toast('这个文件夹里没有子文件夹')
    await add({ name: r.name, folders: r.folders })
  }

  const remove = () => {
    if (list.length <= 1) return toast('至少保留一套模板')
    if (!confirm(`删除模板「${cur.name}」？已经建好的项目文件夹不受影响。`)) return
    const rest = list.filter((t) => t.id !== cur.id)
    saveList(rest, s.defaultTemplateId === cur.id ? { defaultTemplateId: rest[0].id } : {})
    setSel(rest[0].id)
  }

  // 预览：把「a/b」画成两层
  const preview = (folders: string[]) => {
    const rows: { depth: number; name: string }[] = []
    const seen = new Set<string>()
    for (const f of folders) {
      const parts = f.split(/[\\/]+/).filter(Boolean)
      parts.forEach((p, i) => {
        const key = parts.slice(0, i + 1).join('/')
        if (!seen.has(key)) {
          seen.add(key)
          rows.push({ depth: i, name: p })
        }
      })
    }
    return rows
  }

  return (
    <div className="tpl-wrap">
      <div className="tpl-list">
        {list.map((t) => (
          <div key={t.id} className={'tpl-item' + (t.id === cur?.id ? ' on' : '')} onClick={() => setSel(t.id)}>
            <div style={{ fontWeight: 600 }}>
              {t.name}
              {t.id === s.defaultTemplateId && <span className="tag" style={{ marginLeft: 6 }}>默认</span>}
            </div>
            <div className="faint" style={{ fontSize: 11 }}>
              {t.folders.length} 个文件夹{used(t.id) ? ` · ${used(t.id)} 个项目在用` : ''}
            </div>
          </div>
        ))}
        <button className="btn small" style={{ marginTop: 8 }} onClick={() => add()}>+ 新建模板</button>
        <button className="btn small" onClick={fromFolder} title="选一个整理好的项目文件夹，按它的子文件夹（最多两层）生成模板">从文件夹生成…</button>
      </div>
      {cur && (
        <div className="tpl-body">
          <div className="row" style={{ marginBottom: 10 }}>
            <input key={cur.id} className="input" style={{ fontWeight: 600 }} defaultValue={cur.name} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== cur.name && update({ name: e.target.value.trim() })} />
            {cur.id !== s.defaultTemplateId ? (
              <button className="btn small" onClick={() => saveSettings({ ...s, defaultTemplateId: cur.id })}>设为默认</button>
            ) : (
              <span className="tag">默认模板</span>
            )}
            <button className="btn small" onClick={() => add({ name: cur.name + ' 副本', folders: [...cur.folders] })}>复制</button>
            <button className="btn small danger" onClick={remove}>删除</button>
          </div>
          <div className="tpl-cols">
            <div style={{ flex: 1, minWidth: 0 }}>
              <ListEditor key={cur.id} title="" desc="" items={cur.folders} onChange={(folders) => update({ folders })} />
              <div className="faint" style={{ fontSize: 12, marginTop: 6 }}>用「/」写子文件夹，如「05 施工图/结构」。</div>
            </div>
            <div className="tpl-preview">
              <div className="faint" style={{ fontSize: 12, marginBottom: 4 }}>预览</div>
              {preview(cur.folders).map((r, i) => (
                <div key={i} style={{ paddingLeft: r.depth * 16 }}>
                  📁 {r.name}
                </div>
              ))}
              {!cur.folders.length && <div className="faint">还没有文件夹</div>}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
