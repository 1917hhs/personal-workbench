// 供应商入库资料清单（界面和 AI 接口共用）
//
// 「入库资料」和「供应商资料」不是一回事：
// - 入库资料 = 按资料库「入库资料模板」要交的那几样：营业执照、分供方资料审查表、（劳务分包）分供方实地考察报告；
// - 其他资料 = 公司简介、宣传册、体系认证、业绩证明等，有用但不算入库资料。

/** 入库资料对应的资料类型。营业执照只认政府登记机关出具的执照（土耳其 = Ticaret Sicil Tasdiknamesi）；
 *  旧的「工商注册」类型里混着商会证明、公报、税务证明，不再算营业执照 */
export const ONBOARD_ITEMS = [
  { key: 'license', label: '营业执照', types: ['营业执照'] },
  { key: 'review', label: '分供方资料审查表', types: ['分供方资料审查表'] },
  { key: 'visit', label: '分供方实地考察报告', types: ['实地考察报告', '分供方实地考察报告'] }
] as const

/** 资料类型是否属于入库资料 */
export const isOnboardType = (t?: string) => ONBOARD_ITEMS.some((x) => (x.types as readonly string[]).includes(t || ''))

/** 资料类型选项里至少要有的几项 */
export const ONBOARD_DOC_TYPES = ['营业执照', '分供方资料审查表', '实地考察报告']

export const isLabor = (c: any) => c?.role === '劳务分包商' || (c?.specialties || []).includes('劳务')
export const isTurkish = (c: any) => c?.regCountry === '土耳其'

export interface OnboardCheck {
  key: string
  label: string
  /** required = 必须；optional = 可以不做 */
  need: 'required' | 'optional'
  done: boolean
  docIds: string[]
  hint?: string
}

/** 一家供应商的入库资料清单：要哪几样、已经有哪几样 */
export function onboardingChecklist(c: any): OnboardCheck[] {
  if (!c || (c.unitType && c.unitType !== '供应商')) return []
  const docs: any[] = c.docs || []
  const out: OnboardCheck[] = []
  for (const it of ONBOARD_ITEMS) {
    let need: OnboardCheck['need'] = 'required'
    let hint = ''
    if (it.key === 'license') hint = isTurkish(c) ? '必须有；土耳其公司只认贸易登记处出具的商事登记证明（Ticaret Sicil Tasdiknamesi），商会证明、公报、税务证明不算' : '必须有；只认政府登记机关出具的执照'
    if (it.key === 'review') hint = isTurkish(c) ? '土耳其公司可以用土耳其语版（Tedarikçi Bilgi ve Belge İnceleme Formu）' : ''
    if (it.key === 'visit') {
      if (isLabor(c)) hint = '劳务分包必须实地考察'
      else if (c.category === '分包类') (need = 'optional'), (hint = '专业分包可以不做')
      else continue
    }
    const ids = docs.filter((d) => (it.types as readonly string[]).includes(d.type)).map((d) => d.id)
    out.push({ key: it.key, label: it.label, need, done: ids.length > 0, docIds: ids, hint })
  }
  return out
}

/** 还缺的必需项名称 */
export const onboardingMissing = (c: any) => onboardingChecklist(c).filter((x) => x.need === 'required' && !x.done).map((x) => x.label)
