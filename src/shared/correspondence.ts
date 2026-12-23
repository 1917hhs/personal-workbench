// 效率助手：把一段复制来的邮件 / 聊天原文，识别成「往来记录」或「回价」的预填值。
// 只做建议、不保存；界面把它填进表单，由用户核对后再点保存。纯函数，界面和主进程共用。

export interface ContactHint {
  name?: string
  email?: string
  phone?: string
}

export interface ParsedMessage {
  date?: string
  time?: string
  dir?: '对方' | '我方'
  channel?: string
  who?: string
  addr?: string
  content?: string
  fields: string[]
  notes: string[]
}

const p2 = (n: number) => String(n).padStart(2, '0')
const padDate = (y: number, m: number, d: number) => (y >= 2000 && y <= 2100 && m >= 1 && m <= 12 && d >= 1 && d <= 31 ? `${y}-${p2(m)}-${p2(d)}` : '')

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4, may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8, sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11, dec: 12, december: 12
}

/** 从一段文本里找日期：YYYY-MM-DD / DD.MM.YYYY / 2026年12月21日 / 21 Dec 2026 / Dec 21, 2026 */
export function findDate(s: string): string {
  let m = s.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/)
  if (m) return padDate(Number(m[1]), Number(m[2]), Number(m[3]))
  m = s.match(/(20\d{2})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/)
  if (m) return padDate(Number(m[1]), Number(m[2]), Number(m[3]))
  m = s.match(/\b(\d{1,2})[./](\d{1,2})[./](20\d{2})\b/)
  if (m) {
    let d = Number(m[1])
    let mo = Number(m[2])
    if (mo > 12 && d <= 12) [d, mo] = [mo, d] // 少数美式 MM/DD
    return padDate(Number(m[3]), mo, d)
  }
  m = s.match(/\b(\d{1,2})\s*([A-Za-z]{3,9}),?\s+(20\d{2})\b/)
  if (m && MONTHS[m[2].toLowerCase()]) return padDate(Number(m[3]), MONTHS[m[2].toLowerCase()], Number(m[1]))
  m = s.match(/\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(20\d{2})\b/)
  if (m && MONTHS[m[1].toLowerCase()]) return padDate(Number(m[3]), MONTHS[m[1].toLowerCase()], Number(m[2]))
  return ''
}

/** 从文本里找第一个合理的时间（24 小时或 2:59 PM） */
export function findTime(s: string): string {
  let m = s.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/)
  if (m) return `${p2(Number(m[1]))}:${m[2]}`
  m = s.match(/\b(1[0-2]|0?[1-9]):([0-5]\d)\s*(AM|PM)\b/i)
  if (m) {
    let h = Number(m[1]) % 12
    if (/pm/i.test(m[3])) h += 12
    return `${p2(h)}:${m[2]}`
  }
  return ''
}

function splitAddr(line: string): { email: string; name: string } {
  let name = ''
  let email = ''
  const em = line.match(/[\w.!#$%&'*+/=?^`{|}~-]+@[\w.-]+\.[A-Za-z]{2,}/)
  if (em) email = em[0]
  const nm = line.match(/^\s*"?([^"<]+?)"?\s*(?:<|$)/)
  if (nm) name = nm[1].replace(/^mailto:/i, '').trim()
  if (!name || name.includes('@')) name = ''
  return { email, name }
}

function headerValue(raw: string, names: string[]): string {
  const lines = raw.split(/\r?\n/)
  for (let i = 0; i < Math.min(lines.length, 40); i++) {
    const m = lines[i].match(/^\s*([^:：]{1,20})\s*[:：]\s*(.*)$/)
    if (m && names.some((n) => m[1].trim().toLowerCase() === n.toLowerCase())) return m[2].trim()
  }
  return ''
}

/**
 * 解析复制来的往来原文。
 * contacts：当前询价那家供应商的联系人（用于判断往来方向和找出姓名）。
 * 邮件头（From/发件人、To/收件人、Sent/发送时间、Subject/主题）最可靠；聊天软件复制的纯文字只当作正文。
 */
export function parseMessageText(raw: string, contacts: ContactHint[] = []): ParsedMessage {
  const text = String(raw || '').replace(/\r\n?/g, '\n').trim()
  const out: ParsedMessage = { fields: [], notes: [] }
  if (!text) return out
  const lines = text.split('\n')
  const fromLine = headerValue(text, ['From', '发件人'])
  const toLine = headerValue(text, ['To', '收件人', '收件邮箱'])
  const sentLine = headerValue(text, ['Sent', '发送时间', 'Date', '日期'])
  const subject = headerValue(text, ['Subject', '主题'])
  const hasMailHeader = !!(fromLine || toLine || sentLine || subject)

  const contactFor = (email: string) => contacts.find((c) => (c.email || '').split(/[;；,，\s]+/).some((e) => e.trim().toLowerCase() === email.toLowerCase()))
  const from = splitAddr(fromLine)
  const to = splitAddr(toLine)
  const fromKnown = from.email ? contactFor(from.email) : undefined
  const toKnown = to.email ? contactFor(to.email) : undefined

  // 方向：发件人是这家单位的联系人就记「对方」，收件人是这家单位的联系人就记「我方」；
  // 都不认识的邮件头先按「对方」填，由用户核对。
  if (from.email) {
    if (fromKnown) out.dir = '对方'
    else if (toKnown) out.dir = '我方'
    else if (hasMailHeader) out.dir = '对方'
  }
  const target = out.dir === '我方' ? to : from
  if (target.email) out.addr = target.email
  let who = (out.dir === '我方' ? toKnown?.name : fromKnown?.name) || target.name || fromKnown?.name || toKnown?.name || ''
  if (who) out.who = who
  if (out.dir) out.fields.push('方向')
  if (out.addr) out.fields.push('联系人 / 地址')
  if (out.who) out.fields.push('联系人')

  // 日期时间：优先 Sent/发送时间，其次全文
  const date = findDate(sentLine) || findDate(text)
  if (date) out.date = date
  const time = findTime(sentLine) || findTime(lines[0] || '') || findTime(text)
  if (time) out.time = time
  if (date) out.fields.push('日期')
  if (time) out.fields.push('时间')

  // 渠道
  if (hasMailHeader) out.channel = '邮件'
  else if (/whatsapp/i.test(text)) out.channel = 'WhatsApp'
  else if (/微信|wechat/i.test(text)) out.channel = '微信'
  else if (/lark|飞书/i.test(text)) out.channel = '其他'
  if (out.channel) out.fields.push('渠道')

  // 正文：有邮件头就跳过头部（到第一个空行），去掉引用行和常见免责声明；只要一小段，方便人再改
  let start = 0
  if (hasMailHeader) {
    const blank = lines.findIndex((l, i) => i < 30 && !l.trim())
    start = blank >= 0 ? blank + 1 : lines.findIndex((l) => /^(hi|hello|dear|merhaba|你好|您好)\b/i.test(l.trim()))
    if (start < 0) start = 0
  }
  const bodyLines = lines
    .slice(start)
    .map((l) => l.trim())
    .filter((l) => l && !/^>/.test(l) && !/^(from:|to:|sent:|subject:|发件人|收件人|发送时间|主题)\s*[:：]/i.test(l) && !/^(this e-?mail|this message|bu e-?posta).*confidential/i.test(l))
  let content = bodyLines.join(' ').replace(/[ \t]+/g, ' ').trim()
  if (content.length > 260) content = content.slice(0, 260).replace(/\s+\S*$/, '') + '…'
  if (!content && subject) content = subject.replace(/^(re|fw|fwd|回复|转发)\s*[:：]\s*/i, '').trim()
  if (content) out.content = content
  if (content) out.fields.push('内容')
  if (subject) out.notes.push('邮件主题：' + subject.slice(0, 160))
  if (hasMailHeader && !out.content) out.notes.push('没找到正文，可只填主题或手动概括。')
  if (hasMailHeader) out.notes.push('邮件头来自原文，日期时间以原文为准；识别结果是草稿，请核对再保存。')
  return out
}

// ---------- 回价文字识别（给 QuoteDialog 预填） ----------

export interface QuoteTextAmount {
  value: number
  /** gross=含税总额；net=不含税净价；unknown=没写明 */
  kind: 'gross' | 'net' | 'unknown'
  label: string
}
export interface ParsedQuoteText {
  amount?: number
  currency?: string
  tax?: string
  taxRate?: number
  amountWithTax?: number
  leadDays?: number
  validTo?: string
  quoteNo?: string
  quoteAmounts: QuoteTextAmount[]
  notes: string[]
}

/** 把 "52.500,50" / "52,500.50" / "52500" 这类金额转成数字（按最后一个分隔符判断小数） */
export function parseNumberToken(tok: string): number | null {
  let s = tok.replace(/[^\d.,-]/g, '').trim()
  if (!s) return null
  const neg = s.startsWith('-')
  s = s.replace(/-/g, '')
  const lastDot = s.lastIndexOf('.')
  const lastComma = s.lastIndexOf(',')
  if (lastDot >= 0 && lastComma >= 0) {
    if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.')
    else s = s.replace(/,/g, '')
  } else if (lastComma >= 0) {
    const after = s.length - lastComma - 1
    if (after === 3 && s.length > 4) s = s.replace(/,/g, '')
    else s = s.replace(',', '.')
  } else if (lastDot >= 0) {
    const after = s.length - lastDot - 1
    if (after === 3 && s.lastIndexOf('.') === lastDot && s.length > 4) s = s.replace(/\./g, '')
  }
  const n = Number(s)
  if (!isFinite(n)) return null
  const sign = neg ? -1 : 1
  const r = sign * Math.round(n * 100) / 100
  return r === 0 ? null : r
}

const CURRENCIES = ['USD', 'EUR', 'TRY', 'CNY', 'AZN', 'SAR'] as const

/** 从回价 / 报价函的一段文字里提出字段建议。结果只预填，不直接保存。 */
export function parseQuoteText(raw: string, defaultCurrency = ''): ParsedQuoteText {
  const text = String(raw || '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').trim()
  const out: ParsedQuoteText = { quoteAmounts: [], notes: [] }
  if (!text) return out
  const upper = text.toUpperCase()

  // 币种：币种代码出现次数最多者；符号其次；最后用询价的默认币种
  let bestCur = ''
  let bestCount = 0
  for (const c of CURRENCIES) {
    const n = (upper.match(new RegExp('\\b' + c + '\\b', 'g')) || []).length
    if (n > bestCount) [bestCur, bestCount] = [c, n]
  }
  const sym: [RegExp, string][] = [[/₺/, 'TRY'], [/€/, 'EUR'], [/(?<!\w)\$|USD(?![A-Z])/, 'USD'], [/￥|¥/, 'CNY']]
  if (!bestCur) for (const [rx, c] of sym) if (rx.test(text)) { bestCur = c; break }
  if (bestCur) out.currency = bestCur
  else if (defaultCurrency) out.currency = defaultCurrency

  // 金额：逐行找带「合计 / Total / Toplam」的行；按关键词分净价和含税价
  const lines = text.split('\n')
  const numRx = /(?<![\dA-Za-z])[-]?\d[\d.,]*\d|\d(?!\d)/g
  const amountCandidates: QuoteTextAmount[] = []
  for (const line of lines) {
    const lo = line.toLowerCase()
    let kind: QuoteTextAmount['kind'] | null = null
    let label = ''
    if (/genel\s*toplam|grand\s*total|含税总价|含税总金额|含税合计|总计[（(]?含税/.test(lo)) [kind, label] = ['gross', '含税总额']
    else if (/ara\s*toplam|sub\s*total|net\s*toplam|net\s*total|net\s*amount|不含税|未税|ekskl|excl/.test(lo)) [kind, label] = ['net', '不含税净价']
    else if (/toplam|total|合计|总价|总金额|报价总额|报价金额|总报价|toplamı|tutar/.test(lo)) [kind, label] = ['unknown', '合计 / 总价']
    if (!kind) continue
    const vals = [...line.matchAll(numRx)].map((m) => ({ tok: m[0], idx: m.index || 0 })).filter((x) => !/^20\d{2}$/.test(x.tok) && parseNumberToken(x.tok)! > 0)
    if (!vals.length) continue
    // 同一行最靠后的数通常是金额（避开前面的序号 / 税率）
    const pick = vals[vals.length - 1]
    const v = parseNumberToken(pick.tok)
    if (v != null) amountCandidates.push({ value: v, kind, label })
  }
  // 去重（同样数额只留一个）
  const seen = new Set<string>()
  out.quoteAmounts = amountCandidates.filter((a) => {
    const k = a.kind + ':' + a.value
    if (seen.has(k)) return false
    seen.add(k)
    return true
  })
  const gross = out.quoteAmounts.find((a) => a.kind === 'gross')
  const net = out.quoteAmounts.find((a) => a.kind === 'net')
  if (net) out.amount = net.value
  if (gross) out.amountWithTax = gross.value

  // 税率：KDV %20 / VAT 20% / 税率 20% / 含税 20%
  let m = text.match(/(?:KDV|VAT|增值税|税率)\s*[%％:：]?\s*(\d{1,2}(?:[.,]\d+)?)\s*[%％]?/i)
  if (m) {
    out.taxRate = Number(m[1].replace(',', '.'))
    if (out.amountWithTax && !out.amount) out.amount = Math.round((out.amountWithTax / (1 + out.taxRate / 100)) * 100) / 100
    if (out.amount && out.amountWithTax) out.tax = '不含税'
    out.notes.push(`识别到税率 ${out.taxRate}%`)
  }
  if (/不含税|未税|KDV\s*(?:HARİÇ|HARIC)|VAT\s*EXCL|EXCL\.?\s*VAT|excluding\s+vat|\+\s*kdv/i.test(text)) out.tax = '不含税'
  else if (/含税|KDV\s*(?:DAHİL|DAHIL)|VAT\s*INCL|INCL\.?\s*VAT|including\s+vat/i.test(text)) { if (!out.tax) out.tax = '含税' }

  if (!net && gross) {
    if (out.taxRate != null && out.amount != null) out.notes.push(`识别到含税总额 ${gross.value}、税率 ${out.taxRate}%，暂按「含税总额 ÷ (1+税率)」反推不含税净价 ${out.amount}，请核对。`)
    else out.notes.push('识别到含税总额（' + gross.value + '），没找到明确的不含税净价；净价请核对后再填。')
  } else if (!net && !gross && out.quoteAmounts.length) {
    if (out.quoteAmounts.length === 1) {
      out.amount = out.quoteAmounts[0].value
      if (!out.tax) out.tax = '未说明'
      out.notes.push(`只识别到未注明含税与否的合计 ${out.amount}，已先填进「报价金额」；含税口径请核对。`)
    } else out.notes.push('识别到多个未注明含税与否的合计：' + out.quoteAmounts.map((a) => a.value).join('、') + '；请手工选一个填进金额。')
  }

  // 交期：6 weeks / 6 周 / 30 days / 30 天 / teslim süresi ... gün
  m = text.match(/(?:teslim(?:\s+süresi)?|delivery(?:\s+time)?|lead\s*time|交货期|交期|工期)[^\n\d]{0,18}(\d+(?:[.,]\d+)?)\s*(gün|days?|天|hafta|weeks?|周|星期)/i)
  if (m) {
    const n = Number(m[1].replace(',', '.'))
    out.leadDays = Math.round(/week|hafta|周|星期/i.test(m[2]) ? n * 7 : n)
  }
  // 有效期：2027-03-04 / 31.12.2026 / 31.12.2026 tarihine kadar
  const beforeValid = text.split('\n').filter((l) => /(valid(ity|e)?|geçerlilik|gecerlilik|有效期)/i.test(l)).join('\n')
  if (beforeValid) {
    let d = beforeValid.match(/\b(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/)
    if (d) out.validTo = `${d[1]}-${p2(Number(d[2]))}-${p2(Number(d[3]))}`
    else {
      d = beforeValid.match(/\b(\d{1,2})[./](\d{1,2})[./](20\d{2})\b/)
      if (d) out.validTo = `${d[3]}-${p2(Number(d[2]))}-${p2(Number(d[1]))}`
      else {
        const dd = findDate(beforeValid)
        if (dd) out.validTo = dd
      }
    }
  }
  // 报价编号：Quote No / Teklif No / Ref No
  m = text.match(/(?:quote\s*(?:no|number|ref(?:erence)?)|teklif\s*(?:no|numarası)|报价(?:编号|单号)|Ref(?:erence)?\s*(?:no)?)\s*[:：#]?\s*([A-Za-z0-9._/-]{3,40}(?:\s+(?:REV|Rev|rev|REVİZYON|Revizyon|R)\s*[.:-]?\s*[A-Za-z0-9]{1,6})?)/i)
  if (m) out.quoteNo = m[1].replace(/[.;,]+$/, '')

  const found: string[] = []
  if (out.amount != null) found.push('金额')
  if (out.currency) found.push('币种')
  if (out.taxRate != null) found.push('税率')
  if (out.amountWithTax != null) found.push('含税总价')
  if (out.leadDays != null) found.push('交期')
  if (out.validTo) found.push('有效期')
  if (out.quoteNo) found.push('报价编号')
  if (found.length) out.notes.unshift('已识别：' + found.join('、') + '（都是建议值，请核对后再保存）')
  else out.notes.unshift('没识别到金额等关键字段，请手动填写。')
  return out
}
