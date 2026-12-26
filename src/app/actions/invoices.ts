'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { createInvoiceSchema, type CreateInvoiceInput } from '@/lib/validations/finance'
import { Decimal } from '@prisma/client/runtime/library'
import { postToLedger } from '@/lib/finance'
import { validateWithEtims } from '@/lib/etims'
import { serializeDecimal } from '@/lib/utils'
import { currencyFractionDigits, normalizeCurrencyCode, resolveExchangeRate, roundCurrencyAmount } from '@/lib/currency'
import { requirePermission } from '@/lib/auth'

import { getOrgWithModuleCheck } from '@/lib/module-access'

async function getOrganization() {
  const { userId, orgId } = await getOrgWithModuleCheck('FINANCE')
  return { userId, orgId }
}

async function generateInvoiceNumber(orgId: string): Promise<string> {
  const lastInvoice = await prisma.invoice.findFirst({
    where: { organizationId: orgId },
    orderBy: { invoiceNumber: 'desc' },
    select: { invoiceNumber: true }
  })

  if (!lastInvoice) {
    return 'INV-000001'
  }

  const lastNum = parseInt(lastInvoice.invoiceNumber.replace('INV-', '')) || 0
  return `INV-${String(lastNum + 1).padStart(6, '0')}`
}

export async function getInvoices(page: number = 1, limit: number = 50) {
  const { orgId } = await getOrganization()

  const skip = (page - 1) * limit
  const take = Math.min(limit, 100)

  const [invoices, total] = await Promise.all([
    prisma.invoice.findMany({
      where: {
        organizationId: orgId,
        deletedAt: null,
      },
      orderBy: { invoiceDate: 'desc' },
      skip,
      take,
      include: {
        customer: { select: { companyName: true, email: true } },
        _count: { select: { lineItems: true, payments: true } }
      }
    }),
    prisma.invoice.count({
      where: { organizationId: orgId, deletedAt: null }
    })
  ])

  return serializeDecimal({
    items: invoices,
    pagination: { page, limit: take, total, pages: Math.ceil(total / take) }
  })
}

export async function getInvoice(id: string) {
  const { orgId } = await getOrganization()

  const invoice = await prisma.invoice.findFirst({
    where: {
      id,
      organizationId: orgId,
      deletedAt: null,
    },
    include: {
      organization: true,
      customer: true,
      lineItems: true,
      payments: { where: { deletedAt: null } }
    }
  })

  return serializeDecimal(invoice)
}

/**
 * Core internal function to create an invoice.
 * Extracted to allow creation from Sales Orders or direct input.
 */
export async function processInvoiceCreation(
  orgId: string,
  userId: string,
  input: CreateInvoiceInput
) {
  const activeOrganization = await getOrganization()
  await requirePermission('finance:write')
  if (activeOrganization.orgId !== orgId || activeOrganization.userId !== userId) {
    throw new Error('Forbidden: organization or user context mismatch')
  }
  const validatedInput = createInvoiceSchema.parse(input)

  const organization = await prisma.organization.findUnique({
    where: { id: orgId },
    select: { currency: true },
  })
  if (!organization) throw new Error('Organization not found')
  const baseCurrency = normalizeCurrencyCode(organization.currency)
  const currencyCode = normalizeCurrencyCode(validatedInput.currencyCode || baseCurrency)
  const exchangeRate = resolveExchangeRate(currencyCode, baseCurrency, validatedInput.exchangeRate)
  const currencyDigits = currencyFractionDigits(currencyCode)

  const invoiceNumber = await generateInvoiceNumber(orgId)

  let subtotal = new Decimal(0)
  let taxAmount = new Decimal(0)
  
  const lineItemsWithAmount = validatedInput.lineItems.map(item => {
    const quantity = new Decimal(item.quantity)
    const unitPrice = new Decimal(item.unitPrice)
    const amount = roundCurrencyAmount(quantity.mul(unitPrice), currencyCode)
    const tax = roundCurrencyAmount(amount.mul(item.taxRate).div(100), currencyCode)
    subtotal = subtotal.add(amount)
    taxAmount = taxAmount.add(tax)
    return {
      description: item.description,
      sku: item.sku,
      productId: item.productId,
      quantity,
      unitPrice: unitPrice.toDecimalPlaces(currencyDigits, Decimal.ROUND_HALF_UP),
      taxRate: new Decimal(item.taxRate),
      amount,
    }
  })

  const totalAmount = subtotal.add(taxAmount)

  const invoice = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findFirst({
      where: { id: validatedInput.customerId, organizationId: orgId, deletedAt: null },
      select: { id: true },
    })
    if (!customer) throw new Error('Customer not found')

    const newInvoice = await tx.invoice.create({
      data: {
        invoiceNumber,
        customerId: validatedInput.customerId,
        invoiceDate: validatedInput.invoiceDate,
        dueDate: validatedInput.dueDate,
        currencyCode,
        exchangeRate,
        subtotal,
        taxAmount,
        totalAmount,
        notes: validatedInput.notes,
        organizationId: orgId,
        createdBy: userId,
        lineItems: {
          create: lineItemsWithAmount
        }
      },
      include: {
        lineItems: true,
        customer: true,
      }
    })

    // Post to General Ledger
    await postToLedger(tx, {
      organizationId: orgId,
      transactionDate: validatedInput.invoiceDate,
      description: `Invoice ${invoiceNumber} - ${newInvoice.customer.companyName}`,
      referenceNumber: invoiceNumber,
      userId,
      currencyCode,
      exchangeRate,
      entries: [
        { accountNumber: '1100', debit: totalAmount, description: 'Accounts Receivable' },
        { accountNumber: '4000', credit: subtotal, description: 'Sales Revenue' },
        ...(taxAmount.greaterThan(0) ? [{ accountNumber: '2100', credit: taxAmount, description: 'Tax Payable (Accrued)' }] : [])
      ]
    })

    return newInvoice
  })

  // Validate with eTIMS (Kenya Compliance)
  await validateWithEtims(invoice.id)

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'Invoice',
    entityId: invoice.id,
    newValues: { ...invoice, lineItems: invoice.lineItems } as unknown as Record<string, unknown>,
  })

  return invoice
}

export async function createInvoice(input: CreateInvoiceInput) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')
  const validated = createInvoiceSchema.parse(input)
  const invoice = await processInvoiceCreation(orgId, userId, validated)
  
  revalidatePath('/dashboard/finance/invoices')
  return serializeDecimal(invoice)
}

export async function updateInvoiceStatus(id: string, status: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')

  const existing = await prisma.invoice.findFirst({
    where: { id, organizationId: orgId, deletedAt: null }
  })

  if (!existing) throw new Error('Invoice not found')

  const invoice = await prisma.invoice.update({
    where: { id },
    data: { status, updatedBy: userId }
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'UPDATE',
    entityType: 'Invoice',
    entityId: invoice.id,
    oldValues: { status: existing.status },
    newValues: { status: invoice.status },
  })

  revalidatePath('/dashboard/finance/invoices')
  return serializeDecimal(invoice)
}

export async function deleteInvoice(id: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')

  const existing = await prisma.invoice.findFirst({
    where: { id, organizationId: orgId, deletedAt: null }
  })

  if (!existing) throw new Error('Invoice not found')
  if (existing.status === 'PAID') throw new Error('Cannot delete a paid invoice')

  await prisma.invoice.update({
    where: { id },
    data: { deletedAt: new Date(), deletedBy: userId }
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'DELETE',
    entityType: 'Invoice',
    entityId: id,
    oldValues: existing as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance/invoices')
  return { success: true }
}
