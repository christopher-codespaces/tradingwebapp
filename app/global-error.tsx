'use client'

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string }
  reset: () => void
}) {
  return (
    <html lang="en">
      <body
        style={{
          background: '#090D16',
          color: '#E8ECF4',
          fontFamily: 'ui-sans-serif, system-ui, sans-serif',
          display: 'flex',
          minHeight: '100vh',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '24px',
        }}
      >
        <div style={{ maxWidth: 420, textAlign: 'center' }}>
          <h1 style={{ fontSize: 20, fontWeight: 600, marginBottom: 8 }}>
            The application could not start
          </h1>
          <p style={{ color: '#8A94A9', fontSize: 14, marginBottom: 20 }}>
            {error.digest ? `Reference ${error.digest}. ` : ''}Please retry. If it persists, contact
            support.
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              background: 'linear-gradient(135deg,#E5C158,#D4AF37)',
              color: '#12100A',
              border: 'none',
              borderRadius: 8,
              padding: '10px 20px',
              fontWeight: 600,
              cursor: 'pointer',
            }}
          >
            Retry
          </button>
        </div>
      </body>
    </html>
  )
}
