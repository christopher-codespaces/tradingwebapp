#!/usr/bin/env node
/**
 * Create (or promote) an admin / monitor login.
 *
 * Usage:
 *   node --env-file=.env.local scripts/create-admin.mjs <email> <password> ["Full Name"]
 *
 * Example:
 *   node --env-file=.env.local scripts/create-admin.mjs \
 *     sanele@example.com 'a-long-random-password' "Sanele Biyela"
 *
 * Uses the Supabase service-role key, so run it locally (or from a trusted
 * machine) — never in the browser. Safe to re-run: an existing login is
 * promoted to `role = 'admin'` and its password is reset.
 */

const [, , email, password, fullName] = process.argv

if (!email || !password) {
  console.error('Usage: node --env-file=.env.local scripts/create-admin.mjs <email> <password> ["Full Name"]')
  process.exit(1)
}

if (password.length < 12) {
  console.error('Refusing to set a password shorter than 12 characters.')
  process.exit(1)
}

const baseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').replace(/\/+$/, '')
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_SECRET_KEY

if (!baseUrl || !serviceKey) {
  console.error(
    'Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.\n' +
      'Run with: node --env-file=.env.local scripts/create-admin.mjs <email> <password>',
  )
  process.exit(1)
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
  'Content-Type': 'application/json',
}

async function call(path, init = {}) {
  const response = await fetch(`${baseUrl}${path}`, { ...init, headers: { ...headers, ...init.headers } })
  const text = await response.text()
  let body = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  return { ok: response.ok, status: response.status, body }
}

function describe(body) {
  if (!body) return ''
  if (typeof body === 'string') return body
  return body.msg ?? body.message ?? body.error_description ?? body.error ?? JSON.stringify(body)
}

async function findUserIdByEmail(targetEmail) {
  // Supabase's admin user list has no email filter, so read the mirrored
  // profiles table first (it always contains one row per auth user).
  const result = await call(
    `/rest/v1/profiles?email=eq.${encodeURIComponent(targetEmail)}&select=id,email`,
  )
  if (result.ok && Array.isArray(result.body) && result.body.length > 0) {
    return result.body[0].id
  }

  for (let page = 1; page <= 20; page += 1) {
    const listed = await call(`/auth/v1/admin/users?page=${page}&per_page=200`)
    if (!listed.ok) return null
    const users = listed.body?.users ?? []
    const match = users.find((user) => (user.email ?? '').toLowerCase() === targetEmail)
    if (match) return match.id
    if (users.length < 200) return null
  }
  return null
}

async function main() {
  const normalisedEmail = email.trim().toLowerCase()
  let userId = null

  const created = await call('/auth/v1/admin/users', {
    method: 'POST',
    body: JSON.stringify({
      email: normalisedEmail,
      password,
      email_confirm: true,
      user_metadata: fullName ? { full_name: fullName } : {},
    }),
  })

  if (created.ok) {
    userId = created.body?.id ?? null
    console.log(`✓ Created auth user ${normalisedEmail}`)
  } else {
    userId = await findUserIdByEmail(normalisedEmail)
    if (!userId) {
      console.error(`✗ Could not create the user: ${describe(created.body)}`)
      process.exit(1)
    }
    const updated = await call(`/auth/v1/admin/users/${userId}`, {
      method: 'PUT',
      body: JSON.stringify({
        password,
        email_confirm: true,
        user_metadata: fullName ? { full_name: fullName } : {},
      }),
    })
    if (!updated.ok) {
      console.error(`✗ Could not reset the password: ${describe(updated.body)}`)
      process.exit(1)
    }
    console.log(`✓ Existing auth user ${normalisedEmail} — password reset`)
  }

  if (!userId) {
    console.error('✗ Supabase did not return a user id.')
    process.exit(1)
  }

  const profile = await call(`/rest/v1/profiles?id=eq.${userId}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      role: 'admin',
      ...(fullName ? { full_name: fullName } : {}),
    }),
  })

  if (!profile.ok) {
    console.error(`✗ Could not promote the profile: ${describe(profile.body)}`)
    process.exit(1)
  }

  if (!Array.isArray(profile.body) || profile.body.length === 0) {
    // The handle_new_user trigger should have created the row; repair it.
    const repaired = await call('/rest/v1/profiles', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        id: userId,
        email: normalisedEmail,
        role: 'admin',
        ...(fullName ? { full_name: fullName } : {}),
      }),
    })
    if (!repaired.ok) {
      console.error(`✗ Profile row is missing and could not be created: ${describe(repaired.body)}`)
      process.exit(1)
    }
    console.log('✓ Recreated the missing profile row as admin')
  }

  // Internal operator account: comp an active Pro subscription so any query that
  // joins subscriptions (billing screens, quotas, reports) sees a real record.
  const comped = await call('/rest/v1/subscriptions?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
    body: JSON.stringify({
      user_id: userId,
      provider: 'none',
      plan: 'pro',
      status: 'active',
      currency: 'USD',
    }),
  })
  if (!comped.ok) {
    console.error(`✗ Could not comp the subscription: ${describe(comped.body)}`)
    process.exit(1)
  }
  console.log('✓ Comped Pro subscription (active, internal)')

  const subscription = await call(`/rest/v1/subscriptions?user_id=eq.${userId}&select=plan,status`)
  const plan = Array.isArray(subscription.body) && subscription.body.length > 0 ? subscription.body[0] : null

  console.log('')
  console.log('Admin / monitor account ready:')
  console.log(`  email: ${normalisedEmail}`)
  console.log(`  role:  admin`)
  if (plan) console.log(`  plan:  ${plan.plan} (${plan.status})`)
  console.log('')
  console.log('Sign in at https://<your-domain>/login, then open /admin/master-monitor.')
  console.log('Admins do not need a paid subscription to view the monitor or the journal.')
}

main().catch((error) => {
  console.error('✗ Unexpected failure:', error instanceof Error ? error.message : error)
  process.exit(1)
})
