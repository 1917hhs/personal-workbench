import { useEffect, useState } from 'react'
import { api, errMsg, useApp } from '../../lib'

// 智能体（AI）接入：MCP 开关、端口、令牌、操作记录

/** 智能体（AI）：本机 MCP 服务 */
export function AiSection() {
  const { data, saveSettings, setData, toast } = useApp()
  const s = data.settings
  const ai = s.ai
  const [status, setStatus] = useState<any>(null)
  const [log, setLog] = useState<any[]>([])
  const [client, setClient] = useState('generic')

  const refresh = () => {
    api.call('ai:status').then(setStatus)
    api.call('ai:log').then(setLog)
  }
  useEffect(() => {
    refresh()
    const off1 = api.on('ai:status', setStatus)
    const off2 = api.on('ai:action', () => api.call('ai:log').then(setLog))
    return () => {
      off1()
      off2()
    }
  }, [])
  useEffect(() => {
    const t = setTimeout(refresh, 400)
    return () => clearTimeout(t)
  }, [ai.level, ai.port, ai.token])

  const setAi = (patch: any) => saveSettings({ ...s, ai: { ...ai, ...patch } })
  const url = `http://127.0.0.1:${ai.port}/mcp`
  const token = ai.token || '（开启后自动生成）'

  const configs: Record<string, { name: string; tip: string; text: string }> = {
    generic: {
      name: 'Cursor / Cherry Studio / Trae / WorkBuddy 等',
      tip: '支持「Streamable HTTP」的客户端：在 MCP 设置里粘贴下面的 JSON（或分别填写 URL 和请求头）。',
      text: JSON.stringify({ mcpServers: { 'project-desk': { url, headers: { Authorization: `Bearer ${token}` } } } }, null, 2)
    },
    claudeDesktop: {
      name: 'Claude 桌面版',
      tip: '设置 → 开发者 → 编辑配置（claude_desktop_config.json），加入下面内容后重启 Claude。需要电脑上装有 Node.js。',
      text: JSON.stringify({ mcpServers: { 'project-desk': { command: 'npx', args: ['-y', 'mcp-remote', url, '--header', `Authorization: Bearer ${token}`] } } }, null, 2)
    },
    claudeCode: {
      name: 'Claude Code',
      tip: '在终端运行：',
      text: `claude mcp add --transport http project-desk ${url} --header "Authorization: Bearer ${token}"`
    },
    codex: {
      name: 'Codex',
      tip: '加到 ~/.codex/config.toml：',
      text: `[mcp_servers.project-desk]\ncommand = "npx"\nargs = ["-y", "mcp-remote", "${url}", "--header", "Authorization: Bearer ${token}"]`
    }
  }

  const levels: [string, string, string][] = [
    ['off', '关闭', '不对外开放'],
    ['read', '只读', '可以查看项目、读取文件内容和备忘录、资料库、通讯录，不能修改'],
    ['write', '可读写', '还可以整理项目文件夹（新建、移动、改名、移入回收站）、生成 Word / Excel、写备忘录、录入通讯录、资料库、询价回价和待办；每次修改都会提示，可以撤销']
  ]

  return (
    <>
      <h2>智能体（AI）</h2>
      <div className="desc">
        让 WorkBuddy、Codex、Claude、豆包、千问、Cursor、Cherry Studio 等支持 MCP 的 AI 助手直接使用个人工作台：查项目、读文件、按要求整理文件夹、归档资料、录入询价回价和待办。
        只接受本机（127.0.0.1）的连接，并且需要令牌；网页里的请求一律拒绝。
      </div>
      <div className="row" style={{ alignItems: 'stretch', marginBottom: 16 }}>
        {levels.map(([id, name, desc]) => (
          <div key={id} className={'card ai-level' + (ai.level === id ? ' on' : '')} onClick={() => setAi({ level: id })}>
            <div style={{ fontWeight: 600 }}>
              <input type="radio" readOnly checked={ai.level === id} /> {name}
            </div>
            <div className="faint" style={{ fontSize: 12, lineHeight: 1.6 }}>{desc}</div>
          </div>
        ))}
      </div>

      {ai.level !== 'off' && (
        <>
          <div className="row" style={{ marginBottom: 12 }}>
            <span className={'tag ' + (status?.running ? '' : 'red')} style={status?.running ? { background: '#dcfce7', color: '#166534' } : undefined}>
              {status?.running ? `运行中 · ${url}` : status?.error || '未运行'}
            </span>
          </div>
          <div className="grid2">
            <div className="field">
              <label>端口</label>
              <input type="number" className="input" defaultValue={ai.port} onBlur={(e) => Number(e.target.value) !== ai.port && setAi({ port: Math.min(65535, Math.max(1024, Number(e.target.value) || 17321)) })} />
            </div>
            <div className="field">
              <label>令牌（相当于密码，不要发给别人）</label>
              <div className="row">
                <div className="path-box" style={{ flex: 1 }}>{ai.token ? ai.token.slice(0, 6) + '••••••••' + ai.token.slice(-4) : '—'}</div>
                <button className="btn small" onClick={() => api.call('clipboard:text', ai.token).then(() => toast('令牌已复制'))}>复制</button>
                <button
                  className="btn small"
                  onClick={() => confirm('重新生成令牌后，已经配置好的 AI 客户端需要换成新令牌。继续？') && setAi({ token: '' })}
                >
                  重新生成
                </button>
              </div>
            </div>
          </div>

          <h2 style={{ fontSize: 14, marginTop: 8 }}>连接到 AI 客户端</h2>
          <div className="row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
            {Object.entries(configs).map(([id, c]) => (
              <button key={id} className={'btn small' + (client === id ? ' primary' : '')} onClick={() => setClient(id)}>
                {c.name}
              </button>
            ))}
          </div>
          <div className="desc">{configs[client].tip}</div>
          <pre className="code-box">{configs[client].text}</pre>
          <button className="btn small" onClick={() => api.call('clipboard:text', configs[client].text).then(() => toast('已复制，含令牌，请勿外传'))}>
            复制配置
          </button>

          <h2 style={{ fontSize: 14, marginTop: 20 }}>AI 操作记录</h2>
          <div className="desc">AI 助手做的每一次修改都记在这里。软件重启前可以撤销（移到回收站的文件请在系统回收站里还原）。完整记录保存在数据文件夹的 ai-log.json。</div>
          <div className="set-list">
            {log.length === 0 && <div className="set-item faint">还没有操作</div>}
            {log.map((a) => (
              <div key={a.id} className="set-item">
                <span className="faint" style={{ fontSize: 12, width: 130 }}>{new Date(a.time).toLocaleString('zh-CN')}</span>
                <span style={{ flex: 1, textDecoration: a.undone ? 'line-through' : undefined, color: a.undone ? 'var(--text-3)' : undefined }}>{a.summary}</span>
                {a.canUndo && !a.undone && (
                  <button
                    className="btn small"
                    onClick={async () => {
                      try {
                        const r = await api.call('ai:undo', a.id)
                        setLog(r.log)
                        setData(r.data)
                        toast('已撤销')
                      } catch (e) {
                        toast(errMsg(e))
                      }
                    }}
                  >
                    撤销
                  </button>
                )}
                {a.undone && <span className="faint" style={{ fontSize: 12 }}>已撤销</span>}
              </div>
            ))}
          </div>
        </>
      )}
    </>
  )
}
