function DashboardPage() {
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
    </div>
  );
}

export default DashboardPage;
