'use client'

import { Printer } from 'lucide-react'

export function PrintButton({ label = 'Print / Save PDF' }: { label?: string }) {
  return (
    <button
      type="button"
      onClick={() => window.print()}
      className="print:hidden inline-flex items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 transition-colors shadow-sm"
    >
      <Printer className="h-4 w-4" />
      {label}
    </button>
  )
}
