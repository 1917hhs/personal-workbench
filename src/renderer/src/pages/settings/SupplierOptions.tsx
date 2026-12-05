import { useState } from 'react'
import { api, useApp } from '../../lib'
import { ask } from '../../ui'
import { SUP_DEFAULT, useSup } from '../../components/company'

// 单位与供应商的下拉选项（改名 / 删除会同步已有记录）

/** 单位与供应商库的下拉选项：类别、专业、服务国家、入库状态、等级…… */
const SUP_LISTS: [string, string, string][] = [
  ['unitTypes', '单位类型', '通讯录「单位与供应商」顶部的分类。「供应商」带有类别、入库状态等专用字段，不能删除或改名。'],
  ['category', '供应商类别', '如 分包类、物资类、服务类、设备类'],
  ['specialties', '专业分类', '供应商的专业标签（可多选），也用作询价专业的候选'],
  ['countries', '服务国家', '服务国家（可多选）和注册国家共用'],
  ['status', '入库状态', '按流程先后排列'],
  ['grade', '综合等级', ''],
  ['role', '经营角色', ''],
  ['stage', '开发阶段', ''],
  ['docTypes', '入库资料类型', ''],
  ['currencies', '币种', '询价、回价和项目经验用。删除币种不会改动已有记录']
]

export function SupplierOptions() {
  const { data, saveSettings, setData, toast } = useApp()
  const sup = useSup()
  const [key, setKey] = useState('category')
  const usedBy = (k: string, v: string) =>
    data.companies.filter((c) => {
      if (k === 'unitTypes') return c.unitType === v
      if (k === 'specialties') return (c.specialties || []).includes(v)
      if (k === 'countries') return (c.serviceCountries || []).includes(v) || c.regCountry === v
      if (k === 'docTypes') return (c.docs || []).some((d: any) => d.type === v)
      if (k === 'currencies') return (c.experience || []).some((d: any) => d.currency === v)
      return c[k] === v
    })
  const inqUsing = (k: string, v: string) =>
    k === 'currencies' ? data.inquiries.filter((q) => q.currency === v || (q.quotes || []).some((r: any) => r.currency === v)).length : k === 'specialties' ? data.inquiries.filter((q) => q.discipline === v).length : 0
  const saveList = (k: string, list: string[]) => saveSettings({ ...data.settings, supplierOptions: { ...sup, [k]: list } })
  const [title, desc] = SUP_LISTS.find((x) => x[0] === key)!.slice(1)

  const remove = async (v: string) => {
    if (key === 'unitTypes' && v === '供应商') return toast('「供应商」不能删除')
    const cos = usedBy(key, v)
    const inq = inqUsing(key, v)
    if (cos.length || inq) {
      const names = cos.slice(0, 5).map((c) => c.name).join('、') + (cos.length > 5 ? ` 等` : '')
      const tail = key === 'currencies' ? '已有记录里的币种保持不变。' : `删除后，这 ${cos.length} 家单位上的「${v}」会一并清除。`
      if (!confirm(`「${v}」已关联 ${cos.length} 家单位${inq ? `、${inq} 条询价` : ''}${names ? `：\n${names}` : ''}\n\n${tail}确定删除？`)) return false
      if (key !== 'currencies' && cos.length) setData((await api.call('supplierOption:apply', key, v, null)).data)
    }
    return true
  }
  const rename = async (old: string, nw: string) => {
    if (key === 'unitTypes' && old === '供应商') {
      toast('「供应商」不能改名')
      return false
    }
    const n = usedBy(key, old).length + inqUsing(key, old)
    if (n) {
      const r = await api.call('supplierOption:apply', key, old, nw)
      setData(r.data)
      toast(`已改名，同步更新了 ${r.changed} 家单位${inqUsing(key, old) ? '和相关询价' : ''}`)
    }
    return true
  }

  return (
    <>
      <h2>单位与供应商选项</h2>
      <div className="desc">通讯录「单位与供应商」里各个下拉选项的条目。双击改名会同步改已有单位；删除已被使用的条目时会提示关联了几家单位。</div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
        {SUP_LISTS.map(([k, name]) => (
          <button key={k} className={'btn small' + (k === key ? ' primary' : '')} onClick={() => setKey(k)}>{name}</button>
        ))}
      </div>
      <ListEditor
        key={key}
        title={title}
        desc={desc}
        items={sup[key] || []}
        onChange={(list) => saveList(key, list)}
        countOf={(v) => usedBy(key, v).length}
        onRemove={remove}
        onRename={rename}
      />
      <button
        className="btn small"
        style={{ marginTop: 8 }}
        onClick={() => confirm(`把「${title}」恢复成默认条目？已有单位上的值不变。`) && saveList(key, SUP_DEFAULT[key])}
      >
        恢复默认
      </button>
    </>
  )
}

export function ListEditor({
  title,
  desc,
  items,
  onChange,
  countOf,
  onRemove,
  onRename
}: {
  title: string
  desc: string
  items: string[]
  onChange: (v: string[]) => void
  countOf?: (v: string) => number
  onRemove?: (v: string) => Promise<boolean | void> | boolean | void
  onRename?: (old: string, nw: string) => Promise<boolean> | boolean
}) {
  const [v, setV] = useState('')
  const add = () => {
    if (v.trim() && !items.includes(v.trim())) onChange([...items, v.trim()])
    setV('')
  }
  return (
    <>
      {title && <h2>{title}</h2>}
      {desc && <div className="desc">{desc}</div>}
      <div className="set-list">
        {items.map((it, i) => (
          <div key={it + i} className="set-item">
            <span
              style={{ flex: 1, cursor: 'text' }}
              title="双击修改"
              onDoubleClick={async () => {
                const v = (await ask('修改', it))?.trim()
                if (!v || v === it) return
                if (items.includes(v)) return alert(`已经有「${v}」了`)
                if (onRename && (await onRename(it, v)) === false) return
                onChange(items.map((x, j) => (j === i ? v : x)))
              }}
            >
              {it}
              {countOf && countOf(it) > 0 && <span className="faint" style={{ fontSize: 12, marginLeft: 8 }}>{countOf(it)} 家单位</span>}
            </span>
            <button
              className="icon-btn"
              onClick={() => {
                const a = [...items]
                if (i > 0) [a[i - 1], a[i]] = [a[i], a[i - 1]]
                onChange(a)
              }}
            >
              ↑
            </button>
            <button
              className="icon-btn"
              onClick={async () => {
                if (onRemove && (await onRemove(it)) === false) return
                onChange(items.filter((_, j) => j !== i))
              }}
            >
              🗑
            </button>
          </div>
        ))}
        <div className="set-item">
          <input className="input" placeholder="输入后回车添加" value={v} onChange={(e) => setV(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && add()} />
          <button className="btn small" onClick={add}>添加</button>
        </div>
      </div>
    </>
  )
}
