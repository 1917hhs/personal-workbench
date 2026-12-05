
// 文件预览（图片、PDF、视频、文本、Office 转成的 HTML）

export function Preview({ p, ext }: { p: any; ext: string }) {
  if (!p || p.kind === 'loading') return <div className="faint">正在生成预览…</div>
  if (p.kind === 'error')
    return (
      <div className="faint" title={p.error}>
        无法预览：文件可能损坏，或不是标准格式。双击用默认程序打开。
      </div>
    )
  if (p.kind === 'image') return <div className="preview"><img src={p.url} /></div>
  if (p.kind === 'pdf') return <div className="preview"><iframe src={p.url} /></div>
  if (p.kind === 'video') return <div className="preview"><video src={p.url} controls /></div>
  if (p.kind === 'audio') return <audio src={p.url} controls style={{ width: '100%' }} />
  if (p.kind === 'text') return <div className="preview"><pre>{p.text}</pre></div>
  if (p.kind === 'html')
    return (
      <div className="preview">
        {p.note && <div className="faint" style={{ padding: '6px 10px' }}>{p.note}</div>}
        <div className="html" dangerouslySetInnerHTML={{ __html: p.html }} />
      </div>
    )
  if (['dwg', 'dxf', 'dwf'].includes(ext)) return <div className="faint">图纸文件不在软件内预览，双击用 CAD 打开。</div>
  return <div className="faint">这种格式暂不支持预览，双击用默认程序打开。</div>
}
