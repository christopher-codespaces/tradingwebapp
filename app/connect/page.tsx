import { redirect } from 'next/navigation'

/** Short alias: /connect lands on the authenticated connect wizard. */
export default function ConnectAliasPage() {
  redirect('/dashboard/connect')
}
