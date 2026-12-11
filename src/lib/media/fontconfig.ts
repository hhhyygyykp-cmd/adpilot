import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

let ready = false;

/** Point fontconfig at the bundled faces so macOS does not look for a missing system config. */
export function ensureBundledFonts(): void {
  if (ready) return;
  ready = true;
  if (process.env.FONTCONFIG_FILE) return;
  if (existsSync("/etc/fonts/fonts.conf") || existsSync("/usr/local/etc/fonts/fonts.conf") || existsSync("/opt/homebrew/etc/fonts/fonts.conf")) return;
  const fontDir = path.join(process.cwd(), "assets", "fonts");
  const cacheDir = path.join(tmpdir(), "adpilot-fontconfig-cache");
  mkdirSync(cacheDir, { recursive: true });
  const confPath = path.join(tmpdir(), "adpilot-fonts.conf");
  writeFileSync(confPath, `<?xml version="1.0"?>
<fontconfig>
  <dir>${fontDir}</dir>
  <cachedir>${cacheDir}</cachedir>
</fontconfig>
`);
  process.env.FONTCONFIG_FILE = confPath;
}
