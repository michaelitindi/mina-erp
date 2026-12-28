import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { postToLedger } from '@/lib/finance'
import {
  currencyFractionDigits,
  normalizeCurrencyCode,
  resolveExchangeRate,
  roundCurrencyAmount,
} from '@/lib/currency'

export type RecurringFrequency = 'WEEKLY' | 'MONTHLY' | 'QUARTERLY' | 'ANNUAL'

export interface RecurringLineItem {
  description: string
  quantity: number
  unitPrice: number
  taxRate?: number
}

/**
 * Advances a schedule date by one billing cycle.
 */
export function calculateNextRunDate(fromDate: Date, frequency: RecurringFrequency): Date {
  const next = new Date(fromDate.getTime())
  switch (frequency) {
    case 'WEEKLY':
      next.setUTCDate(next.getUTCDate() + 7)
      return next
    case 'MONTHLY':
      next.setUTCMonth(next.getUTCMonth() + 1)
      return next
    case 'QUARTERLY':
      next.setUTCMonth(next.getUTCMonth() + 3)
      return next
    case 'ANNUAL':
      next.setUTCFullYear(next.getUTCFullYear() + 1)
      return next
    default:
      throw new Error(`Unsupported recurring frequency: ${String(frequency)}`)
  }
}

/**
 * Generates invoices for all ACTIVE RecurringInvoice schedules whose nextRunDate <= now.
 */
export async function processDueRecurringInvoices(now: Date = new Date()) {
  const dueSchedules = await prisma.recurringInvoice.findMany({
    where: {
      status: 'ACTIVE',
      nextRunDate: { lte: now },
    },
    include: {
      organization: { select: { id: true, currency: true } },
      customer: { select: { id: true, companyName: true } },
    },
    take: 100,
  })

  let generatedCount = 0
  const errors: Array<{ scheduleId: string; error: string }> = []

  for (const schedule of dueSchedules) {
    try {
      const rawItems = Array.isArray(schedule.lineItemsJson)
        ? (schedule.lineItemsJson as unknown as RecurringLineItem[])
        : []
      if (rawItems.length === 0) {
        throw new Error('Recurring schedule has no line items')
      }

      const baseCurrency = normalizeCurrencyCode(schedule.organization.currency)
      const currencyCode = normalizeCurrencyCode(schedule.currencyCode || baseCurrency)
      const exchangeRate = resolveExchangeRate(
        currencyCode,
        baseCurrency,
        schedule.exchangeRate ?? undefined
      )
      const digits = currencyFractionDigits(currencyCode)

      let subtotal = new Decimal(0)
      let taxAmount = new Decimal(0)
      const lineItems = rawItems.map((item) => {
        const quantity = new Decimal(item.quantity)
        const unitPrice = new Decimal(item.unitPrice).toDecimalPlaces(digits, Decimal.ROUND_HALF_UP)
        const taxRate = new Decimal(item.taxRate ?? 0)
        const amount = roundCurrencyAmount(quantity.mul(unitPrice), currencyCode)
        const tax = roundCurrencyAmount(amount.mul(taxRate).div(100), currencyCode)
        subtotal = subtotal.add(amount)
        taxAmount = taxAmount.add(tax)
        return {
          description: item.description,
          quantity,
          unitPrice,
          taxRate,
          amount,
        }
      })
      const totalAmount = subtotal.add(taxAmount)
      const dueDate = new Date(now.getTime() + schedule.dueDays * 86_400_000)

      await prisma.$transaction(async (tx) => {
        const lastInvoice = await tx.invoice.findFirst({
          where: { organizationId: schedule.organizationId },
          orderBy: { invoiceNumber: 'desc' },
          select: { invoiceNumber: true },
        })
        const lastNum = lastInvoice
          ? parseInt(lastInvoice.invoiceNumber.replace('INV-', ''), 10) || 0
          : 0
        const invoiceNumber = `INV-${String(lastNum + 1).padStart(6, '0')}`

        await tx.invoice.create({
          data: {
            organizationId: schedule.organizationId,
            invoiceNumber,
            customerId: schedule.customerId,
            invoiceDate: now,
            dueDate,
            currencyCode,
            exchangeRate,
            subtotal,
            taxAmount,
            totalAmount,
            status: 'SENT',
            notes: schedule.notes || `Auto-generated from recurring schedule: ${schedule.title}`,
            createdBy: schedule.createdBy,
            lineItems: { create: lineItems },
          },
        })

        await postToLedger(tx, {
          organizationId: schedule.organizationId,
          transactionDate: now,
          description: `Recurring Invoice ${invoiceNumber} - ${schedule.customer.companyName}`,
          referenceNumber: invoiceNumber,
          userId: schedule.createdBy,
          currencyCode,
          exchangeRate,
          entries: [
            { accountNumber: '1200', debit: totalAmount, description: 'Accounts Receivable' },
            { accountNumber: '4000', credit: subtotal, description: 'Sales Revenue' },
            ...(taxAmount.greaterThan(0)
              ? [{ accountNumber: '2100', credit: taxAmount, description: 'Tax Payable' }]
              : []),
          ],
        })

        await tx.recurringInvoice.update({
          where: { id: schedule.id },
          data: {
            lastRunDate: now,
            nextRunDate: calculateNextRunDate(
              schedule.nextRunDate,
              schedule.frequency as RecurringFrequency
            ),
          },
        })
      })

      generatedCount++
    } catch (err) {
      errors.push({
        scheduleId: schedule.id,
        error: err instanceof Error ? err.message : 'Unknown error',
      })
    }
  }

  return { checkedCount: dueSchedules.length, generatedCount, errors }
}

/**
 * Transitions SENT invoices past their dueDate into OVERDUE and emails customer reminders.
 */
export async function processOverdueInvoices(now: Date = new Date()) {
  const overdueCandidates = await prisma.invoice.findMany({
    where: {
      status: 'SENT',
      dueDate: { lt: now },
      deletedAt: null,
    },
    include: {
      organization: { select: { name: true, currency: true } },
      customer: { select: { companyName: true, email: true } },
    },
    take: 200,
  })

  let markedOverdueCount = 0
  let remindersSent = 0

  for (const inv of overdueCandidates) {
    const balanceDue = new Decimal(inv.totalAmount).sub(new Decimal(inv.paidAmount))
    if (balanceDue.lessThanOrEqualTo(0)) continue

    await prisma.invoice.update({
      where: { id: inv.id },
      data: { status: 'OVERDUE' },
    })
    markedOverdueCount++

    try {
      const { sendOverdueInvoiceReminder } = await import('@/lib/email')
      const res = await sendOverdueInvoiceReminder({
        invoiceNumber: inv.invoiceNumber,
        organizationName: inv.organization.name,
        customerName: inv.customer.companyName,
        customerEmail: inv.customer.email,
        balanceDue: Number(balanceDue.toFixed(2)),
        currency: inv.currencyCode || inv.organization.currency || 'USD',
        dueDate: inv.dueDate,
      })
      if (res.success) remindersSent++
    } catch {
      // Never fail cron batch if email delivery fails
    }
  }

  return {
    checkedCount: overdueCandidates.length,
    markedOverdueCount,
    remindersSent,
  }
}
