// Starts the built app. On macOS it goes through `open`, so the app asks for its own
// permissions (screen, sound, microphone). Started directly, macOS would ask on behalf
// of the terminal or editor that launched it, and screen capture would fail.
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";

const binary = createRequire(import.meta.url)("electron") as unknown as string;
const appDir = process.cwd();
// `open` hides the app's output, so it goes to a file for debugging.
const log = `${appDir}/dist/app.log`;

const result =
  process.platform === "darwin"
    ? spawnSync("open", ["-W", "-n", "--stdout", log, "--stderr", log, binary.slice(0, binary.indexOf(".app/") + 4), "--args", appDir, "--enable-logging"], { stdio: "inherit" })
    : spawnSync(binary, [appDir], { stdio: "inherit" });
process.exit(result.status ?? 0);
