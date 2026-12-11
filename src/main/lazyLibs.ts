import type * as XlsxNS from 'xlsx'
import type * as MammothNS from 'mammoth'

// 体积大、只在预览 / 导出 / AI 读文件时才用到的库：第一次用到时再加载，不拖慢软件启动

let xlsxMod: typeof XlsxNS | undefined
let mammothMod: typeof MammothNS | undefined

/** Excel 读写（SheetJS） */
export const xlsx = (): typeof XlsxNS => (xlsxMod ??= require('xlsx'))

/** Word（.docx）转 HTML / 纯文本 */
export const mammoth = (): typeof MammothNS => (mammothMod ??= require('mammoth'))
