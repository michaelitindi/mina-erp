import { getVendors } from '@/app/actions/vendors'
import { VendorsTable } from '@/components/crm/vendors-table'
import { CreateVendorButton } from '@/components/crm/vendor-buttons'
import { CsvImportButton } from '@/components/shared/csv-import-button'
import { Truck, Building2 } from 'lucide-react'

export default async function VendorsPage() {
  const { items: vendors, pagination } = await getVendors()

  const activeVendors = vendors.filter((v: any) => v.status === 'ACTIVE')
  const totalBills = vendors.reduce((sum: number, v: any) => sum + (v._count?.bills || 0), 0)

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Vendors</h1>
          <p className="text-zinc-500">Manage your suppliers and vendors</p>
        </div>
        <div className="flex items-center gap-2">
          <CsvImportButton entity="vendors" />
          <CreateVendorButton />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-orange-500/10 p-2">
              <Truck className="h-5 w-5 text-orange-400" />
            </div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">Total Vendors</p>
              <p className="text-2xl font-bold text-white">{vendors.length}</p>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-green-500/10 p-2">
              <Building2 className="h-5 w-5 text-green-400" />
            </div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">Active Vendors</p>
              <p className="text-2xl font-bold text-white">{activeVendors.length}</p>
            </div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-blue-500/10 p-2">
              <Truck className="h-5 w-5 text-blue-400" />
            </div>
            <div>
              <p className="text-sm text-zinc-500 font-medium">Total Bills</p>
              <p className="text-2xl font-bold text-white">{totalBills}</p>
            </div>
          </div>
        </div>
      </div>

      {vendors.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-12 text-center shadow-sm backdrop-blur-sm">
          <Truck className="mx-auto h-12 w-12 text-zinc-700" />
          <h3 className="mt-4 text-lg font-semibold text-white">No vendors yet</h3>
          <p className="mt-2 text-zinc-500">Add your first vendor to start tracking bills.</p>
          <div className="mt-6"><CreateVendorButton /></div>
        </div>
      ) : (
        <VendorsTable vendors={vendors} />
      )}
    </div>
  )
}
