import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  // The website builds this app into its own public/portal folder.
  ...(process.env.FOR_WEBSITE ? { base: "/portal/", build: { outDir: "../../../public/portal", emptyOutDir: true } } : {}),
  define: process.env.FOR_WEBSITE ? { "import.meta.env.VITE_API_BASE": JSON.stringify("/api/portal") } : {},
  plugins: [react()],
  css: { postcss: {} }, // keeps the website's PostCSS setup, if any, out of this build
  server: { proxy: { "/api": "http://127.0.0.1:4300" } },
});
