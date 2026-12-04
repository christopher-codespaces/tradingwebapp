import type { Config } from 'tailwindcss'
import tailwindcssAnimate from 'tailwindcss-animate'

const config: Config = {
  darkMode: ['class'],
  content: [
    './app/**/*.{ts,tsx}',
    './components/**/*.{ts,tsx}',
    './lib/**/*.{ts,tsx}',
  ],
  theme: {
    container: {
      center: true,
      padding: { DEFAULT: '1rem', sm: '1.5rem', lg: '2rem' },
      screens: { '2xl': '1280px' },
    },
    extend: {
      colors: {
        bg: 'var(--bg)',
        background: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-sunken': 'var(--surface-sunken)',
        border: 'var(--border)',
        ink: 'var(--ink)',
        'ink-2': 'var(--ink-2)',
        text: 'var(--text)',
        foreground: 'var(--text)',
        'text-muted': 'var(--text-muted)',
        muted: 'var(--text-muted)',
        'text-faint': 'var(--text-faint)',
        gold: {
          DEFAULT: 'var(--gold)',
          hover: 'var(--gold-hover)',
          ink: 'var(--gold-ink)',
        },
        mint: 'var(--mint)',
        sky: 'var(--sky)',
        lavender: 'var(--lavender)',
        cream: 'var(--cream)',
        success: 'var(--success)',
        'success-bg': 'var(--success-bg)',
        danger: 'var(--danger)',
        'danger-bg': 'var(--danger-bg)',
        'warning-bg': 'var(--warning-bg)',
        'warning-border': 'var(--warning-border)',
        'warning-text': 'var(--warning-text)',
        'info-bg': 'var(--info-bg)',
        ring: 'var(--gold)',
      },
      fontFamily: {
        serif: ['var(--font-serif)', 'Georgia', 'serif'],
        sans: ['var(--font-sans)', 'ui-sans-serif', 'system-ui', 'sans-serif'],
        mono: ['var(--font-mono)', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        lg: '1rem',
        md: '0.625rem',
        sm: '0.375rem',
        card: '1rem',
        panel: '1.25rem',
      },
      boxShadow: {
        card: '0 1px 2px rgba(10,14,22,.04)',
        float: '0 12px 40px rgba(10,14,22,.12)',
      },
      keyframes: {
        'accordion-down': {
          from: { height: '0' },
          to: { height: 'var(--radix-accordion-content-height)' },
        },
        'accordion-up': {
          from: { height: 'var(--radix-accordion-content-height)' },
          to: { height: '0' },
        },
        shimmer: {
          '100%': { transform: 'translateX(100%)' },
        },
      },
      animation: {
        'accordion-down': 'accordion-down 0.2s ease-out',
        'accordion-up': 'accordion-up 0.2s ease-out',
        shimmer: 'shimmer 1.6s infinite',
      },
    },
  },
  plugins: [tailwindcssAnimate],
}

export default config
