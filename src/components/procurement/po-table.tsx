'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { deletePurchaseOrder, updatePOStatus } from '@/app/actions/purchase-orders'
import { Trash2, Send, CheckCircle, XCircle, FileCheck, Printer } from 'lucide-react'

interface PurchaseOrder {
  id: string
  poNumber: string
  status: string
  orderDate: Date
  totalAmount: number | { toNumber: () => number }
  vendor: { companyName: string }
  _count?: { lineItems: number; goodsReceipts: number }
}

const getAmount = (amt: number | { toNumber: () => number }): number => typeof amt === 'number' ? amt : amt?.toNumber?.() || 0

export function POTable({ orders }: { orders: PurchaseOrder[] }) {
  const [processingId, setProcessingId] = useState<string | null>(null)
  const router = useRouter()

  const statusColors: Record<string, string> = {
    DRAFT: 'text-zinc-500 bg-zinc-500/10',
    PENDING_APPROVAL: 'text-yellow-400 bg-yellow-400/10',
    REJECTED: 'text-red-400 bg-red-400/10',
    SENT: 'text-blue-400 bg-blue-400/10',
    CONFIRMED: 'text-purple-400 bg-purple-400/10',
    PARTIAL: 'text-yellow-400 bg-yellow-400/10',
    RECEIVED: 'text-green-400 bg-green-400/10',
    CANCELLED: 'text-red-400 bg-red-400/10',
  }

  async function handleStatusChange(id: string, status: string, rejectionReason?: string) {
    setProcessingId(id)
    try { await updatePOStatus(id, status, rejectionReason); router.refresh() }
    catch (err) { alert(err instanceof Error ? err.message : 'Failed') }
    finally { setProcessingId(null) }
  }

  async function handleReject(id: string) {
    const reason = prompt('Why is this purchase order being rejected?')
    if (!reason?.trim()) return
    await handleStatusChange(id, 'REJECTED', reason)
  }

  async function handleDelete(id: string) {
    if (!confirm('Delete this purchase order?')) return
    setProcessingId(id)
    try { await deletePurchaseOrder(id); router.refresh() }
    catch (err) { alert(err instanceof Error ? err.message : 'Failed') }
    finally { setProcessingId(null) }
  }

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
      <table className="w-full">
        <thead>
          <tr className="border-b border-zinc-800 bg-zinc-900">
            <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase">PO #</th>
            <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase">Vendor</th>
            <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase">Date</th>
            <th className="px-6 py-3 text-right text-xs font-medium text-zinc-500 uppercase">Total</th>
            <th className="px-6 py-3 text-left text-xs font-medium text-zinc-500 uppercase">Status</th>
            <th className="px-6 py-3 text-right text-xs font-medium text-zinc-500 uppercase">Actions</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-zinc-800">
          {orders.map((po) => (
            <tr key={po.id} className="hover:bg-zinc-800/30 transition-colors">
              <td className="px-6 py-4">
                <p className="text-sm font-medium text-white font-mono">{po.poNumber}</p>
                <p className="text-xs text-zinc-500">{po._count?.lineItems || 0} items</p>
              </td>
              <td className="px-6 py-4"><span className="text-sm text-zinc-400">{po.vendor.companyName}</span></td>
              <td className="px-6 py-4"><span className="text-sm text-zinc-400">{new Date(po.orderDate).toLocaleDateString()}</span></td>
              <td className="px-6 py-4 text-right"><span className="text-sm text-white font-mono">${getAmount(po.totalAmount).toLocaleString()}</span></td>
              <td className="px-6 py-4"><span className={`inline-flex items-center px-2 py-1 rounded-full text-xs font-medium ${statusColors[po.status]}`}>{po.status}</span></td>
              <td className="px-6 py-4 text-right">
                <div className="flex justify-end gap-1">
                  <Link href={`/print/purchase-order/${po.id}`} target="_blank" className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-700 hover:text-white transition-colors" title="Print / Save PDF">
                    <Printer className="h-4 w-4" />
                  </Link>
                  {(po.status === 'DRAFT' || po.status === 'REJECTED') && (
                    <button onClick={() => handleStatusChange(po.id, 'PENDING_APPROVAL')} disabled={processingId === po.id} className="rounded-lg p-1.5 text-zinc-500 hover:bg-blue-600/20 hover:text-blue-400 transition-colors disabled:opacity-50" title="Submit for approval">
                      <Send className="h-4 w-4" />
                    </button>
                  )}
                  {po.status === 'PENDING_APPROVAL' && (
                    <>
                      <button onClick={() => handleStatusChange(po.id, 'SENT')} disabled={processingId === po.id} className="rounded-lg p-1.5 text-zinc-500 hover:bg-green-600/20 hover:text-green-400 transition-colors disabled:opacity-50" title="Approve and send to vendor">
                        <FileCheck className="h-4 w-4" />
                      </button>
                      <button onClick={() => handleReject(po.id)} disabled={processingId === po.id} className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-600/20 hover:text-red-400 transition-colors disabled:opacity-50" title="Reject">
                        <XCircle className="h-4 w-4" />
                      </button>
                    </>
                  )}
                  {(po.status === 'SENT' || po.status === 'CONFIRMED') && (
                    <button onClick={() => handleStatusChange(po.id, 'RECEIVED')} disabled={processingId === po.id} className="rounded-lg p-1.5 text-zinc-500 hover:bg-green-600/20 hover:text-green-400 transition-colors disabled:opacity-50" title="Mark Received">
                      <CheckCircle className="h-4 w-4" />
                    </button>
                  )}
                  {!['RECEIVED', 'CANCELLED', 'PENDING_APPROVAL'].includes(po.status) && (
                    <button onClick={() => handleStatusChange(po.id, 'CANCELLED')} disabled={processingId === po.id} className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-600/20 hover:text-red-400 transition-colors disabled:opacity-50" title="Cancel">
                      <XCircle className="h-4 w-4" />
                    </button>
                  )}
                  {['DRAFT', 'REJECTED'].includes(po.status) && <button onClick={() => handleDelete(po.id)} disabled={processingId === po.id} className="rounded-lg p-1.5 text-zinc-500 hover:bg-red-600/20 hover:text-red-400 transition-colors disabled:opacity-50" title="Delete">
                    <Trash2 className="h-4 w-4" />
                  </button>}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
