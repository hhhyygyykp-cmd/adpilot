// Metadata only. Never read jobs, images, grants or payment records here.
import { pathToFileURL } from "node:url";

export const directorModels = Object.freeze(["gpt-5.4", "gpt-image-2.6-sunburst"]);

export function directorKey(env = process.env) {
  return env.DIRECTOR_OPENAI_KEY?.trim() || env.OPENAI_API_KEY?.trim() || "";
}

export async function checkDirectorAccess(key, check = false, request = fetch) {
  const out = {
    models: directorModels,
    available: [],
    status: "offline",
    canSpend: false,
  };
  if (!key?.trim()) return { ...out, status: "key missing" };
  if (check !== true) return out;
  for (const model of directorModels) {
    try {
      const r = await request("https://api.openai.com/v1/models/" + model, {
        method: "GET",
        headers: { authorization: "Bearer " + key.trim() },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok || (await r.json()).id !== model)
        return {
          ...out,
          status: "access unconfirmed",
          http: Number.isInteger(r.status) ? r.status : undefined,
        };
      out.available.push(model);
    } catch {
      // Do not log request details, error objects or response bodies.
      return { ...out, status: "metadata unavailable" };
    }
  }
  return {
    ...out,
    status:
      "metadata visible; billing capacity, per-image maximum and authorization still required",
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length && args[0] !== "--check-access")) {
    console.error("Usage: node scripts/director-preflight.mjs [--check-access]");
    process.exitCode = 2;
  } else {
    const r = await checkDirectorAccess(directorKey(), args[0] === "--check-access");
    console.log(JSON.stringify(r));
    if (r.available.length !== r.models.length) process.exitCode = 2;
  }
}
