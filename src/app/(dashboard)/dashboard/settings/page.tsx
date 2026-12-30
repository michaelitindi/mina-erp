export const dynamic = 'force-dynamic'

import Link from 'next/link'
import { Shield, CreditCard, Settings, Building2, Users, Bell, Cpu, KeyRound, Webhook } from 'lucide-react'
import { auth } from '@clerk/nextjs/server'
import { prisma } from '@/lib/prisma'

export default async function SettingsPage() {
  const { orgId } = await auth()
  const org = orgId ? await prisma.organization.findUnique({
    where: { clerkOrgId: orgId },
    select: { country: true }
  }) : null
  const country = org?.country || 'US'

  const complianceItems = country === 'KE' ? [
    { 
      name: 'eTIMS Configuration', 
      description: 'Manage KRA device credentials and tax settings',
      href: '/dashboard/settings/etims',
      icon: Shield,
      color: 'text-blue-400 bg-blue-400/10'
    },
  ] : []

  const categories = [
    ...(complianceItems.length > 0 ? [{
      title: 'Compliance & Tax',
      items: complianceItems
    }] : []),
    {
      title: 'Integrations & API',
      items: [
        { 
          name: 'Payment Providers', 
          description: country === 'KE' 
            ? 'Configure M-Pesa, Stripe, and other gateways'
            : 'Configure Stripe, PayPal, and other gateways',
          href: '/dashboard/settings/payments',
          icon: CreditCard,
          color: 'text-purple-400 bg-purple-400/10'
        },
        { 
          name: 'AI Integration', 
          description: 'Configure Gemini API key and artificial intelligence models',
          href: '/dashboard/settings/ai',
          icon: Cpu,
          color: 'text-blue-400 bg-blue-400/10'
        },
        {
          name: 'API Keys',
          description: 'Manage scoped REST API keys for /api/v1 integrations',
          href: '/dashboard/settings/api-keys',
          icon: KeyRound,
          color: 'text-emerald-400 bg-emerald-400/10'
        },
        {
          name: 'Outbound Webhooks',
          description: 'Send signed real-time ERP events to external services',
          href: '/dashboard/settings/webhooks',
          icon: Webhook,
          color: 'text-amber-400 bg-amber-400/10'
        },
      ]
    },
    {
      title: 'Organization',
      items: [
        { 
          name: 'Profile', 
          description: 'Company name, logo, and general details',
          href: '/dashboard/settings/profile',
          icon: Building2,
          color: 'text-zinc-400 bg-zinc-400/10'
        },
        { 
          name: 'Modules Management', 
          description: 'Enable or disable ERP modules and custom builder consoles',
          href: '/dashboard/settings/modules',
          icon: Settings,
          color: 'text-blue-400 bg-blue-400/10'
        },
        { 
          name: 'Team & Roles', 
          description: 'Manage user permissions and invitations',
          href: '/dashboard/settings/team',
          icon: Users,
          color: 'text-zinc-400 bg-zinc-400/10'
        },
        { 
          name: 'Notifications', 
          description: 'Email and system alert preferences',
          href: '/dashboard/settings/notifications',
          icon: Bell,
          color: 'text-zinc-400 bg-zinc-400/10'
        },
      ]
    }
  ]

  return (
    <div className="p-4 md:p-6 max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-white">Settings</h1>
        <p className="text-zinc-500">Global configuration for your organization</p>
      </div>

      <div className="space-y-8">
        {categories.map((category) => (
          <div key={category.title}>
            <h2 className="text-xs font-black text-zinc-500 uppercase tracking-widest mb-4 ml-1">{category.title}</h2>
            <div className="grid gap-4 md:grid-cols-2">
              {category.items.map((item) => (
                <Link
                  key={item.name}
                  href={item.href}
                  className="group flex items-start gap-4 p-5 rounded-2xl border border-zinc-800 bg-zinc-900/50 hover:bg-zinc-900 hover:border-zinc-700 transition-all shadow-sm backdrop-blur-sm"
                >
                  <div className={`p-3 rounded-xl transition-transform group-hover:scale-110 ${item.color}`}>
                    <item.icon className="h-6 w-6" />
                  </div>
                  <div>
                    <h3 className="font-bold text-white group-hover:text-blue-400 transition-colors">{item.name}</h3>
                    <p className="text-sm text-zinc-500 mt-1 leading-relaxed">{item.description}</p>
                  </div>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </div>
    </div>
  )
}
