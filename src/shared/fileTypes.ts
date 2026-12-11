// 文件分类（按扩展名）：主进程的预览、界面的图标颜色和筛选共用一份

export const FILE_CATS: { id: string; name: string; exts: string[]; color: string }[] = [
  { id: 'doc', name: '文档', exts: ['doc', 'docx', 'wps', 'txt', 'md', 'rtf', 'odt'], color: '#2563eb' },
  { id: 'sheet', name: '表格', exts: ['xls', 'xlsx', 'xlsm', 'csv', 'et', 'ods'], color: '#16a34a' },
  { id: 'pdf', name: 'PDF', exts: ['pdf', 'ofd'], color: '#dc2626' },
  { id: 'drawing', name: '图纸', exts: ['dwg', 'dxf', 'dwf', 'rvt', 'skp', '3dm', 'shp', 'kml', 'kmz', 'geojson'], color: '#7c3aed' },
  { id: 'image', name: '图片', exts: ['jpg', 'jpeg', 'png', 'gif', 'bmp', 'tif', 'tiff', 'webp', 'svg', 'heic'], color: '#0891b2' },
  { id: 'video', name: '视频', exts: ['mp4', 'mov', 'avi', 'mkv', 'wmv', 'webm', 'mp3', 'wav', 'm4a'], color: '#db2777' }
]

/** 扩展名（小写、不带点），没有返回空字符串 */
export function extOf(name: string) {
  const i = name.lastIndexOf('.')
  return i < 0 ? '' : name.slice(i + 1).toLowerCase()
}
