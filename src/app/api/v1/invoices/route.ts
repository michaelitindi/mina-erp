import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { authenticateApiRequest } from '@/lib/api-auth'

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:invoices')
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

  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where,
      select: {
        id: true,
        invoiceNumber: true,
        invoiceDate: true,
        dueDate: true,
        currencyCode: true,
        subtotal: true,
        taxAmount: true,
        totalAmount: true,
        paidAmount: true,
        status: true,
        customer: { select: { id: true, companyName: true, email: true } },
      },
      orderBy: { invoiceDate: 'desc' },
      skip,
      take: limit,
    }),
    prisma.invoice.count({ where }),
  ])

  const data = invoices.map((inv) => ({
    ...inv,
    subtotal: Number(inv.subtotal),
    taxAmount: Number(inv.taxAmount),
    totalAmount: Number(inv.totalAmount),
    paidAmount: Number(inv.paidAmount),
  }))

  return NextResponse.json({
    data,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  })
}
