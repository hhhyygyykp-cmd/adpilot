import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const hash = createHash("sha256");
function add(relative) {
  const full = path.join(root, relative);
  if (statSync(full).isDirectory()) {
    for (const item of readdirSync(full, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"))) {
      if (item.isDirectory() || item.isFile()) add(path.join(relative, item.name));
    }
  } else {
    hash.update(relative).update("\0");
    hash.update(createHash("sha256").update(readFileSync(full)).digest());
  }
}
for (const entry of ["src", "migrations", "scripts/fixtures", "scripts/ios-local-launch.mjs", "package.json", "package-lock.json", "next.config.ts"]) add(entry);
process.stdout.write(hash.digest("hex"));
