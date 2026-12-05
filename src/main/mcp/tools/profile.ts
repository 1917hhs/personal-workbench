import type { Store } from '../../store'
import { getProfile, profileMarkdown, revertChange, saveSection } from '../../profile'
import { record, session, type Tool } from '../core'
import type { Ctx } from '../ctx'

// 用户档案（先读）
export default function profileTools(store: Store, c: Ctx): Tool[] {
  const { str, obj } = c
  return [
    {
      name: 'get_user_profile',
      description: '【开始工作前先调用】读取用户档案：用户的角色、工作习惯、询价与定标流程、文件命名规则、比价与汇报口径、偏好与禁忌。按档案里的做法协助用户。',
      inputSchema: obj({}),
      run: () => profileMarkdown(store)
    },
    {
      name: 'update_user_profile',
      write: true,
      description:
        '修改用户档案的一节（没有这一节就新建）。在对话中发现用户新的工作习惯、流程或偏好，并且用户认可时使用。mode=append 在该节末尾追加，mode=replace 用 content 替换整节。被用户锁定的节不能改。每次修改用户都能看到并撤销。',
      inputSchema: obj(
        {
          section: { ...str, description: '节标题，如「询价与定标流程」「偏好与禁忌」' },
          content: { ...str, description: '要写入的内容（Markdown）' },
          mode: { type: 'string', enum: ['append', 'replace'], description: '默认 append' }
        },
        ['section', 'content']
      ),
      run: ({ section, content, mode }) => {
        const cur = getProfile(store).sections.find((s) => s.title === String(section).trim())
        const body = mode === 'replace' || !cur ? String(content) : `${cur.body.trimEnd()}\n${String(content)}`
        const { change } = saveSection(store, { id: cur?.id, title: String(section).trim(), body }, session.clientName || 'AI 助手')
        if (!change) return '内容没有变化'
        record(store, 'update_user_profile', `修改了用户档案「${change.title}」`, () => {
          revertChange(store, change.id)
        })
        return `已更新用户档案「${change.title}」`
      }
    },
  ]
}
