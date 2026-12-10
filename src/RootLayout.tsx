import { Outlet, useLocation, useNavigation } from "react-router-dom";
import { Suspense, useEffect, useRef } from "react";
import { QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { reportLoadError } from "@/lib/reportLoadError";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { MainLayout } from "@/layouts/MainLayout";
import { AuthProvider } from "@/hooks/useAuth";
import { AppErrorBoundary } from "@/components/RouteErrorBoundary";
import { ClientOnlyGate } from "@/components/ClientOnlyGate";
import { Loader2 } from "lucide-react";
import AdminPressFeedback from "@/components/admin/AdminPressFeedback";
import AiActivityDock from "@/components/AiActivityDock";
import { installAiActivityHooks } from "@/lib/installAiActivityHooks";
import { scheduleBackendKeepAlive } from "@/lib/backendKeepAlive";
import { createSiteMetricsTracker, installSiteLinkTracking } from "@/lib/siteMetrics";

const queryClient = new QueryClient({
  // Любой список, который не загрузился после повторов, сообщает об этом вместо
  // молчаливой пустоты. Фоновые обновления уже показанных данных не шумят;
  // экраны со своей плашкой «Повторить» ставят meta: { silentError: true }.
  queryCache: new QueryCache({
    onError: (error, query) => {
      if (query.meta?.silentError || query.state.data !== undefined) return;
      const key = Array.isArray(query.queryKey) ? String(query.queryKey[0] ?? "данные") : "данные";
      reportLoadError(key, error);
    },
  }),
  defaultOptions: {
    queries: {
      staleTime: 1000 * 60 * 5,
      // Тройной повтор отмен был обходом зависания замка сессии (обновление
      // токена дольше 10 с). Теперь обновление укладывается в 7 с, и тройной
      // повтор лишь растягивал ожидание до 30–40 с. Один повтор для любых ошибок.
      retry: 2,
      retryDelay: (n) => Math.min(1000 * (n + 1), 3000),
      refetchOnWindowFocus: false,
    },
  },
});

/** Тонкая полоска прогресса вверху + центрированный спиннер для Suspense.
 *  Показывает пользователю, что клик принят и страница грузится, а не «зависла». */
const RouteLoader = () => (
  <>
    <div className="fixed top-0 left-0 right-0 z-[60] h-0.5 overflow-hidden pointer-events-none">
      <div className="h-full w-1/3 bg-primary animate-[loader_1.2s_ease-in-out_infinite]" />
    </div>
    <div className="min-h-[40vh] flex items-center justify-center">
      <Loader2 className="w-6 h-6 animate-spin text-primary" />
    </div>
    <style>{`@keyframes loader{0%{transform:translateX(-100%)}100%{transform:translateX(400%)}}`}</style>
  </>
);

/** Полоска при навигации между уже загруженными маршрутами (data-router). */
const NavigationBar = () => {
  const nav = useNavigation();
  if (nav.state === "idle") return null;
  return (
    <div className="fixed top-0 left-0 right-0 z-[60] h-0.5 overflow-hidden pointer-events-none">
      <div className="h-full w-1/3 bg-primary animate-[loader_1.2s_ease-in-out_infinite]" />
    </div>
  );
};

const RootLayout = () => {
  const location = useLocation();
  const metricsRef = useRef<ReturnType<typeof createSiteMetricsTracker> | null>(null);

  useEffect(() => {
    if (!metricsRef.current) metricsRef.current = createSiteMetricsTracker();
    metricsRef.current.trackLocation(location.pathname, document.title);
  }, [location.pathname]);

  useEffect(() => {
    installAiActivityHooks();
    scheduleBackendKeepAlive();
    return installSiteLinkTracking();
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <TooltipProvider>
          <MainLayout>
            <AppErrorBoundary>
              <NavigationBar />
              <AdminPressFeedback />
              <Suspense fallback={<RouteLoader />}>
                <ClientOnlyGate>
                  <Outlet />
                </ClientOnlyGate>
              </Suspense>
            </AppErrorBoundary>
          </MainLayout>
          <Toaster />
          <Sonner />
          <AiActivityDock />
        </TooltipProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
};

export default RootLayout;

