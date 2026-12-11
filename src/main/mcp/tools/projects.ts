import fs from 'fs'
import path from 'path'
import { shell } from 'electron'
import type { Store } from '../../store'
import { compileHide, extOf, scanTree, uniqueTarget } from '../../files'
import { afterProjectRename, assertNotRoot, hidePatterns, norm, searchAll } from '../../shared'
import { refsWarning, renameProjectRefs } from '../../memo'
import { createProject } from '../../projects'
import { clean as cleanName } from '../../procure'
import { record, type Tool } from '../core'
import { esc, extractText, markdownToHtml } from '../text'
import type { Ctx } from '../ctx'
import { newId } from '../../../shared/util'
import { xlsx } from '../../lazyLibs'

// 项目与项目文件：查看、新建、移动、写文件、备注
export default function projectsTools(store: Store, c: Ctx): Tool[] {
  const { stageName, projectBrief, abs, wabs, relOf, str, obj, writeWithUndo } = c
  return [
    {
      name: 'list_projects',
      description: '列出个人工作台里的项目（名称、编号、委托单位、阶段、状态、负责人、截止日期、项目文件夹、未完成待办数）。可按关键词或阶段名筛选。',
      inputSchema: obj({ query: { ...str, description: '关键词，匹配名称、编号、单位、地点' }, stage: { ...str, description: '阶段名称，如「方案设计」' } }),
      run: ({ query, stage }) => {
        const has = (s: any) => !query || String(s || '').toLowerCase().includes(String(query).toLowerCase())
        return store.projects.filter((p) => (has(p.name) || has(p.code) || has(p.client) || has(p.location)) && (!stage || stageName(p.stage) === stage)).map(projectBrief)
      }
    },
    {
      name: 'get_project',
      description: '查看一个项目的完整信息：基本信息、子项目、待办、项目联系人。',
      inputSchema: obj({ projectId: { ...str, description: '项目 id（从 list_projects 获得）' } }, ['projectId']),
      run: ({ projectId }) => {
        const p = store.projects.find((x) => x.id === projectId)
        if (!p) throw new Error('找不到项目：' + projectId)
        const cname = (id: string) => store.contacts.find((c) => c.id === id)?.name || ''
        return {
          ...projectBrief(p),
          description: p.description || '',
          members: p.members || [],
          subProjects: store.projects.filter((x) => x.parentId === p.id).map((x) => ({ id: x.id, name: x.name })),
          todos: store.todos.filter((t) => t.projectId === p.id).map((t) => ({ id: t.id, title: t.title, due: t.due || '', done: !!t.done })),
          contacts: (p.contacts || []).map((x: any) => {
            const c = store.contacts.find((c) => c.id === x.contactId)
            return c ? { name: c.name, org: c.org, title: c.title, phone: c.phone, role: x.role || '' } : null
          }).filter(Boolean)
        }
      }
    },
    {
      name: 'list_files',
      description: '列出项目文件夹里的文件夹和文件（树形文本），带备注和标签。已按设置隐藏 CAD 备份、临时文件等。path 是相对项目文件夹的路径，留空表示整个项目。',
      inputSchema: obj({ projectId: str, path: { ...str, description: '相对路径，如「03 方案与图纸」，留空为项目根目录' }, depth: { type: 'number', description: '展开层数，默认 3，最多 8' } }, ['projectId']),
      run: ({ projectId, path: rel = '', depth = 3 }) => {
        const root = abs(projectId, rel)
        const meta = store.meta(projectId)
        const base = relOf(projectId, root)
        const prefixed: Record<string, any> = {}
        for (const [k, v] of Object.entries(meta.nodes)) if (!base || k.startsWith(base + '/')) prefixed[base ? k.slice(base.length + 1) : k] = v
        const r = scanTree(root, compileHide(hidePatterns(store)), prefixed, false)
        const lines: string[] = []
        const walk = (n: any, d: number) => {
          for (const c of n.children || []) {
            if (lines.length > 600) return
            const m = prefixed[c.rel] || {}
            const extra = [m.tag, m.note && '备注：' + m.note].filter(Boolean).join('；')
            lines.push(`${'  '.repeat(d)}${c.dir ? '📁 ' + c.name + `/（${c.fileCount} 个文件）` : c.name}${extra ? '  —— ' + extra : ''}`)
            if (c.dir && d + 1 < Math.min(8, depth)) walk(c, d + 1)
          }
        }
        walk(r.tree, 0)
        return `项目文件夹：${root}\n${lines.join('\n')}${lines.length > 600 ? '\n……（太多，已截断）' : ''}`
      }
    },
    {
      name: 'read_file',
      description:
        '读取项目里一个文件的文字内容。支持 txt、md、csv、json、docx（Word）、xlsx/xls（Excel，按工作表转成 CSV）、PDF（文字版，按页返回）。' +
        'zip / rar 压缩包：不传 inner 返回包里的文件清单，传 inner（包内路径）读其中一个文件。图纸、图片、扫描件只返回文件信息。',
      inputSchema: obj(
        { projectId: str, path: { ...str, description: '相对项目文件夹的路径' }, inner: { ...str, description: '压缩包内的文件路径（只对 zip / rar 有用）' }, maxChars: { type: 'number', description: '最多返回多少字，默认 20000' } },
        ['projectId', 'path']
      ),
      run: ({ projectId, path: rel, inner, maxChars = 20000 }) => extractText(abs(projectId, rel), Math.min(200000, maxChars), inner)
    },
    {
      name: 'search',
      description: '全局搜索：项目、文件名、导图备注、待办、联系人、单位与供应商、询价、资料库、备忘录正文、工作流程。',
      inputSchema: obj({ query: str }, ['query']),
      run: ({ query }) => searchAll(store, query)
    },
    {
      name: 'add_project',
      write: true,
      description:
        '新建项目。folder 决定项目文件夹：template（默认）在项目根目录下按目录模板建文件夹，empty 只建一个以项目命名的空文件夹，none 暂不关联文件夹。' +
        'stage 是阶段名称、status 是状态（取设置里已有的值，不传用第一个）；template 是目录模板名称，不传用默认模板。可设上级项目 parentId。',
      inputSchema: obj(
        {
          name: str,
          code: str,
          client: { ...str, description: '委托单位 / 业主' },
          location: str,
          description: str,
          stage: { ...str, description: '阶段名称，如「投标阶段」' },
          status: str,
          owner: { ...str, description: '项目负责人姓名' },
          startDate: { ...str, description: 'YYYY-MM-DD' },
          deadline: { ...str, description: 'YYYY-MM-DD' },
          parentId: str,
          folder: { ...str, description: 'template / empty / none' },
          template: { ...str, description: '目录模板名称' }
        },
        ['name']
      ),
      run: ({ name, code, client, location, description, stage, status, owner, startDate, deadline, parentId, folder = 'template', template }) => {
        if (!String(name).trim()) throw new Error('项目名称不能为空')
        if (!['template', 'empty', 'none'].includes(folder)) throw new Error('folder 只能是 template / empty / none')
        const stages = store.settings.stages || []
        const st = stage ? stages.find((s: any) => s.name === stage) : stages[0]
        if (stage && !st) throw new Error(`没有「${stage}」这个阶段，可选：${stages.map((s: any) => s.name).join('、')}`)
        const statuses: string[] = store.settings.statuses || []
        if (status && !statuses.includes(status)) throw new Error(`没有「${status}」这个状态，可选：${statuses.join('、')}`)
        if (parentId && !store.projects.some((p) => p.id === parentId)) throw new Error('找不到上级项目：' + parentId)
        const tpl = template ? (store.settings.templates || []).find((t: any) => t.name === template) : null
        if (template && !tpl) throw new Error(`没有「${template}」这个目录模板，可选：${(store.settings.templates || []).map((t: any) => t.name).join('、')}`)
        const p: any = {
          id: newId(),
          name: String(name).trim(),
          description: description || '',
          client: client || '',
          code: code || '',
          location: location || '',
          stage: st?.id,
          status: status || statuses[0],
          owner: owner || '',
          leads: owner ? [{ role: '项目负责人', name: owner }] : [],
          members: [],
          startDate: startDate || '',
          deadline: deadline || '',
          parentId: parentId || '',
          rootPath: ''
        }
        const before = p.rootPath
        const existed = (dir: string) => fs.existsSync(dir)
        const base = store.settings.projectsRoot
        const planned = base ? path.join(base, cleanName([p.code, p.name].filter(Boolean).join(' '))) : ''
        const hadFolder = !!planned && existed(planned)
        createProject(store, p, { mode: folder, templateId: tpl?.id })
        record(store, 'add_project', `新建项目「${p.name}」`, async () => {
          store.projects = store.projects.filter((x) => x.id !== p.id)
          store.save('projects')
          // 文件夹是这次新建的、里面还没有文件：移到回收站
          if (p.rootPath && p.rootPath !== before && !hadFolder && fs.existsSync(p.rootPath)) {
            const hasFile = (d: string): boolean => fs.readdirSync(d, { withFileTypes: true }).some((e) => e.isFile() || (e.isDirectory() && hasFile(path.join(d, e.name))))
            if (!hasFile(p.rootPath)) await shell.trashItem(p.rootPath)
          }
        })
        return { ...projectBrief(p), message: `已新建项目「${p.name}」` + (p.rootPath ? `，文件夹：${p.rootPath}` : '') }
      }
    },
    {
      name: 'create_folder',
      write: true,
      description: '在项目文件夹里新建文件夹（可多层，如「06 意见与回复/专家评审」）。',
      inputSchema: obj({ projectId: str, path: { ...str, description: '相对项目文件夹的新文件夹路径' } }, ['projectId', 'path']),
      run: ({ projectId, path: rel }) => {
        const target = wabs(projectId, rel)
        if (fs.existsSync(target)) return '文件夹已存在：' + rel
        fs.mkdirSync(target, { recursive: true })
        record(store, 'create_folder', `新建文件夹「${rel}」`, async () => {
          if (fs.existsSync(target) && fs.readdirSync(target).length === 0) fs.rmdirSync(target)
          else await shell.trashItem(target)
        })
        return '已新建：' + rel
      }
    },
    {
      name: 'move_path',
      write: true,
      description: '把项目里的文件或文件夹移动到项目里的另一个文件夹（目标文件夹不存在会自动新建）。',
      inputSchema: obj({ projectId: str, from: { ...str, description: '要移动的文件或文件夹（相对路径）' }, toFolder: { ...str, allowEmpty: true, description: '目标文件夹（相对路径），空字符串表示项目根目录' } }, ['projectId', 'from', 'toFolder']),
      run: ({ projectId, from, toFolder }) => {
        const src = wabs(projectId, from)
        if (!fs.existsSync(src)) throw new Error('找不到：' + from)
        assertNotRoot(store, projectId, src)
        const dir = wabs(projectId, toFolder)
        if (norm(dir) === norm(src) || norm(dir).startsWith(norm(src) + path.sep)) throw new Error('不能把文件夹移到它自己里面')
        if (norm(path.dirname(src)) === norm(dir)) return '已经在这个文件夹里了：' + from
        fs.mkdirSync(dir, { recursive: true })
        const dest = uniqueTarget(dir, path.basename(src))
        fs.renameSync(src, dest)
        const oldRel = relOf(projectId, src)
        const newRel = relOf(projectId, dest)
        renameProjectRefs(store, projectId, oldRel, newRel)
        afterProjectRename(store, projectId, oldRel, newRel, src, dest)
        record(store, 'move_path', `把「${from}」移到「${newRel}」`, () => {
          if (fs.existsSync(src)) throw new Error('原位置已有同名文件，不能撤销')
          fs.mkdirSync(path.dirname(src), { recursive: true })
          fs.renameSync(dest, src)
          renameProjectRefs(store, projectId, newRel, oldRel)
          afterProjectRename(store, projectId, newRel, oldRel, dest, src)
        })
        return '已移动到：' + newRel
      }
    },
    {
      name: 'rename_path',
      write: true,
      description: '给项目里的文件或文件夹改名（只改名字，不移动位置）。',
      inputSchema: obj({ projectId: str, path: str, newName: { ...str, description: '新名字（含扩展名）' } }, ['projectId', 'path', 'newName']),
      run: ({ projectId, path: rel, newName }) => {
        const src = wabs(projectId, rel)
        if (!fs.existsSync(src)) throw new Error('找不到：' + rel)
        assertNotRoot(store, projectId, src)
        const name = String(newName || '').replace(/[\\/:*?"<>|]/g, '_').trim().replace(/[. ]+$/, '')
        if (!name) throw new Error('新名字不能为空')
        const dest = path.join(path.dirname(src), name)
        if (fs.existsSync(dest) && norm(dest) !== norm(src)) throw new Error('已有同名文件：' + newName)
        fs.renameSync(src, dest)
        const oldRel = relOf(projectId, src)
        const newRel = relOf(projectId, dest)
        renameProjectRefs(store, projectId, oldRel, newRel)
        afterProjectRename(store, projectId, oldRel, newRel, src, dest)
        record(store, 'rename_path', `把「${rel}」改名为「${path.basename(dest)}」`, () => {
          fs.renameSync(dest, src)
          renameProjectRefs(store, projectId, newRel, oldRel)
          afterProjectRename(store, projectId, newRel, oldRel, dest, src)
        })
        return '已改名为：' + relOf(projectId, dest)
      }
    },
    {
      name: 'trash_path',
      write: true,
      description: '把项目里的文件或文件夹移到系统回收站（可以在回收站里还原，软件内不能撤销）。',
      inputSchema: obj({ projectId: str, path: str }, ['projectId', 'path']),
      run: async ({ projectId, path: rel }) => {
        if (!rel) throw new Error('不能删除项目根文件夹')
        const target = wabs(projectId, rel)
        assertNotRoot(store, projectId, target)
        const warn = refsWarning(store, { kind: 'proj', pid: projectId, rel: relOf(projectId, target) })
        await shell.trashItem(target)
        record(store, 'trash_path', `把「${rel}」移到了系统回收站（可在回收站还原）`)
        return '已移到回收站：' + rel + (warn ? '。' + warn + '请告诉用户。' : '')
      }
    },
    {
      name: 'write_text_file',
      write: true,
      description: '在项目里写一个文本文件（.md / .txt / .csv / .json）。已存在的文件需要 overwrite=true 才会覆盖，覆盖前会备份，可撤销。',
      inputSchema: obj({ projectId: str, path: str, content: str, overwrite: { type: 'boolean' } }, ['projectId', 'path', 'content']),
      run: ({ projectId, path: rel, content, overwrite }) => {
        if (!['md', 'txt', 'csv', 'json'].includes(extOf(rel))) throw new Error('只能写 .md / .txt / .csv / .json 文件')
        const target = wabs(projectId, rel)
        if (fs.existsSync(target) && !overwrite) throw new Error('文件已存在，如需覆盖请设置 overwrite=true')
        fs.mkdirSync(path.dirname(target), { recursive: true })
        writeWithUndo(target, () => fs.writeFileSync(target, (extOf(rel) === 'csv' ? '﻿' : '') + content, 'utf8'), 'write_text_file', `写入文件「${rel}」`)
        return '已写入：' + rel
      }
    },
    {
      name: 'create_excel',
      write: true,
      description: '在项目里生成 Excel 文件（.xlsx）。sheets 是工作表数组，每个工作表的 rows 是二维数组，第一行通常是表头。',
      inputSchema: obj(
        {
          projectId: str,
          path: { ...str, description: '相对路径，以 .xlsx 结尾' },
          sheets: { type: 'array', items: obj({ name: str, rows: { type: 'array', items: { type: 'array', items: {} } } }, ['rows']) },
          overwrite: { type: 'boolean' }
        },
        ['projectId', 'path', 'sheets']
      ),
      run: ({ projectId, path: rel, sheets, overwrite }) => {
        if (extOf(rel) !== 'xlsx') throw new Error('文件名要以 .xlsx 结尾')
        const target = wabs(projectId, rel)
        if (fs.existsSync(target) && !overwrite) throw new Error('文件已存在，如需覆盖请设置 overwrite=true')
        fs.mkdirSync(path.dirname(target), { recursive: true })
        const wb = xlsx().utils.book_new()
        ;(sheets || []).forEach((s: any, i: number) => xlsx().utils.book_append_sheet(wb, xlsx().utils.aoa_to_sheet(s.rows || []), String(s.name || `Sheet${i + 1}`).slice(0, 31)))
        writeWithUndo(target, () => xlsx().writeFile(wb, target), 'create_excel', `生成 Excel「${rel}」`)
        return '已生成：' + rel
      }
    },
    {
      name: 'create_word',
      write: true,
      description: '在项目里生成 Word 可直接打开的文档（.doc）。content 用 Markdown 写（# 标题、- 列表、段落）。',
      inputSchema: obj({ projectId: str, path: { ...str, description: '相对路径，以 .doc 结尾' }, title: str, content: str, overwrite: { type: 'boolean' } }, ['projectId', 'path', 'content']),
      run: ({ projectId, path: rel, title, content, overwrite }) => {
        if (extOf(rel) !== 'doc') throw new Error('文件名要以 .doc 结尾')
        const target = wabs(projectId, rel)
        if (fs.existsSync(target) && !overwrite) throw new Error('文件已存在，如需覆盖请设置 overwrite=true')
        fs.mkdirSync(path.dirname(target), { recursive: true })
        const html = `<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word"><head><meta charset="utf-8"><title>${esc(title || '')}</title><style>body{font-family:宋体,SimSun;font-size:12pt;line-height:1.6}h1{font-size:18pt;text-align:center}h2{font-size:15pt}h3{font-size:13pt}</style></head><body>${title ? `<h1>${esc(title)}</h1>` : ''}${markdownToHtml(content)}</body></html>`
        writeWithUndo(target, () => fs.writeFileSync(target, html, 'utf8'), 'create_word', `生成 Word 文档「${rel}」`)
        return '已生成：' + rel
      }
    },
    {
      name: 'set_note',
      write: true,
      description: '给项目里的文件或文件夹写备注（会显示在导图节点上）。note 为空字符串表示清除备注。',
      inputSchema: obj({ projectId: str, path: { ...str, allowEmpty: true, description: '相对路径，空字符串表示项目本身' }, note: { ...str, allowEmpty: true } }, ['projectId', 'path', 'note']),
      run: ({ projectId, path: rel, note }) => {
        abs(projectId, rel)
        const key = (rel || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '')
        const meta = store.meta(projectId)
        const old = meta.nodes[key]?.note
        meta.nodes[key] = { ...(meta.nodes[key] || {}), note: note || undefined }
        if (!note) delete meta.nodes[key].note
        store.saveMeta(projectId, meta)
        record(store, 'set_note', `给「${key || '项目'}」${note ? '写了备注' : '清除了备注'}`, () => {
          const m = store.meta(projectId)
          m.nodes[key] = { ...(m.nodes[key] || {}), note: old }
          if (!old) delete m.nodes[key].note
          store.saveMeta(projectId, m)
        })
        return '已保存备注'
      }
    },
  ]
}
