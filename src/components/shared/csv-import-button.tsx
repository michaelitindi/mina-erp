'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Upload, X, Download } from 'lucide-react'
import {
  importCustomersCsv,
  importProductsCsv,
  importVendorsCsv,
} from '@/app/actions/bulk-import'

type ImportEntity = 'customers' | 'vendors' | 'products'

const ENTITY_CONFIG: Record<
  ImportEntity,
  { label: string; template: string; filename: string; columns: string }
> = {
  customers: {
    label: 'Customers',
    columns: 'companyName,email,contactPerson,phone,country,taxId',
    filename: 'customers-template.csv',
    template:
      'companyName,email,contactPerson,phone,country,taxId\nAcme Corp,billing@acme.com,Jane Doe,+15551234567,US,12-3456789\n',
  },
  vendors: {
    label: 'Vendors',
    columns: 'companyName,email,contactPerson,phone,country,taxId',
    filename: 'vendors-template.csv',
    template:
      'companyName,email,contactPerson,phone,country,taxId\nGlobal Supplies,ap@globalsupplies.com,John Smith,+15559876543,US,98-7654321\n',
  },
  products: {
    label: 'Products',
    columns: 'sku,name,costPrice,sellingPrice,category,unit,taxRate,reorderLevel',
    filename: 'products-template.csv',
    template:
      'sku,name,costPrice,sellingPrice,category,unit,taxRate,reorderLevel\nSKU-001,Wireless Mouse,12.50,29.99,Electronics,EACH,16,10\n',
  },
}

export function CsvImportButton({ entity }: { entity: ImportEntity }) {
  const router = useRouter()
  const config = ENTITY_CONFIG[entity]
  const [isOpen, setIsOpen] = useState(false)
  const [csvText, setCsvText] = useState('')
  const [isImporting, setIsImporting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  function handleDownloadTemplate() {
    const blob = new Blob([config.template], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = config.filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    setCsvText(text)
    setError('')
    setSuccess('')
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setSuccess('')
    setIsImporting(true)
    try {
      const result =
        entity === 'customers'
          ? await importCustomersCsv(csvText)
          : entity === 'vendors'
            ? await importVendorsCsv(csvText)
            : await importProductsCsv(csvText)

      setSuccess(`Successfully imported ${result.importedCount} ${config.label.toLowerCase()}.`)
      setCsvText('')
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to import CSV')
    } finally {
      setIsImporting(false)
    }
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setIsOpen(true)
          setError('')
          setSuccess('')
        }}
        className="inline-flex items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-sm font-medium text-zinc-200 hover:bg-zinc-700 hover:text-white transition-colors"
      >
        <Upload className="h-4 w-4" />
        Import CSV
      </button>

      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl rounded-xl border border-zinc-800 bg-zinc-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <div>
                <h2 className="text-lg font-semibold text-white">Import {config.label} from CSV</h2>
                <p className="text-xs text-zinc-400 mt-0.5">Columns: {config.columns}</p>
              </div>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="rounded-lg p-1 text-zinc-500 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {error && (
              <div className="mb-4 rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
                {error}
              </div>
            )}
            {success && (
              <div className="mb-4 rounded-lg border border-green-500/20 bg-green-500/10 p-3 text-sm text-green-400">
                {success}
              </div>
            )}

            <form onSubmit={handleImport} className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <input
                  type="file"
                  accept=".csv,text/csv"
                  onChange={handleFileChange}
                  className="text-xs text-zinc-400 file:mr-3 file:rounded-lg file:border-0 file:bg-zinc-800 file:px-3 file:py-1.5 file:text-xs file:font-medium file:text-white hover:file:bg-zinc-700"
                />
                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="inline-flex items-center gap-1.5 text-xs text-blue-400 hover:text-blue-300"
                >
                  <Download className="h-3.5 w-3.5" />
                  Download Template
                </button>
              </div>

              <textarea
                rows={7}
                required
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                placeholder={config.template}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-800 p-3 font-mono text-xs text-white placeholder:text-zinc-500 focus:border-blue-500 focus:outline-none"
              />

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="rounded-lg border border-zinc-700 bg-zinc-800 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={isImporting || !csvText.trim()}
                  className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {isImporting ? 'Importing...' : `Import ${config.label}`}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  )
}
