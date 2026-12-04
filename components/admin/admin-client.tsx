'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from 'sonner'
import {
  Activity,
  AlertOctagon,
  BadgeCheck,
  RefreshCw,
  Search,
  ShieldAlert,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Select } from '@/components/ui/select'
import { adminResyncAccount, setKillSwitch } from '@/app/actions/admin'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'
import { cn, formatDateTime, formatMoney, formatNumber, maskLogin, relativeTime } from '@/lib/utils'

export interface AdminUserRow {
  id: string
  email: string
  fullName: string | null
  role: string
  plan: string
  status: string
  accounts: Array<{
    id: string
    login: string
    brokerServer: string
    currency: string
    connectionStatus: string
    isBotEnabled: boolean
    equity: number | null
    metaapiAccountId: string
  }>
  createdAt: string
}

export interface AdminSignalRow {
  id: string
  signalId: string
  event: string
  symbol: string
  side: string
  masterTicket: number
  receivedAt: string
  deliveries: Array<{
    id: string
    accountLogin: string
    status: string
    skipReason: string | null
    error: string | null
    latencyMs: number | null
  }>
}

export interface AdminLogRow {
  id: string
  direction: string
  route: string
  statusCode: number
  payloadHash: string | null
  error: string | null
  createdAt: string
}

export interface AdminView {
  stats: {
    users: number
    activeSubscriptions: number
    pastDue: number
    connectedAccounts: number
    botsRunning: number
    aum: number
  }
  users: AdminUserRow[]
  signals: AdminSignalRow[]
  logs: AdminLogRow[]
  killSwitch: boolean
}

function deliveryBadge(status: string) {
  if (status === 'executed') return <Badge variant="success">executed</Badge>
  if (status === 'failed') return <Badge variant="danger">failed</Badge>
  if (status === 'skipped') return <Badge variant="warning">skipped</Badge>
  if (status === 'queued') return <Badge variant="muted">queued</Badge>
  return <Badge variant="muted">{status}</Badge>
}

function statusCodeBadge(code: number) {
  if (code >= 500) return <Badge variant="danger">{code}</Badge>
  if (code >= 400) return <Badge variant="warning">{code}</Badge>
  if (code >= 300) return <Badge variant="muted">{code}</Badge>
  return <Badge variant="success">{code}</Badge>
}

export function AdminClient({ view }: { view: AdminView }) {
  const router = useRouter()
  const [pending, startTransition] = useTransition()
  const [query, setQuery] = useState('')
  const [logFilter, setLogFilter] = useState<'all' | 'error' | 'ok'>('all')
  const [logs, setLogs] = useState<AdminLogRow[]>(view.logs)
  const [killDialog, setKillDialog] = useState(false)
  const [killReason, setKillReason] = useState('')
  const [openSignal, setOpenSignal] = useState<AdminSignalRow | null>(null)

  useEffect(() => {
    setLogs(view.logs)
  }, [view.logs])

  useEffect(() => {
    const supabase = createSupabaseBrowserClient()
    if (!supabase) return

    const channel = supabase
      .channel('admin-webhook-logs')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'webhook_logs' },
        (payload) => {
          const row = payload.new as {
            id: string
            direction: string
            route: string
            status_code: number
            payload_hash: string | null
            error: string | null
            created_at: string
          }
          setLogs((current) => [
            {
              id: row.id,
              direction: row.direction,
              route: row.route,
              statusCode: row.status_code,
              payloadHash: row.payload_hash,
              error: row.error,
              createdAt: row.created_at,
            },
            ...current,
          ].slice(0, 200))
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [])

  const filteredUsers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!needle) return view.users
    return view.users.filter(
      (user) =>
        user.email.toLowerCase().includes(needle) ||
        (user.fullName ?? '').toLowerCase().includes(needle) ||
        user.accounts.some((account) => account.login.includes(needle)),
    )
  }, [query, view.users])

  const filteredLogs = useMemo(() => {
    if (logFilter === 'all') return logs
    if (logFilter === 'error') return logs.filter((log) => log.statusCode >= 400)
    return logs.filter((log) => log.statusCode < 400)
  }, [logFilter, logs])

  const applyKillSwitch = (enabled: boolean) => {
    startTransition(async () => {
      const result = await setKillSwitch({ enabled, reason: killReason || undefined })
      if (!result.ok) {
        toast.error(result.error ?? 'Could not update the kill switch')
        return
      }
      toast.success(result.message ?? 'Updated')
      setKillDialog(false)
      setKillReason('')
      router.refresh()
    })
  }

  const resync = (accountId: string) => {
    startTransition(async () => {
      const result = await adminResyncAccount(accountId)
      if (result.ok) toast.success(result.message ?? 'Re-synced')
      else toast.error(result.error ?? result.message ?? 'Re-sync failed')
      router.refresh()
    })
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl font-semibold tracking-tight">Admin</h1>
            {view.killSwitch ? (
              <Badge variant="danger">
                <AlertOctagon className="h-3 w-3" aria-hidden="true" /> Kill switch on
              </Badge>
            ) : (
              <Badge variant="success">Trading armed</Badge>
            )}
          </div>
          <p className="mt-1 text-xs text-muted">
            Operations console. Every action here is written to the audit log.
          </p>
        </div>

        <Button
          variant={view.killSwitch ? 'secondary' : 'destructive'}
          onClick={() => setKillDialog(true)}
        >
          <ShieldAlert aria-hidden="true" />
          {view.killSwitch ? 'Resume trading' : 'Emergency kill switch'}
        </Button>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        {[
          { label: 'Users', value: String(view.stats.users), icon: Users },
          { label: 'Active subs', value: String(view.stats.activeSubscriptions), icon: BadgeCheck },
          { label: 'Past due', value: String(view.stats.pastDue), icon: XCircle },
          { label: 'Connected', value: String(view.stats.connectedAccounts), icon: Activity },
          { label: 'Bots running', value: String(view.stats.botsRunning), icon: Activity },
          {
            label: 'AUM connected',
            value: formatMoney(view.stats.aum, 'USD', { decimals: 0 }),
            icon: Wallet,
          },
        ].map((item) => (
          <div key={item.label} className="rounded-xl border border-border bg-surface p-3">
            <div className="flex items-center justify-between">
              <p className="text-[10px] uppercase tracking-wider text-muted">{item.label}</p>
              <item.icon className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
            </div>
            <p className="mt-1.5 text-lg font-semibold tabular-nums">{item.value}</p>
          </div>
        ))}
      </div>

      <Tabs defaultValue="users">
        <TabsList>
          <TabsTrigger value="users">Users</TabsTrigger>
          <TabsTrigger value="signals">Signals &amp; deliveries</TabsTrigger>
          <TabsTrigger value="logs">Webhook logs</TabsTrigger>
        </TabsList>

        <TabsContent value="users">
          <div className="rounded-xl border border-border bg-surface">
            <div className="flex items-center gap-2 border-b border-border p-4">
              <div className="relative flex-1">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted"
                  aria-hidden="true"
                />
                <Input
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Search by email, name or MT5 login"
                  className="pl-9"
                  aria-label="Search users"
                />
              </div>
              <span className="text-[11px] text-muted">{filteredUsers.length} shown</span>
            </div>

            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>User</TableHead>
                  <TableHead>Plan</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Accounts</TableHead>
                  <TableHead>Joined</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={5} className="py-8 text-center text-xs text-muted">
                      No users match that search.
                    </TableCell>
                  </TableRow>
                )}
                {filteredUsers.map((user) => (
                  <TableRow key={user.id}>
                    <TableCell>
                      <p className="text-xs font-medium">{user.fullName ?? '—'}</p>
                      <p className="text-[10px] text-muted">{user.email}</p>
                    </TableCell>
                    <TableCell className="text-xs capitalize">{user.plan}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          user.status === 'active' || user.status === 'trialing'
                            ? 'success'
                            : user.status === 'past_due'
                              ? 'danger'
                              : 'muted'
                        }
                      >
                        {user.status}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      {user.accounts.length === 0 ? (
                        <span className="text-[11px] text-muted">none</span>
                      ) : (
                        <ul className="space-y-1.5">
                          {user.accounts.map((account) => (
                            <li key={account.id} className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px]">
                                #{maskLogin(account.login)}
                              </span>
                              <span className="text-[10px] text-muted">{account.brokerServer}</span>
                              <Badge
                                variant={
                                  account.connectionStatus === 'connected' ? 'success' : 'muted'
                                }
                              >
                                {account.connectionStatus}
                              </Badge>
                              {account.isBotEnabled && <Badge variant="gold">bot</Badge>}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-6 px-2 text-[10px]"
                                onClick={() => resync(account.id)}
                                loading={pending}
                              >
                                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                                Re-sync
                              </Button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-[11px] text-muted">
                      {formatDateTime(user.createdAt)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="signals">
          <div className="rounded-xl border border-border bg-surface">
            <div className="border-b border-border p-4">
              <h2 className="text-sm font-semibold">Recent master signals</h2>
              <p className="text-xs text-muted">
                Click a signal to inspect every delivery, skip reason and latency.
              </p>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Signal</TableHead>
                  <TableHead>Event</TableHead>
                  <TableHead>Symbol</TableHead>
                  <TableHead>Ticket</TableHead>
                  <TableHead>Deliveries</TableHead>
                  <TableHead>Received</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {view.signals.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-xs text-muted">
                      No signals received yet.
                    </TableCell>
                  </TableRow>
                )}
                {view.signals.map((signal) => {
                  const executed = signal.deliveries.filter((d) => d.status === 'executed').length
                  const failed = signal.deliveries.filter((d) => d.status === 'failed').length
                  return (
                    <TableRow
                      key={signal.id}
                      className="cursor-pointer"
                      onClick={() => setOpenSignal(signal)}
                    >
                      <TableCell className="font-mono text-[10px]">{signal.signalId}</TableCell>
                      <TableCell>
                        <Badge variant={signal.event === 'ENTRY' ? 'gold' : 'outline'}>
                          {signal.event}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs">{signal.symbol}</TableCell>
                      <TableCell className="font-mono text-[10px]">{signal.masterTicket}</TableCell>
                      <TableCell className="text-[11px]">
                        <span className="text-success">{executed} ok</span>
                        {failed > 0 && <span className="ml-2 text-danger">{failed} failed</span>}
                        <span className="ml-2 text-muted">/ {signal.deliveries.length}</span>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-[11px] text-muted">
                        {relativeTime(signal.receivedAt)}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        </TabsContent>

        <TabsContent value="logs">
          <div className="rounded-xl border border-border bg-surface">
            <div className="flex flex-col gap-2 border-b border-border p-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-sm font-semibold">Webhook delivery logs</h2>
                <p className="text-xs text-muted">
                  Streaming live · {filteredLogs.length} entries
                </p>
              </div>
              <Select
                aria-label="Filter logs"
                value={logFilter}
                onChange={(event) => setLogFilter(event.target.value as 'all' | 'error' | 'ok')}
                className="w-40"
              >
                <option value="all">All statuses</option>
                <option value="error">Errors only</option>
                <option value="ok">Success only</option>
              </Select>
            </div>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Time</TableHead>
                  <TableHead>Direction</TableHead>
                  <TableHead>Route</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Payload hash</TableHead>
                  <TableHead>Error</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredLogs.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-xs text-muted">
                      Nothing logged for this filter yet.
                    </TableCell>
                  </TableRow>
                )}
                {filteredLogs.slice(0, 60).map((log) => (
                  <TableRow key={log.id}>
                    <TableCell className="whitespace-nowrap text-[10px] text-muted">
                      {formatDateTime(log.createdAt)}
                    </TableCell>
                    <TableCell className="text-[11px] capitalize">{log.direction}</TableCell>
                    <TableCell className="text-[10px]">{log.route}</TableCell>
                    <TableCell>{statusCodeBadge(log.statusCode)}</TableCell>
                    <TableCell className="font-mono text-[10px] text-muted">
                      {log.payloadHash ?? '—'}
                    </TableCell>
                    <TableCell
                      className={cn(
                        'max-w-[16rem] truncate text-[10px]',
                        log.error ? 'text-danger' : 'text-muted',
                      )}
                      title={log.error ?? undefined}
                    >
                      {log.error ?? '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </TabsContent>
      </Tabs>

      <Dialog open={killDialog} onOpenChange={setKillDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {view.killSwitch ? 'Resume global trading?' : 'Engage the emergency kill switch?'}
            </DialogTitle>
            <DialogDescription>
              {view.killSwitch
                ? 'New entries will be allowed again for every eligible subscriber.'
                : 'All new entries stop immediately for every account. Existing positions keep their stop losses and will still be managed to close.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="kill-reason">Reason (recorded in the audit log)</Label>
            <Input
              id="kill-reason"
              value={killReason}
              onChange={(event) => setKillReason(event.target.value)}
              placeholder="e.g. broker outage — halting new risk"
              maxLength={200}
            />
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setKillDialog(false)}>
              Cancel
            </Button>
            <Button
              variant={view.killSwitch ? 'default' : 'destructive'}
              loading={pending}
              onClick={() => applyKillSwitch(!view.killSwitch)}
            >
              {view.killSwitch ? 'Resume trading' : 'Engage kill switch'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={openSignal !== null} onOpenChange={(open) => !open && setOpenSignal(null)}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Delivery breakdown</DialogTitle>
            <DialogDescription className="font-mono text-[11px]">
              {openSignal?.signalId}
            </DialogDescription>
          </DialogHeader>

          <div className="max-h-[50vh] overflow-y-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Account</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Reason / error</TableHead>
                  <TableHead className="text-right">Latency</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {(openSignal?.deliveries ?? []).map((delivery) => (
                  <TableRow key={delivery.id}>
                    <TableCell className="font-mono text-[10px]">#{delivery.accountLogin}</TableCell>
                    <TableCell>{deliveryBadge(delivery.status)}</TableCell>
                    <TableCell className="max-w-[18rem] text-[10px] text-muted">
                      {delivery.error ?? delivery.skipReason ?? '—'}
                    </TableCell>
                    <TableCell className="text-right text-[10px] tabular-nums">
                      {delivery.latencyMs !== null ? `${formatNumber(delivery.latencyMs, 0)} ms` : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
