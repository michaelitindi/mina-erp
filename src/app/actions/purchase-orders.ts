'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { Decimal } from '@prisma/client/runtime/library'
import { serializeDecimal } from '@/lib/utils'
import { requirePermission } from '@/lib/auth'

const lineItemSchema = z.object({
  description: z.string().min(1),
  sku: z.string().nullable().optional(),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  taxRate: z.number().min(0).max(100).default(0),
})

const createPOSchema = z.object({
  vendorId: z.string().min(1),
  orderDate: z.coerce.date(),
  expectedDate: z.coerce.date().nullable().optional(),
  lineItems: z.array(lineItemSchema).min(1),
  shippingAmount: z.number().nonnegative().default(0),
  notes: z.string().nullable().optional(),
})

type CreatePOInput = z.input<typeof createPOSchema>

import { getOrgWithModuleCheck } from '@/lib/module-access'

async function getOrganization() {
  const { userId, orgId } = await getOrgWithModuleCheck('PROCUREMENT')
  return { userId, orgId }
}

async function generatePONumber(orgId: string): Promise<string> {
  const last = await prisma.purchaseOrder.findFirst({
    where: { organizationId: orgId },
    orderBy: { poNumber: 'desc' },
    select: { poNumber: true }
  })
  if (!last) return 'PO-000001'
  const lastNum = parseInt(last.poNumber.replace('PO-', '')) || 0
  return `PO-${String(lastNum + 1).padStart(6, '0')}`
}

export async function getPurchaseOrders() {
  const { orgId } = await getOrganization()
  return serializeDecimal(await prisma.purchaseOrder.findMany({
    where: { organizationId: orgId, deletedAt: null },
    orderBy: { createdAt: 'desc' },
    include: { 
      vendor: { select: { companyName: true } },
      _count: { select: { lineItems: true, goodsReceipts: true } }
    }
  }))
}

export async function createPurchaseOrder(input: CreatePOInput) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('procurement:write')
  const validated = createPOSchema.parse(input)
  const vendor = await prisma.vendor.findFirst({
    where: { id: validated.vendorId, organizationId: orgId, deletedAt: null },
    select: { id: true }
  })
  if (!vendor) throw new Error('Vendor not found')
  const poNumber = await generatePONumber(orgId)

  let subtotal = 0
  let taxAmount = 0
  const lineItemsData = validated.lineItems.map(item => {
    const lineSubtotal = item.quantity * item.unitPrice
    const lineTax = lineSubtotal * (item.taxRate || 0) / 100
    subtotal += lineSubtotal
    taxAmount += lineTax
    return {
      description: item.description,
      sku: item.sku,
      quantity: new Decimal(item.quantity),
      unitPrice: new Decimal(item.unitPrice),
      taxRate: new Decimal(item.taxRate || 0),
      lineTotal: new Decimal(lineSubtotal + lineTax),
    }
  })

  const totalAmount = subtotal + taxAmount + (validated.shippingAmount || 0)

  const po = await prisma.purchaseOrder.create({
    data: {
      poNumber,
      vendorId: validated.vendorId,
      orderDate: validated.orderDate,
      expectedDate: validated.expectedDate,
      subtotal: new Decimal(subtotal),
      taxAmount: new Decimal(taxAmount),
      shippingAmount: new Decimal(validated.shippingAmount || 0),
      totalAmount: new Decimal(totalAmount),
      notes: validated.notes,
      organizationId: orgId,
      createdBy: userId,
      lineItems: { create: lineItemsData }
    },
    include: { lineItems: true }
  })

  await logAudit({ organizationId: orgId, userId, action: 'CREATE', entityType: 'PurchaseOrder', entityId: po.id, newValues: po as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/procurement/purchase-orders')
  return serializeDecimal(po)
}

export async function updatePOStatus(id: string, status: string, rejectionReason?: string) {
  const { userId, orgId } = await getOrganization()
  const isApprovalAction = status === 'SENT' || status === 'REJECTED'
  await requirePermission(isApprovalAction ? 'procurement:approve' : 'procurement:write')
  const existing = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: orgId, deletedAt: null } })
  if (!existing) throw new Error('Purchase order not found')

  const allowedTransitions: Record<string, string[]> = {
    DRAFT: ['PENDING_APPROVAL'],
    REJECTED: ['PENDING_APPROVAL'],
    PENDING_APPROVAL: ['SENT', 'REJECTED'],
    SENT: ['CONFIRMED', 'PARTIAL', 'RECEIVED', 'CANCELLED'],
    CONFIRMED: ['PARTIAL', 'RECEIVED', 'CANCELLED'],
    PARTIAL: ['RECEIVED', 'CANCELLED'],
  }
  if (!allowedTransitions[existing.status]?.includes(status)) {
    throw new Error(`Cannot change purchase order from ${existing.status} to ${status}`)
  }
  if (status === 'REJECTED' && !rejectionReason?.trim()) {
    throw new Error('A reason is required when rejecting a purchase order')
  }
  if (isApprovalAction && existing.createdBy === userId) {
    throw new Error('You cannot approve or reject a purchase order you submitted')
  }

  const result = await prisma.purchaseOrder.updateMany({
    where: {
      id,
      organizationId: orgId,
      deletedAt: null,
      status: existing.status,
    },
    data: {
      status,
      approvedBy: status === 'SENT' ? userId : status === 'PENDING_APPROVAL' ? null : undefined,
      approvedAt: status === 'SENT' ? new Date() : status === 'PENDING_APPROVAL' ? null : undefined,
      rejectionReason: status === 'REJECTED' ? rejectionReason!.trim() : status === 'PENDING_APPROVAL' ? null : undefined,
      updatedBy: userId
    }
  })
  if (result.count !== 1) throw new Error('Purchase order state changed; refresh and try again')
  const po = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: orgId } })
  if (!po) throw new Error('Purchase order not found after status update')

  await logAudit({ organizationId: orgId, userId, action: 'UPDATE', entityType: 'PurchaseOrder', entityId: po.id, oldValues: { status: existing.status }, newValues: { status: po.status, rejectionReason: po.rejectionReason } })
  revalidatePath('/dashboard/procurement/purchase-orders')
  return serializeDecimal(po)
}

export async function deletePurchaseOrder(id: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('procurement:write')
  const existing = await prisma.purchaseOrder.findFirst({ where: { id, organizationId: orgId, deletedAt: null } })
  if (!existing) throw new Error('Purchase order not found')
  if (!['DRAFT', 'REJECTED'].includes(existing.status)) {
    throw new Error('Only draft or rejected purchase orders can be deleted')
  }

  await prisma.purchaseOrder.update({ where: { id }, data: { deletedAt: new Date(), deletedBy: userId } })
  await logAudit({ organizationId: orgId, userId, action: 'DELETE', entityType: 'PurchaseOrder', entityId: id, oldValues: existing as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/procurement/purchase-orders')
  return { success: true }
}

export async function getPOStats() {
  const { orgId } = await getOrganization()
  
  const [total, draft, sent, received] = await Promise.all([
    prisma.purchaseOrder.aggregate({ where: { organizationId: orgId, deletedAt: null }, _sum: { totalAmount: true }, _count: true }),
    prisma.purchaseOrder.count({ where: { organizationId: orgId, status: 'DRAFT', deletedAt: null } }),
    prisma.purchaseOrder.count({ where: { organizationId: orgId, status: 'SENT', deletedAt: null } }),
    prisma.purchaseOrder.count({ where: { organizationId: orgId, status: 'RECEIVED', deletedAt: null } }),
  ])

  return serializeDecimal({
    total: { count: total._count, amount: Number(total._sum.totalAmount || 0) },
    draft,
    sent,
    received,
  })
}
