'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { reverseJournalEntry } from '@/app/actions/journal-entries'
import { RotateCcw } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'

interface JournalEntryLine {
  id: string
  debit: number | string | { toString: () => string }
  credit: number | string | { toString: () => string }
  account: { accountNumber: string; accountName: string }
}

interface JournalTransaction {
  id: string
  transactionDate: Date | string
  description: string
  referenceNumber: string | null
  totalAmount: number | string | { toString: () => string }
  status: string
  isReversed: boolean
  isReversal: boolean
  entries: JournalEntryLine[]
}

export function JournalTable({
  transactions,
  currency = 'USD',
}: {
  transactions: JournalTransaction[]
  currency?: string
}) {
  const router = useRouter()
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [error, setError] = useState('')

  async function handleReverse(txId: string) {
    const reason = prompt('Enter a reason for reversing this journal entry:')
    if (!reason?.trim()) return
    setError('')
    setProcessingId(txId)
    try {
      await reverseJournalEntry(txId, reason)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reverse journal entry')
    } finally {
      setProcessingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Date</th>
              <th className="px-6 py-3">Reference & Description</th>
              <th className="px-6 py-3">Entries</th>
              <th className="px-6 py-3 text-right">Amount</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {transactions.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No General Ledger entries posted yet.
                </td>
              </tr>
            ) : (
              transactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-zinc-800/30 transition-colors align-top">
                  <td className="px-6 py-4 text-sm text-zinc-400 whitespace-nowrap">
                    {new Date(tx.transactionDate).toLocaleDateString()}
                  </td>
                  <td className="px-6 py-4">
                    <p className="text-sm font-medium text-white">{tx.description}</p>
                    {tx.referenceNumber && (
                      <p className="font-mono text-xs text-zinc-500">{tx.referenceNumber}</p>
                    )}
                  </td>
                  <td className="px-6 py-4">
                    <div className="space-y-1 text-xs">
                      {tx.entries.map((entry) => {
                        const debit = Number(entry.debit)
                        const credit = Number(entry.credit)
                        return (
                          <div key={entry.id} className="flex justify-between gap-4 text-zinc-300">
                            <span>
                              <span className="font-mono text-zinc-500 mr-1.5">
                                {entry.account.accountNumber}
                              </span>
                              {entry.account.accountName}
                            </span>
                            <span className="font-mono whitespace-nowrap">
                              {debit > 0
                                ? `DR ${formatCurrency(debit, currency)}`
                                : `CR ${formatCurrency(credit, currency)}`}
                            </span>
                          </div>
                        )
                      })}
                    </div>
                  </td>
                  <td className="px-6 py-4 text-right font-mono text-sm text-white whitespace-nowrap">
                    {formatCurrency(Number(tx.totalAmount), currency)}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    {tx.isReversal ? (
                      <span className="inline-flex rounded-full bg-purple-500/10 px-2.5 py-0.5 text-xs font-medium text-purple-400">
                        REVERSAL
                      </span>
                    ) : tx.isReversed ? (
                      <span className="inline-flex rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-medium text-amber-400">
                        REVERSED
                      </span>
                    ) : (
                      <span className="inline-flex rounded-full bg-green-500/10 px-2.5 py-0.5 text-xs font-medium text-green-400">
                        {tx.status}
                      </span>
                    )}
                  </td>
                  <td className="px-6 py-4 text-right whitespace-nowrap">
                    {tx.status === 'POSTED' && !tx.isReversed && !tx.isReversal && (
                      <button
                        type="button"
                        onClick={() => handleReverse(tx.id)}
                        disabled={processingId === tx.id}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/10 px-3 py-1.5 text-xs font-medium text-amber-400 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
                      >
                        <RotateCcw className="h-3.5 w-3.5" />
                        Reverse
                      </button>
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
