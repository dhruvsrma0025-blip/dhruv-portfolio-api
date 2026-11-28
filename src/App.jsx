import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { PortfolioProvider } from "./context/PortfolioContext";
import { ToastProvider } from "./admin/components/Toast";
import RequireAuth from "./admin/RequireAuth";
import AdminLayout from "./admin/layout/AdminLayout";
import Dashboard from "./admin/pages/Dashboard";
import AboutAdmin from "./admin/pages/AboutAdmin";
import SkillsAdmin from "./admin/pages/SkillsAdmin";
import EducationAdmin from "./admin/pages/EducationAdmin";
import ProjectsAdmin from "./admin/pages/ProjectsAdmin";
import MessagesAdmin from "./admin/pages/MessagesAdmin";
import SettingsAdmin from "./admin/pages/SettingsAdmin";
import LoginPage from "./admin/pages/Login";
import PortfolioPage from "./pages/PortfolioPage";

export default function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <Routes>
            <Route
              path="/"
              element={
                <PortfolioProvider>
                  <PortfolioPage />
                </PortfolioProvider>
              }
            />

            <Route path="/admin/login" element={<LoginPage />} />

            <Route
              path="/admin"
              element={
                <RequireAuth>
                  <AdminLayout />
                </RequireAuth>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="about" element={<AboutAdmin />} />
              <Route path="skills" element={<SkillsAdmin />} />
              <Route path="education" element={<EducationAdmin />} />
              <Route path="projects" element={<ProjectsAdmin />} />
              <Route path="messages" element={<MessagesAdmin />} />
              <Route path="settings" element={<SettingsAdmin />} />
            </Route>

            <Route path="/admin/*" element={<Navigate to="/admin" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}
