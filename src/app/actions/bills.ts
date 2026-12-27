'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { Decimal } from '@prisma/client/runtime/library'
import { postToLedger } from '@/lib/finance'
import { serializeDecimal } from '@/lib/utils'
import { currencyFractionDigits, normalizeCurrencyCode, resolveExchangeRate, roundCurrencyAmount } from '@/lib/currency'
import { requirePermission } from '@/lib/auth'

const billLineItemSchema = z.object({
  description: z.string().min(1),
  quantity: z.number().positive(),
  unitPrice: z.number().nonnegative(),
  taxRate: z.number().min(0).max(100).default(0),
})

const createBillSchema = z.object({
  vendorId: z.string().min(1),
  purchaseOrderId: z.string().min(1).nullable().optional(),
  billDate: z.coerce.date(),
  dueDate: z.coerce.date(),
  currencyCode: z.string().length(3).optional(),
  exchangeRate: z.number().positive().finite().optional(),
  lineItems: z.array(billLineItemSchema).min(1),
  notes: z.string().nullable().optional(),
})

type CreateBillInput = z.infer<typeof createBillSchema>

import { getOrgWithModuleCheck } from '@/lib/module-access'

async function getOrganization() {
  const { userId, orgId } = await getOrgWithModuleCheck('FINANCE')
  return { userId, orgId }
}

async function generateBillNumber(orgId: string): Promise<string> {
  const lastBill = await prisma.bill.findFirst({
    where: { organizationId: orgId },
    orderBy: { billNumber: 'desc' },
    select: { billNumber: true }
  })

  if (!lastBill) {
    return 'BILL-000001'
  }

  const lastNum = parseInt(lastBill.billNumber.replace('BILL-', '')) || 0
  return `BILL-${String(lastNum + 1).padStart(6, '0')}`
}

export async function getBills() {
  const { orgId } = await getOrganization()

  const bills = await prisma.bill.findMany({
    where: {
      organizationId: orgId,
      deletedAt: null,
    },
    orderBy: { billDate: 'desc' },
    include: {
      vendor: {
        select: { companyName: true, email: true }
      },
      purchaseOrder: {
        select: { id: true, poNumber: true, status: true }
      },
      _count: {
        select: { lineItems: true, payments: true }
      }
    }
  })

  return serializeDecimal(bills)
}

export async function createBill(input: CreateBillInput) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')
  const validated = createBillSchema.parse(input)
  const organization = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { currency: true },
  })
  if (!organization) throw new Error('Organization not found')
  const baseCurrency = normalizeCurrencyCode(organization.currency)
  const currencyCode = normalizeCurrencyCode(validated.currencyCode || baseCurrency)
  const exchangeRate = resolveExchangeRate(currencyCode, baseCurrency, validated.exchangeRate)
  const currencyDigits = currencyFractionDigits(currencyCode)
  const billNumber = await generateBillNumber(orgId)

  let subtotal = new Decimal(0)
  let taxAmount = new Decimal(0)
  
  const lineItemsWithAmount = validated.lineItems.map(item => {
    const quantity = new Decimal(item.quantity)
    const unitPrice = new Decimal(item.unitPrice).toDecimalPlaces(currencyDigits, Decimal.ROUND_HALF_UP)
    const amount = roundCurrencyAmount(quantity.mul(unitPrice), currencyCode)
    const tax = roundCurrencyAmount(amount.mul(item.taxRate).div(100), currencyCode)
    subtotal = subtotal.add(amount)
    taxAmount = taxAmount.add(tax)
    return {
      ...item,
      quantity,
      unitPrice,
      taxRate: new Decimal(item.taxRate),
      amount,
    }
  })

  const totalAmount = subtotal.add(taxAmount)

  const bill = await prisma.$transaction(async (tx) => {
    const vendor = await tx.vendor.findFirst({
      where: { id: validated.vendorId, organizationId: orgId, deletedAt: null },
      select: { id: true },
    })
    if (!vendor) throw new Error('Vendor not found')

    if (validated.purchaseOrderId) {
      const po = await tx.purchaseOrder.findFirst({
        where: {
          id: validated.purchaseOrderId,
          organizationId: orgId,
          vendorId: validated.vendorId,
          deletedAt: null,
        },
        select: { id: true },
      })
      if (!po) {
        throw new Error('Linked purchase order not found for this vendor')
      }
    }

    const newBill = await tx.bill.create({
      data: {
        billNumber,
        vendorId: validated.vendorId,
        purchaseOrderId: validated.purchaseOrderId || null,
        billDate: validated.billDate,
        dueDate: validated.dueDate,
        currencyCode,
        exchangeRate,
        subtotal,
        taxAmount,
        totalAmount,
        notes: validated.notes,
        organizationId: orgId,
        createdBy: userId,
        lineItems: {
          create: lineItemsWithAmount
        }
      },
      include: {
        lineItems: true,
        vendor: true,
      }
    })

    return newBill
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'Bill',
    entityId: bill.id,
    newValues: { ...bill, lineItems: bill.lineItems } as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance/bills')
  return serializeDecimal(bill)
}

export async function updateBillStatus(id: string, status: string, rejectionReason?: string) {
  const { userId, orgId } = await getOrganization()
  if (status === 'PENDING_APPROVAL') {
    await requirePermission('finance:write')
  } else if (status === 'APPROVED' || status === 'REJECTED') {
    await requirePermission('finance:approve')
  } else {
    throw new Error('Unsupported bill approval transition')
  }

  const existing = await prisma.bill.findFirst({
    where: { id, organizationId: orgId, deletedAt: null },
    include: {
      vendor: { select: { companyName: true } },
      lineItems: true,
    }
  })

  if (!existing) {
    throw new Error('Bill not found')
  }

  let bill
  if (status === 'PENDING_APPROVAL') {
    if (!['DRAFT', 'REJECTED'].includes(existing.status)) {
      throw new Error('Only draft or rejected bills can be submitted for approval')
    }
    bill = await prisma.bill.update({
      where: { id },
      data: { status, rejectionReason: null, updatedBy: userId }
    })
  } else {
    if (existing.status !== 'PENDING_APPROVAL') {
      throw new Error('Only bills awaiting approval can be approved or rejected')
    }
    if (existing.createdBy === userId) {
      throw new Error('You cannot approve or reject a bill you submitted')
    }
    if (status === 'REJECTED' && !rejectionReason?.trim()) {
      throw new Error('A reason is required when rejecting a bill')
    }

    bill = await prisma.$transaction(async (tx) => {
      if (status === 'APPROVED' && existing.purchaseOrderId) {
        const po = await tx.purchaseOrder.findFirst({
          where: {
            id: existing.purchaseOrderId,
            organizationId: orgId,
            deletedAt: null,
          },
          include: {
            goodsReceipts: {
              where: { status: 'COMPLETED' },
              include: { items: true },
            },
            bills: {
              where: {
                id: { not: existing.id },
                deletedAt: null,
                status: { in: ['APPROVED', 'PAID', 'OVERDUE'] },
              },
              include: { lineItems: true },
            },
          },
        })

        if (!po || po.vendorId !== existing.vendorId) {
          throw new Error('Three-way match failed: linked purchase order not found for this vendor')
        }
        if (['DRAFT', 'PENDING_APPROVAL', 'REJECTED', 'CANCELLED'].includes(po.status)) {
          throw new Error(`Three-way match failed: Purchase Order ${po.poNumber} is not approved/active (${po.status})`)
        }
        if (po.goodsReceipts.length === 0) {
          throw new Error(`Three-way match failed: no completed goods receipt found for Purchase Order ${po.poNumber}`)
        }

        const totalAcceptedQty = po.goodsReceipts.reduce(
          (sum, receipt) =>
            receipt.items.reduce((itemSum, item) => itemSum.add(new Decimal(item.acceptedQty)), sum),
          new Decimal(0)
        )
        const previouslyBilledQty = po.bills.reduce(
          (sum, b) => b.lineItems.reduce((itemSum, li) => itemSum.add(new Decimal(li.quantity)), sum),
          new Decimal(0)
        )
        const currentBillQty = (existing.lineItems || []).reduce(
          (sum, li) => sum.add(new Decimal(li.quantity)),
          new Decimal(0)
        )
        const totalBilledQty = previouslyBilledQty.add(currentBillQty)
        if (totalBilledQty.greaterThan(totalAcceptedQty)) {
          throw new Error(
            `Three-way match failed: billed quantity (${totalBilledQty.toFixed(2)}) exceeds accepted goods receipt quantity (${totalAcceptedQty.toFixed(2)}) for Purchase Order ${po.poNumber}`
          )
        }

        const previouslyBilledAmount = po.bills.reduce(
          (sum, b) => sum.add(new Decimal(b.totalAmount)),
          new Decimal(0)
        )
        const totalBilledAmount = previouslyBilledAmount.add(new Decimal(existing.totalAmount))
        const maxAllowedAmount = new Decimal(po.totalAmount).add(new Decimal('0.01'))
        if (totalBilledAmount.greaterThan(maxAllowedAmount)) {
          throw new Error(
            `Three-way match failed: total billed amount (${totalBilledAmount.toFixed(2)}) exceeds Purchase Order ${po.poNumber} total (${new Decimal(po.totalAmount).toFixed(2)})`
          )
        }
      }

      const transitioned = await tx.bill.updateMany({
        where: { id, organizationId: orgId, status: 'PENDING_APPROVAL', deletedAt: null },
        data: {
          status,
          approvedBy: status === 'APPROVED' ? userId : null,
          approvedAt: status === 'APPROVED' ? new Date() : null,
          rejectionReason: status === 'REJECTED' ? rejectionReason!.trim() : null,
          updatedBy: userId,
        }
      })
      if (transitioned.count !== 1) {
        throw new Error('Bill approval state changed; refresh and try again')
      }

      if (status === 'APPROVED') {
        const existingPosting = await tx.transaction.findFirst({
          where: {
            organizationId: orgId,
            referenceNumber: existing.billNumber,
            status: 'POSTED',
            deletedAt: null,
          },
          select: { id: true }
        })
        if (!existingPosting) {
          const organization = await tx.organization.findUnique({
            where: { id: orgId },
            select: { currency: true }
          })
          if (!organization) throw new Error('Organization not found')
          const baseCurrency = normalizeCurrencyCode(organization.currency)
          const currencyCode = normalizeCurrencyCode(existing.currencyCode || baseCurrency)
          await postToLedger(tx, {
            organizationId: orgId,
            transactionDate: existing.billDate,
            description: `Bill ${existing.billNumber} - ${existing.vendor.companyName}`,
            referenceNumber: existing.billNumber,
            userId,
            currencyCode,
            exchangeRate: existing.exchangeRate || 1,
            entries: [
              { accountNumber: '5900', debit: existing.subtotal, description: 'Expense (Purchases)' },
              ...(existing.taxAmount.greaterThan(0)
                ? [{ accountNumber: '2100', debit: existing.taxAmount, description: 'Input Tax (Recoverable)' }]
                : []),
              { accountNumber: '2000', credit: existing.totalAmount, description: 'Accounts Payable' }
            ]
          })
        }
      }

      const updatedBill = await tx.bill.findFirst({ where: { id, organizationId: orgId } })
      if (!updatedBill) throw new Error('Bill not found after approval')
      return updatedBill
    })
  }

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'Bill',
    entityId: bill.id,
    oldValues: { status: existing.status },
    newValues: { status: bill.status, rejectionReason: bill.rejectionReason },
  })

  revalidatePath('/dashboard/finance/bills')
  return serializeDecimal(bill)
}

export async function deleteBill(id: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')

  const existing = await prisma.bill.findFirst({
    where: { id, organizationId: orgId, deletedAt: null }
  })

  if (!existing) {
    throw new Error('Bill not found')
  }

  if (!['DRAFT', 'REJECTED'].includes(existing.status)) {
    throw new Error('Only draft or rejected bills can be deleted')
  }

  const bill = await prisma.bill.update({
    where: { id },
    data: {
      deletedAt: new Date(),
      deletedBy: userId,
    }
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'DELETE',
    entityType: 'Bill',
    entityId: bill.id,
    oldValues: existing as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance/bills')
  return { success: true }
}
