import { defineConfig } from "vite";

// The build loads the downloaded tree and grass from the host at runtime.
export default defineConfig({
  publicDir: "../assets/source/polyhaven",
  build: {
    outDir: "../build/meadow",
    emptyOutDir: true,
    copyPublicDir: false,
    rolldownOptions: { input: "meadow2.html" },
  },
  base: "./",
  server: { host: "127.0.0.1", fs: { allow: [".", "../assets/source/polyhaven"] } },
  preview: { host: "127.0.0.1" },
});
