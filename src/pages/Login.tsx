import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from '../contexts/AuthContext';
import { Navigate } from 'react-router-dom';
import { BookOpen, Sparkles, Zap, Brain, BarChart2, ArrowRight, Loader2 } from 'lucide-react';
import { motion, useMotionValue, useTransform, useSpring } from 'motion/react';

/* ────────── Particle system ────────── */
const Particle = ({ style }: { style: React.CSSProperties }) => (
  <div className="hero-particle" style={style} />
);

function generateParticles(count: number) {
  return Array.from({ length: count }, (_, i) => ({
    id: i,
    size: Math.random() * 6 + 2,
    left: `${Math.random() * 100}%`,
    delay: `${Math.random() * 15}s`,
    duration: `${Math.random() * 15 + 10}s`,
    color: ['rgba(99,102,241,', 'rgba(139,92,246,', 'rgba(236,72,153,', 'rgba(16,185,129,'][Math.floor(Math.random() * 4)],
  }));
}
const PARTICLES = generateParticles(25);

/* ────────── Feature pill ────────── */
const FeaturePill = ({ icon: Icon, label, delay }: { icon: any; label: string; delay: number }) => (
  <motion.div
    initial={{ opacity: 0, y: 8, scale: 0.9 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ delay, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
    className="flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium glass-sm border border-white/20 shadow-sm text-slate-700 dark:text-slate-200"
  >
    <Icon className="w-3.5 h-3.5 text-indigo-500 dark:text-indigo-400 flex-shrink-0" />
    <span>{label}</span>
  </motion.div>
);

/* ────────── Main Login Component ────────── */
export const Login: React.FC = () => {
  const { user, signIn, signInGuest, signInWithEmail, signUpWithEmail, loading, authError, clearAuthError } = useAuth();
  const [signingIn, setSigningIn] = useState(false);
  const [isSignUp, setIsSignUp] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [authLoading, setAuthLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleSignIn = async () => {
    try {
      setSigningIn(true);
      clearAuthError();
      await signIn();
      setSigningIn(false);
    } catch {
      setSigningIn(false);
    }
  };

  const handleSignInGuest = () => {
    clearAuthError();
    signInGuest();
  };

  const handleEmailAuth = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !password.trim()) return;

    try {
      setAuthLoading(true);
      clearAuthError();
      if (isSignUp) {
        await signUpWithEmail(email, password);
      } else {
        await signInWithEmail(email, password);
      }
    } catch (err) {
      console.error(err);
    } finally {
      setAuthLoading(false);
    }
  };

  /* Tilt effect on card */
  const mouseX = useMotionValue(0);
  const mouseY = useMotionValue(0);
  const rotateX = useSpring(useTransform(mouseY, [-0.5, 0.5], [6, -6]), { stiffness: 200, damping: 30 });
  const rotateY = useSpring(useTransform(mouseX, [-0.5, 0.5], [-6, 6]), { stiffness: 200, damping: 30 });

  const handleMouseMove = (e: React.MouseEvent) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect) return;
    mouseX.set((e.clientX - rect.left) / rect.width - 0.5);
    mouseY.set((e.clientY - rect.top) / rect.height - 0.5);
  };
  const handleMouseLeave = () => {
    mouseX.set(0);
    mouseY.set(0);
  };

  if (user) return <Navigate to="/" replace />;

  if (loading || signingIn) {
    return (
      <div className="flex-1 flex items-center justify-center bg-[var(--color-paper)] dark:bg-[var(--color-paper-dark)]">
        <div className="flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-2xl gradient-brand flex items-center justify-center glow-brand animate-pulse">
            <BookOpen className="w-6 h-6 text-white" />
          </div>
          <div className="text-sm text-slate-500 animate-pulse">
            {signingIn ? 'Redirecting to Google…' : 'Finishing sign-in…'}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className="flex-1 flex items-center justify-center relative overflow-hidden bg-[var(--color-paper)] dark:bg-[var(--color-paper-dark)] min-h-dvh"
    >
      {/* ── Animated gradient mesh background ── */}
      <div className="absolute inset-0 pointer-events-none">
        <div
          className="absolute -top-1/4 -left-1/4 w-[700px] h-[700px] rounded-full opacity-[0.12] dark:opacity-[0.08] blur-[120px]"
          style={{ background: 'radial-gradient(circle, #6366f1, #8b5cf6)' }}
        />
        <div
          className="absolute -bottom-1/4 -right-1/4 w-[600px] h-[600px] rounded-full opacity-[0.1] dark:opacity-[0.07] blur-[120px]"
          style={{ background: 'radial-gradient(circle, #ec4899, #f43f5e)' }}
        />
        <div
          className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[400px] h-[400px] rounded-full opacity-[0.06] dark:opacity-[0.04] blur-[80px]"
          style={{ background: 'radial-gradient(circle, #10b981, #0ea5e9)' }}
        />
      </div>

      {/* ── Particles ── */}
      <div className="absolute inset-0 pointer-events-none overflow-hidden">
        {PARTICLES.map((p) => (
          <Particle
            key={p.id}
            style={{
              width: p.size,
              height: p.size,
              left: p.left,
              bottom: '-10px',
              background: `${p.color}0.7)`,
              boxShadow: `0 0 ${p.size * 3}px ${p.color}0.5)`,
              animationDelay: p.delay,
              animationDuration: p.duration,
            }}
          />
        ))}
      </div>

      {/* ── Background grid lines ── */}
      <div
        className="absolute inset-0 pointer-events-none opacity-[0.025] dark:opacity-[0.04]"
        style={{
          backgroundImage: `
            linear-gradient(rgba(99,102,241,1) 1px, transparent 1px),
            linear-gradient(90deg, rgba(99,102,241,1) 1px, transparent 1px)
          `,
          backgroundSize: '60px 60px',
        }}
      />

      {/* ── Floating brand badges ── */}
      <motion.div
        initial={{ opacity: 0, x: -40, y: 20 }}
        animate={{ opacity: 1, x: 0, y: 0 }}
        transition={{ delay: 0.6, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="absolute left-8 top-[25%] hidden lg:block"
        style={{ animation: 'float-up 6s ease-in-out infinite' }}
      >
        <div className="glass-sm px-4 py-2.5 rounded-2xl shadow-lg border border-white/30 dark:border-white/10 flex items-center gap-2.5">
          <Zap className="w-5 h-5 text-amber-500 flex-shrink-0" />
          <div>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">AI-Powered</p>
            <p className="text-[10px] text-slate-500">Instant Insights</p>
          </div>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, x: 40, y: 20 }}
        animate={{ opacity: 1, x: 0, y: 0 }}
        transition={{ delay: 0.8, duration: 0.8, ease: [0.22, 1, 0.36, 1] }}
        className="absolute right-8 top-[30%] hidden lg:block"
        style={{ animation: 'float-up 8s ease-in-out infinite 2s' }}
      >
        <div className="glass-sm px-4 py-2.5 rounded-2xl shadow-lg border border-white/30 dark:border-white/10 flex items-center gap-2.5">
          <Brain className="w-5 h-5 text-indigo-500 flex-shrink-0" />
          <div>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Second Brain</p>
            <p className="text-[10px] text-slate-500">Knowledge Graph</p>
          </div>
        </div>
      </motion.div>

      <motion.div
        initial={{ opacity: 0, y: 40 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 1.0, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="absolute right-12 bottom-[28%] hidden lg:block"
        style={{ animation: 'float-up 7s ease-in-out infinite 1s' }}
      >
        <div className="glass-sm px-4 py-2.5 rounded-2xl shadow-lg border border-white/30 dark:border-white/10 flex items-center gap-2.5">
          <BarChart2 className="w-5 h-5 text-emerald-500 flex-shrink-0" />
          <div>
            <p className="text-xs font-semibold text-slate-800 dark:text-slate-200">Memory Health</p>
            <p className="text-[10px] text-slate-500">Spaced Repetition</p>
          </div>
        </div>
      </motion.div>

      {/* ── Main card ── */}
      <motion.div
        style={{ rotateX, rotateY, transformPerspective: 1200, transformStyle: 'preserve-3d' }}
        className="relative z-10 w-full max-w-md px-4"
      >
        <motion.div
          initial={{ opacity: 0, y: 30, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
          className="relative glass rounded-3xl shadow-2xl overflow-hidden card-shadow-lg"
          style={{ transform: 'translateZ(20px)' }}
        >
          {/* Card gradient top border */}
          <div className="absolute top-0 left-0 right-0 h-[2px] gradient-brand opacity-80" />

          {/* Radial glow inside card */}
          <div
            className="absolute top-0 left-1/2 -translate-x-1/2 w-48 h-48 opacity-15 dark:opacity-10 pointer-events-none blur-3xl"
            style={{ background: 'radial-gradient(circle, #6366f1, transparent)' }}
          />

          <div className="p-8 md:p-10">
            {/* Logo */}
            <motion.div
              initial={{ scale: 0, rotate: -10 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ delay: 0.2, type: 'spring', stiffness: 260, damping: 20 }}
              className="flex flex-col items-center mb-8"
            >
              <div className="relative mb-5">
                <div className="w-20 h-20 rounded-3xl gradient-brand flex items-center justify-center shadow-xl glow-brand">
                  <BookOpen className="w-10 h-10 text-white" strokeWidth={1.5} />
                </div>
                {/* Pulsing ring */}
                <div className="absolute inset-0 rounded-3xl gradient-brand opacity-40 animate-ping" style={{ animationDuration: '2.5s' }} />
              </div>

              <motion.h1
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.35, duration: 0.5 }}
                className="font-display text-4xl font-bold tracking-tight text-center"
              >
                <span className="gradient-text">Nexus</span>
                <span className="text-slate-900 dark:text-slate-100"> Notes</span>
              </motion.h1>

              <motion.p
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: 0.45, duration: 0.5 }}
                className="mt-2 text-slate-500 dark:text-slate-400 text-sm text-center leading-relaxed max-w-xs"
              >
                The AI-powered second brain for serious students. Draw, think, and learn smarter.
              </motion.p>
            </motion.div>

            {/* Feature pills */}
            <div className="flex flex-wrap justify-center gap-2 mb-8">
              <FeaturePill icon={Sparkles} label="AI Insights" delay={0.55} />
              <FeaturePill icon={Brain} label="Knowledge Graph" delay={0.62} />
              <FeaturePill icon={Zap} label="Focus Mode" delay={0.69} />
              <FeaturePill icon={BarChart2} label="Revision Engine" delay={0.76} />
            </div>

            {/* Sign in card layout */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.85, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            >
              {authError && (
                <div className="mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/40 dark:bg-red-900/20 dark:text-red-300">
                  {authError}
                </div>
              )}

              {/* Email / Password Form */}
              <form onSubmit={handleEmailAuth} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
                    Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    disabled={authLoading || signingIn}
                    placeholder="name@example.com"
                    className="w-full px-4 py-3 rounded-xl bg-white/50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 dark:focus:ring-indigo-500/30 transition-all text-sm disabled:opacity-60"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5 uppercase tracking-wider">
                    Password
                  </label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    disabled={authLoading || signingIn}
                    placeholder="••••••••"
                    className="w-full px-4 py-3 rounded-xl bg-white/50 dark:bg-slate-900/50 border border-slate-200/80 dark:border-slate-700/80 text-slate-800 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/50 dark:focus:ring-indigo-500/30 transition-all text-sm disabled:opacity-60"
                  />
                </div>
                
                <button
                  type="submit"
                  disabled={authLoading || signingIn}
                  className="w-full flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white py-3.5 px-5 rounded-2xl font-semibold transition-all duration-200 shadow-lg hover:shadow-indigo-500/20 active:scale-95 disabled:opacity-60 disabled:cursor-not-allowed press-effect"
                >
                  {authLoading ? (
                    <Loader2 className="w-5 h-5 animate-spin" />
                  ) : isSignUp ? (
                    <span>Create Account</span>
                  ) : (
                    <span>Sign In</span>
                  )}
                </button>
              </form>

              {/* Switch Sign In / Sign Up Option */}
              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => { setIsSignUp(!isSignUp); clearAuthError(); }}
                  disabled={authLoading || signingIn}
                  className="text-xs text-indigo-500 hover:text-indigo-600 dark:text-indigo-400 dark:hover:text-indigo-300 font-semibold hover:underline bg-transparent border-none cursor-pointer focus:outline-none disabled:opacity-60"
                >
                  {isSignUp ? "Already have an account? Sign In" : "New to Nexus Notes? Create Account"}
                </button>
              </div>

              {/* Divider */}
              <div className="flex items-center gap-3 my-5">
                <div className="flex-1 h-px bg-slate-250 dark:bg-slate-700/50" />
                <span className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">or continue with</span>
                <div className="flex-1 h-px bg-slate-250 dark:bg-slate-700/50" />
              </div>

              <button
                id="google-signin-btn"
                onClick={handleSignIn}
                disabled={signingIn || authLoading}
                className="group w-full flex items-center justify-center gap-3 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-750 text-slate-800 dark:text-slate-200 py-3.5 px-5 rounded-2xl font-semibold transition-all duration-200 shadow-lg hover:shadow-xl active:scale-95 border border-slate-200/80 dark:border-slate-700/80 relative overflow-hidden press-effect disabled:opacity-60 disabled:cursor-not-allowed"
                style={{ boxShadow: '0 2px 12px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)' }}
              >
                {/* Shimmer on hover */}
                <div className="absolute inset-0 translate-x-[-100%] group-hover:translate-x-[100%] transition-transform duration-700 ease-in-out bg-gradient-to-r from-transparent via-white/20 to-transparent" />

                {/* Google SVG */}
                <svg className="w-5 h-5 flex-shrink-0" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                </svg>

                <span>Continue with Google</span>
                <ArrowRight className="w-4 h-4 ml-auto text-slate-400 group-hover:text-indigo-500 group-hover:translate-x-1 transition-all duration-200" />
              </button>

              <button
                id="guest-signin-btn"
                onClick={handleSignInGuest}
                disabled={signingIn || authLoading}
                className="mt-3 group w-full flex items-center justify-center gap-3 bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-200 py-3.5 px-5 rounded-2xl font-semibold transition-all duration-200 shadow hover:shadow-md active:scale-95 border border-slate-200/50 dark:border-slate-700/50 relative overflow-hidden press-effect disabled:opacity-60 disabled:cursor-not-allowed"
              >
                <span>Continue in Guest Mode</span>
                <ArrowRight className="w-4 h-4 ml-auto text-slate-400 group-hover:text-indigo-500 group-hover:translate-x-1 transition-all duration-200" />
              </button>

              {/* CTA secondary text */}
              <p className="mt-5 text-center text-xs text-slate-400 dark:text-slate-500 leading-relaxed">
                By continuing, you agree to our{' '}
                <span className="text-indigo-500 cursor-pointer hover:underline">Terms</span>
                {' & '}
                <span className="text-indigo-500 cursor-pointer hover:underline">Privacy Policy</span>.
              </p>
            </motion.div>
          </div>

          {/* Decorative bottom strip */}
          <div className="px-8 md:px-10 py-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-center gap-6">
            {[
              { value: '500K+', label: 'Notes Created' },
              { value: '98%', label: 'Retention Rate' },
              { value: '4.9★', label: 'User Rating' },
            ].map((stat) => (
              <div key={stat.label} className="text-center">
                <p className="font-display font-bold text-sm text-slate-900 dark:text-slate-100">{stat.value}</p>
                <p className="text-[10px] text-slate-500">{stat.label}</p>
              </div>
            ))}
          </div>
        </motion.div>

        {/* Bottom hint */}
        <motion.p
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 1.2 }}
          className="mt-6 text-center text-xs text-slate-400 dark:text-slate-600"
        >
          Trusted by students at IITs, IIMs, and top universities worldwide.
        </motion.p>
      </motion.div>
    </div>
  );
};
