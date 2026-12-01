import { defineConfig } from "vite";

export default defineConfig({
  // Relative base so the build works under https://<user>.github.io/black-hole/
  base: "./",
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 1000,
  },
});
