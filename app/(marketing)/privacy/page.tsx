import type { Metadata } from 'next'
import { LegalPage } from '@/components/marketing/legal-page'

export const metadata: Metadata = { title: 'Privacy policy' }

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="6 December 2026"
      intro="This policy explains what GoldPulse Cloud collects, why we need it, and the choices you have. We collect the minimum required to mirror trades securely."
    >
      <section>
        <h2>1. What we collect</h2>
        <ul>
          <li>
            <strong className="text-foreground">Account data:</strong> your email address, name and
            role, so you can sign in and we can identify your account.
          </li>
          <li>
            <strong className="text-foreground">Trading credentials:</strong> the MT5 login, broker
            server and trading password you submit. Passwords are encrypted with AES-256-GCM before
            storage and are never returned to a browser.
          </li>
          <li>
            <strong className="text-foreground">Trading data:</strong> accounts, balances, positions,
            trades, risk settings and daily statistics needed to execute and display mirroring.
          </li>
          <li>
            <strong className="text-foreground">Technical data:</strong> authentication cookies,
            webhook logs and audit records used for security and troubleshooting.
          </li>
        </ul>
      </section>

      <section>
        <h2>2. How we use it</h2>
        <p className="mt-2">
          To authenticate you, connect and verify your MT5 account, mirror the master strategy,
          enforce your guardrails, show your dashboard and history, process subscription payments, and
          keep the service secure.
        </p>
      </section>

      <section>
        <h2>3. Sharing</h2>
        <p className="mt-2">
          We share data with the processors that run the service: Supabase (database and
          authentication), our MT5 connectivity provider, and our payment providers. We do not sell
          personal data or share it for advertising. TradingView charts embedded in the app are served
          by TradingView and are subject to their own privacy policy.
        </p>
      </section>

      <section>
        <h2>4. Retention</h2>
        <p className="mt-2">
          Trade history and audit logs are retained while your account is active so statements and
          performance remain accurate. Removing an MT5 account deletes its encrypted credentials;
          closed trade records may be kept for accounting and dispute purposes. You can request
          deletion of your account by email.
        </p>
      </section>

      <section>
        <h2>5. Your rights</h2>
        <p className="mt-2">
          You may access, correct or delete your personal data, object to processing, or export your
          trade history. Requests are handled within 30 days. You can change your password and
          notification preferences from the Settings page.
        </p>
      </section>

      <section>
        <h2>6. Security</h2>
        <p className="mt-2">
          Access to trading data is restricted by row-level security. Server-side keys never reach the
          browser, webhooks are signed, and credentials are encrypted at rest. No system is perfectly
          secure; if we detect a breach affecting your data we will notify you.
        </p>
      </section>
    </LegalPage>
  )
}
