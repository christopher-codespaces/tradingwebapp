import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'

const items = [
  {
    q: 'Do I need a VPS or to leave my computer on?',
    a: 'No. Your MetaTrader 5 account is executed through TickerAll cloud infrastructure. Once connected, GoldPulse mirrors signals whether your laptop is open, closed, or in a different country.',
  },
  {
    q: 'Which brokers are supported?',
    a: 'Any MT5 broker, including XM Global, Exness and MetaQuotes demo servers. Gold symbol naming differs between brokers (XAUUSD, XAUUSDm, GOLD); we detect your broker’s gold contract automatically and let you override it manually.',
  },
  {
    q: 'How much can I lose on a single trade?',
    a: 'You choose the risk per trade (0.25% to 1.0% of equity). Position size is calculated from the live equity, the distance to the stop loss and your broker’s tick value, then clamped to the broker’s minimum and maximum lot size. If the calculated size is below the minimum lot, the trade is skipped rather than rounded up.',
  },
  {
    q: 'What stops the bot if things go wrong?',
    a: 'Three layers: a per-trade hard stop loss, a daily maximum loss circuit breaker that blocks new entries until the next trading day, and a daily profit target that locks in gains. Operators also have a global emergency kill switch that halts all new executions instantly.',
  },
  {
    q: 'What happens to my open trades if my subscription lapses?',
    a: 'Existing positions continue to be managed — trailing stops, breakeven moves and closes are still honoured, so you are never left with a stranded trade. Only new entries are blocked until billing is settled.',
  },
  {
    q: 'How are my MT5 credentials protected?',
    a: 'Your trading password is encrypted with AES-256-GCM before it is stored, using a 12-byte random IV per encryption and an authentication tag that detects tampering. The ciphertext columns are not readable by any client role in the database, and the password is never returned by an API, written to a log, or sent to the browser.',
  },
  {
    q: 'Can I pause the bot?',
    a: 'Yes. Pause from the dashboard at any time. We ask for confirmation if you have open positions, and your existing trades keep their stop losses either way.',
  },
]

export function FaqSection() {
  return (
    <Accordion type="single" collapsible className="w-full">
      {items.map((item, index) => (
        <AccordionItem key={item.q} value={`item-${index}`}>
          <AccordionTrigger>{item.q}</AccordionTrigger>
          <AccordionContent>{item.a}</AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}
