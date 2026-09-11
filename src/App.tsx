/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom';
import { AuthProvider } from './contexts/AuthContext';
import { NotesProvider } from './contexts/NotesContext';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { Profile } from './pages/Profile';
import { CanvasEditor } from './pages/CanvasEditor';
import { KnowledgeGraph } from './pages/KnowledgeGraph';
import { VideoNotes } from './pages/VideoNotes';
import { Vandana } from './pages/Vandana';
import { ProtectedRoute } from './components/ProtectedRoute';

export default function App() {
  return (
    <AuthProvider>
      <NotesProvider>
        <Router>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<ProtectedRoute />}>
              <Route element={<Layout />}>
                <Route index element={<Dashboard />} />
                <Route path="notes" element={<Navigate to="/" replace />} />
                <Route path="graph" element={<KnowledgeGraph />} />
                <Route path="profile" element={<Profile />} />
                <Route path="video-notes" element={<VideoNotes />} />
                <Route path="vandana" element={<Vandana />} />
                <Route path="editor/:id" element={<CanvasEditor />} />
              </Route>
            </Route>
          </Routes>
        </Router>
      </NotesProvider>
    </AuthProvider>
  );
}
