import { defineConfig, loadEnv } from "vite";
import { bootWatchdogScript } from "./src/lib/bootWatchdog";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import { componentTagger } from "lovable-tagger";
import { mcpPlugin } from "@lovable.dev/mcp-js/stacks/supabase/vite";
import { devServerBridgePlugin } from "@lovable.dev/vite-plugin-dev-server-bridge";
import { hmrGatePlugin } from "@lovable.dev/vite-plugin-hmr-gate";

// Пути, которые НЕ нужно пре-рендерить: приватные разделы, SPA-страницы,
// динамические ссылки и английская ветка. Это резко сокращает работу SSG
// на Timeweb и не влияет на публичные SEO-страницы русского сайта.
const isExcludedFromSsg = (pathName: string) =>
  pathName === "/auth" ||
  pathName.startsWith("/.lovable/") ||
  pathName === "/portal" ||
  pathName === "/admin" ||
  pathName.startsWith("/admin/") ||
  pathName === "/cabinet" ||
  pathName.startsWith("/cabinet/") ||
  pathName.startsWith("/p/") ||
  pathName === "/en" ||
  pathName.startsWith("/en/");

// URL, ANON-ключ и PROJECT_ID читаются из .env / переменных окружения хостинга
// (Timeweb). Здесь их НЕ хардкодим, иначе не переключиться на прокси
// api.tarusin.pro и не подменить проект в другом окружении.

// vite-react-ssg в production всегда вызывает hydrate(), даже если маркера
// data-server-rendered нет (postbuild его удаляет) — это React #418/#423.
// Включаем штатную ветку render() для страниц без маркера.
const SSG_HYDRATE_CHECK = 'if (!isSSR && process.env.NODE_ENV === "development") {';
const ssgRenderWithoutMarker = () => ({
  name: "ssg-render-without-marker",
  enforce: "pre" as const,
  apply: "build" as const,
  transform(code: string, id: string) {
    if (!id.includes("vite-react-ssg/dist/index.mjs")) return null;
    if (!code.includes(SSG_HYDRATE_CHECK)) {
      throw new Error(
        "ssg-render-without-marker: строка проверки hydrate не найдена в vite-react-ssg — пакет обновился, проверьте монтирование клиента.",
      );
    }
    return { code: code.replace(SSG_HYDRATE_CHECK, "if (!isSSR) {"), map: null };
  },
});

// Сторож основного бандла: inline в <head> до модулей, ключ — публичный
// VITE_SUPABASE_PUBLISHABLE_KEY из окружения сборки.
const bootWatchdog = (mode: string) => ({
  name: "boot-watchdog",
  apply: "build" as const,
  transformIndexHtml() {
    const key = loadEnv(mode, process.cwd(), "VITE_").VITE_SUPABASE_PUBLISHABLE_KEY || "";
    return [{ tag: "script", children: bootWatchdogScript(key), injectTo: "head-prepend" as const }];
  },
});

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  server: {
    host: "::",
    port: 8080,
    hmr: {
      overlay: false,
    },
  },
  plugins: [
    ssgRenderWithoutMarker(),
    bootWatchdog(mode),
    react(),
    mcpPlugin(),
    // Keep Lovable's preview plugins in their supported order. The gate must
    // wrap file updates before the bridge attaches to Vite's websocket;
    // passthrough reloads can otherwise detach the embedded preview mid-load.
    mode === "development" && hmrGatePlugin(),
    mode === "development" && devServerBridgePlugin(),
    mode === "development" && componentTagger(),
  ].filter(Boolean),

  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  ssr: {
    // CJS-only packages that the SSG worker imports must be bundled,
    // otherwise Node ESM fails on named imports like `saveAs` from `file-saver`.
    noExternal: ["file-saver"],
  },
  // Поле читается плагином vite-react-ssg
  ssgOptions: {
    entry: "src/main.tsx",
    formatting: "none",
    dirStyle: "nested",
    // Execute the client entry only after the generated HTML and its inline
    // router payload have been parsed. With `async`, the entry could win the
    // race and clean the SSG payload before the parser recreated it.
    script: "defer",
    concurrency: 5,
    mock: true,
    includedRoutes(paths: string[]) {
      return paths.filter((p) => !isExcludedFromSsg(p));
    },
  },
}));
