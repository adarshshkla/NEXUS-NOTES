import React, { useState, useEffect } from 'react';
import { Outlet, Link, useLocation } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext';
import { Moon, Sun, BookOpen, LogOut, Flame, Bird, User as UserIcon, Sparkles, Video } from 'lucide-react';
import { cn } from '../lib/utils';
import { Toaster } from 'sonner';
import { motion, AnimatePresence } from 'motion/react';

// A small animated streak in the header
const BrandLogo = () => (
  <Link to="/" className="flex items-center gap-2.5 group select-none" aria-label="Nexus Notes Home">
    <div className="relative w-9 h-9 flex-shrink-0">
      {/* Glow ring */}
      <div className="absolute inset-0 rounded-xl gradient-brand opacity-0 group-hover:opacity-60 blur-md transition-all duration-300" />
      <div className="relative w-9 h-9 gradient-brand rounded-xl flex items-center justify-center shadow-md group-hover:shadow-indigo-500/30 transition-all duration-300">
        <BookOpen className="w-[18px] h-[18px] text-white" strokeWidth={2} />
      </div>
    </div>
    <div className="flex flex-col leading-none">
      <span className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-white">
        Nexus<span className="gradient-text">Notes</span>
      </span>
      <span className="text-[9px] font-semibold text-slate-400 uppercase tracking-[0.15em] leading-none mt-0.5">
        Second Brain
      </span>
    </div>
  </Link>
);

const StreakBadge = () => (
  <motion.div
    initial={{ opacity: 0, scale: 0.85 }}
    animate={{ opacity: 1, scale: 1 }}
    className="hidden sm:flex items-center gap-2 px-3 py-1.5 rounded-full border border-orange-200/80 dark:border-orange-800/50 bg-orange-50 dark:bg-orange-900/20 group relative cursor-help select-none"
  >
    <div className="relative flex-shrink-0">
      <Flame className="w-4 h-4 text-orange-500 fill-orange-400" />
      <span className="absolute -inset-1 rounded-full bg-orange-400/20 animate-ping" style={{ animationDuration: '2s' }} />
    </div>
    <span className="text-sm font-bold text-orange-600 dark:text-orange-400">12</span>
    <span className="text-xs text-orange-500/80 dark:text-orange-500 hidden md:inline font-medium">day streak</span>

    {/* Tooltip */}
    <div className="pointer-events-none absolute top-full right-0 mt-2 w-48 p-2.5 rounded-xl bg-slate-900 text-white text-xs opacity-0 group-hover:opacity-100 transition-opacity z-50 shadow-xl text-center leading-relaxed">
      Study for 20 more minutes to keep your streak alive! 🔥
    </div>
  </motion.div>
);

const XpBar = () => (
  <div className="hidden lg:flex flex-col gap-0.5">
    <div className="flex items-center justify-between gap-3">
      <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wider whitespace-nowrap">
        Lvl 4 Scholar
      </span>
      <span className="text-[10px] font-bold text-indigo-500 whitespace-nowrap">60 / 100 XP</span>
    </div>
    <div className="w-24 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
      <motion.div
        initial={{ width: 0 }}
        animate={{ width: '60%' }}
        transition={{ delay: 0.5, duration: 1, ease: 'easeOut' }}
        className="h-full rounded-full gradient-brand"
      />
    </div>
  </div>
);

type Theme = 'light' | 'dark' | 'night-owl';

export const Layout: React.FC = () => {
  const { user, signOut } = useAuth();
  const [theme, setTheme] = useState<Theme>('light');
  const [profileOpen, setProfileOpen] = useState(false);
  const location = useLocation();
  const isCanvasPage = location.pathname.startsWith('/editor');

  // Apply theme to document
  useEffect(() => {
    const root = document.documentElement;
    root.classList.remove('dark', 'night-owl');
    if (theme === 'dark') root.classList.add('dark');
    if (theme === 'night-owl') {
      root.classList.add('dark', 'night-owl');
    }
  }, [theme]);

  const cycleTheme = () => {
    setTheme(t => t === 'light' ? 'dark' : t === 'dark' ? 'night-owl' : 'light');
  };

  const themeLabel = theme === 'light' ? 'Dark Mode' : theme === 'dark' ? 'Night Owl' : 'Light Mode';
  const ThemeIcon = theme === 'dark' || theme === 'night-owl'
    ? (theme === 'night-owl' ? Bird : Sun)
    : Moon;

  return (
    <div className="min-h-dvh bg-[var(--color-paper)] dark:bg-[var(--color-paper-dark)] text-slate-900 dark:text-slate-100 transition-colors duration-300 flex flex-col font-sans">
      <Toaster
        position="top-center"
        richColors
        theme={theme !== 'light' ? 'dark' : 'light'}
        toastOptions={{
          style: { fontFamily: 'var(--font-sans)', borderRadius: '14px', fontSize: '13px' },
        }}
      />

      {/* ─── Header ─── */}
      {!isCanvasPage && (
        <header
          className={cn(
            'sticky top-0 z-50 w-full transition-all duration-300',
            'glass border-b border-slate-200/60 dark:border-slate-800/60',
            isCanvasPage && 'border-b-0'
          )}
        >
          <div className="container mx-auto px-4 lg:px-6 h-[62px] flex items-center justify-between gap-4">
            <BrandLogo />

            {/* Center nav (desktop) */}
            {user && !isCanvasPage && (
              <nav className="hidden md:flex items-center gap-1 bg-slate-100/60 dark:bg-slate-800/60 p-1 rounded-xl border border-slate-200/40 dark:border-slate-700/40">
                {[
                  { to: '/', label: 'Dashboard' },
                  { to: '/video-notes', label: 'Video Notes' },
                  { to: '/vandana', label: '🎓 Vandana AI' },
                  { to: '/graph', label: 'Knowledge Graph' },
                  { to: '/profile', label: 'Profile' },
                ].map((item) => {
                  const active = location.pathname === item.to;
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={cn(
                        'relative px-3.5 py-1.5 rounded-lg text-sm font-medium transition-all duration-200',
                        active
                          ? 'text-indigo-700 dark:text-indigo-300'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      )}
                    >
                      {active && (
                        <motion.div
                          layoutId="nav-pill"
                          className="absolute inset-0 bg-white dark:bg-slate-700 rounded-lg shadow-sm"
                          transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                        />
                      )}
                      <span className="relative z-10">{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
            )}

            {/* Right cluster */}
            <div className="flex items-center gap-2 md:gap-3">
              {user && <StreakBadge />}
              {user && <XpBar />}

              {/* Theme toggle */}
              <motion.button
                id="theme-toggle-btn"
                whileTap={{ scale: 0.9 }}
                onClick={cycleTheme}
                className={cn(
                  'w-9 h-9 flex items-center justify-center rounded-xl transition-all duration-200',
                  theme === 'night-owl'
                    ? 'bg-amber-100 dark:bg-amber-900/30 text-amber-500'
                    : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-400'
                )}
                aria-label={themeLabel}
                title={themeLabel}
              >
                <ThemeIcon className="w-[18px] h-[18px]" />
              </motion.button>

              {/* AI assistant shortcut (decorative) */}
              {user && (
                <motion.button
                  whileTap={{ scale: 0.92 }}
                  className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-xl gradient-brand-subtle border border-indigo-200/60 dark:border-indigo-700/40 text-indigo-600 dark:text-indigo-400 text-xs font-semibold hover:border-indigo-300 dark:hover:border-indigo-600 transition-all"
                  title="Nexus AI"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span className="hidden md:inline">Nexus AI</span>
                </motion.button>
              )}

              {/* User avatar & dropdown */}
              {user && (
                <div className="relative">
                  <motion.button
                    id="user-profile-btn"
                    whileTap={{ scale: 0.93 }}
                    onClick={() => setProfileOpen(o => !o)}
                    className="flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-800/60 transition-colors"
                  >
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt="Avatar"
                        className="w-7 h-7 rounded-lg ring-2 ring-indigo-300/50 dark:ring-indigo-700/50 flex-shrink-0"
                        referrerPolicy="no-referrer"
                      />
                    ) : (
                      <div className="w-7 h-7 rounded-lg gradient-brand flex items-center justify-center flex-shrink-0">
                        <UserIcon className="w-3.5 h-3.5 text-white" />
                      </div>
                    )}
                    <span className="hidden md:block text-sm font-medium text-slate-700 dark:text-slate-300 max-w-[100px] truncate">
                      {user.displayName?.split(' ')[0] || 'You'}
                    </span>
                  </motion.button>

                  <AnimatePresence>
                    {profileOpen && (
                      <motion.div
                        initial={{ opacity: 0, scale: 0.93, y: 8 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.93, y: 8 }}
                        transition={{ type: 'spring', stiffness: 380, damping: 25 }}
                        className="absolute right-0 top-full mt-2 w-52 glass-sm rounded-2xl card-shadow-lg border overflow-hidden z-50"
                        onMouseLeave={() => setProfileOpen(false)}
                      >
                        {/* Avatar header */}
                        <div className="px-4 py-3 border-b border-slate-100 dark:border-slate-700/60 flex items-center gap-3">
                          {user.photoURL ? (
                            <img src={user.photoURL} alt="" className="w-9 h-9 rounded-xl" referrerPolicy="no-referrer" />
                          ) : (
                            <div className="w-9 h-9 rounded-xl gradient-brand flex items-center justify-center">
                              <UserIcon className="w-4 h-4 text-white" />
                            </div>
                          )}
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">{user.displayName}</p>
                            <p className="text-[11px] text-slate-500 truncate">{user.email}</p>
                          </div>
                        </div>
                        <div className="p-1.5">
                          <Link
                            to="/profile"
                            onClick={() => setProfileOpen(false)}
                            className="flex items-center gap-2.5 w-full text-left px-3 py-2 text-sm text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/60 rounded-xl transition-colors"
                          >
                            <UserIcon className="w-4 h-4 text-slate-400" />
                            Profile Settings
                          </Link>
                          <button
                            onClick={() => { setProfileOpen(false); signOut(); }}
                            className="flex items-center gap-2.5 w-full text-left px-3 py-2 text-sm text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-xl transition-colors mt-0.5"
                          >
                            <LogOut className="w-4 h-4" />
                            Sign Out
                          </button>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
          </div>
        </header>
      )}

      {/* ─── Page content ─── */}
      <main className="flex-1 flex flex-col relative">
        <Outlet />
      </main>
    </div>
  );
};
