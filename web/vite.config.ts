import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 대시보드 API는 봇 프로세스가 제공하므로 dev 서버에서는 프록시로 넘긴다.
// 봇을 `npm run dev` 로 띄운 상태에서 `npm run dev:web` 을 쓰면 HMR 로 UI 를 수정할 수 있다.
const API_TARGET = `http://127.0.0.1:${process.env.DASHBOARD_PORT ?? 3117}`;

export default defineConfig({
  plugins: [react()],
  root: "web",
  build: { outDir: "dist", emptyOutDir: true, license: { fileName: "bundled-js-licenses.md" } },
  server: {
    proxy: {
      "/api": {
        target: API_TARGET,
        changeOrigin: true,
        // /api/events 는 SSE 라 중간에서 버퍼링하면 실시간 갱신이 끊긴다.
        configure: (proxy) => {
          proxy.on("proxyRes", (proxyRes) => {
            if (proxyRes.headers["content-type"]?.includes("text/event-stream")) {
              proxyRes.headers["cache-control"] = "no-cache, no-transform";
            }
          });
        },
      },
    },
  },
});
