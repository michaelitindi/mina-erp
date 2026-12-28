export const dynamic = 'force-dynamic'

import { getRecurringInvoices } from '@/app/actions/recurring-invoices'
import { getCustomers } from '@/app/actions/customers'
import { RecurringInvoicesManager } from '@/components/finance/recurring-invoices-manager'

export default async function RecurringInvoicesPage() {
  const [schedules, customersResult] = await Promise.all([
    getRecurringInvoices(),
    getCustomers(1, 100),
  ])

  const customers = customersResult.items.map((c: { id: string; companyName: string }) => ({
    id: c.id,
    companyName: c.companyName,
  }))

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Recurring Invoices</h1>
        <p className="text-zinc-500">
          Automate weekly, monthly, quarterly, or annual billing schedules.
        </p>
      </div>

      <RecurringInvoicesManager schedules={schedules} customers={customers} />
    </div>
  )
}
