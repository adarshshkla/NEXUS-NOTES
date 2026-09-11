import React from 'react';
import { useAuth } from '../contexts/AuthContext';
import { PieChart, Pie, Cell, ResponsiveContainer, Tooltip, Legend } from 'recharts';
import { Award, BookOpen, Brain, Target, Zap } from 'lucide-react';

const AFFINITY_DATA = [
  { name: 'Science', value: 45, color: '#10b981' }, // emerald-500
  { name: 'Math', value: 35, color: '#3b82f6' },    // blue-500
  { name: 'Commerce', value: 20, color: '#f59e0b' }, // amber-500
];

export const Profile: React.FC = () => {
  const { user } = useAuth();

  return (
    <div className="container mx-auto px-4 py-8 max-w-5xl">
      <div className="flex flex-col md:flex-row items-start md:items-center gap-6 mb-12">
        {user?.photoURL ? (
          <img src={user.photoURL} alt="Profile" className="w-24 h-24 rounded-3xl shadow-md border-4 border-white dark:border-slate-800" referrerPolicy="no-referrer" />
        ) : (
          <div className="w-24 h-24 rounded-3xl bg-indigo-100 dark:bg-indigo-900 flex items-center justify-center shadow-md border-4 border-white dark:border-slate-800">
            <span className="text-4xl font-bold text-indigo-600 dark:text-indigo-400">
              {user?.displayName?.charAt(0) || 'U'}
            </span>
          </div>
        )}
        <div>
          <h1 className="text-3xl font-bold tracking-tight mb-2">{user?.displayName || 'Student Profile'}</h1>
          <p className="text-slate-500 dark:text-slate-400 flex items-center gap-2">
            <BookOpen className="w-4 h-4" />
            <span>Nexus Scholar</span>
            <span className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mx-1"></span>
            <span>{user?.email}</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Stream Affinity */}
        <div className="lg:col-span-1 bg-white dark:bg-slate-900 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-800 p-6">
          <div className="flex items-center gap-3 mb-6">
            <div className="p-2 bg-indigo-50 dark:bg-indigo-900/30 rounded-xl text-indigo-600 dark:text-indigo-400">
              <Target className="w-5 h-5" />
            </div>
            <h2 className="text-xl font-semibold">Stream Affinity</h2>
          </div>
          
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={AFFINITY_DATA}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={80}
                  paddingAngle={5}
                  dataKey="value"
                  stroke="none"
                >
                  {AFFINITY_DATA.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip 
                  contentStyle={{ borderRadius: '12px', border: 'none', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)' }}
                  itemStyle={{ color: '#1e293b', fontWeight: 500 }}
                />
                <Legend verticalAlign="bottom" height={36} iconType="circle" />
              </PieChart>
            </ResponsiveContainer>
          </div>
          
          <div className="mt-4 text-sm text-slate-500 dark:text-slate-400 text-center">
            Based on time spent in notebook folders.
          </div>
        </div>

        {/* Concept Mastery (Skill Tree Placeholder) */}
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 rounded-3xl shadow-sm border border-slate-200 dark:border-slate-800 p-6">
          <div className="flex items-center justify-between mb-8">
            <div className="flex items-center gap-3">
              <div className="p-2 bg-amber-50 dark:bg-amber-900/30 rounded-xl text-amber-600 dark:text-amber-400">
                <Brain className="w-5 h-5" />
              </div>
              <h2 className="text-xl font-semibold">Concept Mastery</h2>
            </div>
            <span className="px-3 py-1 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-xs font-semibold rounded-full uppercase tracking-wider">
              Level 12
            </span>
          </div>

          <div className="relative h-72 w-full bg-slate-50 dark:bg-slate-800/50 rounded-2xl border border-slate-100 dark:border-slate-800 overflow-hidden flex items-center justify-center">
            {/* Abstract Skill Tree Visualization */}
            <div className="absolute inset-0 opacity-20 dark:opacity-10" 
                 style={{ backgroundImage: 'radial-gradient(circle at 2px 2px, currentColor 1px, transparent 0)', backgroundSize: '24px 24px' }}>
            </div>
            
            <div className="relative z-10 flex flex-col items-center gap-8">
              <div className="flex gap-16">
                <div className="flex flex-col items-center gap-2">
                  <div className="w-14 h-14 rounded-full bg-emerald-100 dark:bg-emerald-900/50 border-2 border-emerald-500 flex items-center justify-center shadow-[0_0_15px_rgba(16,185,129,0.3)]">
                    <Zap className="w-6 h-6 text-emerald-600 dark:text-emerald-400" />
                  </div>
                  <span className="text-xs font-medium">Kinematics</span>
                </div>
                <div className="flex flex-col items-center gap-2">
                  <div className="w-14 h-14 rounded-full bg-blue-100 dark:bg-blue-900/50 border-2 border-blue-500 flex items-center justify-center shadow-[0_0_15px_rgba(59,130,246,0.3)]">
                    <Award className="w-6 h-6 text-blue-600 dark:text-blue-400" />
                  </div>
                  <span className="text-xs font-medium">Derivatives</span>
                </div>
              </div>
              
              {/* Connecting Lines */}
              <div className="absolute top-14 w-px h-12 bg-slate-300 dark:bg-slate-600 left-1/2 -translate-x-1/2"></div>
              <div className="absolute top-14 w-32 h-px bg-slate-300 dark:bg-slate-600 left-1/2 -translate-x-1/2"></div>
              
              <div className="flex flex-col items-center gap-2">
                <div className="w-16 h-16 rounded-full bg-indigo-600 text-white border-4 border-white dark:border-slate-900 flex items-center justify-center shadow-lg z-10">
                  <Brain className="w-7 h-7" />
                </div>
                <span className="text-sm font-bold">Core Logic</span>
              </div>
            </div>
            
            <div className="absolute bottom-4 right-4 text-xs text-slate-400 font-medium">
              Skill Tree Visualization (Beta)
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
