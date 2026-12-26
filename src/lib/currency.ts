import { Decimal } from '@prisma/client/runtime/library'

export function normalizeCurrencyCode(currencyCode: string): string {
  const normalized = currencyCode.trim().toUpperCase()
  if (!/^[A-Z]{3}$/.test(normalized)) {
    throw new Error('Currency must be a three-letter ISO 4217 code')
  }

  if (!Intl.supportedValuesOf('currency').includes(normalized)) {
    throw new Error(`Unsupported currency: ${normalized}`)
  }

  return normalized
}

export function currencyFractionDigits(currencyCode: string): number {
  return new Intl.NumberFormat('en', {
    style: 'currency',
    currency: normalizeCurrencyCode(currencyCode),
  }).resolvedOptions().maximumFractionDigits ?? 2
}

export function roundCurrencyAmount(amount: Decimal, currencyCode: string): Decimal {
  return amount.toDecimalPlaces(
    currencyFractionDigits(currencyCode),
    Decimal.ROUND_HALF_UP
  )
}

export function resolveExchangeRate(
  transactionCurrency: string,
  baseCurrency: string,
  exchangeRate?: number | Decimal
): Decimal {
  const normalizedTransactionCurrency = normalizeCurrencyCode(transactionCurrency)
  const normalizedBaseCurrency = normalizeCurrencyCode(baseCurrency)

  if (normalizedTransactionCurrency === normalizedBaseCurrency) {
    if (exchangeRate !== undefined && !new Decimal(exchangeRate).equals(1)) {
      throw new Error('Exchange rate must be 1 when transaction and base currencies match')
    }
    return new Decimal(1)
  }

  if (exchangeRate === undefined) {
    throw new Error(`An exchange rate is required for ${normalizedTransactionCurrency} to ${normalizedBaseCurrency}`)
  }

  const rate = new Decimal(exchangeRate)
  if (!rate.isFinite() || rate.lessThanOrEqualTo(0)) {
    throw new Error('Exchange rate must be a positive finite number')
  }

  return rate
}
