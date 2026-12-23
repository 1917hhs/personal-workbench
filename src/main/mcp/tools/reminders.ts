import type { Store } from '../../store'
import type { Ctx } from '../ctx'
import type { Tool } from '../core'
import { remindersNow } from '../../reminders'
import { reminderDigest } from '../../../shared/reminders'
import { ymd } from '../../../shared/util'

// 提醒中心（只读）：AI 助手也查得到今天有什么要跟进的
export default function remindersTools(store: Store, c: Ctx): Tool[] {
  return [
    {
      name: 'get_reminders',
      description: '查看个人工作台「提醒中心」的今日提醒：待办/回价截止、发出多天未回价的单位、报价有效期、待核实回价、快到期的供应商资料。只读，不修改数据。默认今天。',
      inputSchema: c.obj({ today: { ...c.str, description: '可选，YYYY-MM-DD；不传按电脑今天' } }, []),
      run: ({ today }) => {
        const t = today && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : ymd()
        return reminderDigest(remindersNow(store, t), t)
      }
    }
  ]
}
