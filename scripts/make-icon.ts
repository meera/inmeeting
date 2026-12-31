// Makes the Mac app icon, assets/icon.icns, from two pictures (Meera, 2026-12-29):
//   assets/icon-small.png  the flat blue jay on cream, for the small sizes,
//                          where the 3D picture turns into a dark square
//   assets/icon.png        the 3D picture, for the large sizes
// Run it after changing either picture: pnpm icon. It uses only tools that come with macOS.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";

const set = "assets/icon.iconset";
rmSync(set, { recursive: true, force: true });
mkdirSync(set);

// Points, as macOS names them. Each also gets a double-size "@2x" file for sharp screens.
for (const points of [16, 32, 128, 256, 512]) {
  const source = points <= 32 ? "assets/icon-small.png" : "assets/icon.png";
  for (const scale of [1, 2]) {
    const pixels = String(points * scale);
    const name = `${set}/icon_${points}x${points}${scale === 2 ? "@2x" : ""}.png`;
    execFileSync("sips", ["-z", pixels, pixels, source, "--out", name], { stdio: "ignore" });
  }
}
execFileSync("iconutil", ["--convert", "icns", set, "--output", "assets/icon.icns"]);
rmSync(set, { recursive: true });
console.log("Made assets/icon.icns");
