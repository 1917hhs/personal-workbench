// 主要数据的结构（主进程存盘、界面显示、AI 接口共用）。
// 日期都是 YYYY-MM-DD 文本，时间戳是 ISO 文本；金额是数字，没填是 null。
// 旧数据里可能缺字段，读的时候要有默认值（store.ts 的 sanitize 会补数组字段）。

/** 所有记录都有的字段 */
export interface Rec {
  id: string
  createdAt?: string
  updatedAt?: string
  /** 从飞书多维表格导入时的记录 id */
  larkId?: string
}

// ---------- 项目 ----------
export interface ProjectLead {
  role: string
  name: string
}
export interface Project extends Rec {
  name: string
  code?: string
  client?: string
  location?: string
  description?: string
  /** 阶段 id（设置 → 项目阶段） */
  stage?: string
  status?: string
  /** 旧字段，新数据用 leads */
  owner?: string
  leads?: ProjectLead[]
  members?: any[]
  /** 项目联系人：通讯录里的人 + 在这个项目里的角色 */
  contacts?: { contactId: string; role: string }[]
  startDate?: string
  deadline?: string
  progress?: number | null
  parentId?: string | null
  /** 项目文件夹 */
  rootPath?: string
  /** 项目文件夹的身份（卷序列号 + 文件号），文件夹改名 / 挪动后靠它找回 */
  rootId?: string
  templateId?: string
  starred?: boolean
  /** 锁定：文件只能看，不能改（readonly：锁定时把文件设成了只读） */
  locked?: { at: string; note: string; readonly: boolean } | null
  /** 地图上的位置和范围（多边形顶点 [纬度, 经度]） */
  lat?: number | null
  lng?: number | null
  boundary?: [number, number][]
}

// ---------- 待办 ----------
export interface Todo extends Rec {
  title: string
  due?: string | null
  projectId?: string | null
  done: boolean
  doneAt?: string
  starred?: boolean
  priority?: string
  note?: string
  files?: FileLink[]
}

// ---------- 通讯录 / 单位 ----------
export interface Contact extends Rec {
  name: string
  companyId?: string | null
  /** 单位名（跟着所属单位走，搜索用） */
  org?: string
  title?: string
  phone?: string
  email?: string
  note?: string
  tags?: string[]
  primary?: boolean
}

/** 单位的入库资料（营业执照、体系认证……） */
export interface CompanyDoc {
  id: string
  larkId?: string
  type: string
  name: string
  verify?: string
  files?: string[]
  certNo?: string
  issuer?: string
  issueDate?: string
  expireDate?: string
  scope?: string
  countries?: string[]
  note?: string
}
/** 单位的项目经验 / 业绩 */
export interface CompanyExperience {
  id: string
  larkId?: string
  projectName: string
  owner?: string
  country?: string
  city?: string
  amount?: number | null
  currency?: string
  role?: string
  scope?: string
  start?: string
  end?: string
  files?: string[]
}
export interface Company extends Rec {
  name: string
  enName?: string
  shortName?: string
  /** 供应商 / 业主 / 设计咨询…… */
  unitType?: string
  category?: string
  role?: string
  /** 入库状态 */
  status?: string
  stage?: string
  grade?: string
  specialties?: string[]
  serviceCountries?: string[]
  regCountry?: string
  country?: string
  city?: string
  address?: string
  phone?: string
  email?: string
  website?: string
  whatsapp?: string
  products?: string
  source?: string
  evalDate?: string
  strengthScore?: number | null
  coopScore?: number | null
  evaluator?: string
  evalBasis?: string
  note?: string
  docs?: CompanyDoc[]
  experience?: CompanyExperience[]
}

// ---------- 询价 ----------
export interface InquiryVersion {
  id: string
  larkId?: string
  version: number
  date: string
  author?: string
  summary?: string
  files?: string[]
  /** 当前版本 / 已作废 */
  status?: string
}
/** 和一家单位的一条往来记录（邮件、电话、微信……） */
export interface SendLog {
  id: string
  date: string
  time?: string
  channel?: string
  /** 发 / 收 */
  dir?: string
  who?: string
  addr?: string
  content?: string
}
/** 发包：询价发给了哪家 */
export interface InquirySend {
  id: string
  larkId?: string
  code?: string
  companyId: string
  date: string
  channel?: string
  deadline?: string
  /** 已发送 / 已回价 / 未回复 / 放弃报价 */
  status?: string
  note?: string
  log?: SendLog[]
}
/** 一家单位的一轮回价 */
export interface Quote {
  id: string
  companyId: string
  sendId?: string
  round: number
  date: string
  /** 不含税净价 */
  amount: number
  currency: string
  /** 1 单位币种 = 多少 USD */
  rate?: number | string
  tax?: string
  taxRate?: number
  amountWithTax?: number
  leadDays?: number | string
  payment?: string
  validTo?: string
  versionNo?: number
  quoteNo?: string
  scopeNote?: string
  deviation?: string
  channel?: string
  /** 待核实 / 已核实 */
  verify?: string
  issues?: string
  note?: string
  files?: string[]
}
export interface Inquiry extends Rec {
  name: string
  projectId?: string | null
  projectName?: string
  discipline?: string
  status?: string
  currency?: string
  startDate?: string
  deadline?: string
  buyer?: string
  location?: string
  scope?: string
  conclusion?: string
  /** 控制价 / 测算价（不含税，询价币种） */
  budget?: number | null
  budgetNote?: string
  /** 投标询价 / 履约采购 */
  purpose?: string
  method?: string
  supplyType?: string
  awardCount?: number
  entryDate?: string
  awardedCompanyId?: string | null
  starred?: boolean
  versions?: InquiryVersion[]
  sends?: InquirySend[]
  quotes?: Quote[]
}

// ---------- 资料库 ----------
export interface LibraryItem extends Rec {
  name: string
  code?: string
  /** 类型 id（类型 = 资料库的顶层文件夹） */
  type?: string
  date?: string
  tags?: string[]
  /** 现行 / 待实施 / 已废止 */
  status?: string
  supersededBy?: string
  note?: string
  /** 复制进来的：资料库文件夹里的相对路径（/ 分隔） */
  file: string
  /** 引用：原文件的完整路径（不复制） */
  ref?: string
  /** 引用挂在资料库哪个文件夹 */
  dir?: string
  size?: number
}

// ---------- 流程 ----------
export interface FlowPerson {
  name: string
  role: string
  /** 通讯录里的人 */
  contactId?: string
}
export interface FlowAttachment {
  name: string
  required: boolean
  note: string
  /** 引用资料库 / 项目里的模板文件（data-ref、data-id… 同备忘录里的引用） */
  ref?: Record<string, string>
}
export interface FlowNode {
  id: string
  type: 'step' | 'group' | 'title'
  x: number
  y: number
  w: number
  h: number
  label: string
  color?: string
  approvers: FlowPerson[]
  attachments: FlowAttachment[]
  duration: string
  note: string
}
export interface FlowEdge {
  id: string
  from: string
  to: string
  label: string
  approvers: FlowPerson[]
  attachments: FlowAttachment[]
  note: string
}
export interface Flow extends Rec {
  name: string
  desc: string
  /** 分类（如「中建沙特」）：流程列表按它分组、可收起；空 = 未分类 */
  category?: string
  nodes: FlowNode[]
  edges: FlowEdge[]
}

// ---------- 履约成本 ----------
export interface Money {
  amount?: number | null
  currency?: string
}
/** 待办 / 成本里关联的文件或文件夹（libId：来自资料库） */
export interface FileLink {
  path: string
  name: string
  dir?: boolean
  libId?: string
}
/** 一个合同包 */
export interface CostPackage {
  id: string
  name: string
  companyId?: string | null
  contractNo?: string
  signDate?: string
  status?: string
  /** 责任成本 */
  budget?: Money
  /** 签订价（实际招标成本） */
  contract?: Money
  /** 对应收入（可选） */
  income?: Money
  inquiryId?: string | null
  /** 按合同包换算时用的汇率方案，空 = 默认方案 */
  rateSetId?: string | null
  files?: FileLink[]
  note?: string
  // 招采过程（参照公司「招标台账」）
  /** 品类：劳务 / 物资 / 设备 / 专业分包… */
  category?: string
  /** 招标方式 */
  method?: string
  /** 招标编号 */
  bidNo?: string
  /** 单位性质：中资 / 属地 */
  nature?: string
  /** 招采申请（招标请示）审批完成 */
  applyDate?: string
  /** 采购文件审批完成 */
  docDate?: string
  /** 招标文件发出 */
  tenderDate?: string
  /** 开标 */
  openDate?: string
  /** 定标审批完成 */
  awardDate?: string
  /** 经办人 */
  handler?: string
  /** 超支 / 亏损原因分析 */
  reason?: string
  /** 给分包 / 供应商的结算记录（期中付款证书等），按期次一条 */
  settlements?: Settlement[]
}
/**
 * 一次结算（如期中付款证书 IPC）。金额都是这张结算单的币种；
 * 本期净额 = 累计完成 + 累计变更 − 累计保留金 − 累计扣款 − 以前已付；本期应付 = 本期净额 + 增值税 − 增值税预扣
 */
export interface Settlement {
  id: string
  /** 期次 / 编号，如 IPC02 */
  no?: string
  /** 结算日期 */
  date?: string
  currency?: string
  /** 累计完成产值（不含税，合同内） */
  cumDone?: number | null
  /** 累计变更（不含税，可为负） */
  variation?: number | null
  /** 最终结算：这一期的累计结算就是合同包的结算价，成本对比按它算 */
  final?: boolean
  /** 累计扣留保留金 */
  retention?: number | null
  /** 累计扣回预付款及其他扣款 */
  deduct?: number | null
  /** 以前累计已付（不含税） */
  prevPaid?: number | null
  /** 本期结算净额（不含税） */
  net?: number | null
  /** 本期增值税 */
  vat?: number | null
  /** 增值税预扣（正数，从应付里扣掉） */
  withholding?: number | null
  /** 本期应付（含税） */
  payable?: number | null
  files?: FileLink[]
  note?: string
}
/** 一套汇率：1 USD = r 外币 */
export interface RateSet {
  id: string
  date?: string
  note?: string
  rates: Record<string, number>
}
/** 一个项目的履约成本表。rates / rateDate 始终同步为当前方案的内容（老数据只有这两个字段时当作一套方案） */
export interface Cost extends Rec {
  projectId: string
  displayCurrency?: string
  rates?: Record<string, number>
  rateDate?: string
  rateSets?: RateSet[]
  rateSetId?: string
  rateMode?: 'unified' | 'pkg'
  /** 国别（招标编号在同一国别内连续编号） */
  country?: string
  packages?: CostPackage[]
}

// ---------- 其他 ----------
export interface Sticky extends Rec {
  text?: string
  color?: string
}
/** 一段专注（番茄钟）记录 */
export interface FocusSession extends Rec {
  start?: string
  end?: string
  minutes?: number
  projectId?: string | null
  todoId?: string | null
  note?: string
}
