import { NextResponse } from 'next/server'
import { z } from 'zod'
import { prisma } from '@/lib/prisma'
import { authenticateApiRequest } from '@/lib/api-auth'

const createCustomerBodySchema = z.object({
  companyName: z.string().trim().min(1),
  email: z.string().email(),
  contactPerson: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  taxId: z.string().nullable().optional(),
})

export async function GET(req: Request) {
  const auth = await authenticateApiRequest(req, 'read:customers')
  if (!auth.ok) return auth.response

  const url = new URL(req.url)
  const page = Math.max(1, Number(url.searchParams.get('page') || 1) || 1)
  const limit = Math.min(100, Math.max(1, Number(url.searchParams.get('limit') || 50) || 50))
  const skip = (page - 1) * limit

  const [items, total] = await Promise.all([
    prisma.customer.findMany({
      where: { organizationId: auth.organizationId, deletedAt: null },
      select: {
        id: true,
        customerNumber: true,
        companyName: true,
        contactPerson: true,
        email: true,
        phone: true,
        country: true,
        status: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.customer.count({
      where: { organizationId: auth.organizationId, deletedAt: null },
    }),
  ])

  return NextResponse.json({
    data: items,
    pagination: { page, limit, total, pages: Math.ceil(total / limit) },
  })
}

export async function POST(req: Request) {
  const auth = await authenticateApiRequest(req, 'write:customers')
  if (!auth.ok) return auth.response

  let body: unknown
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 })
  }

  const parsed = createCustomerBodySchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Validation failed', details: parsed.error.flatten() },
      { status: 400 }
    )
  }

  const last = await prisma.customer.findFirst({
    where: { organizationId: auth.organizationId },
    orderBy: { customerNumber: 'desc' },
    select: { customerNumber: true },
  })
  const nextNum = last ? (parseInt(last.customerNumber.replace('CUST-', ''), 10) || 0) + 1 : 1
  const customerNumber = `CUST-${String(nextNum).padStart(6, '0')}`

  const customer = await prisma.customer.create({
    data: {
      organizationId: auth.organizationId,
      customerNumber,
      companyName: parsed.data.companyName,
      email: parsed.data.email,
      contactPerson: parsed.data.contactPerson || null,
      phone: parsed.data.phone || null,
      country: parsed.data.country || null,
      taxId: parsed.data.taxId || null,
      createdBy: `apikey:${auth.apiKeyId}`,
    },
    select: {
      id: true,
      customerNumber: true,
      companyName: true,
      contactPerson: true,
      email: true,
      phone: true,
      country: true,
      status: true,
      createdAt: true,
    },
  })

  return NextResponse.json({ data: customer }, { status: 201 })
}
