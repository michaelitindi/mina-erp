export const dynamic = 'force-dynamic'

import { notFound, redirect } from 'next/navigation'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'
import { formatCurrency } from '@/lib/utils'
import { PrintButton } from '@/components/shared/print-button'

export default async function PrintablePayslipPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const { id } = await params
  const { userId, orgId } = await auth()
  if (!userId || !orgId) redirect('/sign-in')

  const org = await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { id: true, name: true, currency: true, pinNumber: true },
  })
  if (!org) notFound()

  const record = await prisma.payrollRecord.findFirst({
    where: { id, organizationId: org.id },
    include: {
      employee: {
        select: {
          employeeNumber: true,
          firstName: true,
          lastName: true,
          email: true,
          department: true,
          position: true,
        },
      },
    },
  })
  if (!record) notFound()

  const currency = org.currency || 'USD'

  return (
    <div className="min-h-screen bg-zinc-100 py-8 px-4 print:bg-white print:p-0 text-zinc-900">
      <div className="mx-auto max-w-3xl">
        <div className="mb-4 flex items-center justify-between print:hidden">
          <span className="text-sm text-zinc-600">
            Payslip — {record.employee.firstName} {record.employee.lastName}
          </span>
          <PrintButton />
        </div>

        <div className="rounded-xl bg-white p-10 shadow-sm border border-zinc-200 print:shadow-none print:border-0 print:p-0">
          <div className="flex items-start justify-between border-b border-zinc-200 pb-6">
            <div>
              <h1 className="text-2xl font-bold text-zinc-900">{org.name}</h1>
              {org.pinNumber && <p className="text-xs text-zinc-500 mt-1">Employer Tax PIN: {org.pinNumber}</p>}
            </div>
            <div className="text-right">
              <p className="text-2xl font-black tracking-tight text-zinc-900">PAYSLIP</p>
              <p className="text-xs text-zinc-500 mt-1">
                {new Date(record.payPeriodStart).toLocaleDateString()} –{' '}
                {new Date(record.payPeriodEnd).toLocaleDateString()}
              </p>
              <p className="text-xs uppercase font-semibold text-green-700 mt-1">{record.status}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6 py-6 border-b border-zinc-200 text-sm">
            <div>
              <p className="text-xs font-semibold uppercase text-zinc-500 mb-1">Employee</p>
              <p className="font-semibold text-zinc-900">
                {record.employee.firstName} {record.employee.lastName}
              </p>
              <p className="font-mono text-xs text-zinc-500">{record.employee.employeeNumber}</p>
              <p className="text-zinc-600">{record.employee.email}</p>
            </div>
            <div className="text-right space-y-1">
              <p><span className="text-zinc-500">Position:</span> {record.employee.position}</p>
              {record.employee.department && (
                <p><span className="text-zinc-500">Department:</span> {record.employee.department}</p>
              )}
              <p><span className="text-zinc-500">Currency:</span> {currency}</p>
            </div>
          </div>

          <table className="w-full my-6 text-sm">
            <thead>
              <tr className="border-b-2 border-zinc-900 text-left text-xs uppercase text-zinc-600">
                <th className="py-2">Component</th>
                <th className="py-2 text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200">
              <tr>
                <td className="py-3 text-zinc-900">Base Salary</td>
                <td className="py-3 text-right font-mono">{formatCurrency(Number(record.baseSalary), currency)}</td>
              </tr>
              <tr>
                <td className="py-3 text-zinc-700">Tax Withheld</td>
                <td className="py-3 text-right font-mono text-red-700">
                  -{formatCurrency(Number(record.taxWithheld), currency)}
                </td>
              </tr>
              <tr>
                <td className="py-3 text-zinc-700">Total Deductions</td>
                <td className="py-3 text-right font-mono text-red-700">
                  -{formatCurrency(Number(record.deductions), currency)}
                </td>
              </tr>
            </tbody>
            <tfoot>
              <tr className="border-t-2 border-zinc-900 text-base font-black">
                <td className="py-3">Net Pay</td>
                <td className="py-3 text-right font-mono">{formatCurrency(Number(record.netPay), currency)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>
    </div>
  )
}
