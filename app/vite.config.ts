import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig(({ mode }) => ({
  base: "./",
  plugins: [react()],
  build: {
    outDir: mode === "staging" ? "dist-staging" : mode === "development" ? "dist-dev" : "dist",
  },
  preview: { port: mode === "staging" ? 4175 : 4174 },
  server: {
    host: "127.0.0.1",
    port: 5174,
  },
}));
