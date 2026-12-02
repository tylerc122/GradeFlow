import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// In dev, /api goes to the backend dev stack on Tyler's tailnet so cookies stay
// same-origin, matching production, where middleware.js proxies /api to the API host.
// Like that middleware, the dev proxy drops client X-GF-* headers and adds the proxy
// secret (GF_PROXY_SECRET in the gitignored .env.local) and the client's IP.
/**
 * Preload the one font file every page needs (Latin, variable weight) so text renders in its
 * final face on the first paint more often, instead of swapping in a beat later.
 */
function preloadFont() {
  return {
    name: "gf-preload-font",
    transformIndexHtml(html, ctx) {
      const file = Object.keys(ctx.bundle || {}).find((f) => /libre-franklin-latin-wght-normal.*\.woff2$/.test(f));
      if (!file) return;
      return [{ tag: "link", attrs: { rel: "preload", href: "/" + file, as: "font", type: "font/woff2", crossorigin: "" }, injectTo: "head-prepend" }];
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const API_TARGET = env.GRADEFLOW_API_TARGET || "http://100.111.3.75:8149";
  const SECRET = env.GF_PROXY_SECRET || "";

  return {
    plugins: [react(), preloadFont()],
    server: {
      // 5173 is the origin the dev API allows; if something else holds it (Afterglow does on
      // Tyler's Mac) Vite picks the next port and the proxy below still presents :5173.
      port: Number(env.GF_DEV_PORT) || 5173,
      strictPort: false,
      proxy: {
        "/api": {
          target: API_TARGET,
          changeOrigin: true,
          configure(proxy) {
            proxy.on("proxyReq", (proxyReq, req) => {
              for (const name of proxyReq.getHeaderNames()) {
                if (name.toLowerCase().startsWith("x-gf-")) proxyReq.removeHeader(name);
              }
              if (SECRET) proxyReq.setHeader("X-GF-Proxy-Secret", SECRET);
              // The dev API checks Origin on writes against localhost:5173; keep that true
              // even when Vite had to fall back to another port. Dev only.
              if (proxyReq.getHeader("origin")) proxyReq.setHeader("Origin", "http://localhost:5173");
              const ip = req.socket?.remoteAddress?.replace(/^::ffff:/, "");
              if (ip) {
                proxyReq.setHeader("X-GF-Client-IP", ip);
                // production (vercel.json routes) has Vercel set X-Real-IP instead; send both
                proxyReq.setHeader("X-Real-IP", ip);
              }
            });
          },
        },
      },
    },
    build: {
      sourcemap: false,
      target: "es2022",
      rolldownOptions: {
        output: {
          // vendor code changes less often than ours, so it gets its own long-cached chunks
          codeSplitting: {
            groups: [
              { name: "react", test: /node_modules[\\/](react|react-dom|scheduler|react-router)[\\/]/ },
              { name: "motion", test: /node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/ },
            ],
          },
        },
      },
    },
  };
});
