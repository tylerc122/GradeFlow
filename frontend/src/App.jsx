import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate, Outlet, RouterProvider, ScrollRestoration, useLocation } from "react-router";
import { MotionConfig } from "motion/react";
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
  return (
    <div className="app">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <Navbar />
      {/* Page changes are view transitions (links pass viewTransition): the old page and the
          new one crossfade in place while the nav and footer stay put, so nothing blanks out. */}
      <main id="main" className="app-main">
        <Suspense fallback={<PageFallback />}>
          <Outlet />
        </Suspense>
      </main>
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
