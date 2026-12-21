import { BrowserWindow, clipboard, dialog, ipcMain, nativeImage, shell } from 'electron'
import fs from 'fs'
import path from 'path'
import { importPaths, previewData } from '../files'
import { afterProjectRename, assertNotRoot, assertUnlocked, lockedProjectOf, norm, projectRoot } from '../shared'
import { findRefs, importMedia, refPath, refStatus as memoRefStatus, renameProjectRefs, saveMedia, type RefTarget } from '../memo'
import { locateMoved, mustLocate } from '../relink'
import type { IpcCtx } from './ctx'

// 生成一个 16x16 的小图标，用于把文件从导图拖到微信、资源管理器
function dragIcon() {
  const buf = Buffer.alloc(16 * 16 * 4)
  for (let i = 0; i < 256; i++) buf.set([0xe0, 0x6a, 0x4f, 0xff], i * 4) // BGRA
  return nativeImage.createFromBitmap(buf, { width: 16, height: 16 })
}

// 项目里的文件操作、拖出文件、预览、备忘录引用
export function registerFiles({ store, getWin, h, abs }: IpcCtx) {
  // ---------- 文件操作 ----------
  h('fs:mkdir', (id: string, rel: string, name: string) => {
    assertUnlocked(store, id)
    const dir = path.join(abs(id, rel), name.replace(/[\\/:*?"<>|]/g, '_'))
    if (fs.existsSync(dir)) throw new Error('同名文件夹已存在')
    fs.mkdirSync(dir)
    return path.relative(projectRoot(store, id), dir).split(path.sep).join('/')
  })

  h('fs:rename', (id: string, rel: string, newName: string) => {
    assertUnlocked(store, id)
    const from = abs(id, rel)
    assertNotRoot(store, id, from)
    const name = String(newName || '').replace(/[\\/:*?"<>|]/g, '_').trim().replace(/[. ]+$/, '')
    if (!name) throw new Error('名字不能为空')
    const to = path.join(path.dirname(from), name)
    // 只改大小写（a.pdf → A.pdf）时 Windows 认为同名文件已存在，要允许
    if (fs.existsSync(to) && norm(to) !== norm(from)) throw new Error('同名文件已存在')
    fs.renameSync(from, to)
    const newRel = path.relative(projectRoot(store, id), to).split(path.sep).join('/')
    renameProjectRefs(store, id, rel, newRel)
    afterProjectRename(store, id, rel, newRel, from, to)
    return newRel
  })

  // 备忘录：插入图片 / 录音 / 视频 / 附件，引用资料库和项目文件
  h('memo:import', (owner: string, paths: string[]) => importMedia(store, owner, paths))
  h('memo:save', (owner: string, name: string, data: ArrayBuffer, kind?: string) => saveMedia(store, owner, name, data, kind))
  h('memo:findRefs', (t: RefTarget) => findRefs(store, t))
  h('memo:refStatus', (refs: any[]) => memoRefStatus(store, refs))
  h('memo:openRef', (r: any) => shell.openPath(refPath(store, r)))
  h('memo:revealRef', (r: any) => shell.showItemInFolder(refPath(store, r)))

  h('fs:trash', async (id: string, rel: string) => {
    assertUnlocked(store, id)
    if (!rel) throw new Error('不能删除项目根文件夹')
    const target = abs(id, rel)
    assertNotRoot(store, id, target)
    await shell.trashItem(target)
    return true
  })

  h('fs:import', async (id: string, destRel: string, paths: string[]) => {
    assertUnlocked(store, id)
    // 从别的已锁定项目里「移动」出来也不行
    const lockedSrc = paths.map((p) => lockedProjectOf(store, p)).find(Boolean)
    const win = getWin()
    const dest = abs(id, destRel)
    const r = await dialog.showMessageBox(win!, {
      type: 'question',
      title: '归档文件',
      message: `把 ${paths.length} 项放到「${destRel || '项目根目录'}」`,
      detail: paths.slice(0, 6).map((p) => path.basename(p)).join('\n') + (paths.length > 6 ? '\n…' : ''),
      buttons: ['移动过来', '复制过来', '只建引用（文件不动）', '取消'],
      defaultId: 0,
      cancelId: 3
    })
    if (r.response === 3) return []
    if (r.response === 2) {
      const meta = store.meta(id)
      for (const p of paths) meta.refs.push({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), parentRel: destRel, path: p, name: path.basename(p) })
      store.saveMeta(id, meta)
      return paths
    }
    if (r.response === 0 && lockedSrc) throw new Error(`这些文件在已锁定的项目「${lockedSrc.name}」里，不能移动，可以选「复制过来」`)
    return importPaths(dest, paths, r.response === 0 ? 'move' : 'copy')
  })

  // 打开前先确认还在，免得弹 Windows「找不到文件」的对话框
  const existing = (id: string, rel: string) => {
    const a = abs(id, rel)
    if (!fs.existsSync(a)) throw new Error('找不到：' + a + '（可能在资源管理器里改了名或挪走了，点「刷新」看看）')
    return a
  }
  h('fs:open', (id: string, rel: string) => shell.openPath(existing(id, rel)))
  h('fs:reveal', (id: string, rel: string) => shell.showItemInFolder(existing(id, rel)))
  h('fs:copyPath', (id: string, rel: string) => clipboard.writeText(abs(id, rel)))
  // 上级文件夹在资源管理器里改了名的，先自动找回再打开；找不到就报错，不要点了没反应
  h('shell:openPath', (p: string) => shell.openPath(mustLocate(store, p)))
  h('shell:reveal', (p: string) => shell.showItemInFolder(mustLocate(store, p)))
  // 一组完整路径各自还在不在（待办里关联的文件，找不到的标出来）
  h('fs:existsMany', (paths: string[]) => (paths || []).map((p) => !!p && !!locateMoved(store, p)))
  h('clipboard:text', (t: string) => clipboard.writeText(t))

  // Windows 上 confirm / alert 弹窗关掉后，网页里的输入框会打不了字（要切到别的软件再切回来才好）：
  // 弹窗关掉后由界面通知这里，把窗口焦点重新给回去
  ipcMain.on('win:refocus', (e) => {
    const w = BrowserWindow.fromWebContents(e.sender)
    if (!w || w.isDestroyed()) return
    w.blur()
    w.focus()
    w.webContents.focus()
  })

  ipcMain.on('fs:startDrag', (e, id: string, rel: string) => {
    try {
      e.sender.startDrag({ file: abs(id, rel), icon: dragIcon() })
    } catch {}
  })
  ipcMain.on('fs:startDragAbs', (e, p: string) => {
    try {
      e.sender.startDrag({ file: mustLocate(store, p), icon: dragIcon() })
    } catch {}
  })

  h('preview', (id: string, rel: string) => previewData(abs(id, rel)))
  h('previewAbs', (p: string) => previewData(mustLocate(store, p)))
}
