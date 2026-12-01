import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, Outlet, RouterProvider, ScrollRestoration, useLocation } from "react-router";
import { MotionConfig, motion, useReducedMotion } from "motion/react";
import { ThemeProvider } from "./state/theme";
import { AuthProvider, useAuth } from "./state/auth";
import { ToastProvider } from "./state/toast";
import { CalcProvider } from "./state/calculator";
import { GPAProvider } from "./state/gpa";
import Navbar from "./components/layout/Navbar";
import Footer from "./components/layout/Footer";
import Toaster from "./components/ui/Toaster";
import HomePage from "./pages/Home";
import { safeFrom } from "./lib/nav";

const CalculatorPage = lazy(() => import("./pages/Calculator"));
const GPAPage = lazy(() => import("./pages/GPA"));
const LoginPage = lazy(() => import("./pages/Login"));
const RegisterPage = lazy(() => import("./pages/Register"));
const AboutPage = lazy(() => import("./pages/About"));
const DashboardPage = lazy(() => import("./pages/Dashboard"));
const SavedListPage = lazy(() => import("./pages/SavedList"));
const SavedCalculationPage = lazy(() => import("./pages/SavedCalculation"));
const NotFoundPage = lazy(() => import("./pages/NotFound"));

function RequireAuth({ children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <PageFallback />;
  if (!user) return <Navigate to="/login" replace state={{ from: loc.pathname }} />;
  return children;
}

function GuestOnly({ children }) {
  const { user, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <PageFallback />;
  if (user) return <Navigate to={safeFrom(loc.state?.from)} replace />;
  return children;
}

function PageFallback() {
  return <div className="page-fallback" aria-busy="true" />;
}

function Shell() {
  const loc = useLocation();
  const reduce = useReducedMotion();
  // Group nested routes so /grades/1 -> /grades/2 doesn't re-run the entrance.
  const key = loc.pathname.split("/").slice(0, 2).join("/");
  return (
    <div className="app">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Navbar />
      <motion.main
        id="main"
        key={key}
        className="app-main"
        initial={{ opacity: 0, y: reduce ? 0 : 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.28, ease: [0.23, 1, 0.32, 1] }}
      >
        <Suspense fallback={<PageFallback />}>
          <Outlet />
        </Suspense>
      </motion.main>
      <Footer />
      <Toaster />
      <ScrollRestoration />
    </div>
  );
}

const router = createBrowserRouter([
  {
    element: <Shell />,
    children: [
      { path: "/", element: <HomePage /> },
      { path: "/calculator", element: <CalculatorPage /> },
      { path: "/gpa", element: <GPAPage /> },
      { path: "/gpa-calculator", element: <Navigate to="/gpa" replace /> },
      { path: "/about", element: <AboutPage /> },
      { path: "/login", element: <GuestOnly><LoginPage /></GuestOnly> },
      { path: "/register", element: <GuestOnly><RegisterPage /></GuestOnly> },
      { path: "/dashboard", element: <RequireAuth><DashboardPage /></RequireAuth> },
      { path: "/grades", element: <RequireAuth><SavedListPage /></RequireAuth> },
      { path: "/grades/:id", element: <RequireAuth><SavedCalculationPage /></RequireAuth> },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
]);

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ThemeProvider>
        <ToastProvider>
          <AuthProvider>
            <GPAProvider>
              <CalcProvider persist>
                <RouterProvider router={router} />
              </CalcProvider>
            </GPAProvider>
          </AuthProvider>
        </ToastProvider>
      </ThemeProvider>
    </MotionConfig>
  );
}
