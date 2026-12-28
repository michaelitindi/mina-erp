export const dynamic = 'force-dynamic'

import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { getStockLots } from '@/app/actions/inventory-lots'
import { formatCurrency } from '@/lib/utils'

export default async function InventoryLotsPage() {
  const { orgId } = await auth()
  const org = orgId
    ? await prisma.organization.findUnique({
        where: { clerkOrgId: orgId },
        select: { currency: true },
      })
    : null
  const currency = org?.currency || 'USD'

  const lots = await getStockLots()

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Stock Lots &amp; Expiry Tracking</h1>
        <p className="text-zinc-500">
          Monitor active batch/lot quantities, unit costs, and upcoming expirations.
        </p>
      </div>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Lot #</th>
              <th className="px-6 py-3">Product</th>
              <th className="px-6 py-3">Warehouse</th>
              <th className="px-6 py-3 text-right">Quantity</th>
              <th className="px-6 py-3 text-right">Unit Cost</th>
              <th className="px-6 py-3">Expiry Date</th>
              <th className="px-6 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {lots.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No tracked lots yet. Add a lot number and expiry date when receiving goods.
                </td>
              </tr>
            ) : (
              lots.map((lot) => (
                <tr key={lot.id} className="hover:bg-zinc-800/30 transition-colors">
                  <td className="px-6 py-4 font-mono text-sm text-white">{lot.lotNumber}</td>
                  <td className="px-6 py-4">
                    <p className="text-sm font-medium text-white">{lot.product.name}</p>
                    <p className="font-mono text-xs text-zinc-500">{lot.product.sku}</p>
                  </td>
                  <td className="px-6 py-4 text-sm text-zinc-400">{lot.warehouse.name}</td>
                  <td className="px-6 py-4 text-right font-mono text-sm text-white">
                    {Number(lot.quantity)}
                  </td>
                  <td className="px-6 py-4 text-right font-mono text-sm text-zinc-300">
                    {formatCurrency(Number(lot.unitCost), currency)}
                  </td>
                  <td className="px-6 py-4 text-sm text-zinc-400">
                    {lot.expiryDate ? new Date(lot.expiryDate).toLocaleDateString() : '—'}
                  </td>
                  <td className="px-6 py-4">
                    {lot.isExpired ? (
                      <span className="inline-flex rounded-full bg-red-500/10 px-2.5 py-0.5 text-xs font-medium text-red-400">
                        EXPIRED
                      </span>
                    ) : lot.isExpiringSoon ? (
                      <span className="inline-flex rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-400">
                        EXPIRING SOON
                      </span>
                    ) : (
                      <span className="inline-flex rounded-full bg-green-500/10 px-2.5 py-0.5 text-xs font-medium text-green-400">
                        ACTIVE
                      </span>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
