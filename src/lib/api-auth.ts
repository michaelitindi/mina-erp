import { createHash, randomBytes } from 'crypto'
import { NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'

export const API_KEY_SCOPES = [
  'read:customers',
  'write:customers',
  'read:products',
  'read:invoices',
  'read:orders',
] as const

export type ApiKeyScope = (typeof API_KEY_SCOPES)[number]

export function hashApiKey(plaintextKey: string): string {
  return createHash('sha256').update(plaintextKey).digest('hex')
}

export function generateApiKey(): {
  plaintext: string
  keyPrefix: string
  keyHash: string
} {
  const token = randomBytes(24).toString('hex')
  const plaintext = `mina_live_${token}`
  const keyPrefix = plaintext.slice(0, 18)
  const keyHash = hashApiKey(plaintext)
  return { plaintext, keyPrefix, keyHash }
}

export type ApiAuthResult =
  | {
      ok: true
      organizationId: string
      apiKeyId: string
      scopes: string[]
    }
  | {
      ok: false
      response: NextResponse
    }

function extractApiKey(req: Request): string | null {
  const authHeader = req.headers.get('authorization')
  if (authHeader?.startsWith('Bearer ')) {
    return authHeader.slice(7).trim() || null
  }
  const headerKey = req.headers.get('x-api-key')
  return headerKey?.trim() || null
}

/**
 * Authenticates an external REST API request using an org-scoped API key
 * and verifies that the key grants `requiredScope`.
 */
export async function authenticateApiRequest(
  req: Request,
  requiredScope: ApiKeyScope
): Promise<ApiAuthResult> {
  const plaintext = extractApiKey(req)
  if (!plaintext) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Missing API key' }, { status: 401 }),
    }
  }

  const keyHash = hashApiKey(plaintext)
  const record = await prisma.apiKey.findUnique({
    where: { keyHash },
    select: {
      id: true,
      organizationId: true,
      scopes: true,
      isActive: true,
      expiresAt: true,
    },
  })

  if (!record || !record.isActive) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Invalid or revoked API key' }, { status: 401 }),
    }
  }

  if (record.expiresAt && record.expiresAt < new Date()) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'API key has expired' }, { status: 401 }),
    }
  }

  if (!record.scopes.includes('*') && !record.scopes.includes(requiredScope)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Forbidden: missing scope ${requiredScope}` },
        { status: 403 }
      ),
    }
  }

  // Best-effort lastUsedAt update (do not block or fail request)
  prisma.apiKey
    .update({
      where: { id: record.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {})

  return {
    ok: true,
    organizationId: record.organizationId,
    apiKeyId: record.id,
    scopes: record.scopes,
  }
}
