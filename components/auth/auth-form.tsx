'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { toast } from 'sonner'
import { AlertCircle, Mail } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { createSupabaseBrowserClient } from '@/lib/supabase/client'

const loginSchema = z.object({
  email: z.string().email('Enter a valid email address'),
  password: z.string().min(1, 'Enter your password'),
})

const signupSchema = z
  .object({
    fullName: z.string().min(2, 'Tell us your name').max(80),
    email: z.string().email('Enter a valid email address'),
    password: z.string().min(8, 'Use at least 8 characters'),
    confirmPassword: z.string().min(8, 'Confirm your password'),
  })
  .refine((values) => values.password === values.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords do not match',
  })

type LoginValues = z.infer<typeof loginSchema>
type SignupValues = z.infer<typeof signupSchema>

function friendlyAuthError(message: string): string {
  const lower = message.toLowerCase()
  if (lower.includes('invalid login credentials')) return 'That email and password combination is not correct.'
  if (lower.includes('email not confirmed')) return 'Please confirm your email address first — check your inbox.'
  if (lower.includes('already registered') || lower.includes('user already exists')) {
    return 'An account with this email already exists. Try logging in instead.'
  }
  if (lower.includes('rate limit') || lower.includes('too many')) {
    return 'Too many attempts. Please wait a minute and try again.'
  }
  return message
}

export function AuthForm({ mode }: { mode: 'login' | 'signup' }) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const nextPath = searchParams.get('next')
  const initialError = searchParams.get('error')

  const [formError, setFormError] = useState<string | null>(initialError)
  const [oauthLoading, setOauthLoading] = useState(false)
  const [confirmationSent, setConfirmationSent] = useState(false)

  const supabase = createSupabaseBrowserClient()

  const loginForm = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  })

  const signupForm = useForm<SignupValues>({
    resolver: zodResolver(signupSchema),
    defaultValues: { fullName: '', email: '', password: '', confirmPassword: '' },
  })

  const redirectTarget = nextPath && nextPath.startsWith('/') && !nextPath.startsWith('//')
    ? nextPath
    : '/dashboard'

  if (!supabase) {
    return (
      <Alert variant="danger">
        <AlertCircle aria-hidden="true" />
        <AlertDescription>
          Authentication is not configured. Set NEXT_PUBLIC_SUPABASE_URL and
          NEXT_PUBLIC_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
          then restart the app.
        </AlertDescription>
      </Alert>
    )
  }

  const handleLogin = loginForm.handleSubmit(async (values) => {
    setFormError(null)
    const { error } = await supabase.auth.signInWithPassword({
      email: values.email.trim(),
      password: values.password,
    })
    if (error) {
      setFormError(friendlyAuthError(error.message))
      return
    }
    toast.success('Welcome back')
    router.push(redirectTarget)
    router.refresh()
  })

  const handleSignup = signupForm.handleSubmit(async (values) => {
    setFormError(null)
    const { data, error } = await supabase.auth.signUp({
      email: values.email.trim(),
      password: values.password,
      options: {
        data: { full_name: values.fullName.trim() },
        emailRedirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTarget)}`,
      },
    })
    if (error) {
      setFormError(friendlyAuthError(error.message))
      return
    }
    if (data.session) {
      toast.success('Account created')
      router.push('/dashboard/connect')
      router.refresh()
      return
    }
    setConfirmationSent(true)
  })

  const handleGoogle = async () => {
    setFormError(null)
    setOauthLoading(true)
    const { error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectTarget)}`,
      },
    })
    if (error) {
      setOauthLoading(false)
      setFormError(friendlyAuthError(error.message))
    }
  }

  if (confirmationSent) {
    return (
      <div className="text-center">
        <span className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-gold/30 bg-gold-muted text-gold">
          <Mail className="h-5 w-5" aria-hidden="true" />
        </span>
        <h1 className="mt-4 text-lg font-semibold">Check your inbox</h1>
        <p className="mt-2 text-sm text-muted">
          We sent a confirmation link to your email. Click it to activate your account, then log in.
        </p>
        <Button asChild variant="secondary" className="mt-5 w-full">
          <Link href="/login">Back to log in</Link>
        </Button>
      </div>
    )
  }

  return (
    <div>
      <h1 className="text-lg font-semibold">
        {mode === 'login' ? 'Log in to your account' : 'Create your account'}
      </h1>
      <p className="mt-1 text-xs text-muted">
        {mode === 'login'
          ? 'Access your dashboard, trades and bot controls.'
          : 'Start with a verified MT5 account in under five minutes.'}
      </p>

      {formError && (
        <Alert variant="danger" className="mt-4">
          <AlertCircle aria-hidden="true" />
          <AlertDescription>{formError}</AlertDescription>
        </Alert>
      )}

      <Button
        type="button"
        variant="secondary"
        className="mt-5 w-full"
        onClick={handleGoogle}
        loading={oauthLoading}
      >
        <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
          <path
            fill="#EA4335"
            d="M12 10.2v3.9h5.5c-.2 1.3-1.6 3.9-5.5 3.9-3.3 0-6-2.7-6-6s2.7-6 6-6c1.9 0 3.1.8 3.9 1.5l2.6-2.5C16.9 3.5 14.7 2.5 12 2.5 6.8 2.5 2.5 6.8 2.5 12S6.8 21.5 12 21.5c5.5 0 9.1-3.9 9.1-9.3 0-.6-.1-1.1-.2-1.6H12z"
          />
        </svg>
        Continue with Google
      </Button>

      <div className="my-5 flex items-center gap-3">
        <span className="h-px flex-1 bg-border" />
        <span className="text-[10px] uppercase tracking-wider text-muted">or</span>
        <span className="h-px flex-1 bg-border" />
      </div>

      {mode === 'login' ? (
        <form onSubmit={handleLogin} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              aria-invalid={Boolean(loginForm.formState.errors.email)}
              {...loginForm.register('email')}
            />
            {loginForm.formState.errors.email && (
              <p className="text-xs text-danger">{loginForm.formState.errors.email.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              aria-invalid={Boolean(loginForm.formState.errors.password)}
              {...loginForm.register('password')}
            />
            {loginForm.formState.errors.password && (
              <p className="text-xs text-danger">{loginForm.formState.errors.password.message}</p>
            )}
          </div>

          <Button type="submit" className="w-full" loading={loginForm.formState.isSubmitting}>
            Log in
          </Button>

          <p className="text-center text-xs text-muted">
            No account yet?{' '}
            <Link href="/signup" className="font-medium text-gold hover:underline">
              Create one
            </Link>
          </p>
        </form>
      ) : (
        <form onSubmit={handleSignup} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <Label htmlFor="fullName">Full name</Label>
            <Input
              id="fullName"
              autoComplete="name"
              placeholder="Sanele Dlamini"
              aria-invalid={Boolean(signupForm.formState.errors.fullName)}
              {...signupForm.register('fullName')}
            />
            {signupForm.formState.errors.fullName && (
              <p className="text-xs text-danger">{signupForm.formState.errors.fullName.message}</p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              aria-invalid={Boolean(signupForm.formState.errors.email)}
              {...signupForm.register('email')}
            />
            {signupForm.formState.errors.email && (
              <p className="text-xs text-danger">{signupForm.formState.errors.email.message}</p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="password">Password</Label>
              <Input
                id="password"
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                aria-invalid={Boolean(signupForm.formState.errors.password)}
                {...signupForm.register('password')}
              />
              {signupForm.formState.errors.password && (
                <p className="text-xs text-danger">{signupForm.formState.errors.password.message}</p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="confirmPassword">Confirm</Label>
              <Input
                id="confirmPassword"
                type="password"
                autoComplete="new-password"
                placeholder="Repeat password"
                aria-invalid={Boolean(signupForm.formState.errors.confirmPassword)}
                {...signupForm.register('confirmPassword')}
              />
              {signupForm.formState.errors.confirmPassword && (
                <p className="text-xs text-danger">
                  {signupForm.formState.errors.confirmPassword.message}
                </p>
              )}
            </div>
          </div>

          <Button type="submit" className="w-full" loading={signupForm.formState.isSubmitting}>
            Create account
          </Button>

          <p className="text-center text-xs text-muted">
            Already registered?{' '}
            <Link href="/login" className="font-medium text-gold hover:underline">
              Log in
            </Link>
          </p>
        </form>
      )}
    </div>
  )
}
