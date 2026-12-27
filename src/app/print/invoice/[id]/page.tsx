export const dynamic = 'force-dynamic'

import { notFound, redirect } from 'next/navigation'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { formatCurrency } from '@/lib/utils'
import { PrintButton } from '@/components/shared/print-button'

export default async function PrintableInvoicePage({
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

  const invoice = await prisma.invoice.findFirst({
    where: { id, organizationId: org.id, deletedAt: null },
    include: {
      customer: true,
      lineItems: true,
    },
  })
  if (!invoice) notFound()

  const currency = invoice.currencyCode || org.currency || 'USD'
  const balanceDue = Number(invoice.totalAmount) - Number(invoice.paidAmount)

  return (
    <div className="min-h-screen bg-zinc-100 py-8 px-4 print:bg-white print:p-0 text-zinc-900">
      <div className="mx-auto max-w-4xl">
        <div className="mb-4 flex items-center justify-between print:hidden">
          <span className="text-sm text-zinc-600">Print Preview — {invoice.invoiceNumber}</span>
          <PrintButton />
        </div>

        <div className="rounded-xl bg-white p-10 shadow-sm border border-zinc-200 print:shadow-none print:border-0 print:p-0">
          {/* Header */}
          <div className="flex items-start justify-between border-b border-zinc-200 pb-6">
            <div>
              <h1 className="text-2xl font-bold text-zinc-900">{org.name}</h1>
              {org.pinNumber && <p className="text-xs text-zinc-500 mt-1">Tax PIN: {org.pinNumber}</p>}
              {org.website && <p className="text-xs text-zinc-500">{org.website}</p>}
            </div>
            <div className="text-right">
              <p className="text-3xl font-black tracking-tight text-zinc-900">INVOICE</p>
              <p className="font-mono text-sm text-zinc-600 mt-1">{invoice.invoiceNumber}</p>
              <p className="text-xs uppercase font-semibold text-blue-600 mt-1">{invoice.status}</p>
            </div>
          </div>

          {/* Bill To & Dates */}
          <div className="grid grid-cols-2 gap-6 py-6 border-b border-zinc-200 text-sm">
            <div>
              <p className="text-xs font-semibold uppercase text-zinc-500 mb-1">Bill To</p>
              <p className="font-semibold text-zinc-900">{invoice.customer.companyName}</p>
              {invoice.customer.contactPerson && <p className="text-zinc-600">{invoice.customer.contactPerson}</p>}
              <p className="text-zinc-600">{invoice.customer.email}</p>
              {invoice.customer.phone && <p className="text-zinc-600">{invoice.customer.phone}</p>}
              {invoice.customer.taxId && <p className="text-xs text-zinc-500 mt-1">Tax ID: {invoice.customer.taxId}</p>}
            </div>
            <div className="text-right space-y-1">
              <p><span className="text-zinc-500">Invoice Date:</span> {new Date(invoice.invoiceDate).toLocaleDateString()}</p>
              <p><span className="text-zinc-500">Due Date:</span> {new Date(invoice.dueDate).toLocaleDateString()}</p>
              <p><span className="text-zinc-500">Currency:</span> {currency}</p>
              {invoice.kraControlNumber && (
                <p className="text-xs font-mono text-zinc-600">eTIMS Control #: {invoice.kraControlNumber}</p>
              )}
            </div>
          </div>

          {/* Line Items */}
          <table className="w-full my-6 text-sm">
            <thead>
              <tr className="border-b-2 border-zinc-900 text-left text-xs uppercase text-zinc-600">
                <th className="py-2">Description</th>
                <th className="py-2 text-right">Qty</th>
                <th className="py-2 text-right">Unit Price</th>
                <th className="py-2 text-right">Tax %</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              {invoice.lineItems.map((item) => (
                <tr key={item.id}>
                  <td className="py-3 text-zinc-900">{item.description}</td>
                  <td className="py-3 text-right font-mono">{Number(item.quantity)}</td>
                  <td className="py-3 text-right font-mono">{formatCurrency(Number(item.unitPrice), currency)}</td>
                  <td className="py-3 text-right font-mono">{Number(item.taxRate)}%</td>
                  <td className="py-3 text-right font-mono font-medium">{formatCurrency(Number(item.amount), currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>

          {/* Totals */}
          <div className="flex justify-end border-t border-zinc-200 pt-6">
            <div className="w-72 space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-zinc-500">Subtotal</span>
                <span className="font-mono">{formatCurrency(Number(invoice.subtotal), currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-zinc-500">Tax</span>
                <span className="font-mono">{formatCurrency(Number(invoice.taxAmount), currency)}</span>
              </div>
              {Number(invoice.discountAmount) > 0 && (
                <div className="flex justify-between">
                  <span className="text-zinc-500">Discount</span>
                  <span className="font-mono">-{formatCurrency(Number(invoice.discountAmount), currency)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-zinc-300 pt-2 text-base font-bold">
                <span>Total</span>
                <span className="font-mono">{formatCurrency(Number(invoice.totalAmount), currency)}</span>
              </div>
              <div className="flex justify-between text-zinc-600">
                <span>Paid</span>
                <span className="font-mono">{formatCurrency(Number(invoice.paidAmount), currency)}</span>
              </div>
              <div className="flex justify-between border-t-2 border-zinc-900 pt-2 text-base font-black">
                <span>Balance Due</span>
                <span className="font-mono">{formatCurrency(balanceDue, currency)}</span>
              </div>
            </div>
          </div>

          {invoice.notes && (
            <div className="mt-8 border-t border-zinc-200 pt-4 text-xs text-zinc-600">
              <p className="font-semibold uppercase text-zinc-500 mb-1">Notes</p>
              <p className="whitespace-pre-wrap">{invoice.notes}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
