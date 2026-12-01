import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";

// In dev, /api goes to the backend dev stack on Tyler's tailnet so cookies stay
// same-origin, matching production, where middleware.js proxies /api to the API host.
// Like that middleware, the dev proxy drops client X-GF-* headers and adds the proxy
// secret (GF_PROXY_SECRET in the gitignored .env.local) and the client's IP.
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const API_TARGET = env.GRADEFLOW_API_TARGET || "http://100.111.3.75:8149";
  const SECRET = env.GF_PROXY_SECRET || "";

  return {
    plugins: [react()],
    server: {
      port: 5173,
      strictPort: true,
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
              const ip = req.socket?.remoteAddress?.replace(/^::ffff:/, "");
              if (ip) proxyReq.setHeader("X-GF-Client-IP", ip);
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
