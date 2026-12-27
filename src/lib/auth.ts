import { auth } from '@clerk/nextjs/server'
import { prisma } from './prisma'

export type Permission = 
  | 'read:all' | 'write:all' | 'delete:all'
  | 'finance:read' | 'finance:write'
  | 'finance:approve'
  | 'hr:read' | 'hr:write'
  | 'inventory:read' | 'inventory:write'
  | 'manufacturing:read' | 'manufacturing:write'
  | 'sales:read' | 'sales:write'
  | 'crm:read' | 'crm:write'
  | 'procurement:read' | 'procurement:write' | 'procurement:approve'
  | 'projects:read' | 'projects:write'
  | 'documents:read' | 'documents:write'
  | 'reports:read'

const rolePermissions: Record<string, Permission[]> = {
  'org:admin': ['read:all', 'write:all', 'delete:all'],
  'org:accountant': [
    'finance:read',
    'finance:write',
    'finance:approve',
    'procurement:read',
    'procurement:write',
    'procurement:approve',
    'projects:read',
    'documents:read',
    'reports:read',
  ],
  'org:procurement_manager': [
    'procurement:read',
    'procurement:write',
    'procurement:approve',
    'projects:read',
    'documents:read',
  ],
  'org:inventory_manager': [
    'inventory:read',
    'inventory:write',
    'manufacturing:read',
    'manufacturing:write',
    'projects:read',
    'documents:read',
    'reports:read',
  ],
  'org:hr_manager': ['hr:read', 'hr:write', 'projects:read', 'documents:read', 'reports:read'],
  'org:sales_manager': [
    'sales:read',
    'sales:write',
    'crm:read',
    'crm:write',
    'inventory:read',
    'projects:read',
    'documents:read',
    'reports:read',
  ],
  'org:employee': ['projects:read', 'documents:read'],
}

export async function checkPermission(permission: Permission): Promise<boolean> {
  const { orgRole } = await auth()
  
  if (!orgRole) return false
  
  const permissions = rolePermissions[orgRole] || []
  
  // Admin has all permissions
  if (permissions.includes('read:all') || permissions.includes('write:all')) {
    return true
  }
  
  return permissions.includes(permission)
}

export async function requirePermission(permission: Permission): Promise<void> {
  if (!(await checkPermission(permission))) {
    throw new Error(`Forbidden: missing permission ${permission}`)
  }
}

export async function requireAuth() {
  const { userId, orgId } = await auth()
  
  if (!userId) {
    throw new Error('Unauthorized: No user found')
  }
  
  if (!orgId) {
    throw new Error('Unauthorized: No organization selected')
  }
  
  return { userId, orgId }
}

export async function getOrCreateOrganization(clerkOrgId: string, name: string, slug: string) {
  let org = await prisma.organization.findUnique({
    where: { clerkOrgId }
  })
  
  if (!org) {
    org = await prisma.organization.create({
      data: {
        clerkOrgId,
        name,
        slug,
      }
    })
  }
  
  return org
}

export async function getCurrentOrganization() {
  const { orgId } = await auth()
  
  if (!orgId) return null
  
  return prisma.organization.findUnique({
    where: { clerkOrgId: orgId }
  })
}
