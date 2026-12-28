import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import {
  BoltIcon,
  BrandLogo,
  CloudServerIllustration,
  EyeIcon,
  EyeOffIcon,
  LockIcon,
  MailIcon,
  MoonIcon,
  SunIcon,
  UserIcon,
} from '../components/Icons';
import { Button, ErrorBanner, Input } from '../components/ui';

function AuthPage({ mode = 'login' }) {
  const isRegister = mode === 'register';
  const navigate = useNavigate();
  const location = useLocation();
  const { login, register } = useAuth();
  const { theme, toggleTheme } = useTheme();

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const redirectTo = location.state?.from?.pathname || '/';

  const validate = () => {
    const nextErrors = {};
    if (isRegister && !name.trim()) {
      nextErrors.name = 'Name is required.';
    }
    if (!email.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      nextErrors.email = 'Please enter a valid email address.';
    }
    if (!password) {
      nextErrors.password = 'Password is required.';
    } else if (
      isRegister &&
      (password.length < 8 ||
        !/[a-z]/.test(password) ||
        !/[A-Z]/.test(password) ||
        !/\d/.test(password))
    ) {
      nextErrors.password =
        'Min 8 characters with uppercase, lowercase, and a number.';
    }
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMessage('');
    if (!validate()) return;

    setSubmitting(true);
    try {
      if (isRegister) {
        await register({ name: name.trim(), email: email.trim(), password });
      } else {
        await login({ email: email.trim(), password });
      }
      navigate(redirectTo, { replace: true });
    } catch (err) {
      setErrorMessage(
        err?.message ||
          (isRegister
            ? 'Unable to create your account.'
            : 'Invalid email or password.')
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="dh-ambient-glow flex min-h-screen flex-col bg-[var(--bg-main)] text-[var(--text-primary)]">
      <div className="flex items-center justify-end p-4 sm:p-6">
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-[var(--border-default)] bg-[var(--bg-card)] text-[var(--text-secondary)] transition-colors hover:border-[var(--brand)] hover:text-[var(--text-primary)]"
        >
          {theme === 'dark' ? (
            <SunIcon className="h-4 w-4" />
          ) : (
            <MoonIcon className="h-4 w-4" />
          )}
        </button>
      </div>

      <div className="mx-auto flex w-full max-w-5xl flex-1 items-center px-4 pb-12 sm:px-6">
        <div className="dh-card grid w-full overflow-hidden lg:grid-cols-2">
          {/* Left hero panel matching reference */}
          <div className="relative hidden flex-col justify-between border-r border-[var(--border-subtle)] bg-[var(--bg-secondary)] p-10 lg:flex">
            <div className="flex items-center gap-3">
              <BrandLogo className="h-9 w-9" />
              <span className="text-xl font-bold tracking-tight text-[var(--text-primary)]">
                DevOpsHub
              </span>
            </div>

            <div className="my-8 flex flex-col items-start">
              <h1 className="text-3xl font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                Build. Deploy.{' '}
                <span className="text-[var(--brand)]">Monitor.</span>
              </h1>
              <p className="mt-2 max-w-xs text-sm text-[var(--text-secondary)]">
                A complete DevOps collaboration and monitoring platform for
                modern development teams.
              </p>
              <div className="mt-8 self-center">
                <CloudServerIllustration />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3 border-t border-[var(--border-subtle)] pt-5 text-xs text-[var(--text-secondary)]">
              <div className="flex items-center gap-2">
                <BoltIcon className="h-3.5 w-3.5 text-[var(--brand)]" />
                <span>CI/CD Pipelines</span>
              </div>
              <div className="flex items-center gap-2">
                <span className="h-2 w-2 rounded-full bg-[var(--status-success)]" />
                <span>Live Monitoring</span>
              </div>
              <div className="flex items-center gap-2">
                <UserIcon className="h-3.5 w-3.5 text-[var(--brand-highlight)]" />
                <span>Team RBAC</span>
              </div>
            </div>
          </div>

          {/* Right auth form panel */}
          <div className="flex flex-col justify-center p-6 sm:p-10">
            <div className="mb-6 flex items-center gap-2.5 lg:hidden">
              <BrandLogo className="h-8 w-8" />
              <span className="text-lg font-bold tracking-tight">DevOpsHub</span>
            </div>

            <div className="mb-6 grid grid-cols-2 rounded-[var(--radius-sm)] border border-[var(--border-subtle)] bg-[var(--bg-input)] p-1 text-sm font-medium">
              <Link
                to="/login"
                className={`rounded-[6px] py-2 text-center transition-colors ${
                  !isRegister
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-highlight)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Sign In
              </Link>
              <Link
                to="/register"
                className={`rounded-[6px] py-2 text-center transition-colors ${
                  isRegister
                    ? 'bg-[var(--brand-soft)] text-[var(--brand-highlight)]'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Create Account
              </Link>
            </div>

            <div className="mb-6">
              <h2 className="text-2xl font-semibold tracking-tight text-[var(--text-primary)]">
                {isRegister ? 'Create your account' : 'Welcome Back'}
              </h2>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                {isRegister
                  ? 'Start collaborating on pipelines, deployments, and incidents.'
                  : 'Sign in to your DevOpsHub account.'}
              </p>
            </div>

            {errorMessage && (
              <div className="mb-4">
                <ErrorBanner message={errorMessage} />
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              {isRegister && (
                <Input
                  id="auth-name"
                  label="Full name"
                  type="text"
                  autoComplete="name"
                  placeholder="Adarsh Singh"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  error={fieldErrors.name}
                  leftIcon={<UserIcon className="h-4 w-4" />}
                />
              )}

              <Input
                id="auth-email"
                label="Email address"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                error={fieldErrors.email}
                leftIcon={<MailIcon className="h-4 w-4" />}
              />

              <Input
                id="auth-password"
                label="Password"
                type={showPassword ? 'text' : 'password'}
                autoComplete={isRegister ? 'new-password' : 'current-password'}
                placeholder={isRegister ? 'Min 8 chars, A-Z, a-z, 0-9' : '••••••••'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                error={fieldErrors.password}
                leftIcon={<LockIcon className="h-4 w-4" />}
                rightSlot={
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="rounded p-1 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                  >
                    {showPassword ? (
                      <EyeOffIcon className="h-4 w-4" />
                    ) : (
                      <EyeIcon className="h-4 w-4" />
                    )}
                  </button>
                }
              />

              <Button
                type="submit"
                size="lg"
                className="w-full"
                disabled={submitting}
              >
                {submitting
                  ? isRegister
                    ? 'Creating account...'
                    : 'Signing in...'
                  : isRegister
                    ? 'Create Account'
                    : 'Sign In'}
              </Button>
            </form>

            <div className="my-5 flex items-center gap-3 text-xs text-[var(--text-muted)]">
              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
              <span>or</span>
              <span className="h-px flex-1 bg-[var(--border-subtle)]" />
            </div>

            <Link
              to={isRegister ? '/login' : '/register'}
              className="inline-flex w-full items-center justify-center rounded-[var(--radius-sm)] border border-[var(--border-default)] bg-[var(--bg-card-elevated)] py-2.5 text-sm font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]"
            >
              {isRegister ? 'Sign in to an existing account' : 'Create an account'}
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AuthPage;
