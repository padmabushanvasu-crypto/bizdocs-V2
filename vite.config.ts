import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import legacy from "@vitejs/plugin-legacy";
import path from "path";
import { componentTagger } from "lovable-tagger";

// Stamps the page with the commit it was built from, so the live version can be checked from outside.
const commitStamp = () => ({
  name: "bizdocs-commit",
  transformIndexHtml: () => [
    { tag: "meta", attrs: { name: "bizdocs-commit", content: process.env.VERCEL_GIT_COMMIT_SHA ?? "" }, injectTo: "head" as const },
  ],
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
    react(),
    commitStamp(),
    legacy({
      targets: ["defaults", "not IE 11"],
    }),
    mode === "development" && componentTagger(),
  ].filter(Boolean),
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  build: {
    sourcemap: true,
  },
}));
