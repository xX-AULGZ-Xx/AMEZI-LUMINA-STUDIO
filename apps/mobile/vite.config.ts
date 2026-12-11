import path from "path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@studio-engine": path.resolve(__dirname, "../desktop/src/engine"),
      "@studio-types": path.resolve(__dirname, "../desktop/src/types"),
    },
  },
  server: {
    port: 1425,
    fs: {
      allow: [path.resolve(__dirname, "..")],
    },
  },
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks: {
          "vendor-react": ["react", "react-dom"],
          "vendor-mui": ["@mui/material", "@emotion/react", "@emotion/styled"],
          "vendor-mui-icons": ["@mui/icons-material"],
        },
      },
    },
  },
});
