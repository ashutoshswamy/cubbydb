import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "../dist/studio",
    emptyOutDir: true,
    // Studio's security policy blocks fonts inside the stylesheet.
    assetsInlineLimit: 0,
    chunkSizeWarningLimit: 1000,
  },
});
