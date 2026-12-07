import type { Metadata } from 'next'
import { LegalPage } from '@/components/marketing/legal-page'

export const metadata: Metadata = { title: 'Risk disclaimer' }

export default function RiskDisclaimerPage() {
  return (
    <LegalPage
      title="Risk disclaimer"
      updated="6 December 2026"
      intro="Automated trading of leveraged gold (XAUUSD) carries a high risk of rapid loss. Read this before connecting an account."
    >
      <section className="rounded-lg border border-danger/25 bg-danger/5 p-4 text-[13px] text-foreground">
        <p>
          Trading foreign exchange and contracts for difference on margin carries a high level of risk
          and may not be suitable for all investors. Leverage can work against you as easily as for
          you. You could lose more than your initial deposit. Past performance is not indicative of
          future results.
        </p>
      </section>

      <section>
        <h2>1. No advice, no guarantees</h2>
        <p className="mt-2">
          GoldPulse provides execution software only. Nothing in the app, the journal, the master
          monitor or any report is financial, investment or tax advice, and no return is promised or
          implied. Historical statistics describe what a strategy did, not what it will do.
        </p>
      </section>

      <section>
        <h2>2. How losses happen</h2>
        <ul>
          <li>Gold is volatile and can gap through stop levels, producing losses larger than planned.</li>
          <li>Execution differs between brokers: spread, slippage, commission and swap change outcomes.</li>
          <li>Connectivity or platform outages can delay or prevent an order, exit or stop update.</li>
          <li>Mirroring is not simultaneous; your fill price will differ from the master&apos;s.</li>
          <li>No stop loss is a guarantee — it is an instruction that may not be fillable.</li>
        </ul>
      </section>

      <section>
        <h2>3. Guardrails reduce, not remove, risk</h2>
        <p className="mt-2">
          Risk per trade, the daily trade cap, the profit-target lockout, the daily max-loss circuit
          breaker and the session filter limit exposure. They do not protect against overnight gaps,
          abnormal volatility or a losing sequence that occurs faster than the limits apply.
        </p>
      </section>

      <section>
        <h2>4. Your responsibility</h2>
        <p className="mt-2">
          You choose the account, the risk settings and whether the bot runs. Only risk capital you can
          afford to lose, verify that automated trading is permitted by your broker and jurisdiction,
          and monitor the account. Pause the bot whenever conditions change.
        </p>
      </section>

      <section>
        <h2>5. Regulatory notice</h2>
        <p className="mt-2">
          GoldPulse is not a licensed financial services provider, broker or portfolio manager. It does
          not hold client funds and does not execute orders itself. Your relationship for trading
          services is with your broker.
        </p>
      </section>
    </LegalPage>
  )
}
