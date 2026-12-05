// 主进程和界面共用的小工具（不依赖 Node / 浏览器）

/** 生成短 id：时间 + 随机数，按时间大致有序 */
export const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

/** 去掉文件 / 文件夹名里 Windows 不允许的字符 */
export const safeFileName = (s: string) => String(s || '').replace(/[\\/:*?"<>|]/g, '_')

/** 路径里的文件名（兼容 \ 和 /） */
export const baseName = (p: string) => String(p || '').split(/[\\/]/).pop() || ''

/** 回价折合 USD：币种是 USD 直接用；填了汇率（1 单位币种 = 多少 USD）就换算，否则算不出 */
export const toUsd = (q: any) => (q.currency === 'USD' ? Number(q.amount) : q.rate ? Number(q.amount) * Number(q.rate) : null)
