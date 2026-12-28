import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { authenticateApiRequest } from '@/lib/api-auth'

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:products')
  if (!auth.ok) return auth.response

  const url = new URL(req.url)
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50))
  const skip = (page - 1) * limit

  const [products, total] = await Promise.all([
    prisma.product.findMany({
      where: { organizationId: auth.organizationId, deletedAt: null },
      select: {
        id: true,
        sku: true,
        name: true,
        category: true,
        unit: true,
        costPrice: true,
        sellingPrice: true,
        taxRate: true,
        isActive: true,
        stockLevels: { select: { quantity: true } },
      },
      orderBy: { name: 'asc' },
      skip,
      take: limit,
    }),
    prisma.product.count({
      where: { organizationId: auth.organizationId, deletedAt: null },
    }),
  ])

  const data = products.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    category: p.category,
    unit: p.unit,
    costPrice: Number(p.costPrice),
    sellingPrice: Number(p.sellingPrice),
    taxRate: Number(p.taxRate),
    isActive: p.isActive,
    totalStock: p.stockLevels.reduce((sum, sl) => sum + Number(sl.quantity), 0),
  }))

  return NextResponse.json({
    data,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  })
}
