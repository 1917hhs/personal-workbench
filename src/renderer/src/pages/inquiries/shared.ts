

// 询价页面各部分共用的常量和小工具

export const INQ = {
  status: ['编制中', '询价中', '比价中', '已定标', '取消'],
  sendStatus: ['已发送', '已回价', '未回复', '放弃报价'],
  channels: ['邮件', '微信', 'WhatsApp', '电话', '现场', '其他'],
  tax: ['含税', '不含税', '未说明']
}

export const statusCls = (s: string) => (s === '已定标' ? 'good' : s === '取消' ? '' : s === '比价中' ? 'amber' : '')

export const money = (n: any) => (n === null || n === undefined || n === '' ? '' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }))
/** 折合 USD：填了汇率（1 单位币种 = 多少 USD）就换算；币种本身是 USD 直接用 */
