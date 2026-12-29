// FILE: frontend/src/components/ProtectedRoute.jsx
import { Navigate, useLocation } from "react-router-dom";
import { useAppContext } from "../context/AppContext";

const ADMINS = ["superadmin", "platformadmin", "supportadmin"];

function ProtectedRoute({ children, requiredRole = null, requireAdmin = false }) {
  const { user, isAuthReady, token } = useAppContext();
  const { pathname, search } = useLocation();

  if (!isAuthReady) return <div className="loading-screen">Loading...</div>;

  if (!token || !user) {
    // Remember where the visitor was going, to return there after sign-in.
    return <Navigate to={requireAdmin ? "/admin-login" : "/login"} replace state={{ from: pathname + search }} />;
  }

  if (requireAdmin && !ADMINS.includes(user.role)) return <Navigate to="/" replace />;
  if (requiredRole && ![].concat(requiredRole).includes(user.role)) {
    return <Navigate to={requireAdmin ? "/admin/dashboard" : "/"} replace />;
  }

  return children;
}

export default ProtectedRoute;

// ═══ END OF FILE: frontend/src/components/ProtectedRoute.jsx ═══
