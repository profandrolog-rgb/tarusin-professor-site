import React from "react";
import { ViteReactSSG } from "vite-react-ssg";
import { routes } from "./App";
import { installBackendFailover } from "./lib/backendFailover";
import { installStoragePublicUrlProxy } from "./lib/installStoragePublicUrlProxy";

import "./i18n";
import "./index.css";

if (typeof window !== "undefined") {
  // Some nested SSG pages currently contain the index route's HTML and router
  // hydration payload. The build removes the SSR marker; also discard that
  // stale payload and markup before React Router creates the client router.
  // Otherwise React still attempts to recover the mismatched route and emits
  // minified React #418/#422 errors before replacing it.
  delete (
    window as Window & { __staticRouterHydrationData?: unknown }
  ).__staticRouterHydrationData;
  document.querySelector("#root")?.replaceChildren();

  // Keep stale-chunk recovery completely outside the development module graph.
  // Importing it statically made Vite invalidate the preview entry during HMR,
  // even though its listeners were only installed in production.
  if (import.meta.env.PROD) {
    void import("./lib/chunkReload").then(({ installChunkReload }) => {
      installChunkReload();
    });
    void Promise.all([import("./lib/loadErrorReporter"), import("./integrations/supabase/client")]).then(
      ([{ installLoadErrorReporter }, { supabase }]) => {
        installLoadErrorReporter(async (rec) => {
          const { error } = await supabase.from("client_load_errors").insert(rec);
          return !error;
        });
      },
    );
  }
  installBackendFailover();
  installStoragePublicUrlProxy();

}


// Suppress "useLayoutEffect does nothing on the server" warnings from third-party libs (Radix, TipTap и т.п.) во время SSG-рендеринга.
if (typeof window === "undefined") {
  // @ts-ignore
  React.useLayoutEffect = React.useEffect;
}

export const createRoot = ViteReactSSG({ routes });
