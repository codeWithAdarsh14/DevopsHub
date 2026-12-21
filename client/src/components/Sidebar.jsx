import { NavLink } from 'react-router-dom';

function Sidebar() {
  return (
    <aside className="flex w-64 shrink-0 flex-col border-r border-slate-800 bg-slate-900">
      <div className="flex h-16 items-center gap-3 border-b border-slate-800 px-6">
        <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-sm font-bold text-white">
          DH
        </div>
        <div>
          <span className="text-base font-semibold tracking-tight text-white">
            DevOpsHub
          </span>
          <p className="text-xs text-slate-400">Collaboration &amp; Ops</p>
        </div>
      </div>

      <nav className="flex-1 space-y-1 p-4" aria-label="Main navigation">
        <NavLink
          to="/"
          end
          className={({ isActive }) =>
            `flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
              isActive
                ? 'bg-indigo-600/15 text-indigo-400'
                : 'text-slate-300 hover:bg-slate-800 hover:text-white'
            }`
          }
        >
          <span>Dashboard</span>
        </NavLink>
      </nav>

      <div className="border-t border-slate-800 px-6 py-4">
        <p className="text-xs text-slate-500">DevOpsHub v0.1.0</p>
      </div>
    </aside>
  );
}

export default Sidebar;
