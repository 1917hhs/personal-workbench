import fs from 'fs'
import os from 'os'
import path from 'path'
import { unzipSync } from 'fflate'
import { createExtractorFromData } from 'node-unrar-js'

// 压缩包（zip / rar）：给 AI 列出里面的文件，或者取出其中一个文件读文字。
// 公司发的制度、招标文件经常打成 rar，不解压也能直接读。

export const ARCHIVE_EXT = ['zip', 'rar']

export type Entry = { name: string; size: number; dir: boolean }

/** zip 里没标 UTF-8 的文件名多半是 GBK（Windows 中文系统打的包），fflate 按 latin1 解出来，这里转回来 */
const fixZipName = (n: string) => {
  if (!/[\u0080-ÿ]/.test(n)) return n
  try {
    return new TextDecoder('gbk', { fatal: true }).decode(Buffer.from(n, 'latin1'))
  } catch {
    return n
  }
}

const isDir = (n: string) => n.endsWith('/') || n.endsWith('\\')
const clean = (n: string) => n.replace(/\\/g, '/').replace(/\/+$/, '')

async function rarExtractor(abs: string) {
  const data = fs.readFileSync(abs)
  return createExtractorFromData({ data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer })
}

export async function listArchive(abs: string): Promise<Entry[]> {
  const ext = path.extname(abs).slice(1).toLowerCase()
  if (ext === 'zip') {
    // filter 返回 false 时不解压，但能拿到文件名和大小
    const out: Entry[] = []
    unzipSync(fs.readFileSync(abs), {
      filter: (f) => {
        out.push({ name: clean(fixZipName(f.name)), size: f.originalSize, dir: isDir(f.name) })
        return false
      }
    })
    return out
  }
  const ex = await rarExtractor(abs)
  const list = ex.getFileList()
  return [...list.fileHeaders].map((h) => ({ name: clean(h.name), size: h.unpSize, dir: h.flags.directory }))
}

/** 把压缩包里的一个文件解到临时文件夹，返回临时文件路径（用完由调用方删除） */
export async function extractEntry(abs: string, inner: string): Promise<string> {
  const ext = path.extname(abs).slice(1).toLowerCase()
  const want = clean(inner)
  let data: Uint8Array | null = null
  if (ext === 'zip') {
    const got = unzipSync(fs.readFileSync(abs), { filter: (f) => clean(fixZipName(f.name)) === want })
    data = Object.values(got)[0] || null
  } else {
    const ex = await rarExtractor(abs)
    const r = ex.extract({ files: (h) => clean(h.name) === want })
    for (const f of r.files) if (f.extraction) data = f.extraction
  }
  if (!data) throw new Error(`压缩包里没有「${inner}」。先不带 inner 读一次，看文件清单`)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-arc-'))
  const out = path.join(dir, path.basename(want))
  fs.writeFileSync(out, data)
  return out
}

export function archiveListing(entries: Entry[]) {
  const files = entries.filter((e) => !e.dir)
  const kb = (n: number) => (n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB')
  return (
    `这是压缩包，共 ${files.length} 个文件。要读其中一个，再调用一次并传 inner = 下面的路径：\n` +
    files.map((e) => `- ${e.name}（${kb(e.size)}）`).join('\n')
  )
}
