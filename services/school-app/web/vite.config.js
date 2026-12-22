import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  css: { postcss: {} }, // keeps the website's PostCSS setup, if any, out of this build
  server: { proxy: { "/api": "http://127.0.0.1:4300" } },
});
