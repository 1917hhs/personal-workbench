import fs from 'fs'
import path from 'path'
import mammoth from 'mammoth'
import * as XLSX from 'xlsx'
import { extOf } from '../files'
import { stripHtml } from '../shared'
import { ARCHIVE_EXT, archiveListing, extractEntry, listArchive } from '../archive'

// ---------- 文本提取 ----------
export async function extractText(abs: string, max: number, inner?: string): Promise<string> {
  const e = extOf(abs)
  if (ARCHIVE_EXT.includes(e)) {
    if (!inner) return archiveListing(await listArchive(abs))
    const tmp = await extractEntry(abs, inner)
    try {
      return await extractText(tmp, max)
    } finally {
      fs.rmSync(path.dirname(tmp), { recursive: true, force: true })
    }
  }
  let text = ''
  if (e === 'pdf') {
    const { extractText: pdfText, getDocumentProxy } = await import('unpdf')
    const pdf = await getDocumentProxy(new Uint8Array(fs.readFileSync(abs)))
    const r = await pdfText(pdf, { mergePages: false })
    text = (r.text as string[]).map((t, i) => `--- 第 ${i + 1} 页 ---\n${t}`).join('\n\n')
    if (!text.replace(/--- 第 \d+ 页 ---/g, '').trim()) return `（这个 PDF 有 ${r.totalPages} 页，但提取不到文字，可能是扫描件。可以让用户在个人工作台里打开查看。）`
  } else if (['txt', 'md', 'csv', 'json', 'xml', 'log', 'ini', 'yaml', 'yml', 'geojson', 'html', 'htm'].includes(e)) {
    text = fs.readFileSync(abs, 'utf8').replace(/^﻿/, '')
  } else if (e === 'docx') {
    text = (await mammoth.extractRawText({ path: abs })).value
  } else if (['xlsx', 'xls', 'xlsm', 'et', 'ods'].includes(e)) {
    const wb = XLSX.readFile(abs, { sheetRows: 500 })
    text = wb.SheetNames.slice(0, 10)
      .map((n) => `## 工作表：${n}\n` + XLSX.utils.sheet_to_csv(wb.Sheets[n]))
      .join('\n\n')
  } else {
    const st = fs.statSync(abs)
    return `（这种格式（.${e}）不能提取文字。文件大小 ${st.size} 字节，修改时间 ${new Date(st.mtimeMs).toLocaleString('zh-CN')}。可以让用户在个人工作台里打开查看。）`
  }
  return text.length > max ? text.slice(0, max) + `\n\n……（内容过长，只返回前 ${max} 个字符，共 ${text.length} 个）` : text
}

export function htmlToText(html: string) {
  return stripHtml(
    String(html || '')
      .replace(/<h1[^>]*>/g, '\n# ')
      .replace(/<h2[^>]*>/g, '\n## ')
      .replace(/<h3[^>]*>/g, '\n### ')
      .replace(/<li[^>]*data-checked="true"[^>]*>/g, '\n- [x] ')
      .replace(/<li[^>]*data-checked="false"[^>]*>/g, '\n- [ ] ')
      .replace(/<li[^>]*>/g, '\n- ')
      .replace(/<\/(p|h\d|blockquote|tr)>/g, '\n')
      .replace(/<\/t[dh]>/g, ' | ')
      .replace(/<br\s*\/?>/g, '\n')
  )
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** 简单的 Markdown → 知识库 HTML（标题、列表、待办、引用、段落） */
export function markdownToHtml(md: string) {
  const out: string[] = []
  let list: 'ul' | 'ol' | 'task' | null = null
  const close = () => {
    if (list) out.push(list === 'ol' ? '</ol>' : '</ul>')
    list = null
  }
  const open = (k: 'ul' | 'ol' | 'task') => {
    if (list === k) return
    close()
    out.push(k === 'ol' ? '<ol>' : k === 'task' ? '<ul data-type="taskList">' : '<ul>')
    list = k
  }
  const inline = (s: string) => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>')
  for (const raw of String(md || '').split(/\r?\n/)) {
    const line = raw.trimEnd()
    let m: RegExpMatchArray | null
    if ((m = line.match(/^(#{1,3})\s+(.*)$/))) {
      close()
      out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`)
    } else if ((m = line.match(/^\s*[-*]\s+\[( |x|X)\]\s+(.*)$/))) {
      open('task')
      out.push(`<li data-type="taskItem" data-checked="${m[1] !== ' '}"><p>${inline(m[2])}</p></li>`)
    } else if ((m = line.match(/^\s*[-*]\s+(.*)$/))) {
      open('ul')
      out.push(`<li><p>${inline(m[1])}</p></li>`)
    } else if ((m = line.match(/^\s*\d+[.)]\s+(.*)$/))) {
      open('ol')
      out.push(`<li><p>${inline(m[1])}</p></li>`)
    } else if ((m = line.match(/^>\s?(.*)$/))) {
      close()
      out.push(`<blockquote><p>${inline(m[1])}</p></blockquote>`)
    } else if (!line.trim()) {
      close()
    } else {
      close()
      out.push(`<p>${inline(line)}</p>`)
    }
  }
  close()
  return out.join('') || '<p></p>'
}

