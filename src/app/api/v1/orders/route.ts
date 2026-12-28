import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { authenticateApiRequest } from '@/lib/api-auth'

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:orders')
  if (!auth.ok) return auth.response

  const url = new URL(req.url)
  const status = url.searchParams.get('status') || undefined
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50))
  const skip = (page - 1) * limit

  const where = {
    organizationId: auth.organizationId,
    deletedAt: null,
    ...(status ? { status } : {}),
  }

  const [orders, total] = await Promise.all([
    prisma.salesOrder.findMany({
      where,
      select: {
        id: true,
        orderNumber: true,
        orderDate: true,
        status: true,
        subtotal: true,
        taxAmount: true,
        shippingAmount: true,
        totalAmount: true,
        customer: { select: { id: true, companyName: true, email: true } },
      },
      orderBy: { orderDate: 'desc' },
      skip,
      take: limit,
    }),
    prisma.salesOrder.count({ where }),
  ])

  const data = orders.map((order) => ({
    ...order,
    subtotal: Number(order.subtotal),
    taxAmount: Number(order.taxAmount),
    shippingAmount: Number(order.shippingAmount),
    totalAmount: Number(order.totalAmount),
  }))

  return NextResponse.json({
    data,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  })
}
