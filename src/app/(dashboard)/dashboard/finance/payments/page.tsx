export const dynamic = 'force-dynamic'

import { getPayments } from '@/app/actions/payments'
import { getInvoices } from '@/app/actions/invoices'
import { getBills } from '@/app/actions/bills'
import { PaymentsTable } from '@/components/finance/payments-table'
import { CreatePaymentButton } from '@/components/finance/payment-buttons'
import { CreditCard, CircleArrowDown as ArrowDownCircle, CircleArrowUp as ArrowUpCircle, DollarSign } from 'lucide-react'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { formatCurrency } from '@/lib/utils'

export default async function PaymentsPage() {
  const { orgId } = await auth()
  const org = orgId ? await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { currency: true }
  }) : null
  const currency = org?.currency || 'USD'

  const [payments, invoicesResult, bills] = await Promise.all([
    getPayments(),
    getInvoices(),
    getBills()
  ])

  const invoices = invoicesResult.items

  // Filter unpaid invoices and approved/overdue bills for the create payment modal
  const unpaidInvoices = invoices.filter(invoice => invoice.status !== 'PAID' && invoice.status !== 'VOID')
  const unpaidBills = bills.filter(bill => bill.status === 'APPROVED' || bill.status === 'OVERDUE')

  const stats = {
    total: payments.length,
    received: payments.filter(payment => payment.invoice).length,
    made: payments.filter(payment => payment.bill).length,
    totalReceived: payments.filter(payment => payment.invoice).reduce((sum, payment) => sum + Number(payment.amount) * Number(payment.exchangeRate || 1), 0),
    totalPaid: payments.filter(payment => payment.bill).reduce((sum, payment) => sum + Number(payment.amount) * Number(payment.exchangeRate || 1), 0),
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Payments</h1>
          <p className="text-zinc-500">Track payments received and made</p>
        </div>
        <CreatePaymentButton invoices={unpaidInvoices} bills={unpaidBills} currency={currency} />
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-purple-500/10 p-2"><CreditCard className="h-5 w-5 text-purple-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Total Payments</p><p className="text-2xl font-bold text-white">{stats.total}</p></div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-green-500/10 p-2"><ArrowDownCircle className="h-5 w-5 text-green-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Received</p><p className="text-2xl font-bold text-white">{formatCurrency(stats.totalReceived, currency)}</p></div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-red-500/10 p-2"><ArrowUpCircle className="h-5 w-5 text-red-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Paid Out</p><p className="text-2xl font-bold text-white">{formatCurrency(stats.totalPaid, currency)}</p></div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-blue-500/10 p-2"><DollarSign className="h-5 w-5 text-blue-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Net Cash Flow</p><p className="text-2xl font-bold text-white">{formatCurrency(stats.totalReceived - stats.totalPaid, currency)}</p></div>
          </div>
        </div>
      </div>

      {payments.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-12 text-center shadow-sm backdrop-blur-sm">
          <CreditCard className="mx-auto h-12 w-12 text-zinc-700" />
          <h3 className="mt-4 text-lg font-semibold text-white">No payments recorded</h3>
          <p className="mt-2 text-zinc-500">Record your first payment to start tracking cash flow.</p>
          <div className="mt-6"><CreatePaymentButton invoices={unpaidInvoices} bills={unpaidBills} currency={currency} /></div>
        </div>
      ) : (
        <PaymentsTable payments={payments} currency={currency} />
      )}
    </div>
  )
}
