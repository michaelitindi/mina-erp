export const dynamic = 'force-dynamic'

import { notFound, redirect } from 'next/navigation'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { formatCurrency } from '@/lib/utils'
import { PrintButton } from '@/components/shared/print-button'

export default async function PrintablePurchaseOrderPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const { userId, orgId } = await auth()
  if (!userId || !orgId) redirect('/sign-in')

  const org = await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { id: true, name: true, currency: true, pinNumber: true, website: true },
  })
  if (!org) notFound()

  const po = await prisma.purchaseOrder.findFirst({
    where: { id, organizationId: org.id, deletedAt: null },
    include: {
      vendor: true,
      lineItems: true,
    },
  })
  if (!po) notFound()

  const currency = po.currency || org.currency || 'USD'

  return (
    <div className="min-h-screen bg-zinc-100 py-8 px-4 print:bg-white print:p-0 text-zinc-900">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex items-center justify-between print:hidden">
          <span className="text-sm text-zinc-600">Print Preview — {po.poNumber}</span>
          <PrintButton />
        </div>

        <div className="rounded-xl bg-white p-10 shadow-sm border border-zinc-200 print:shadow-none print:border-0 print:p-0">
          <div className="flex items-start justify-between border-b border-zinc-200 pb-6">
            <div>
              <h1 className="text-2xl font-bold text-zinc-900">{org.name}</h1>
              {org.pinNumber && <p className="text-xs text-zinc-500 mt-1">Tax PIN: {org.pinNumber}</p>}
              {org.website && <p className="text-xs text-zinc-500">{org.website}</p>}
            </div>
            <div className="text-right">
              <p className="text-3xl font-black tracking-tight text-zinc-900">PURCHASE ORDER</p>
              <p className="font-mono text-sm text-zinc-600 mt-1">{po.poNumber}</p>
              <p className="text-xs uppercase font-semibold text-blue-600 mt-1">{po.status}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6 py-6 border-b border-zinc-200 text-sm">
            <div>
              <p className="text-xs font-semibold uppercase text-zinc-500 mb-1">Vendor</p>
              <p className="font-semibold text-zinc-900">{po.vendor.companyName}</p>
              {po.vendor.contactPerson && <p className="text-zinc-600">{po.vendor.contactPerson}</p>}
              <p className="text-zinc-600">{po.vendor.email}</p>
              {po.vendor.phone && <p className="text-zinc-600">{po.vendor.phone}</p>}
            </div>
            <div className="text-right space-y-1">
              <p><span className="text-zinc-500">Order Date:</span> {new Date(po.orderDate).toLocaleDateString()}</p>
              {po.expectedDate && (
                <p><span className="text-zinc-500">Expected Delivery:</span> {new Date(po.expectedDate).toLocaleDateString()}</p>
              )}
              {po.shippingAddress && (
                <p><span className="text-zinc-500">Ship To:</span> {po.shippingAddress}</p>
              )}
              {po.approvedAt && (
                <p className="text-xs text-green-700">
                  Approved on {new Date(po.approvedAt).toLocaleDateString()}
                </p>
              )}
            </div>
          </div>

          <table className="w-full my-6 text-sm">
            <thead>
              <tr className="border-b-2 border-zinc-900 text-left text-xs uppercase text-zinc-600">
                <th className="py-2">Description</th>
                <th className="py-2 text-right">Qty</th>
                <th className="py-2 text-right">Unit Price</th>
                <th className="py-2 text-right">Tax %</th>
                <th className="py-2 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {po.lineItems.map((item) => (
                <tr key={item.id}>
                  <td className="py-3 text-zinc-900">
                    {item.description}
                    {item.sku && <span className="ml-2 font-mono text-xs text-zinc-500">({item.sku})</span>}
                  </td>
                  <td className="py-3 text-right font-mono">{Number(item.quantity)}</td>
                  <td className="py-3 text-right font-mono">{formatCurrency(Number(item.unitPrice), currency)}</td>
                  <td className="py-3 text-right font-mono">{Number(item.taxRate)}%</td>
                  <td className="py-3 text-right font-mono font-medium">{formatCurrency(Number(item.lineTotal), currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="flex justify-end border-t border-zinc-200 pt-6">
            <div className="w-72 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-500">Subtotal</span>
                <span className="font-mono">{formatCurrency(Number(po.subtotal), currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Tax</span>
                <span className="font-mono">{formatCurrency(Number(po.taxAmount), currency)}</span>
              </div>
              {Number(po.shippingAmount) > 0 && (
                <div className="flex justify-between">
                  <span className="text-zinc-500">Shipping</span>
                  <span className="font-mono">{formatCurrency(Number(po.shippingAmount), currency)}</span>
                </div>
              )}
              <div className="flex justify-between border-t-2 border-zinc-900 pt-2 text-base font-black">
                <span>Total</span>
                <span className="font-mono">{formatCurrency(Number(po.totalAmount), currency)}</span>
              </div>
            </div>
          </div>

          {po.notes && (
            <div className="mt-8 border-t border-zinc-200 pt-4 text-xs text-zinc-600">
              <p className="font-semibold uppercase text-zinc-500 mb-1">Notes</p>
              <p className="whitespace-pre-wrap">{po.notes}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
