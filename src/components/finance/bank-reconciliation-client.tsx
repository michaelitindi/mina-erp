'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  ignoreStatementLine,
  importBankStatementCsv,
  matchStatementLine,
  unmatchStatementLine,
} from '@/app/actions/bank-reconciliation'
import { Upload, CheckCircle2, XCircle, RotateCcw } from 'lucide-react'
import { formatCurrency } from '@/lib/utils'

interface StatementLine {
  id: string
  statementDate: Date | string
  description: string
  reference: string | null
  amount: number | string | { toString: () => string }
  status: string
  matchedTransactionId: string | null
}

interface OpenGlTx {
  id: string
  transactionDate: Date | string
  description: string
  referenceNumber: string | null
  amount: number
}

export function BankReconciliationClient({
  accountNumber,
  lines,
  openGlTransactions,
  currency = 'USD',
}: {
  accountNumber: string
  lines: StatementLine[]
  openGlTransactions: OpenGlTx[]
  currency?: string
}) {
  const router = useRouter()
  const [csvText, setCsvText] = useState('')
  const [isImporting, setIsImporting] = useState(false)
  const [processingId, setProcessingId] = useState<string | null>(null)
  const [selectedMatch, setSelectedMatch] = useState<Record<string, string>>({})
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  async function handleImport(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setMessage('')
    setIsImporting(true)
    try {
      const result = await importBankStatementCsv(csvText, accountNumber)
      setCsvText('')
      setMessage(`Imported ${result.importedCount} statement line(s).`)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import CSV')
    } finally {
      setIsImporting(false)
    }
  }

  async function handleMatch(lineId: string) {
    const txId = selectedMatch[lineId]
    if (!txId) return
    setError('')
    setProcessingId(lineId)
    try {
      await matchStatementLine(lineId, txId)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to match line')
    } finally {
      setProcessingId(null)
    }
  }

  async function handleUnmatch(lineId: string) {
    setError('')
    setProcessingId(lineId)
    try {
      await unmatchStatementLine(lineId)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unmatch line')
    } finally {
      setProcessingId(null)
    }
  }

  async function handleIgnore(lineId: string) {
    setError('')
    setProcessingId(lineId)
    try {
      await ignoreStatementLine(lineId)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to ignore line')
    } finally {
      setProcessingId(null)
    }
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      )}
      {message && (
        <div className="rounded-lg border border-green-500/20 bg-green-500/10 p-3 text-sm text-green-400">
          {message}
        </div>
      )}

      <form
        onSubmit={handleImport}
        className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-5 space-y-3"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-white">
            <Upload className="h-4 w-4 text-blue-400" />
            Import Bank Statement CSV (Account {accountNumber})
          </div>
          <span className="text-xs text-zinc-500">Format: date,description,amount,reference</span>
        </div>
        <textarea
          rows={4}
          required
          value={csvText}
          onChange={(e) => setCsvText(e.target.value)}
          placeholder={'date,description,amount,reference\n2026-06-01,Customer Payment,1500.00,DEP-001\n2026-06-02,Office Rent,-500.00,CHK-102'}
          className="w-full rounded-lg border border-zinc-700 bg-zinc-800 p-3 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
        />
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={isImporting || !csvText.trim()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors disabled:opacity-50"
          >
            <Upload className="h-4 w-4" />
            {isImporting ? 'Importing...' : 'Import Statement Lines'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 overflow-hidden">
        <table className="w-full">
          <thead>
            <tr className="border-b border-zinc-800 bg-zinc-900 text-left text-xs font-medium uppercase text-zinc-500">
              <th className="px-6 py-3">Date</th>
              <th className="px-6 py-3">Description</th>
              <th className="px-6 py-3 text-right">Amount</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3">Match GL Transaction</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {lines.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-6 py-10 text-center text-sm text-zinc-500">
                  No bank statement lines imported yet.
                </td>
              </tr>
            ) : (
              lines.map((line) => {
                const amount = Number(line.amount)
                return (
                  <tr key={line.id} className="hover:bg-zinc-800/30 transition-colors">
                    <td className="px-6 py-4 text-sm text-zinc-400 whitespace-nowrap">
                      {new Date(line.statementDate).toLocaleDateString()}
                    </td>
                    <td className="px-6 py-4">
                      <p className="text-sm font-medium text-white">{line.description}</p>
                      {line.reference && (
                        <p className="font-mono text-xs text-zinc-500">{line.reference}</p>
                      )}
                    </td>
                    <td
                      className={`px-6 py-4 text-right font-mono text-sm whitespace-nowrap ${
                        amount >= 0 ? 'text-green-400' : 'text-red-400'
                      }`}
                    >
                      {formatCurrency(amount, currency)}
                    </td>
                    <td className="px-6 py-4 whitespace-nowrap">
                      <span
                        className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${
                          line.status === 'MATCHED'
                            ? 'bg-green-500/10 text-green-400'
                            : line.status === 'IGNORED'
                              ? 'bg-zinc-700/50 text-zinc-400'
                              : 'bg-amber-500/10 text-amber-400'
                        }`}
                      >
                        {line.status}
                      </span>
                    </td>
                    <td className="px-6 py-4">
                      {line.status === 'UNMATCHED' ? (
                        <select
                          value={selectedMatch[line.id] || ''}
                          onChange={(e) =>
                            setSelectedMatch({ ...selectedMatch, [line.id]: e.target.value })
                          }
                          className="w-full max-w-xs rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1.5 text-xs text-white focus:border-blue-500 focus:outline-none"
                        >
                          <option value="">Select GL transaction...</option>
                          {openGlTransactions.map((tx) => (
                            <option key={tx.id} value={tx.id}>
                              {new Date(tx.transactionDate).toLocaleDateString()} — {tx.description} (
                              {formatCurrency(tx.amount, currency)})
                            </option>
                          ))}
                        </select>
                      ) : line.matchedTransactionId ? (
                        <span className="font-mono text-xs text-zinc-400">
                          {line.matchedTransactionId}
                        </span>
                      ) : (
                        <span className="text-xs text-zinc-500">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right whitespace-nowrap">
                      <div className="flex justify-end gap-1.5">
                        {line.status === 'UNMATCHED' ? (
                          <>
                            <button
                              type="button"
                              onClick={() => handleMatch(line.id)}
                              disabled={processingId === line.id || !selectedMatch[line.id]}
                              className="inline-flex items-center gap-1 rounded-lg bg-green-500/10 px-2.5 py-1 text-xs font-medium text-green-400 hover:bg-green-500/20 disabled:opacity-40"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" /> Match
                            </button>
                            <button
                              type="button"
                              onClick={() => handleIgnore(line.id)}
                              disabled={processingId === line.id}
                              className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-400 hover:bg-zinc-700 hover:text-white disabled:opacity-40"
                            >
                              <XCircle className="h-3.5 w-3.5" /> Ignore
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleUnmatch(line.id)}
                            disabled={processingId === line.id}
                            className="inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-300 hover:bg-zinc-700 disabled:opacity-40"
                          >
                            <RotateCcw className="h-3.5 w-3.5" /> Unmatch
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                )
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}
