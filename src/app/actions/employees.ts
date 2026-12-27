'use server'

import { auth } from '@clerk/nextjs/server'
import { revalidatePath } from 'next/cache'
import { prisma } from '@/lib/prisma'
import { logAudit } from '@/lib/audit'
import { z } from 'zod'
import { Decimal } from '@prisma/client/runtime/library'
import { serializeDecimal } from '@/lib/utils'
import { postToLedger } from '@/lib/finance'

const createEmployeeSchema = z.object({
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  email: z.string().email(),
  phone: z.string().nullable().optional(),
  hireDate: z.coerce.date(),
  department: z.string().nullable().optional(),
  position: z.string().min(1),
  employmentType: z.enum(['FULL_TIME', 'PART_TIME', 'CONTRACT']),
  salary: z.number().nonnegative().nullable().optional(),
  payFrequency: z.enum(['WEEKLY', 'BI_WEEKLY', 'MONTHLY']).nullable().optional(),
})

type CreateEmployeeInput = z.input<typeof createEmployeeSchema>

import { getOrgWithModuleCheck } from '@/lib/module-access'
import { requirePermission } from '@/lib/auth'

async function getOrganization(permission: 'hr:read' | 'hr:write' = 'hr:read') {
  await requirePermission(permission)
  const { userId, orgId } = await getOrgWithModuleCheck('HR')
  return { userId, orgId }
}

async function generateEmployeeNumber(orgId: string): Promise<string> {
  const last = await prisma.employee.findFirst({
    where: { organizationId: orgId },
    orderBy: { employeeNumber: 'desc' },
    select: { employeeNumber: true }
  })
  if (!last) return 'EMP-000001'
  const lastNum = parseInt(last.employeeNumber.replace('EMP-', '')) || 0
  return `EMP-${String(lastNum + 1).padStart(6, '0')}`
}

export async function getEmployees(page: number = 1, limit: number = 50) {
  const { orgId } = await getOrganization()
  
  const skip = (page - 1) * limit
  const take = Math.min(limit, 100)

  const [employees, total] = await Promise.all([
    prisma.employee.findMany({
      where: { organizationId: orgId, deletedAt: null },
      orderBy: { lastName: 'asc' },
      skip,
      take,
      include: { 
        manager: { select: { firstName: true, lastName: true } },
        _count: { select: { leaveRequests: true, timesheets: true } }
      }
    }),
    prisma.employee.count({
      where: { organizationId: orgId, deletedAt: null }
    })
  ])

  return serializeDecimal({
    items: employees,
    pagination: { page, limit: take, total, pages: Math.ceil(total / take) }
  })
}

export async function createEmployee(input: CreateEmployeeInput) {
  const { userId, orgId } = await getOrganization('hr:write')
  const validated = createEmployeeSchema.parse(input)
  const employeeNumber = await generateEmployeeNumber(orgId)

  const employee = await prisma.employee.create({
    data: {
      employeeNumber,
      ...validated,
      salary: validated.salary ? new Decimal(validated.salary) : null,
      organizationId: orgId,
      createdBy: userId,
    }
  })

  await logAudit({ organizationId: orgId, userId, action: 'CREATE', entityType: 'Employee', entityId: employee.id, newValues: employee as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/hr/employees')
  return serializeDecimal(employee)
}

export async function updateEmployeeStatus(id: string, status: string) {
  const { userId, orgId } = await getOrganization('hr:write')
  const existing = await prisma.employee.findFirst({ where: { id, organizationId: orgId, deletedAt: null } })
  if (!existing) throw new Error('Employee not found')

  const employee = await prisma.employee.update({
    where: { id },
    data: { 
      status, 
      updatedBy: userId,
      terminationDate: status === 'TERMINATED' ? new Date() : null
    }
  })

  await logAudit({ organizationId: orgId, userId, action: 'UPDATE', entityType: 'Employee', entityId: employee.id, oldValues: { status: existing.status }, newValues: { status: employee.status } })
  revalidatePath('/dashboard/hr/employees')
  return serializeDecimal(employee)
}

export async function deleteEmployee(id: string) {
  const { userId, orgId } = await getOrganization('hr:write')
  const existing = await prisma.employee.findFirst({ where: { id, organizationId: orgId, deletedAt: null } })
  if (!existing) throw new Error('Employee not found')

  await prisma.employee.update({ where: { id }, data: { deletedAt: new Date(), deletedBy: userId, status: 'TERMINATED' } })
  await logAudit({ organizationId: orgId, userId, action: 'DELETE', entityType: 'Employee', entityId: id, oldValues: existing as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/hr/employees')
  return { success: true }
}

export async function getEmployeeStats() {
  const { orgId } = await getOrganization()
  
  const [total, active, fullTime, partTime] = await Promise.all([
    prisma.employee.count({ where: { organizationId: orgId, deletedAt: null } }),
    prisma.employee.count({ where: { organizationId: orgId, status: 'ACTIVE', deletedAt: null } }),
    prisma.employee.count({ where: { organizationId: orgId, employmentType: 'FULL_TIME', status: 'ACTIVE', deletedAt: null } }),
    prisma.employee.count({ where: { organizationId: orgId, employmentType: 'PART_TIME', status: 'ACTIVE', deletedAt: null } }),
  ])

  return serializeDecimal({ total, active, fullTime, partTime })
}

// Leave Management
const createLeaveSchema = z.object({
  employeeId: z.string().min(1),
  leaveType: z.enum(['ANNUAL', 'SICK', 'UNPAID', 'MATERNITY', 'PATERNITY', 'OTHER']),
  startDate: z.coerce.date(),
  endDate: z.coerce.date(),
  reason: z.string().nullable().optional(),
})

type CreateLeaveInput = z.input<typeof createLeaveSchema>

export async function getLeaveRequests() {
  const { orgId } = await getOrganization()
  return serializeDecimal(await prisma.leaveRequest.findMany({
    where: { organizationId: orgId },
    orderBy: { createdAt: 'desc' },
    include: { employee: { select: { firstName: true, lastName: true, employeeNumber: true } } }
  }))
}

export async function createLeaveRequest(input: CreateLeaveInput) {
  const { userId, orgId } = await getOrganization('hr:write')
  const validated = createLeaveSchema.parse(input)

  const startDate = new Date(validated.startDate)
  const endDate = new Date(validated.endDate)
  const diffTime = Math.abs(endDate.getTime() - startDate.getTime())
  const totalDays = Math.ceil(diffTime / (1000 * 60 * 60 * 24)) + 1

  const leave = await prisma.leaveRequest.create({
    data: {
      ...validated,
      totalDays: new Decimal(totalDays),
      organizationId: orgId,
      createdBy: userId,
    }
  })

  await logAudit({ organizationId: orgId, userId, action: 'CREATE', entityType: 'LeaveRequest', entityId: leave.id, newValues: leave as unknown as Record<string, unknown> })
  revalidatePath('/dashboard/hr/leave')
  return serializeDecimal(leave)
}

export async function updateLeaveStatus(id: string, status: string, rejectionReason?: string) {
  const { userId, orgId } = await getOrganization('hr:write')
  const existing = await prisma.leaveRequest.findFirst({ where: { id, organizationId: orgId } })
  if (!existing) throw new Error('Leave request not found')

  const leave = await prisma.leaveRequest.update({
    where: { id },
    data: { 
      status, 
      approvedBy: status === 'APPROVED' ? userId : null,
      approvedAt: status === 'APPROVED' ? new Date() : null,
      rejectionReason: status === 'REJECTED' ? rejectionReason : null,
    }
  })

  await logAudit({ organizationId: orgId, userId, action: 'UPDATE', entityType: 'LeaveRequest', entityId: leave.id, oldValues: { status: existing.status }, newValues: { status: leave.status } })
  revalidatePath('/dashboard/hr/leave')
  return serializeDecimal(leave)
}

// Employee Module Access Management
export async function getEmployeeById(id: string) {
  const { orgId } = await getOrganization()
  return serializeDecimal(await prisma.employee.findFirst({
    where: { id, organizationId: orgId, deletedAt: null },
    select: {
      id: true,
      firstName: true,
      lastName: true,
      email: true,
      position: true,
      department: true,
      allowedModules: true,
    }
  }))
}

export async function updateEmployeeModules(id: string, modules: string[]) {
  const { userId, orgId } = await getOrganization('hr:write')
  const existing = await prisma.employee.findFirst({ 
    where: { id, organizationId: orgId, deletedAt: null } 
  })
  if (!existing) throw new Error('Employee not found')

  await prisma.employee.update({
    where: { id },
    data: { 
      allowedModules: modules,
      updatedBy: userId,
    }
  })

  await logAudit({ 
    organizationId: orgId, 
    userId, 
    action: 'UPDATE', 
    entityType: 'Employee', 
    entityId: id, 
    oldValues: { allowedModules: existing.allowedModules }, 
    newValues: { allowedModules: modules } 
  })
  revalidatePath('/dashboard/hr/employees')
  return { success: true }
}

async function getOrCreateAccount(tx: any, orgId: string, userId: string, accountNumber: string, accountName: string, accountType: string) {
  let acc = await tx.account.findFirst({
    where: { organizationId: orgId, accountNumber, deletedAt: null }
  })
  if (!acc) {
    acc = await tx.account.create({
      data: {
        organizationId: orgId,
        accountNumber,
        accountName,
        accountType,
        createdBy: userId,
      }
    })
  }
  return acc
}

export async function getPayrollRecords() {
  const { orgId } = await getOrganization()
  return prisma.payrollRecord.findMany({
    where: { organizationId: orgId },
    orderBy: { payPeriodStart: 'desc' },
    include: {
      employee: {
        select: {
          firstName: true,
          lastName: true,
          position: true
        }
      }
    }
  })
}

export async function processMonthlyPayroll(year: number, month: number) {
  const { userId, orgId } = await getOrganization('hr:write')
  
  const payPeriodStart = new Date(year, month - 1, 1)
  const payPeriodEnd = new Date(year, month, 0)

  const employees = await prisma.employee.findMany({
    where: { organizationId: orgId, deletedAt: null, status: 'ACTIVE' }
  })

  if (employees.length === 0) {
    throw new Error('No active employees found to process payroll for.')
  }

  const existingCount = await prisma.payrollRecord.count({
    where: {
      organizationId: orgId,
      payPeriodStart,
      payPeriodEnd
    }
  })
  if (existingCount > 0) {
    throw new Error(`Payroll for period ${year}-${String(month).padStart(2, '0')} has already been processed.`)
  }

  const processedRecords = await prisma.$transaction(async (tx) => {
    await getOrCreateAccount(tx, orgId, userId, '6010', 'Wages & Salary Expense', 'EXPENSE')
    await getOrCreateAccount(tx, orgId, userId, '1010', 'Checking Account', 'ASSET')
    await getOrCreateAccount(tx, orgId, userId, '2200', 'Payroll Tax Payable', 'LIABILITY')

    const records = []

    for (const emp of employees) {
      const basicSalary = emp.salary ? Number(emp.salary) : 2500.00
      const taxRate = 0.20
      const taxDeduction = basicSalary * taxRate
      const netPay = basicSalary - taxDeduction

      const record = await tx.payrollRecord.create({
        data: {
          organizationId: orgId,
          employeeId: emp.id,
          payPeriodStart,
          payPeriodEnd,
          baseSalary: new Decimal(basicSalary),
          deductions: new Decimal(taxDeduction),
          taxWithheld: new Decimal(taxDeduction),
          netPay: new Decimal(netPay),
          status: 'PAID',
          createdBy: userId
        }
      })
      records.push(record)

      await postToLedger(tx, {
        organizationId: orgId,
        transactionDate: payPeriodEnd,
        description: `Payroll Processing - ${emp.firstName} ${emp.lastName} (${year}-${String(month).padStart(2, '0')})`,
        referenceNumber: `PAY-${record.id.slice(-6).toUpperCase()}`,
        userId,
        entries: [
          { accountNumber: '6010', debit: basicSalary, description: 'Wages & Salary Expense' },
          { accountNumber: '1010', credit: netPay, description: 'Cash Outflow' },
          { accountNumber: '2200', credit: taxDeduction, description: 'Payroll Tax Withheld' }
        ]
      })
    }

    return records
  })

  await logAudit({
    organizationId: orgId,
    userId,
    action: 'CREATE',
    entityType: 'PayrollRecord',
    entityId: `BATCH-${year}-${month}`,
    newValues: { processedCount: processedRecords.length, year, month }
  })

  revalidatePath('/dashboard/hr/payroll')
  return serializeDecimal(processedRecords)
}
