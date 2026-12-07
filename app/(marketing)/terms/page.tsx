import type { Metadata } from 'next'
import { LegalPage } from '@/components/marketing/legal-page'

export const metadata: Metadata = { title: 'Terms of service' }

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      updated="6 December 2026"
      intro="These terms govern your use of GoldPulse Cloud, a software service that mirrors trades from our master strategy to MetaTrader 5 accounts you connect. By creating an account you agree to them."
    >
      <section>
        <h2>1. What GoldPulse is — and is not</h2>
        <p className="mt-2">
          GoldPulse provides execution software. We do not manage money, hold client funds, provide
          investment advice, or guarantee any trading result. Your broker holds your account and your
          funds; all orders are executed through the connection you authorise.
        </p>
      </section>

      <section>
        <h2>2. Your account and credentials</h2>
        <ul>
          <li>You must be at least 18 and legally able to trade in your jurisdiction.</li>
          <li>
            You are responsible for the accuracy of the MT5 credentials you submit and for permitting
            automated trading on that account with your broker.
          </li>
          <li>
            MT5 passwords are encrypted at rest. Never share your GoldPulse login; you are responsible
            for activity under it.
          </li>
        </ul>
      </section>

      <section>
        <h2>3. Subscriptions and billing</h2>
        <p className="mt-2">
          Paid plans are billed in advance through our payment providers. Cancelling stops future
          renewals; it does not refund the current period. If a payment fails, live mirroring pauses
          until the balance is settled, while existing positions remain protected by their stops.
          Internal operator accounts may be granted access without charge.
        </p>
      </section>

      <section>
        <h2>4. Risk controls</h2>
        <p className="mt-2">
          Guardrails (risk per trade, daily trade limit, profit target, max loss and session window)
          are enforced server-side for every new entry. They reduce risk; they do not eliminate it.
          Slippage, gaps, broker execution differences and connectivity failures can all produce
          results different from the master account.
        </p>
      </section>

      <section>
        <h2>5. Availability and changes</h2>
        <p className="mt-2">
          We aim for continuous operation but do not warrant uninterrupted service. We may pause
          mirroring globally, change strategy parameters, or withdraw features to protect accounts or
          comply with law. Material changes to these terms will be announced in the app.
        </p>
      </section>

      <section>
        <h2>6. Liability</h2>
        <p className="mt-2">
          To the maximum extent permitted by law, GoldPulse is not liable for trading losses,
          lost profits or indirect damages arising from use of the service. Our total liability for
          any claim is limited to the fees you paid in the three months before the claim.
        </p>
      </section>

      <section>
        <h2>7. Termination</h2>
        <p className="mt-2">
          You may stop using the service and remove your accounts at any time. We may suspend accounts
          that breach these terms, attempt to bypass guardrails, or expose the service to legal or
          security risk.
        </p>
      </section>
    </LegalPage>
  )
}
