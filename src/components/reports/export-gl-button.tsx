'use client'

import { Download } from 'lucide-react'
import type { TrialBalanceLine } from '@/app/actions/reports'

function escapeCsvCell(value: string | number): string {
  const str = String(value)
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`
  }
  return str
}

export function ExportGLButton({
  lines,
  currency,
  asOfDate,
}: {
  lines: TrialBalanceLine[]
  currency: string
  asOfDate: string
}) {
  function handleExport() {
    const header = ['Account Number', 'Account Name', `Debit (${currency})`, `Credit (${currency})`]
    const rows = lines.map(line => [
      escapeCsvCell(line.accountNumber),
      escapeCsvCell(line.accountName),
      escapeCsvCell(line.debit.toFixed(2)),
      escapeCsvCell(line.credit.toFixed(2)),
    ])
    const csv = [header.join(','), ...rows.map(r => r.join(','))].join('\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `trial-balance-${asOfDate}.csv`
    document.body.appendChild(link)
    link.click()
    link.remove()
    URL.revokeObjectURL(url)
  }

  return (
    <button
      type="button"
      onClick={handleExport}
      disabled={lines.length === 0}
      className="inline-flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-800 transition-all shadow-sm disabled:opacity-50"
    >
      <Download className="h-4 w-4" />Export GL
    </button>
  )
}
