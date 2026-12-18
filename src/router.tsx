import { MutationCache, QueryClient } from "@tanstack/react-query";
import { broadcastRefresh } from "@/lib/admin-sync";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  // One client per request: a module-level QueryClient leaks cached data between SSR requests.
  const queryClient = new QueryClient({
    // Alteracao salva neste aparelho avisa os outros (celular do
    // administrador <-> recepcao) para atualizarem sem recarregar.
    mutationCache: new MutationCache({
      onSuccess: () => broadcastRefresh(),
    }),
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    // Lets Query own freshness; set caching defaults on the QueryClient, not the router.
    defaultPreloadStaleTime: 0,
  });

  return router;
};
