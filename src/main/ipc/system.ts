import { app, dialog, net, shell } from 'electron'
import path from 'path'
import { ASR_MODELS, asrStatus, cancelDownload, defaultAsrRoot, downloadModel, isInstalled, moveAsrRoot, removeModel, setAsrRoot, transcribe } from '../asr'
import { listHistory, listPages, purgePage, readVersion, savePage } from '../kb'
import { exportPack, importPack, packInfo } from '../pack'
import { fileIndex, searchAll } from '../shared'
import { purgeMedia } from '../memo'
import type { IpcCtx } from './ctx'
import { xlsx } from '../lazyLibs'

// 台账导出、选文件对话框、知识库、语音识别、数据包、搜索、地名、工作区搬家
export function registerSystem({ store, getWin, h, all }: IpcCtx) {
  // ---------- 导出项目台账 ----------
  h('export:ledger', async (ids: string[]) => {
    const d = new Date()
    const name = `项目台账 ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}.xlsx`
    const r = await dialog.showSaveDialog(getWin()!, { title: '导出项目台账', defaultPath: name, filters: [{ name: 'Excel', extensions: ['xlsx'] }] })
    if (r.canceled || !r.filePath) return null
    const stageName = (sid: string) => store.settings.stages.find((s: any) => s.id === sid)?.name || ''
    const list = store.projects.filter((p) => ids.includes(p.id))
    const rows = list.map((p, i) => ({
      序号: i + 1,
      项目编号: p.code || '',
      项目名称: p.name,
      主项目: store.projects.find((x) => x.id === p.parentId)?.name || '',
      阶段: stageName(p.stage),
      状态: p.status || '',
      负责人: (Array.isArray(p.leads) ? p.leads.filter((l: any) => l?.name).map((l: any) => (l.role ? l.role + ' ' : '') + l.name).join('；') : p.owner || ''),
      参与人: (p.members || []).join('、'),
      委托单位: p.client || '',
      项目地点: p.location || '',
      开始日期: p.startDate || '',
      截止日期: p.deadline || '',
      未完成待办: store.todos.filter((t) => t.projectId === p.id && !t.done).length,
      询价: store.inquiries.filter((x) => x.projectId === p.id).length,
      项目文件夹: p.rootPath || '',
      备注: p.description || ''
    }))
    const ws = xlsx().utils.json_to_sheet(rows)
    ws['!cols'] = [6, 14, 34, 24, 10, 8, 30, 18, 22, 16, 12, 12, 10, 8, 50, 30].map((w) => ({ wch: w }))
    const wb = xlsx().utils.book_new()
    xlsx().utils.book_append_sheet(wb, ws, '项目台账')
    try {
      xlsx().writeFile(wb, r.filePath)
    } catch (e: any) {
      throw new Error(e.code === 'EBUSY' ? '这个文件正被 Excel 打开着，请先关掉再导出' : '导出失败：' + e.message)
    }
    const m = await dialog.showMessageBox(getWin()!, {
      type: 'info',
      message: `已导出 ${rows.length} 个项目`,
      detail: r.filePath,
      buttons: ['打开', '在资源管理器中显示', '关闭'],
      cancelId: 2
    })
    if (m.response === 0) shell.openPath(r.filePath)
    if (m.response === 1) shell.showItemInFolder(r.filePath)
    return r.filePath
  })

  h('dialog:pickFiles', async (title: string, defaultPath?: string, filters?: Electron.FileFilter[]) => {
    const r = await dialog.showOpenDialog(getWin()!, { title, defaultPath, filters: filters?.length ? [...filters, { name: '所有文件', extensions: ['*'] }] : undefined, properties: ['openFile', 'multiSelections'] })
    return r.canceled ? [] : r.filePaths
  })

  h('dialog:pickFolder', async (title: string) => {
    const r = await dialog.showOpenDialog(getWin()!, { title, properties: ['openDirectory', 'createDirectory'] })
    return r.canceled ? null : r.filePaths[0]
  })

  // ---------- 知识库 ----------
  h('kb:list', () => listPages(store))
  h('kb:save', (page: any, versionName?: string) => savePage(store, page, versionName))
  h('kb:history', (id: string) => listHistory(store, id))
  h('kb:version', (id: string, file: string) => readVersion(store, id, file))
  h('kb:purge', (id: string) => {
    purgePage(store, id)
    purgeMedia(store, id)
    return listPages(store)
  })

  // ---------- 数据包 ----------
  // ---------- 语音识别（本机离线） ----------
  const asrSel = () => store.settings.asr?.model || ''
  const setAsr = (id: string) => {
    store.settings.asr = { ...(store.settings.asr || {}), model: id }
    store.save('settings')
  }
  setAsrRoot(store.settings.asr?.dir || '')
  h('asr:status', () => asrStatus(asrSel()))
  // 换模型存放位置（空 = 恢复默认：软件安装目录）
  h('asr:setDir', (dir: string) => {
    const to = moveAsrRoot(dir)
    const custom = dir && path.resolve(to).toLowerCase() !== path.resolve(defaultAsrRoot()).toLowerCase() ? to : ''
    store.settings.asr = { ...(store.settings.asr || {}), dir: custom }
    store.save('settings')
    setAsrRoot(custom)
    return { status: asrStatus(asrSel()), settings: store.settings }
  })
  h('asr:download', async (id: string) => {
    await downloadModel(id, (p) => getWin()?.webContents.send('asr:progress', p))
    // 装好第一个识别模型时自动选用
    if (ASR_MODELS.find((m) => m.id === id)?.kind === 'asr' && !isInstalled(asrSel())) setAsr(id)
    return { status: asrStatus(asrSel()), settings: store.settings }
  })
  h('asr:cancel', (id: string) => cancelDownload(id))
  h('asr:remove', (id: string) => {
    removeModel(id)
    if (asrSel() === id) setAsr(ASR_MODELS.find((m) => m.kind === 'asr' && isInstalled(m.id))?.id || '')
    return { status: asrStatus(asrSel()), settings: store.settings }
  })
  h('asr:select', (id: string) => {
    if (!isInstalled(id)) throw new Error('先安装这个模型')
    setAsr(id)
    return { status: asrStatus(asrSel()), settings: store.settings }
  })
  h('asr:transcribe', (samples: Float32Array) => {
    const id = asrSel()
    if (!id || !isInstalled(id)) throw new Error('还没有可用的识别模型，请先到 设置 → 语音识别 里安装一个')
    return transcribe(id, samples, (done, total) => getWin()?.webContents.send('asr:part', done, total))
  })

  h('pack:export', (o: any) => exportPack(store, o, (done, total) => getWin()?.webContents.send('pack:progress', done, total)))
  h('pack:pick', async () => {
    const r = await dialog.showOpenDialog(getWin()!, { title: '选择数据包文件夹（里面有 manifest.json）', properties: ['openDirectory'] })
    if (r.canceled) return null
    return { dir: r.filePaths[0], info: packInfo(r.filePaths[0]) }
  })
  h('pack:import', async (dir: string, o: any) => {
    const r = await importPack(store, dir, o)
    fileIndex.clear()
    return { ...r, data: all() }
  })

  // ---------- 全局搜索 ----------
  h('search', (q: string) => searchAll(store, q))

  // 地名搜索：OpenStreetMap 的 Nominatim，不需要 Key。
  // 它的使用规则要求带上标明应用的 User-Agent、每秒不超过 1 次，这里只在用户点「搜索」时请求。
  let lastGeo = 0
  h('geo:search', async (q: string) => {
    const wait = 1100 - (Date.now() - lastGeo)
    if (wait > 0) await new Promise((r) => setTimeout(r, wait))
    lastGeo = Date.now()
    const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=8&accept-language=zh-CN,zh,en&q=${encodeURIComponent(q)}`
    const r = await net.fetch(url, { headers: { 'User-Agent': `ProjectDesk/${app.getVersion()} (desktop app)` } })
    if (!r.ok) throw new Error(`地名搜索失败（HTTP ${r.status}）`)
    const list: any[] = await r.json()
    return list.map((x) => ({ name: x.name || x.display_name.split(',')[0], address: x.display_name, lat: Number(x.lat), lng: Number(x.lon) }))
  })

  h('workspace:move', async (dir: string) => {
    await store.moveRoot(dir)
    fileIndex.clear()
    return all()
  })
}
