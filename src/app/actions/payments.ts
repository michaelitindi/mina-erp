'use server'

import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { Decimal } from '@prisma/client/runtime/library'
import { postToLedger } from '@/lib/finance'
import { serializeDecimal } from '@/lib/utils'
import { initializePayment } from '@/lib/payment'
import { currencyFractionDigits, normalizeCurrencyCode, resolveExchangeRate, roundCurrencyAmount } from '@/lib/currency'
import { requirePermission } from '@/lib/auth'

const createPaymentSchema = z.object({
  paymentDate: z.coerce.date(),
  amount: z.number().positive(),
  currencyCode: z.string().length(3).optional(),
  exchangeRate: z.number().positive().finite().optional(),
  paymentMethod: z.enum(['CASH', 'CHECK', 'CREDIT_CARD', 'BANK_TRANSFER']),
  referenceNumber: z.string().nullable().optional(),
  notes: z.string().nullable().optional(),
  invoiceId: z.string().nullable().optional(),
  billId: z.string().nullable().optional(),
})

type CreatePaymentInput = z.infer<typeof createPaymentSchema>

import { getOrgWithModuleCheck } from '@/lib/module-access'

async function getOrganization() {
  const { userId, orgId } = await getOrgWithModuleCheck('FINANCE')
  return { userId, orgId }
}

async function generatePaymentNumber(orgId: string): Promise<string> {
  const lastPayment = await prisma.payment.findFirst({
    where: { organizationId: orgId },
    orderBy: { paymentNumber: 'desc' },
    select: { paymentNumber: true }
  })

  if (!lastPayment) {
    return 'PAY-000001'
  }

  const lastNum = parseInt(lastPayment.paymentNumber.replace('PAY-', '')) || 0
  return `PAY-${String(lastNum + 1).padStart(6, '0')}`
}

export async function getPayments() {
  const { orgId } = await getOrganization()

  const payments = await prisma.payment.findMany({
    where: {
      organizationId: orgId,
      deletedAt: null,
    },
    orderBy: { paymentDate: 'desc' },
    include: {
      invoice: {
        select: { invoiceNumber: true, customer: { select: { companyName: true } } }
      },
      bill: {
        select: { billNumber: true, vendor: { select: { companyName: true } } }
      }
    }
  })

  return serializeDecimal(payments)
}

export async function createPayment(input: CreatePaymentInput) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')
  const validated = createPaymentSchema.parse(input)
  if (validated.invoiceId && validated.billId) {
    throw new Error('A payment can be linked to an invoice or a bill, not both')
  }
  const paymentNumber = await generatePaymentNumber(orgId)

  // Create payment in a transaction to update invoice/bill paidAmount
  const payment = await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: orgId },
      select: { currency: true },
    })
    if (!organization) throw new Error('Organization not found')
    const baseCurrency = normalizeCurrencyCode(organization.currency)
    const invoice = validated.invoiceId
      ? await tx.invoice.findFirst({
          where: { id: validated.invoiceId, organizationId: orgId, deletedAt: null },
          select: { id: true, invoiceNumber: true, currencyCode: true, exchangeRate: true, totalAmount: true, paidAmount: true, customer: { select: { companyName: true } } },
        })
      : null
    const bill = validated.billId
      ? await tx.bill.findFirst({
          where: { id: validated.billId, organizationId: orgId, deletedAt: null },
          select: { id: true, billNumber: true, currencyCode: true, exchangeRate: true, totalAmount: true, paidAmount: true, status: true, vendor: { select: { companyName: true } } },
        })
      : null

    if (validated.invoiceId && !invoice) throw new Error('Invoice not found')
    if (validated.billId && !bill) throw new Error('Bill not found')
    if (bill && bill.status !== 'APPROVED') {
      throw new Error('The bill must be approved before recording a payment')
    }

    const documentCurrency = invoice?.currencyCode || bill?.currencyCode
    const currencyCode = normalizeCurrencyCode(validated.currencyCode || documentCurrency || baseCurrency)
    if (documentCurrency && currencyCode !== normalizeCurrencyCode(documentCurrency)) {
      throw new Error('Payment currency must match the linked invoice or bill currency')
    }
    const exchangeRate = resolveExchangeRate(currencyCode, baseCurrency, validated.exchangeRate)
    const amount = roundCurrencyAmount(new Decimal(validated.amount), currencyCode)

    if (invoice) {
      const remaining = new Decimal(invoice.totalAmount).sub(new Decimal(invoice.paidAmount))
      if (amount.greaterThan(remaining.add(new Decimal('0.01')))) {
        throw new Error(`Payment amount (${amount.toFixed(2)}) exceeds remaining invoice balance (${remaining.toFixed(2)})`)
      }
    }
    if (bill) {
      const remaining = new Decimal(bill.totalAmount).sub(new Decimal(bill.paidAmount))
      if (amount.greaterThan(remaining.add(new Decimal('0.01')))) {
        throw new Error(`Payment amount (${amount.toFixed(2)}) exceeds remaining bill balance (${remaining.toFixed(2)})`)
      }
    }

    const newPayment = await tx.payment.create({
      data: {
        paymentNumber,
        paymentDate: validated.paymentDate,
        amount,
        currencyCode,
        exchangeRate,
        paymentMethod: validated.paymentMethod,
        referenceNumber: validated.referenceNumber,
        notes: validated.notes,
        invoiceId: validated.invoiceId,
        billId: validated.billId,
        organizationId: orgId,
        createdBy: userId,
      }
    })

    // Update invoice paid amount if linked
    if (invoice) {
      const newPaidAmount = new Decimal(invoice.paidAmount).add(amount)
        const newStatus = newPaidAmount.greaterThanOrEqualTo(invoice.totalAmount) ? 'PAID' : 'SENT'
        
        await tx.invoice.update({
          where: { id: invoice.id },
          data: {
            paidAmount: newPaidAmount,
            status: newStatus,
          }
        })
    }

    // Update bill paid amount if linked
    if (bill) {
      const newPaidAmount = new Decimal(bill.paidAmount).add(amount)
        const newStatus = newPaidAmount.greaterThanOrEqualTo(bill.totalAmount) ? 'PAID' : 'APPROVED'
        
        await tx.bill.update({
          where: { id: bill.id },
          data: {
            paidAmount: newPaidAmount,
            status: newStatus,
          }
        })
    }

    // Post to General Ledger
    if (invoice) {
      const invoiceRate = resolveExchangeRate(
        invoice.currencyCode || baseCurrency,
        baseCurrency,
        invoice.exchangeRate || undefined
      )
      const cashBase = roundCurrencyAmount(amount.mul(exchangeRate), baseCurrency)
      const receivableBase = roundCurrencyAmount(amount.mul(invoiceRate), baseCurrency)
      const fxDifference = cashBase.sub(receivableBase).abs()
      await postToLedger(tx, {
        organizationId: orgId,
        transactionDate: validated.paymentDate,
        description: `Payment for Invoice ${invoice.invoiceNumber} - ${invoice.customer.companyName}`,
        referenceNumber: paymentNumber,
        userId,
        currencyCode,
        exchangeRate,
        entries: [
          { accountNumber: '1010', debit: amount, baseDebit: cashBase, description: 'Checking Account (Receipt)' },
          { accountNumber: '1100', credit: amount, baseCredit: receivableBase, description: 'Accounts Receivable' },
          ...(fxDifference.isZero()
            ? []
            : cashBase.greaterThan(receivableBase)
              ? [{ accountNumber: '4300', credit: 0, baseCredit: fxDifference, description: 'Realized Foreign Exchange Gain' }]
              : [{ accountNumber: '5901', debit: 0, baseDebit: fxDifference, description: 'Realized Foreign Exchange Loss' }])
        ]
      })
    } else if (bill) {
      const billRate = resolveExchangeRate(
        bill.currencyCode || baseCurrency,
        baseCurrency,
        bill.exchangeRate || undefined
      )
      const payableBase = roundCurrencyAmount(amount.mul(billRate), baseCurrency)
      const cashBase = roundCurrencyAmount(amount.mul(exchangeRate), baseCurrency)
      const fxDifference = cashBase.sub(payableBase).abs()
      await postToLedger(tx, {
        organizationId: orgId,
        transactionDate: validated.paymentDate,
        description: `Payment for Bill ${bill.billNumber} - ${bill.vendor.companyName}`,
        referenceNumber: paymentNumber,
        userId,
        currencyCode,
        exchangeRate,
        entries: [
          { accountNumber: '2000', debit: amount, baseDebit: payableBase, description: 'Accounts Payable' },
          { accountNumber: '1010', credit: amount, baseCredit: cashBase, description: 'Checking Account (Payment)' },
          ...(fxDifference.isZero()
            ? []
            : cashBase.greaterThan(payableBase)
              ? [{ accountNumber: '5901', debit: 0, baseDebit: fxDifference, description: 'Realized Foreign Exchange Loss' }]
              : [{ accountNumber: '4300', credit: 0, baseCredit: fxDifference, description: 'Realized Foreign Exchange Gain' }])
        ]
      })
    }

    return newPayment
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'Payment',
    entityId: payment.id,
    newValues: payment as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance/payments')
  revalidatePath('/dashboard/finance/invoices')
  revalidatePath('/dashboard/finance/bills')
  return serializeDecimal(payment)
}

export async function deletePayment(id: string) {
  const { userId, orgId } = await getOrganization()
  await requirePermission('finance:write')

  const existing = await prisma.payment.findFirst({
    where: { id, organizationId: orgId, deletedAt: null }
  })

  if (!existing) {
    throw new Error('Payment not found')
  }

  // Reverse the payment in a transaction
  await prisma.$transaction(async (tx) => {
    const organization = await tx.organization.findUnique({
      where: { id: orgId },
      select: { currency: true },
    })
    if (!organization) throw new Error('Organization not found')

    const ledgerTransaction = await tx.transaction.findFirst({
      where: {
        organizationId: orgId,
        referenceNumber: existing.paymentNumber,
        status: 'POSTED',
        deletedAt: null,
      },
      include: { entries: { include: { account: { select: { accountNumber: true } } } } },
    })
    if ((existing.invoiceId || existing.billId) && !ledgerTransaction) {
      throw new Error('Cannot delete this payment because its ledger posting cannot be found')
    }

    if (ledgerTransaction) {
      await postToLedger(tx, {
        organizationId: orgId,
        transactionDate: new Date(),
        description: `Reversal of payment ${existing.paymentNumber}`,
        referenceNumber: `${existing.paymentNumber}-REV`,
        userId,
        currencyCode: ledgerTransaction.currencyCode || organization.currency,
        exchangeRate: ledgerTransaction.exchangeRate || 1,
        entries: ledgerTransaction.entries.map((entry) => ({
          accountNumber: entry.account.accountNumber,
          debit: entry.currencyCredit ?? entry.credit,
          credit: entry.currencyDebit ?? entry.debit,
          baseDebit: entry.credit,
          baseCredit: entry.debit,
          description: `Reversal: ${entry.description || ledgerTransaction.description}`,
        })),
      })
    }

    // Reverse invoice paid amount if linked
    if (existing.invoiceId) {
      const invoice = await tx.invoice.findFirst({
        where: { id: existing.invoiceId, organizationId: orgId },
        select: { paidAmount: true }
      })
      
      if (invoice) {
        const newPaidAmount = Math.max(0, Number(invoice.paidAmount) - Number(existing.amount))
        await tx.invoice.update({
          where: { id: existing.invoiceId },
          data: {
            paidAmount: new Decimal(newPaidAmount),
            status: newPaidAmount === 0 ? 'SENT' : 'SENT',
          }
        })
      }
    }

    // Reverse bill paid amount if linked
    if (existing.billId) {
      const bill = await tx.bill.findFirst({
        where: { id: existing.billId, organizationId: orgId },
        select: { paidAmount: true }
      })
      
      if (bill) {
        const newPaidAmount = Math.max(0, Number(bill.paidAmount) - Number(existing.amount))
        await tx.bill.update({
          where: { id: existing.billId },
          data: {
            paidAmount: new Decimal(newPaidAmount),
            status: 'APPROVED',
          }
        })
      }
    }

    // Soft delete payment
    await tx.payment.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        deletedBy: userId,
      }
    })
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'DELETE',
    entityType: 'Payment',
    entityId: id,
    oldValues: existing as unknown as Record<string, unknown>,
  })

  revalidatePath('/dashboard/finance/payments')
  revalidatePath('/dashboard/finance/invoices')
  revalidatePath('/dashboard/finance/bills')
  return { success: true }
}

export async function payInvoiceOnline(
  invoiceId: string,
  provider: 'STRIPE' | 'PAYSTACK' | 'FLUTTERWAVE',
  callbackUrl: string
) {
  const { orgId } = await getOrganization()
  await requirePermission('finance:write')
  const invoice = await prisma.invoice.findFirst({
    where: { id: invoiceId, organizationId: orgId, deletedAt: null },
    include: { customer: true, organization: { select: { currency: true } } }
  })
  if (!invoice) throw new Error('Invoice not found')

  const providerConfig = await prisma.paymentProvider.findFirst({
    where: {
      organizationId: invoice.organizationId,
      providerType: provider,
      isActive: true
    }
  })
  if (!providerConfig) {
    throw new Error(`Payment gateway ${provider} is not configured or not active for this organization.`)
  }

  const config = providerConfig.config as Record<string, string> || {}
  const secretKey = config.secretKey || ''
  const publicKey = config.publicKey || ''

  const currencyCode = normalizeCurrencyCode(invoice.currencyCode || invoice.organization.currency)
  const amountInSmallestUnit = Math.round(
    Number(invoice.totalAmount) * 10 ** currencyFractionDigits(currencyCode)
  )
  
  const paymentParams = {
    orderId: invoice.id,
    orderNumber: invoice.invoiceNumber,
    amount: amountInSmallestUnit,
    currency: currencyCode,
    customerEmail: invoice.customer.email || 'customer@example.com',
    customerName: invoice.customer.companyName || invoice.customer.contactPerson || 'Customer',
    description: `Payment for Invoice ${invoice.invoiceNumber}`,
    callbackUrl,
    metadata: {
      invoiceId: invoice.id,
      type: 'INVOICE'
    }
  }

  const result = await initializePayment(
    {
      provider,
      secretKey,
      publicKey
    },
    paymentParams
  )

  if (!result.success) {
    throw new Error(result.error || 'Failed to initialize payment gateway session')
  }

  return {
    redirectUrl: result.redirectUrl,
    paymentReference: result.paymentReference
  }
}

export async function reconcilePaymentWebhook({
  amount,
  reference,
  provider,
  metadata
}: {
  amount: number
  reference: string
  provider: string
  metadata: {
    invoiceId?: string
    orderId?: string
    type?: string
  }
}) {
  if (metadata.invoiceId || metadata.type === 'INVOICE') {
    const invoiceId = metadata.invoiceId
    const invoice = await prisma.invoice.findUnique({
      where: { id: invoiceId },
      include: { customer: true, organization: { select: { currency: true } } }
    })
    if (!invoice) {
      console.log('Invoice not found for reconciliation:', invoiceId)
      return { success: false, error: 'Invoice not found' }
    }

    const existing = await prisma.payment.findFirst({
      where: { referenceNumber: reference, deletedAt: null }
    })
    if (existing) {
      return { success: true, message: 'Already processed' }
    }

    const lastPayment = await prisma.payment.findFirst({
      where: { organizationId: invoice.organizationId },
      orderBy: { paymentNumber: 'desc' },
      select: { paymentNumber: true }
    })
    let paymentNumber = 'PAY-000001'
    if (lastPayment) {
      const lastNum = parseInt(lastPayment.paymentNumber.replace('PAY-', '')) || 0
      paymentNumber = `PAY-${String(lastNum + 1).padStart(6, '0')}`
    }
    const baseCurrency = normalizeCurrencyCode(invoice.organization.currency)
    const currencyCode = normalizeCurrencyCode(invoice.currencyCode || baseCurrency)
    const exchangeRate = resolveExchangeRate(
      currencyCode,
      baseCurrency,
      invoice.exchangeRate || undefined
    )
    const paymentAmount = roundCurrencyAmount(new Decimal(amount), currencyCode)

    await prisma.$transaction(async (tx) => {
      await tx.payment.create({
        data: {
          organizationId: invoice.organizationId,
          paymentNumber,
          paymentDate: new Date(),
          amount: paymentAmount,
          currencyCode,
          exchangeRate,
          paymentMethod: 'CREDIT_CARD',
          referenceNumber: reference,
          notes: `Auto-reconciled online payment via ${provider}`,
          invoiceId: invoice.id,
          createdBy: invoice.createdBy
        }
      })

      const newPaidAmount = new Decimal(invoice.paidAmount).add(paymentAmount)
      const newStatus = newPaidAmount.greaterThanOrEqualTo(invoice.totalAmount) ? 'PAID' : 'SENT'
      await tx.invoice.update({
        where: { id: invoice.id },
        data: {
          paidAmount: newPaidAmount,
          status: newStatus
        }
      })

      await postToLedger(tx, {
        organizationId: invoice.organizationId,
        transactionDate: new Date(),
        description: `Online Payment for Invoice ${invoice.invoiceNumber} - ${invoice.customer.companyName}`,
        referenceNumber: paymentNumber,
        userId: invoice.createdBy,
        currencyCode,
        exchangeRate,
        entries: [
          { accountNumber: '1010', debit: paymentAmount, description: `${provider} checking receipt` },
          { accountNumber: '1100', credit: paymentAmount, description: 'Accounts Receivable' }
        ]
      })
    })

    revalidatePath('/dashboard/finance/payments')
    revalidatePath('/dashboard/finance/invoices')
    return { success: true, message: 'Invoice reconciled successfully' }
  }

  const orderId = metadata.orderId
  const order = await prisma.onlineOrder.findFirst({
    where: {
      OR: [
        { paymentReference: reference },
        { id: orderId }
      ]
    },
    include: { store: true }
  })

  if (order) {
    if (order.paymentStatus === 'PAID') {
      return { success: true, message: 'Already processed' }
    }

    await prisma.$transaction(async (tx) => {
      await tx.onlineOrder.update({
        where: { id: order.id },
        data: {
          paymentStatus: 'PAID',
          status: 'CONFIRMED',
          paidAt: new Date()
        }
      })

      await postToLedger(tx, {
        organizationId: order.store.organizationId,
        transactionDate: new Date(),
        description: `E-Commerce Storefront Order ${order.orderNumber} - ${order.customerName}`,
        referenceNumber: reference,
        userId: order.store.organizationId,
        entries: [
          { accountNumber: '1010', debit: Number(order.totalAmount), description: `${provider} checking receipt` },
          { accountNumber: '4000', credit: Number(order.totalAmount), description: 'E-commerce Sales Revenue' }
        ]
      })
    })

    revalidatePath('/dashboard/ecommerce')
    return { success: true, message: 'E-commerce order reconciled successfully' }
  }

  return { success: false, error: 'No matching entity found for reconciliation' }
}
