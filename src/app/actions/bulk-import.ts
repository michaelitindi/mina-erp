'use server'

import { revalidatePath } from 'next/cache'
import { Decimal } from '@prisma/client/runtime/library'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { requirePermission } from '@/lib/auth'
import { getOrgWithModuleCheck } from '@/lib/module-access'

function parseCsvLine(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false

  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i++
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

function splitCsvDataLines(csvText: string, headerKeywords: string[]): string[][] {
  const rawLines = csvText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)

  if (rawLines.length === 0) {
    throw new Error('CSV content is empty')
  }

  const firstRow = parseCsvLine(rawLines[0]).map((c) => c.toLowerCase())
  const isHeader = headerKeywords.some((kw) => firstRow[0]?.includes(kw))
  const rows = (isHeader ? rawLines.slice(1) : rawLines).map(parseCsvLine)

  if (rows.length === 0) {
    throw new Error('CSV contains no data rows')
  }
  if (rows.length > 500) {
    throw new Error('Maximum 500 rows per CSV import')
  }

  return rows
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
}

/**
 * Bulk imports Customers from CSV (`companyName,email[,contactName,phone,country,taxId]`).
 */
export async function importCustomersCsv(csvText: string) {
  await requirePermission('crm:write')
  const { userId, orgId } = await getOrgWithModuleCheck('CRM')

  const rows = splitCsvDataLines(csvText, ['company', 'name'])

  const lastCustomer = await prisma.customer.findFirst({
    where: { organizationId: orgId },
    orderBy: { customerNumber: 'desc' },
    select: { customerNumber: true },
  })
  let nextNum = lastCustomer
    ? (parseInt(lastCustomer.customerNumber.replace('CUST-', ''), 10) || 0) + 1
    : 1

  const data = rows.map((cols, idx) => {
    const [companyName, email, contactPerson, phone, country, taxId] = cols
    if (!companyName) {
      throw new Error(`Row ${idx + 1}: companyName is required`)
    }
    if (!email || !isValidEmail(email)) {
      throw new Error(`Row ${idx + 1}: valid email is required ("${email || ''}")`)
    }
    const customerNumber = `CUST-${String(nextNum++).padStart(6, '0')}`
    return {
      organizationId: orgId,
      customerNumber,
      companyName,
      email,
      contactPerson: contactPerson || null,
      phone: phone || null,
      country: country || null,
      taxId: taxId || null,
      createdBy: userId,
    }
  })

  const created = await prisma.customer.createMany({ data })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'CustomerBulkImport',
    entityId: `IMPORT-${Date.now()}`,
    newValues: { importedCount: created.count },
  })

  revalidatePath('/dashboard/crm/customers')
  return { importedCount: created.count }
}

/**
 * Bulk imports Vendors from CSV (`companyName,email[,contactName,phone,country,taxId]`).
 */
export async function importVendorsCsv(csvText: string) {
  await requirePermission('procurement:write')
  const { userId, orgId } = await getOrgWithModuleCheck('CRM')

  const rows = splitCsvDataLines(csvText, ['company', 'vendor', 'name'])

  const lastVendor = await prisma.vendor.findFirst({
    where: { organizationId: orgId },
    orderBy: { vendorNumber: 'desc' },
    select: { vendorNumber: true },
  })
  let nextNum = lastVendor
    ? (parseInt(lastVendor.vendorNumber.replace('VEND-', ''), 10) || 0) + 1
    : 1

  const data = rows.map((cols, idx) => {
    const [companyName, email, contactPerson, phone, country, taxId] = cols
    if (!companyName) {
      throw new Error(`Row ${idx + 1}: companyName is required`)
    }
    if (!email || !isValidEmail(email)) {
      throw new Error(`Row ${idx + 1}: valid email is required ("${email || ''}")`)
    }
    const vendorNumber = `VEND-${String(nextNum++).padStart(6, '0')}`
    return {
      organizationId: orgId,
      vendorNumber,
      companyName,
      email,
      contactPerson: contactPerson || null,
      phone: phone || null,
      country: country || null,
      taxId: taxId || null,
      createdBy: userId,
    }
  })

  const created = await prisma.vendor.createMany({ data })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'VendorBulkImport',
    entityId: `IMPORT-${Date.now()}`,
    newValues: { importedCount: created.count },
  })

  revalidatePath('/dashboard/crm/vendors')
  return { importedCount: created.count }
}

/**
 * Bulk imports Products from CSV (`sku,name,costPrice,sellingPrice[,category,unit,taxRate,reorderLevel]`).
 */
export async function importProductsCsv(csvText: string) {
  await requirePermission('inventory:write')
  const { userId, orgId } = await getOrgWithModuleCheck('INVENTORY')

  const rows = splitCsvDataLines(csvText, ['sku'])
  const seenSkus = new Set<string>()

  const data = rows.map((cols, idx) => {
    const [sku, name, costStr, priceStr, category, unit, taxStr, reorderStr] = cols
    if (!sku) throw new Error(`Row ${idx + 1}: sku is required`)
    if (!name) throw new Error(`Row ${idx + 1}: name is required`)

    const normalizedSku = sku.trim()
    if (seenSkus.has(normalizedSku.toLowerCase())) {
      throw new Error(`Row ${idx + 1}: duplicate SKU "${normalizedSku}" in CSV`)
    }
    seenSkus.add(normalizedSku.toLowerCase())

    const costPrice = Number((costStr || '0').replace(/,/g, ''))
    const sellingPrice = Number((priceStr || '0').replace(/,/g, ''))
    const taxRate = Number((taxStr || '0').replace(/,/g, ''))
    const reorderLevel = Math.max(0, Math.floor(Number((reorderStr || '0').replace(/,/g, '')) || 0))

    if (!Number.isFinite(costPrice) || costPrice < 0) {
      throw new Error(`Row ${idx + 1}: invalid costPrice "${costStr}"`)
    }
    if (!Number.isFinite(sellingPrice) || sellingPrice < 0) {
      throw new Error(`Row ${idx + 1}: invalid sellingPrice "${priceStr}"`)
    }
    if (!Number.isFinite(taxRate) || taxRate < 0 || taxRate > 100) {
      throw new Error(`Row ${idx + 1}: invalid taxRate "${taxStr}"`)
    }

    return {
      organizationId: orgId,
      sku: normalizedSku,
      name,
      category: category || null,
      unit: unit || 'EACH',
      costPrice: new Decimal(costPrice),
      sellingPrice: new Decimal(sellingPrice),
      taxRate: new Decimal(taxRate),
      reorderLevel,
      createdBy: userId,
    }
  })

  const created = await prisma.product.createMany({
    data,
    skipDuplicates: true,
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'ProductBulkImport',
    entityId: `IMPORT-${Date.now()}`,
    newValues: { importedCount: created.count },
  })

  revalidatePath('/dashboard/inventory/products')
  return { importedCount: created.count }
}
