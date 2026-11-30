import React from "react";
import { ViteReactSSG } from "vite-react-ssg";
import { routes } from "./App";
import { installBackendFailover } from "./lib/backendFailover";
import { installStoragePublicUrlProxy } from "./lib/installStoragePublicUrlProxy";

import "./i18n";
import "./index.css";

if (typeof window !== "undefined") {
  // The current SSG output can contain markup for the index route on nested
  // public URLs (for example /for-parents). Hydrating that markup necessarily
  // produces React #418/#422 and then React discards it anyway. Force a clean
  // client render until the upstream SSG route renderer is corrected; the
  // pre-rendered HTML remains available to crawlers and no-JS clients.
  document
    .querySelector("[data-server-rendered=true]")
    ?.removeAttribute("data-server-rendered");

  // Keep stale-chunk recovery completely outside the development module graph.
  // Importing it statically made Vite invalidate the preview entry during HMR,
  // even though its listeners were only installed in production.
  if (import.meta.env.PROD) {
    void import("./lib/chunkReload").then(({ installChunkReload }) => {
      installChunkReload();
    });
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
