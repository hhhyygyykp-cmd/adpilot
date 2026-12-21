import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { hashPassword } from "../src/lib/crypto.ts";
import { marketingValidationStore } from "./fixtures/marketing-validation-store.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const lockDir = path.join(tmpdir(), "adpilot-http-test-bfa9.lock");

function processAlive(pid) {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

async function acquireLock() {
  for (;;) {
    try {
      await mkdir(lockDir);
      await writeFile(path.join(lockDir, "pid"), String(process.pid));
      return;
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      const pid = Number(await readFile(path.join(lockDir, "pid"), "utf8").catch(() => "0"));
      if (!processAlive(pid)) {
        await rm(lockDir, { recursive: true, force: true });
        continue;
      }
      await new Promise((resolve) => setTimeout(resolve, 400));
    }
  }
}

async function releaseLock() {
  const pid = Number(await readFile(path.join(lockDir, "pid"), "utf8").catch(() => "0"));
  if (pid === process.pid) await rm(lockDir, { recursive: true, force: true });
}

/** Isolated local AdPilot for HTTP tests. No provider keys and no production database. */
export async function startLocalHttpTestServer({mockTextImages = false, mockMedia = false, mockStudio = false, mockDirector = false, mockAssistant = false, openAIOnly = false, manualInstagram = false, seed} = {}) {
  await acquireLock();
  const dir = await mkdtemp(path.join(tmpdir(), "adpilot-http-test."));
  let server;
  try {
    for (const entry of ["src", "migrations", "public", "assets", "package.json", "next.config.ts", "tsconfig.json"]) {
      await cp(path.join(repo, entry), path.join(dir, entry), { recursive: true });
    }
    await symlink(path.join(repo, "node_modules"), path.join(dir, "node_modules"), "dir");
    if (mockAssistant) {
      await cp(path.join(repo, "scripts/fixtures/hosted-assistant.mjs"), path.join(dir, "hosted-assistant.mjs"));
    }
    if (mockTextImages) {
      for (const file of ["scripts/inspect-lettering.mjs","scripts/fixtures/ios-workflow-text-ad.mjs","scripts/fixtures/ios-provider-requests.mjs"]) {
        await cp(path.join(repo,file),path.join(dir,file));
      }
      await writeFile(path.join(dir,"mock-images.mjs"),`
        import { appendFile } from "node:fs/promises";
        import { workflowGeneratedImage } from "./scripts/fixtures/ios-workflow-text-ad.mjs";
        const original = globalThis.fetch;
        globalThis.fetch = async (input, init) => {
          const url = new URL(input.url ?? input);
          if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return original(input,init);
          if (url.href !== "https://api.openai.com/v1/images/generations" || init?.method !== "POST")
            throw Error("Unexpected external call");
          await appendFile("mock-images.log", init.body + "\\n");
          return workflowGeneratedImage(init);
        };
      `);
    }
    if (mockDirector && !mockMedia) throw Error("Director tests need the offline network guard");
    if (mockMedia) {
      await cp(path.join(repo,"scripts/fixtures/video-director.mjs"),path.join(dir,"video-director.mjs"));
      await writeFile(path.join(dir,"provider-credit.json"), "10");
      await writeFile(path.join(dir,"offline-media.mjs"),`
        import { appendFile, readFile } from "node:fs/promises";
        import { fixtureStory } from "./video-director.mjs";
        const original = globalThis.fetch;
        globalThis.fetch = async (input,init) => {
          const url = new URL(input.url ?? input);
          if (url.hostname === "127.0.0.1" || url.hostname === "localhost") return original(input,init);
          if (url.href === "https://api.openai.com/v1/chat/completions" && process.env.ADPILOT_VIDEO_DIRECTOR_ENABLED === "1") {
            const request=JSON.parse(init.body);
            if (!request.response_format?.json_schema?.strict || request.store!==false) throw Error("Invalid story request");
            const data=JSON.parse(request.messages[1].content[0].text);
            await appendFile("mock-director.log", JSON.stringify(data)+"\\n");
            if (data.subject === "offline") return Response.json({},{status:503});
            const story=fixtureStory(data);
            const schema=request.response_format.json_schema.schema;
            for(const key of schema.required) {
              const field=schema.properties[key],value=story[key];
              if (value==null || (field.enum && !field.enum.includes(value)) ||
                (field.pattern && !new RegExp(field.pattern,"u").test(value)))
                throw Error("Fixture does not match the requested schema: "+key);
            }
            return Response.json({object:"chat.completion",choices:[{index:0,finish_reason:"stop",
              message:{role:"assistant",refusal:null,content:JSON.stringify(story)}}]});
          }
          if (url.href === "https://api.fal.ai/v1/account/billing?expand=credits" &&
              (init?.method ?? input.method ?? "GET") === "GET") {
            const balance = JSON.parse(await readFile("provider-credit.json", "utf8"));
            return Response.json({credits:{currency:"USD",current_balance:balance}});
          }
          if (url.hostname !== "queue.fal.run") throw new Error("Unexpected external call");
          if (init?.method === "POST") {
            const {prompt} = JSON.parse(init.body);
            if (prompt === "timeout") throw new Error("timeout after submission");
            if (prompt === "reject") return Response.json({},{status:422});
            return Response.json({request_id:crypto.randomUUID()});
          }
          return Response.json(url.pathname.endsWith("/status") ? {status:"COMPLETED"} :
            {images:[{url:"https://fal.media/fixture.jpg"}]});
        };
      `);
    }
    const database = path.join(dir, "db");
    const { query, close } = await marketingValidationStore(database);
    try {
      const adminId = randomUUID();
      await query(
        `insert into customers (id, email, name, password_hash, preferred_language, account_type, paid_generation_approved)
         values ($1, 'demo@adpilot.local', 'Demo Owner', $2, 'en', 'company', true)`,
        [adminId, await hashPassword("DemoPass123")],
      );
      if (seed) await seed(query, adminId);
    } finally {
      await close();
    }
    const port = await freePort();
    const origin = `http://127.0.0.1:${port}`;
    let log = "";
    server = spawn(process.execPath, ["node_modules/next/dist/bin/next", "dev", "--webpack", "--hostname", "127.0.0.1", "--port", String(port)], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        TMPDIR: dir,
        NEXT_TELEMETRY_DISABLED: "1", ADPILOT_LICENSE_KEY: randomUUID(),
        ...(manualInstagram ? { ADPILOT_META_PUBLISH_APPROVAL: "1" } : {}),
        ...(openAIOnly ? { ADPILOT_OPENAI_ONLY: "1" } : {}),
        ...(mockAssistant ? {
          NODE_OPTIONS: "--import=./hosted-assistant.mjs", OPENAI_API_KEY: "offline-fixture", ADPILOT_OPENAI_ONLY: "1",
        } : {}),
        ...(mockTextImages ? {NODE_OPTIONS:"--import=./mock-images.mjs",OPENAI_API_KEY:"offline-only",
          ADPILOT_SUNBURST_TEXT_IMAGES:"1",ADPILOT_OPENAI_ONLY:"1"} : {}),
        ...(mockDirector ? {ADPILOT_VIDEO_DIRECTOR_ENABLED:"1",OPENAI_API_KEY:"offline-only"} : {}),
        ...(mockMedia && mockStudio ? {ADPILOT_VIDEO_ENABLED:"1",ADPILOT_VIDEO_FAL_KEY:"mock:offline"} : {}),
        ...(mockMedia ? {NODE_OPTIONS:"--import=./offline-media.mjs",FAL_KEY:"offline:fixture"} : {}),
        NODE_ENV: "development",
        ADPILOT_PGLITE_DIR: database,
        ADMIN_EMAILS: "demo@adpilot.local,reserved@local.test",
      },
    });
    for (const pipe of [server.stdout, server.stderr]) pipe.on("data", (chunk) => { log += chunk; });
    for (let attempt = 0; attempt < 160 && !log.includes("Ready in"); attempt++) {
      if (server.exitCode !== null) throw new Error(log.slice(-2000) || "local test server exited");
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (!log.includes("Ready in")) throw new Error(log.slice(-2000) || "local test server did not start");
    const health = await fetch(origin + "/api/auth/me");
    const body = await health.json().catch(() => null);
    if (health.status !== 200 || body?.customer !== null) {
      throw new Error(`local test server health ${health.status}: ${JSON.stringify(body)} ${log.slice(-500)}`);
    }
    return {
      origin,
      directorDiagnostic(reason) {
        return log.split("\n").some(line=>line.includes('"operation":"video_story"') &&
          line.includes('"reason":"'+reason+'"'));
      },
      async directedBriefs() {
        const content=await readFile(path.join(dir,"mock-director.log"),"utf8").catch(()=>"");
        return content.split("\n").filter(Boolean).map(line=>JSON.parse(line));
      },
      async mockImages() {
        if (!mockTextImages) throw Error("Mock images disabled");
        const log = await readFile(path.join(dir,"mock-images.log"),"utf8").catch(e => {
          if (e.code === "ENOENT") return "";
          throw e;
        });
        return log.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
      },
      async setMockVideoCredit(amount) {
        if (!mockMedia || !mockStudio) throw Error("Mock video disabled");
        await writeFile(path.join(dir,"provider-credit.json"), JSON.stringify(amount));
      },
      async stop() {
        try {
          if (server?.exitCode === null) {
            server.kill("SIGTERM");
            await once(server, "exit");
          }
        } finally {
          await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 }).catch(() => undefined);
          await releaseLock();
        }
      },
    };
  } catch (error) {
    if (server?.exitCode === null) server.kill("SIGTERM");
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    await releaseLock();
    throw error;
  }
}

function freePort() {
  return new Promise((resolve, reject) => {
    const listener = createServer();
    listener.once("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      const port = typeof address === "object" && address ? address.port : 0;
      listener.close(() => resolve(port));
    });
  });
}
