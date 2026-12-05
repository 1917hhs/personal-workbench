import { useEffect, useMemo, useRef, useState } from 'react'
import { api, uid, useApp, zhSort } from '../lib'

// 单位 / 供应商：选项、头像、可复制文字、入库状态颜色、询价统计、选择单位

/** 默认选项；实际用的是 设置 → 单位与供应商选项 里改过的 */
export const SUP_DEFAULT: Record<string, string[]> = {
  unitTypes: ['供应商', '业主', '设计咨询', '施工单位', '政府部门', '专家单位', '其他'],
  category: ['分包类', '物资类', '服务类', '设备类'],
  role: ['专业分包商', '制造商', '劳务分包商', '经销商', '服务商', '设备租赁商'],
  status: ['名录收集', '资料收集中', '待审核', '已审核', '拟入库', '已入库', '暂做储备', '不合格'],
  stage: ['名录收集', '已接洽', '已询价／回价', '已考察', '已履约'],
  grade: ['A', 'B', 'C', 'D', '待评价'],
  specialties: ['土建', '机电', '混凝土', '桩基', '钢结构', '劳务', '道路', '总包/EPC', '地勘', '土方', '板房', '检验检测', '给排水暖通', '光伏项目', '测绘', '景观绿化', '设备'],
  countries: ['中国', '土耳其', '阿塞拜疆', '沙特', '其他'],
  docTypes: ['营业执照', '分供方资料审查表', '实地考察报告', '工商注册', '税务登记', '公司简介', '体系认证', '行业许可', '业绩证明', '财务资料', '其他'],
  verify: ['待核实', '已核实', '存疑'],
  currencies: ['CNY', 'USD', 'EUR', 'TRY', 'AZN', 'SAR']
}

export function useSup(): Record<string, string[]> {
  const { data } = useApp()
  return { ...SUP_DEFAULT, ...(data.settings.supplierOptions || {}), verify: SUP_DEFAULT.verify }
}

/** 名字首字头像，颜色按名字固定 */
export function Avatar({ name, size = 32, square = false }: { name: string; size?: number; square?: boolean }) {
  const s = String(name || '?').trim()
  const ch = (s.match(/[一-龥A-Za-z0-9]/) || ['?'])[0].toUpperCase()
  let h = 0
  for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360
  return (
    <span className="avatar" style={{ width: size, height: size, borderRadius: square ? 8 : '50%', fontSize: size * 0.42, background: `hsl(${h} 55% 92%)`, color: `hsl(${h} 45% 35%)` }}>
      {ch}
    </span>
  )
}

/** 点一下复制的文字（电话、邮箱） */
export function Copyable({ text, href }: { text?: string; href?: string }) {
  const { toast } = useApp()
  if (!text) return <span className="faint">—</span>
  return (
    <span className="copyable">
      <span className="click" title="点击复制" onClick={(e) => (e.stopPropagation(), api.call('clipboard:text', text), toast('已复制：' + text))}>
        {text}
      </span>
      {href && (
        <a className="faint" href={href} onClick={(e) => e.stopPropagation()} title="用默认程序打开">
          ↗
        </a>
      )}
    </span>
  )
}

export const statusCls = (s: string) => (s === '已入库' ? ' good' : s === '不合格' ? ' red' : ['已审核', '拟入库'].includes(s) ? ' blue' : s === '暂做储备' ? ' amber' : '')

/** 某个单位在询价里的统计 */
export function companyStats(inquiries: any[], id: string) {
  let sends = 0
  let quotes = 0
  let last = ''
  const projects = new Set<string>()
  for (const q of inquiries) {
    const s = (q.sends || []).filter((x: any) => x.companyId === id)
    const r = (q.quotes || []).filter((x: any) => x.companyId === id)
    sends += s.length
    quotes += new Set(r.map((x: any) => x.sendId || x.companyId)).size
    for (const x of r) if (x.date > last) last = x.date
    if (s.length && q.projectId) projects.add(q.projectId)
  }
  return { sends, quotes, rate: sends ? Math.round((Math.min(quotes, sends) / sends) * 100) : null, last, projects: [...projects] }
}

/** 所有单位的询价统计，一次遍历算完（逐个单位调用 companyStats 是 单位数 × 询价数，几千家时很慢） */
export function allCompanyStats(inquiries: any[]) {
  const acc = new Map<string, { sends: number; quoteKeys: Set<string>; last: string; projects: Set<string> }>()
  const get = (id: string) => {
    let a = acc.get(id)
    if (!a) acc.set(id, (a = { sends: 0, quoteKeys: new Set(), last: '', projects: new Set() }))
    return a
  }
  for (const q of inquiries) {
    for (const s of q.sends || []) {
      if (!s.companyId) continue
      const a = get(s.companyId)
      a.sends++
      if (q.projectId) a.projects.add(q.projectId)
    }
    for (const r of q.quotes || []) {
      if (!r.companyId) continue
      const a = get(r.companyId)
      // 和 companyStats 一样：同一条询价里按发包（没有发包就按单位）算一次回价
      a.quoteKeys.add(q.id + '|' + (r.sendId || r.companyId))
      if (r.date > a.last) a.last = r.date
    }
  }
  const out = new Map<string, ReturnType<typeof companyStats>>()
  for (const [id, a] of acc) {
    const quotes = a.quoteKeys.size
    out.set(id, { sends: a.sends, quotes, rate: a.sends ? Math.round((Math.min(quotes, a.sends) / a.sends) * 100) : null, last: a.last, projects: [...a.projects] })
  }
  return out
}

/** 搜索用：去掉大小写、空格标点和土耳其字母的附加符号（İ Ş Ç Ğ Ö Ü 按拉丁字母算） */
const fold = (s: any) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ı/g, 'i')
    .toLowerCase()
    .replace(/[\s.,，。·_\-()（）]+/g, '')

/** 选择单位：输入几个字就能搜（名称、简称、类型、城市、国家、专业），没有就直接新建 */
export function CompanyPicker({ value, onChange, filterType }: { value?: string | null; onChange: (id: string | null) => void; filterType?: string }) {
  const { data, saveItem } = useApp()
  const cur = data.companies.find((c) => c.id === value)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [idx, setIdx] = useState(0)
  const [pos, setPos] = useState<{ left: number; top: number; width: number; up: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const all = useMemo(() => data.companies.filter((c) => !filterType || c.unitType === filterType).sort((a, b) => zhSort(a.name, b.name)), [data.companies, filterType])
  const fq = fold(q)
  const list = useMemo(() => {
    if (!fq) return all.slice(0, 200)
    const score = (c: any) => {
      const n = fold(c.name)
      if (n.startsWith(fq)) return 0
      if (n.includes(fq)) return 1
      if (fold(c.shortName).includes(fq)) return 1
      return fold([c.unitType, c.city, ...(c.serviceCountries || []), c.country, ...(c.specialties || []), c.category].join(' ')).includes(fq) ? 2 : 9
    }
    return all
      .map((c) => [c, score(c)] as const)
      .filter(([, s]) => s < 9)
      .sort((a, b) => a[1] - b[1])
      .map(([c]) => c)
      .slice(0, 200)
  }, [all, fq])
  const exact = all.some((c) => fold(c.name) === fq)
  const canCreate = !!q.trim() && !exact
  const total = list.length + (canCreate ? 1 : 0)

  const place = () => {
    const r = inputRef.current?.getBoundingClientRect()
    if (!r) return
    const up = window.innerHeight - r.bottom < 280 && r.top > 300
    setPos({ left: r.left, width: r.width, top: up ? r.top - 4 : r.bottom + 4, up })
  }
  const show = () => {
    place()
    setOpen(true)
    setIdx(0)
  }
  const close = () => {
    setOpen(false)
    setQ('')
  }
  const pick = (id: string | null) => {
    onChange(id)
    close()
    inputRef.current?.blur()
  }
  const create = async () => {
    const name = q.trim()
    if (!name) return
    const c = await saveItem('companies', { id: uid(), name, unitType: filterType || '其他' })
    pick(c.id)
  }
  useEffect(() => {
    listRef.current?.querySelector('.cp-item.on')?.scrollIntoView({ block: 'nearest' })
  }, [idx])

  return (
    <div className="cp" onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && close()}>
      <input
        ref={inputRef}
        className="input cp-input"
        value={open ? q : cur?.name || ''}
        placeholder={open ? (cur ? `搜索单位（当前：${cur.name}）` : '输入名称、城市、专业搜索…') : '未选择，点击搜索单位'}
        onFocus={show}
        onChange={(e) => (setQ(e.target.value), setIdx(0), open || show())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') (e.preventDefault(), setIdx((i) => Math.min(total - 1, i + 1)))
          else if (e.key === 'ArrowUp') (e.preventDefault(), setIdx((i) => Math.max(0, i - 1)))
          else if (e.key === 'Enter') {
            e.preventDefault()
            if (idx < list.length) pick(list[idx].id)
            else if (canCreate) create()
          } else if (e.key === 'Escape') (e.stopPropagation(), close(), inputRef.current?.blur())
        }}
        title={cur?.name || ''}
      />
      {cur && !open && (
        <button className="cp-clear" title="清除" tabIndex={-1} onMouseDown={(e) => (e.preventDefault(), onChange(null))}>
          ×
        </button>
      )}
      {open && pos && (
        <div
          ref={listRef}
          className="cp-list"
          tabIndex={-1}
          style={{ left: pos.left, width: Math.max(pos.width, 320), ...(pos.up ? { bottom: window.innerHeight - pos.top } : { top: pos.top }) }}
          onMouseDown={(e) => e.preventDefault()}
        >
          <div className="cp-head">{fq ? `找到 ${list.length} 个` : `共 ${all.length} 个单位，输入几个字筛选`}{list.length >= 200 ? '（只显示前 200 个）' : ''}</div>
          {list.map((c, i) => (
            <div key={c.id} className={'cp-item' + (i === idx ? ' on' : '') + (c.id === value ? ' cur' : '')} onMouseEnter={() => setIdx(i)} onClick={() => pick(c.id)}>
              <span className="cp-name">{c.name}</span>
              <span className="cp-sub">{[c.unitType !== '其他' && c.unitType, c.city, (c.specialties || []).slice(0, 2).join('、')].filter(Boolean).join(' · ')}</span>
            </div>
          ))}
          {canCreate && (
            <div className={'cp-item cp-new' + (idx === list.length ? ' on' : '')} onMouseEnter={() => setIdx(list.length)} onClick={create}>
              ＋ 新建单位「{q.trim()}」
            </div>
          )}
          {!list.length && !canCreate && <div className="cp-head">没有单位，输入名称可以新建</div>}
        </div>
      )}
    </div>
  )
}
