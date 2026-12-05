import { useState } from 'react'
import { uid, useApp } from '../lib'
import { Empty, Modal } from '../ui'
import { CostRec, SIGNED } from './costs/shared'
import { CostDetail } from './costs/CostDetail'
import { ContractLedger } from './costs/ContractLedger'

// 履约成本：在履约项目按合同包对比「责任成本」和「签订价（实际招标成本）」，可选填对业主的收入看毛利。
// 每个项目一条记录：合同包列表 + 一套汇率（1 USD = ? 外币），所有金额可以换算成任一币种显示。

export default function Costs({ focusId }: { focusId?: string }) {
  const { data, saveItem, deleteItem } = useApp()
  const recs: CostRec[] = data.costs || []
  const [sel, setSel] = useState<string | null>(focusId || recs[0]?.projectId || null)
  const [adding, setAdding] = useState(false)
  const [openPkg, setOpenPkg] = useState<string | null>(null) // 从台账点进来时直接打开这个合同包
  const rec = recs.find((r) => r.projectId === sel)
  const signedCount = recs.reduce((s, r) => s + (r.packages || []).filter((k) => SIGNED.includes(k.status || '')).length, 0)

  // 左侧：已建立成本表的项目，按进行中的优先
  const projOf = (id: string) => data.projects.find((p) => p.id === id)
  const list = recs
    .map((r) => ({ r, p: projOf(r.projectId) }))
    .filter((x) => x.p)
    .sort((a, b) => Number(b.p!.status === '进行中') - Number(a.p!.status === '进行中'))
  const candidates = data.projects.filter((p) => !recs.some((r) => r.projectId === p.id))

  const addProject = async (projectId: string) => {
    setAdding(false)
    if (!projectId) return
    await saveItem('costs', { id: uid(), projectId, displayCurrency: 'USD', rates: {}, packages: [] })
    setSel(projectId)
  }

  return (
    <>
      <div className="topbar">
        <h1>履约成本</h1>
        <span className="faint" style={{ fontSize: 12 }}>按合同包对比责任成本与签订价，看节超和利润</span>
        <span className="spacer" />
        <button className="btn primary" onClick={() => setAdding(true)} disabled={!candidates.length}>+ 添加项目</button>
      </div>
      <div className="lib-wrap">
        <div className="lib-types" style={{ width: 240 }}>
          {list.length > 0 && (
            <div className={'tpl-item cost-ledger-item' + (sel === '__ledger' ? ' on' : '')} onClick={() => setSel('__ledger')}>
              <b>📒 合同台账</b>
              <div className="faint" style={{ fontSize: 11 }}>所有项目已签合同 {signedCount} 个 · 按国别看招标编号</div>
            </div>
          )}
          {list.length === 0 && <div className="faint" style={{ fontSize: 12, padding: 8, lineHeight: 1.7 }}>点右上角「+ 添加项目」，选一个在履约的项目，再把签了的合同一个个加进来。</div>}
          {list.map(({ r, p }) => {
            const n = (r.packages || []).length
            return (
              <div key={r.id} className={'tpl-item' + (sel === r.projectId ? ' on' : '')} onClick={() => setSel(r.projectId)}>
                <b style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p!.name}</b>
                <div className="faint" style={{ fontSize: 11 }}>
                  {n} 个合同包 · {p!.status || ''}
                </div>
              </div>
            )
          })}
        </div>
        <div className="lib-list">
          {sel === '__ledger' ? (
            <ContractLedger
              recs={recs}
              onOpen={(projectId, pkgId) => {
                setOpenPkg(pkgId)
                setSel(projectId)
              }}
            />
          ) : rec && projOf(rec.projectId) ? (
            <CostDetail key={rec.id} rec={rec} allRecs={recs} openPkgId={openPkg} onOpened={() => setOpenPkg(null)} onRemove={async () => {
              if (!confirm(`从履约成本里移除「${projOf(rec.projectId)!.name}」？（只删这张成本表，不动项目和文件）`)) return
              await deleteItem('costs', rec.id)
              setSel(null)
            }} />
          ) : (
            <Empty title={list.length ? '选左边的一个项目' : '还没有履约项目'} text="把在履约项目的每个合同包（分包、采购合同）列出来：责任成本、签订价、币种，确认汇率后统一换算，一眼看出节约还是超支。">
              {candidates.length > 0 && <button className="btn primary" onClick={() => setAdding(true)}>+ 添加项目</button>}
            </Empty>
          )}
        </div>
      </div>
      {adding && (
        <Modal title="添加履约项目" width={420} onClose={() => setAdding(false)}>
          <div className="faint" style={{ fontSize: 12, marginBottom: 8 }}>选一个项目，为它建一张责任成本表。</div>
          <div className="cost-pick">
            {[...candidates]
              .sort((a, b) => Number(b.status === '进行中') - Number(a.status === '进行中'))
              .map((p) => (
                <button key={p.id} className="cost-pick-row" onClick={() => addProject(p.id)}>
                  <span>{p.name}</span>
                  <span className="faint">{p.status || ''}</span>
                </button>
              ))}
          </div>
        </Modal>
      )}
    </>
  )
}
