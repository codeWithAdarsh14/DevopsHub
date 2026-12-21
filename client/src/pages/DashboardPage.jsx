import { useEffect, useState } from 'react';
import { fetchHealth } from '../services/apiClient';

function DashboardPage() {
  const [status, setStatus] = useState('loading');
  const [healthData, setHealthData] = useState(null);
  const [errorMessage, setErrorMessage] = useState('');

  useEffect(() => {
    let isMounted = true;

    async function loadHealth() {
      try {
        const result = await fetchHealth();
        if (!isMounted) return;
        setHealthData(result?.data ?? null);
        setStatus('success');
      } catch (err) {
        if (!isMounted) return;
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Unable to reach the DevOpsHub API.'
        );
        setStatus('error');
      }
    }

    loadHealth();

    return () => {
      isMounted = false;
    };
  }, []);

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold tracking-tight text-white">
          Welcome to DevOpsHub
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          GitHub-integrated developer collaboration and DevOps monitoring
          platform.
        </p>
      </div>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <h3 className="text-base font-medium text-white">
          Project Foundation Ready
        </h3>
        <p className="mt-2 text-sm leading-relaxed text-slate-400">
          The initial frontend shell is configured with React, Vite, Tailwind
          CSS, and React Router. Repository integrations, monitoring modules,
          and live telemetry will appear here as they are built.
        </p>
      </section>

      <section className="rounded-xl border border-slate-800 bg-slate-900/70 p-6">
        <div className="flex items-center justify-between gap-4">
          <h3 className="text-base font-medium text-white">Backend Health</h3>
          {status === 'loading' && (
            <span className="rounded-full border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-300">
              Checking...
            </span>
          )}
          {status === 'success' && (
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-medium text-emerald-400">
              Connected
            </span>
          )}
          {status === 'error' && (
            <span className="rounded-full border border-rose-500/30 bg-rose-500/10 px-3 py-1 text-xs font-medium text-rose-400">
              Disconnected
            </span>
          )}
        </div>

        {status === 'loading' && (
          <p className="mt-3 text-sm text-slate-400">
            Checking backend connection...
          </p>
        )}

        {status === 'success' && (
          <div className="mt-3 space-y-2 text-sm text-slate-300">
            <p className="text-slate-400">Backend connected.</p>
            <div className="flex flex-wrap gap-6 pt-1">
              <div>
                <span className="text-slate-500">API Status: </span>
                <span className="font-medium text-white">
                  {healthData?.status || 'Unknown'}
                </span>
              </div>
              <div>
                <span className="text-slate-500">Environment: </span>
                <span className="font-medium text-white">
                  {healthData?.environment || 'unknown'}
                </span>
              </div>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="mt-3 space-y-1 text-sm">
            <p className="font-medium text-rose-400">
              Backend connection failed
            </p>
            <p className="text-slate-400">
              {errorMessage}. Ensure the backend server is running and
              reachable.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

export default DashboardPage;
