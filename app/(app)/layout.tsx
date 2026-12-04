import { requireUser } from '@/lib/auth'
import { AppShell } from '@/components/app/app-shell'

const appName = process.env.NEXT_PUBLIC_APP_NAME || 'GoldPulse Cloud'

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireUser()

  return (
    <AppShell
      appName={appName}
      email={viewer.email}
      fullName={viewer.profile.full_name}
      isAdmin={viewer.profile.role === 'admin'}
    >
      {children}
    </AppShell>
  )
}
