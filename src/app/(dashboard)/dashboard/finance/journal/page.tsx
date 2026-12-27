export const dynamic = 'force-dynamic'

import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { getJournalEntries } from '@/app/actions/journal-entries'
import { JournalTable } from '@/components/finance/journal-table'

export default async function JournalPage() {
  const { orgId } = await auth()
  const org = orgId
    ? await prisma.organization.findUnique({
        where: { clerkOrgId: orgId },
        select: { currency: true },
      })
    : null
  const currency = org?.currency || 'USD'

  const transactions = await getJournalEntries(100)

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">General Ledger Journal</h1>
        <p className="text-zinc-500">
          Review posted double-entry transactions and create audited reversing entries.
        </p>
      </div>

      <JournalTable transactions={transactions} currency={currency} />
    </div>
  )
}
