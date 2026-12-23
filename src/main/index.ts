import { app, BrowserWindow, dialog, ipcMain, net, protocol, shell } from 'electron'
import { extname, join } from 'path'
import fs from 'fs'
import { Readable } from 'stream'
import { pathToFileURL } from 'url'
import { Store } from './store'
import { registerIpc } from './ipc'
import { ensureInquiryPurpose, migrateCompanyFiles, organizeCompanyDocFiles, organizeQuoteFiles, repairInquiryPaths } from './procure'
import { mediaAbs } from './memo'
import { errorLogPath, logError, readErrorLog } from './errlog'
import { startReminderScheduler } from './reminders'

process.on('uncaughtException', (e) => logError('主进程异常', e))
process.on('unhandledRejection', (e) => logError('主进程异步错误', e))

// lf://file/?p=<绝对路径>：让界面能显示本地图片、PDF、视频
protocol.registerSchemesAsPrivileged([
  { scheme: 'lf', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, bypassCSP: true } }
])

const MEDIA_MIME: Record<string, string> = { '.wav': 'audio/wav', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.ogg': 'audio/ogg', '.aac': 'audio/aac', '.flac': 'audio/flac', '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' }

// 测试时可用环境变量把数据放到别处，不影响正式数据
if (process.env.PROJECT_DESK_USERDATA) app.setPath('userData', process.env.PROJECT_DESK_USERDATA)

// 界面语言用中文：日期框显示「2026/11/24」，右键菜单、对话框按钮也是中文
app.commandLine.appendSwitch('lang', 'zh-CN')

// 只允许开一个：同时开两个会各自写同一批数据文件，后保存的会覆盖先保存的
if (!app.requestSingleInstanceLock()) {
  app.quit()
  process.exit(0)
}
app.on('second-instance', () => {
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
})

let win: BrowserWindow | null = null
let store: Store

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1000,
    minHeight: 640,
    show: false,
    autoHideMenuBar: true,
    title: '个人工作台',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      sandbox: false,
      contextIsolation: true,
      plugins: true
    }
  })
  win.once('ready-to-show', () => {
    win!.maximize()
    win!.show()
  })
  // 界面里的外部链接用系统浏览器打开
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  if (process.env['ELECTRON_RENDERER_URL']) win.loadURL(process.env['ELECTRON_RENDERER_URL'])
  else win.loadFile(join(__dirname, '../renderer/index.html'))
  // 关窗口前让界面先把没存的内容存掉（编辑器停顿后才自动保存、输入框离开时才保存），最多等 3 秒
  let canClose = false
  win.on('close', (e) => {
    if (canClose || !win || win.webContents.isCrashed()) return
    e.preventDefault()
    const done = () => {
      if (canClose) return
      canClose = true
      win?.close()
    }
    ipcMain.once('app:flushed', done)
    setTimeout(done, 3000)
    win.webContents.send('app:before-close')
  })
  // 界面进程崩溃（内存不够、显卡驱动等）：记下来，自动重新载入，不留一个白窗口
  win.webContents.on('render-process-gone', (_e, d) => {
    logError('界面进程退出', d.reason + ' ' + d.exitCode)
    if (d.reason !== 'clean-exit' && win && !win.isDestroyed()) setTimeout(() => win?.webContents.reload(), 500)
  })
  win.on('closed', () => (win = null))
}

app.whenReady().then(() => {
  protocol.handle('lf', (req) => {
    const u = new URL(req.url)
    let p = u.searchParams.get('p')
    if (!p) return new Response('missing path', { status: 400 })
    // 备忘录里的图片、录音、视频：lf://kbmedia/?p=<归属>/<文件名>，相对于数据文件夹
    if (u.host === 'kbmedia') {
      try {
        p = mediaAbs(store, p)
      } catch {
        return new Response('bad path', { status: 400 })
      }
    }
    // 音频 / 视频按需分段读（Range），播放器才能拖进度条
    const mime = MEDIA_MIME[extname(p).toLowerCase()]
    if (mime) {
      try {
        const size = fs.statSync(p).size
        const m = /bytes=(\d*)-(\d*)/.exec(req.headers.get('range') || '')
        let start = 0
        let end = size - 1
        if (m) {
          if (m[1]) start = Number(m[1])
          if (m[2]) end = Math.min(size - 1, Number(m[2]))
          if (!m[1] && m[2]) start = Math.max(0, size - Number(m[2])) // bytes=-N：最后 N 个字节
          if (start > end || start >= size) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
        }
        const body = size ? (Readable.toWeb(fs.createReadStream(p, { start, end })) as any) : null
        const headers: Record<string, string> = { 'Content-Type': mime, 'Accept-Ranges': 'bytes', 'Content-Length': String(size ? end - start + 1 : 0) }
        if (m) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
        return new Response(body, { status: m ? 206 : 200, headers })
      } catch {
        return new Response('not found', { status: 404 })
      }
    }
    return net.fetch(pathToFileURL(p).toString())
  })
  ipcMain.on('log:error', (_e, where: string, text: string) => logError(String(where), String(text)))
  ipcMain.handle('log:read', () => readErrorLog())
  ipcMain.handle('log:reveal', () => {
    if (!fs.existsSync(errorLogPath())) logError('（日志创建）', '还没有错误记录')
    shell.showItemInFolder(errorLogPath())
  })
  try {
    store = new Store()
  } catch (e) {
    // 数据文件夹打不开（盘符不在、没权限）：说清楚再退出，不要悄悄崩掉
    logError('启动失败', e)
    dialog.showErrorBox('个人工作台启动失败', '读取数据文件夹时出错：' + String((e as any)?.message || e) + '\n\n如果数据放在移动硬盘或网盘里，请先确认它已连接，再重新打开。')
    app.quit()
    return
  }
  // 启动时整理旧数据：按顺序各跑一次，之后幂等。一步出错不影响后面的步骤，错误记进错误日志
  const startupSteps: [string, (s: Store) => unknown][] = [
    ['修复询价文件路径', repairInquiryPaths],
    ['回价文件按轮次分文件夹', (s) => organizeQuoteFiles(s)],
    ['迁移供应商附件', migrateCompanyFiles],
    ['单位资料分「入库资料 / 其他资料」', (s) => organizeCompanyDocFiles(s)],
    ['补询价用途', ensureInquiryPurpose]
  ]
  for (const [name, run] of startupSteps) {
    try {
      run(store)
    } catch (e) {
      console.error(name + '失败', e)
      logError('启动整理：' + name, e)
    }
  }
  registerIpc(store, () => win)
  createWindow()
  startReminderScheduler(store, () => win)
})

app.on('window-all-closed', () => app.quit())
