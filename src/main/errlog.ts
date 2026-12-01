import { app } from 'electron'
import fs from 'fs'
import path from 'path'

// 错误日志：主进程、界面、AI 接口里没接住的错误都记到这里，出问题时能翻出来看是哪一步坏的。
// 放在软件自己的日志文件夹（不进工作台数据，不会被同步、备份带走）；超过 1 MB 时把旧的改名留一份。

export const errorLogPath = () => path.join(app.getPath('logs'), 'error.log')

export function logError(where: string, e: unknown) {
  try {
    const file = errorLogPath()
    fs.mkdirSync(path.dirname(file), { recursive: true })
    try {
      if (fs.statSync(file).size > 1024 * 1024) fs.renameSync(file, file.replace(/\.log$/, '.old.log'))
    } catch {}
    const err = e as any
    const text = err?.stack || err?.message || (typeof e === 'string' ? e : JSON.stringify(e))
    fs.appendFileSync(file, `[${new Date().toLocaleString('zh-CN', { hour12: false })}] ${where}\n${String(text).slice(0, 4000)}\n\n`, 'utf8')
  } catch {}
}

/** 最近的错误（设置页「错误日志」里看） */
export function readErrorLog(maxChars = 20000) {
  try {
    const t = fs.readFileSync(errorLogPath(), 'utf8')
    return t.length > maxChars ? '……（只显示最近的部分）\n' + t.slice(-maxChars) : t
  } catch {
    return ''
  }
}
