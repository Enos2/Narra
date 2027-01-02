/**
 * FILE: frontend/src/App.jsx
 * Purpose: Main App component with routing configuration.
 *   "/" shows the landing page to logged-out visitors and Home to signed-in
 *   users. "/home" is always Home (used by "Browse as guest").
 */

import React, { Suspense, lazy, useEffect } from "react";
import { BrowserRouter as Router, Routes, Route, Navigate, Outlet, useLocation } from "react-router-dom";
import { ThemeProvider } from "./context/ThemeContext";
import { MessageProvider } from "./context/MessageContext";
import { AppProvider, useAppContext } from "./context/AppContext";
import { AdminProvider } from "./context/AdminContext";
import GuestProvider from "./context/GuestContext";
import GuestGuard from "./components/GuestGuard";
import ProtectedRoute from "./components/ProtectedRoute";
import AuthGate from "./components/AuthGate";
import Navbar from "./components/Navbar";
import AdminLayout from "./components/AdminLayout";
import "./App.css";

// Lazy load pages for better performance
const Landing = lazy(() => import("./pages/Landing"));
const Home = lazy(() => import("./pages/Home"));
const Login = lazy(() => import("./pages/Login"));
const Register = lazy(() => import("./pages/Register"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Upload = lazy(() => import("./pages/Upload"));
const VideoDetails = lazy(() => import("./pages/VideoDetails"));
const Profile = lazy(() => import("./pages/Profile"));
const Account = lazy(() => import("./pages/Account"));
const Messages = lazy(() => import("./pages/Messages"));
const Notifications = lazy(() => import("./pages/Notifications"));
const LiveStream = lazy(() => import("./pages/LiveStream"));
const LiveWatch = lazy(() => import("./pages/LiveWatch"));
const ForgotPassword = lazy(() => import("./pages/ForgotPassword"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const Hub = lazy(() => import("./pages/Hub"));
const Legal = lazy(() => import("./pages/Legal"));
const Wallet = lazy(() => import("./pages/Wallet"));

// Admin pages
const AdminLogin = lazy(() => import("./pages/AdminLogin"));
const AdminInsights = lazy(() => import("./pages/Admin/AdminInsights"));
const SuperAdminDashboard = lazy(() => import("./pages/Admin/SuperAdminDashboard"));
const PlatformAdminDashboard = lazy(() => import("./pages/Admin/PlatformAdminDashboard"));
const SupportAdminDashboard = lazy(() => import("./pages/Admin/SupportAdminDashboard"));
const AdminDashboardRouter = lazy(() => import("./pages/Admin/AdminDashboardRouter"));
const AdminVideoApprovals = lazy(() => import("./pages/Admin/AdminVideoApprovals"));
const AdminVideoDetails = lazy(() => import("./pages/Admin/AdminVideoDetails"));
const AdminList = lazy(() => import("./pages/Admin/AdminList"));
const AdminDetails = lazy(() => import("./pages/Admin/AdminDetails"));
const CreateAdmin = lazy(() => import("./pages/Admin/CreateAdmin"));
const InactiveAdmins = lazy(() => import("./pages/Admin/InactiveAdmins"));
const UserList = lazy(() => import("./pages/Admin/UserList"));
const AdminUserProfile = lazy(() => import("./pages/Admin/AdminUserProfile"));
const AdminUserProfileTest = lazy(() => import("./pages/Admin/AdminUserProfileTest"));
const AdminProfile = lazy(() => import("./pages/Admin/AdminProfile"));
const AdminChat = lazy(() => import("./pages/Admin/AdminChat"));
const AdminMessageCenter = lazy(() => import("./pages/Admin/AdminMessageCenter"));
const AdminConversationDetail = lazy(() => import("./pages/Admin/AdminConversationDetail"));
const AdminAuditLogs = lazy(() => import("./pages/Admin/AdminAuditLogs"));
const AdminWithdrawals = lazy(() => import("./pages/Admin/AdminWithdrawals"));
const CampaignManagement = lazy(() => import("./pages/Admin/CampaignManagement"));
const CampaignCreate = lazy(() => import("./pages/Admin/CampaignCreate"));
const CampaignEdit = lazy(() => import("./pages/Admin/CampaignEdit"));
const CampaignAnalytics = lazy(() => import("./pages/Admin/CampaignAnalytics"));
const AdminLiveApprovals = lazy(() => import("./pages/Admin/AdminLiveApprovals"));
const MessageModeration = lazy(() => import("./pages/Admin/MessageModeration"));
const VideoModeration = lazy(() => import("./pages/Admin/VideoModeration"));
const AdminUserTrash = lazy(() => import("./pages/Admin/AdminUserTrash"));

// Which admin roles may open which pages (matches the sidebar).
const SUPER_ONLY = ["superadmin"];
const PLATFORM_ONLY = ["platformadmin"];
const SUPPORT_ONLY = ["supportadmin"];
const SENIOR = ["superadmin", "platformadmin"];

class ErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }

  componentDidCatch(error, errorInfo) {
    console.error("Caught by ErrorBoundary:", error, errorInfo);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          minHeight: '100vh',
          padding: '2rem',
          textAlign: 'center',
          background: '#000',
          color: '#fff'
        }}>
          <h1 style={{ color: '#ff6b6b' }}>Something went wrong</h1>
          <p>Please refresh the page or try again later.</p>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '0.75rem 1.5rem',
              background: '#ff6b6b',
              border: 'none',
              borderRadius: '8px',
              color: '#fff',
              cursor: 'pointer',
              marginTop: '1rem'
            }}
          >
            Refresh Page
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Updates the page title based on the current route. */
function PageTitleUpdater() {
  const location = useLocation();

  useEffect(() => {
    const pageNames = {
      '/': 'Home',
      '/home': 'Home',
      '/upload': 'Upload',
      '/dashboard': 'Dashboard',
      '/login': 'Login',
      '/register': 'Register',
      '/live': 'Live Stream',
      '/messages': 'Messages',
      '/notifications': 'Notifications',
      '/account': 'Account',
      '/wallet': 'Wallet',
      '/profile': 'Profile',
      '/hub': 'Hub',
      '/forgot-password': 'Forgot Password',
      '/admin-login': 'Admin Login',
      '/admin': 'Admin Panel',
      '/video/': 'Video',
      '/reset-password/': 'Reset Password',
    };

    let pageName = 'Narra Sea';
    const currentPath = location.pathname;

    for (const [path, name] of Object.entries(pageNames)) {
      if (currentPath === path) {
        pageName = `${name} - Narra Sea`;
        break;
      }
    }

    if (pageName === 'Narra Sea') {
      for (const [path, name] of Object.entries(pageNames)) {
        if (currentPath.startsWith(path) && path.length > 1) {
          pageName = `${name} - Narra Sea`;
          break;
        }
      }
    }

    document.title = pageName;
  }, [location]);

  return null;
}

/** Waits for the session check so signed-in users never flash the landing page. */
function HomeEntry() {
  const { user, isAuthReady } = useAppContext();
  if (!isAuthReady) return <div className="loading-screen">Loading...</div>;
  return user ? <Home /> : <Landing />;
}

function App() {
  return (
    <ErrorBoundary>
      <Router>
        <ThemeProvider>
          <AppProvider>
            <AdminProvider>
              <MessageProvider>
                <GuestProvider>
                  <AuthGate>
                    <Suspense fallback={<div className="loading-screen">Loading...</div>}>
                      <PageTitleUpdater />
                      <Routes>
                        {/* Admin Login - no layout */}
                        <Route path="/admin-login" element={<AdminLogin />} />

                        {/* Admin Routes - with AdminLayout */}
                        <Route path="/admin" element={
                          <ProtectedRoute requireAdmin>
                            <AdminLayout />
                          </ProtectedRoute>
                        }>
                          <Route index element={<Navigate to="dashboard" replace />} />
                          <Route path="dashboard" element={<AdminDashboardRouter />} />
                          <Route path="insights" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><AdminInsights /></ProtectedRoute>} />
                          <Route path="super-admin" element={<ProtectedRoute requireAdmin requiredRole={SUPER_ONLY}><SuperAdminDashboard /></ProtectedRoute>} />
                          <Route path="platform-admin" element={<ProtectedRoute requireAdmin requiredRole={PLATFORM_ONLY}><PlatformAdminDashboard /></ProtectedRoute>} />
                          <Route path="support-admin" element={<ProtectedRoute requireAdmin requiredRole={SUPPORT_ONLY}><SupportAdminDashboard /></ProtectedRoute>} />
                          <Route path="video-approvals" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><AdminVideoApprovals /></ProtectedRoute>} />
                          <Route path="video-approvals/:id" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><AdminVideoDetails /></ProtectedRoute>} />
                          <Route path="video-moderation" element={<VideoModeration />} />
                          <Route path="video-moderation/:id" element={<AdminVideoDetails />} />
                          <Route path="user-trash" element={<AdminUserTrash />} />
                          <Route path="admins" element={<ProtectedRoute requireAdmin requiredRole={SUPER_ONLY}><AdminList /></ProtectedRoute>} />
                          <Route path="admins/create" element={<ProtectedRoute requireAdmin requiredRole={SUPER_ONLY}><CreateAdmin /></ProtectedRoute>} />
                          <Route path="admins/inactive" element={<ProtectedRoute requireAdmin requiredRole={SUPER_ONLY}><InactiveAdmins /></ProtectedRoute>} />
                          <Route path="admin-details/:id" element={<ProtectedRoute requireAdmin requiredRole={SUPER_ONLY}><AdminDetails /></ProtectedRoute>} />
                          <Route path="users" element={<UserList />} />
                          <Route path="users/:id" element={<AdminUserProfile />} />
                          {/* TEST ROUTE - Remove after debugging */}
                          <Route path="users-test/:id" element={<AdminUserProfileTest />} />
                          <Route path="profile" element={<AdminProfile />} />
                          <Route path="chat" element={<AdminChat />} />
                          <Route path="messages" element={<AdminMessageCenter />} />
                          <Route path="messages/:type/:convId" element={<AdminConversationDetail />} />
                          <Route path="audit-logs" element={<ProtectedRoute requireAdmin requiredRole={SUPER_ONLY}><AdminAuditLogs /></ProtectedRoute>} />
                          <Route path="withdrawals" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><AdminWithdrawals /></ProtectedRoute>} />
                          <Route path="campaigns" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><CampaignManagement /></ProtectedRoute>} />
                          <Route path="campaigns/create" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><CampaignCreate /></ProtectedRoute>} />
                          <Route path="campaigns/:id/edit" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><CampaignEdit /></ProtectedRoute>} />
                          <Route path="campaigns/:id/analytics" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><CampaignAnalytics /></ProtectedRoute>} />
                          <Route path="live-approvals" element={<ProtectedRoute requireAdmin requiredRole={SENIOR}><AdminLiveApprovals /></ProtectedRoute>} />
                          <Route path="message-moderation" element={<MessageModeration />} />
                          <Route path="*" element={<Navigate to="dashboard" replace />} />
                        </Route>

                        {/* Public Routes - with Navbar */}
                        <Route path="/" element={<><Navbar /><Outlet /></>}>
                          <Route index element={<HomeEntry />} />
                          <Route path="home" element={<Home />} />
                          <Route path="login" element={<Login />} />
                          <Route path="register" element={<Register />} />
                          <Route path="forgot-password" element={<ForgotPassword />} />
                          <Route path="reset-password/:token" element={<ResetPassword />} />
                          <Route path="video/:id" element={<VideoDetails />} />
                          <Route path="profile/:userId?" element={<Profile />} />
                          <Route path="hub" element={<Hub />} />
                          <Route path="terms" element={<Legal kind="terms" />} />
                          <Route path="privacy" element={<Legal kind="privacy" />} />

                          {/* Guests can VIEW these pages but actions are restricted */}
                          <Route path="upload" element={
                            <GuestGuard requireAuth={false} action="upload">
                              <Upload />
                            </GuestGuard>
                          } />
                          <Route path="live" element={
                            <GuestGuard requireAuth={false} action="live">
                              <LiveStream />
                            </GuestGuard>
                          } />
                          <Route path="live/:id" element={<LiveWatch />} />

                          {/* Signed-in only */}
                          <Route path="dashboard" element={
                            <GuestGuard requireAuth={true} action="dashboard">
                              <ProtectedRoute><Dashboard /></ProtectedRoute>
                            </GuestGuard>
                          } />
                          <Route path="account" element={
                            <GuestGuard requireAuth={true} action="account">
                              <ProtectedRoute><Account /></ProtectedRoute>
                            </GuestGuard>
                          } />
                          <Route path="wallet" element={
                            <GuestGuard requireAuth={true} action="account">
                              <ProtectedRoute><Wallet /></ProtectedRoute>
                            </GuestGuard>
                          } />
                          <Route path="messages" element={
                            <GuestGuard requireAuth={true} action="messages">
                              <ProtectedRoute><Messages /></ProtectedRoute>
                            </GuestGuard>
                          } />
                          <Route path="messages/:conversationId" element={
                            <GuestGuard requireAuth={true} action="messages">
                              <ProtectedRoute><Messages /></ProtectedRoute>
                            </GuestGuard>
                          } />
                          <Route path="notifications" element={
                            <GuestGuard requireAuth={true} action="notifications">
                              <ProtectedRoute><Notifications /></ProtectedRoute>
                            </GuestGuard>
                          } />

                          <Route path="*" element={<Navigate to="/" replace />} />
                        </Route>
                      </Routes>
                    </Suspense>
                  </AuthGate>
                </GuestProvider>
              </MessageProvider>
            </AdminProvider>
          </AppProvider>
        </ThemeProvider>
      </Router>
    </ErrorBoundary>
  );
}

export default App;

// ═══ END OF FILE: frontend/src/App.jsx ═══