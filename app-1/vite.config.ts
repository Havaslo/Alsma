import tailwindcss from "@tailwindcss/vite";
import { tanstackRouter } from "@tanstack/router-plugin/vite";
import react from "@vitejs/plugin-react";
import { existsSync } from "node:fs";
import { loadEnvFile } from "node:process";
import { URL, fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const GENERATED_ENV_PATH = "AMAZI_ENV_GENERATED.env";

if (existsSync(GENERATED_ENV_PATH)) {
  loadEnvFile(GENERATED_ENV_PATH);
}

const DEFAULT_PORT = 10000;

// In development the platform keeps the registered preview address on 10000.
// Production builds do not use this server; the container listens on injected PORT.
const readPort = (): number => {
  const configuredPort = process.env.PORT?.trim();
  if (!configuredPort) return DEFAULT_PORT;

  const port = Number(configuredPort);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  return port;
};

export default defineConfig(() => {
  const port = readPort();
  const previewHost = process.env.AMAZI_PREVIEW_HOST?.trim();

  return {
    build: {
      rollupOptions: {
        output: {
          manualChunks: (id: string) => {
            if (id.includes("/node_modules/embla-carousel")) {
              return "carousel";
            }

            if (
              id.includes("/node_modules/framer-motion") ||
              id.includes("/node_modules/motion-dom") ||
              id.includes("/node_modules/motion/")
            ) {
              return "motion";
            }

            return undefined;
          },
        },
      },
    },
    plugins: [tanstackRouter(), react(), tailwindcss()],
    resolve: {
      alias: {
        "@": fileURLToPath(new URL("./src", import.meta.url)),
      },
    },
    preview: {
      ...(previewHost ? { allowedHosts: [previewHost] } : {}),
      host: "0.0.0.0",
      port,
      strictPort: true,
    },
    server: {
      ...(previewHost ? { allowedHosts: [previewHost] } : {}),
      host: "0.0.0.0",
      port,
      strictPort: true,
    },
  };
});
