// 主进程和界面共用的小工具（不依赖 Node / 浏览器）

/** 生成短 id：时间 + 随机数，按时间大致有序 */
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/** 去掉文件 / 文件夹名里 Windows 不允许的字符 */
export const safeFileName = (s: string) => String(s || '').replace(/[\\/:*?"<>|]/g, '_')

/** 路径里的文件名（兼容 \ 和 /） */
export const baseName = (p: string) => String(p || '').split(/[\\/]/).pop() || ''

const p2 = (n: number) => String(n).padStart(2, '0')

/** 本地日期 YYYY-MM-DD（不要用 toISOString：那是 UTC，北京时间 0–8 点会算成前一天） */
export function ymd(d: Date = new Date()) {
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`
}

/** 回价折合 USD：币种是 USD 直接用；填了汇率（1 单位币种 = 多少 USD）就换算，否则算不出 */
export const toUsd = (q: any) => (q.currency === 'USD' ? Number(q.amount) : q.rate ? Number(q.amount) * Number(q.rate) : null)
