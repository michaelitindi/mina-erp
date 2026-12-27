export const dynamic = 'force-dynamic'

import { getProducts, getProductStats } from '@/app/actions/products'
import { ProductsTable } from '@/components/inventory/products-table'
import { CreateProductButton } from '@/components/inventory/product-buttons'
import { CsvImportButton } from '@/components/shared/csv-import-button'
import { Package, TriangleAlert as AlertTriangle, CircleCheck as CheckCircle, DollarSign } from 'lucide-react'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { formatCurrency } from '@/lib/utils'

export default async function ProductsPage() {
  const { orgId } = await auth()
  const org = orgId ? await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { currency: true, country: true }
  }) : null
  const currency = org?.currency || 'USD'
  const country = org?.country || 'US'

  const [productsResult, stats] = await Promise.all([
    getProducts(),
    getProductStats()
  ])

  const products = productsResult.items

  const totalValue = products.reduce((sum: number, p: any) => {
    const stockQty = p.stockLevels.reduce((s: number, sl: any) => s + Number(sl.quantity), 0)
    return sum + (stockQty * Number(p.costPrice || 0))
  }, 0)


  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-white">Products</h1>
          <p className="text-zinc-500">Manage your inventory items</p>
        </div>
        <div className="flex items-center gap-2">
          <CsvImportButton entity="products" />
          <CreateProductButton isKenyan={country === 'KE'} />
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-blue-500/10 p-2"><Package className="h-5 w-5 text-blue-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Total Products</p><p className="text-2xl font-bold text-white">{stats.total}</p></div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-green-500/10 p-2"><CheckCircle className="h-5 w-5 text-green-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Active</p><p className="text-2xl font-bold text-white">{stats.active}</p></div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-orange-500/10 p-2"><AlertTriangle className="h-5 w-5 text-orange-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Low Stock</p><p className="text-2xl font-bold text-white">{stats.lowStock}</p></div>
          </div>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-4 shadow-sm backdrop-blur-sm transition-all hover:border-zinc-700">
          <div className="flex items-center gap-3">
            <div className="rounded-lg bg-purple-500/10 p-2"><DollarSign className="h-5 w-5 text-purple-400" /></div>
            <div><p className="text-sm text-zinc-500 font-medium">Inv. Value</p><p className="text-2xl font-bold text-white">{formatCurrency(totalValue, currency)}</p></div>
          </div>
        </div>
      </div>

      {products.length === 0 ? (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/50 p-12 text-center shadow-sm backdrop-blur-sm">
          <Package className="mx-auto h-12 w-12 text-zinc-700" />
          <h3 className="mt-4 text-lg font-semibold text-white">No products yet</h3>
          <p className="mt-2 text-zinc-500">Add your first product to start tracking inventory.</p>
          <div className="mt-6"><CreateProductButton isKenyan={country === 'KE'} /></div>
        </div>
      ) : (
        <ProductsTable products={products} currency={currency} />
      )}
    </div>
  )
}
