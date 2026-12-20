// Empaqueta los comandos para que la imagen de producción no necesite tsx.
import { build } from "esbuild";

await build({
  entryPoints: ["migrate", "admin", "worker"].map((name) => `src/cli/${name}.ts`),
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  platform: "node",
  target: "node22",
  format: "esm",
  alias: { "@": "./src" },
  banner: {
    js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);",
  },
  logLevel: "warning",
});
