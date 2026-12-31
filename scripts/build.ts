// Builds the desktop app into dist/: three scripts, the page and its styles.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync } from "node:fs";
import { build } from "esbuild";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");

// The brand colors. In our own repository the master copy sits one folder up, and each
// build refreshes ours from it. The public copy of this code has only src/theme.css.
if (existsSync("../shared/theme.css")) copyFileSync("../shared/theme.css", "src/theme.css");

const shared = { bundle: true, sourcemap: true, target: "es2024", logLevel: "info" } as const;

await Promise.all([
  // Main process: everything is packed into one file, so the installer needs no node_modules.
  build({ ...shared, entryPoints: ["src/main.ts"], outfile: "dist/main.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  // Preload: sandboxed, so only `electron` may stay outside the bundle.
  build({ ...shared, entryPoints: ["src/preload.ts"], outfile: "dist/preload.cjs", platform: "node", format: "cjs", external: ["electron"] }),
  // One script for each page: the app, the permission promise and the guidance overlay.
  build({ ...shared, entryPoints: ["src/renderer.ts", "src/pledge.ts", "src/tip.ts"], outdir: "dist", platform: "browser", format: "iife" }),
]);

execFileSync("pnpm", ["exec", "tailwindcss", "-i", "src/styles.css", "-o", "dist/styles.css", "--minify"], { stdio: "inherit" });
for (const page of ["index", "tip", "pledge"]) copyFileSync(`src/${page}.html`, `dist/${page}.html`);
for (const image of ["icon.png", "mark.svg"]) copyFileSync(`assets/${image}`, `dist/${image}`);
