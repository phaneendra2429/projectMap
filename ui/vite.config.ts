import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
  },
  build: {
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          const norm = id.replaceAll("\\", "/");
          if (norm.includes("node_modules/cytoscape/")) return "cytoscape";
          if (norm.includes("node_modules/cytoscape-cose-bilkent/")) return "cytoscape-layout";
        },
      },
    },
  },
});
