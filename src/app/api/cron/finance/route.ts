import { NextResponse } from 'next/server'
import {
  processDueRecurringInvoices,
  processOverdueInvoices,
} from '@/lib/cron-jobs'

function verifyCronAuth(req: Request): NextResponse | null {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    return NextResponse.json(
      { error: 'Cron authentication is not configured' },
      { status: 503 }
    )
  }

  const authHeader = req.headers.get('authorization')
  if (authHeader !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  return null
}

async function runFinanceCron(req: Request) {
  const authError = verifyCronAuth(req)
  if (authError) return authError

  const now = new Date()
  const [recurring, overdue] = await Promise.all([
    processDueRecurringInvoices(now),
    processOverdueInvoices(now),
  ])

  return NextResponse.json({
    ok: true,
    ranAt: now.toISOString(),
    recurring,
    overdue,
  })
}

export async function GET(req: Request) {
  return runFinanceCron(req)
}

export async function POST(req: Request) {
  return runFinanceCron(req)
}
