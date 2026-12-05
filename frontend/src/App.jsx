import { BrowserRouter, Routes, Route, Navigate, Link, useLocation } from "react-router-dom";
import { AuthProvider } from "./context/AuthContext";
import { useAuth } from "./context/useAuth.js";
import { homeFor, workspaces } from "./context/workspaces.js";
import Login from "./components/Login";
import Register from "./components/Register";
import ForgotPassword from "./components/ForgotPassword";
import ResetPassword from "./components/ResetPassword";
import Dashboard from "./components/dashboard/Dashboard";
import FinanceDashboard from "./pages/FinanceDashboard/index.jsx";
import AdminDashboard from "./pages/AdminDashboard/index.jsx";
import ModelDashboard from "./pages/ModelDashboard/index.jsx";
// Check the session and role before rendering a workspace.
function Protected({
  roles,
  children
}) {
  const {
    user,
    loading,
    error,
    refresh,
    logout
  } = useAuth();
  const location = useLocation();
  const workspace = workspaces[roles[0]];
  if (loading) return <div className="fc-session" role="status">Verifying your session…</div>;
  if (error) return <div className="fc-session">
    <p role="alert">
      {error}
    </p>
    <div className="fc-session-actions">
      <button className="fc-btn fc-btn-primary" onClick={refresh}>Retry</button>
      <button className="fc-btn fc-btn-secondary" onClick={logout}>Sign out</button>
    </div>
  </div>;
  if (!user) return <Navigate to="/" replace state={{
    requestedPath: location.pathname,
    workspace: workspace.label
  }} />;
  if (!roles.includes(user.role)) return <main className="fc-session">
    <h1>
      {workspace.label}
    </h1>
    <p role="status">This workspace requires an account with the {roles[0].replaceAll("_", " ")} role.</p>
    <div className="fc-session-actions">
      <Link to={homeFor(user.role)} className="fc-btn fc-btn-primary">Go to my workspace</Link>
      <button className="fc-btn fc-btn-secondary" onClick={logout}>Switch account</button>
    </div>
  </main>;
  return children;
}
// Set up public sign-in routes and role-specific workspaces.
export default function App() {
  return <AuthProvider>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Login />} /><Route path="/register" element={<Register />} /><Route path="/forgot-password" element={<ForgotPassword />} /><Route path="/reset-password/:token" element={<ResetPassword />} />
        <Route path="/dashboard" element={<Protected roles={["employee"]}>
          <Dashboard />
        </Protected>} />
        <Route path="/claims" element={<Protected roles={["employee"]}>
          <Dashboard />
        </Protected>} />
        <Route path="/manager" element={<Protected roles={["manager"]}>
          <Dashboard />
        </Protected>} />
        <Route path="/manager/model" element={<Protected roles={["manager"]}><ModelDashboard /></Protected>} />
        <Route path="/finance/*" element={<Protected roles={["finance_manager"]}>
          <FinanceDashboard />
        </Protected>} />
        <Route path="/admin/*" element={<Protected roles={["admin"]}>
          <AdminDashboard />
        </Protected>} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  </AuthProvider>;
}
