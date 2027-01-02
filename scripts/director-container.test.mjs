import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, symlink, stat, mkdir, realpath, chmod, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { preparePrivateFolders, storageStatus } from "./director-boot.mjs";

const read = path => readFile(path, "utf8");

test("every staging entry builds the same private worker without Next, migrations or HTTP", async () => {
  const docker = await read("Dockerfile");
  const ignore = await read(".dockerignore");
  assert.equal(docker, await read("Dockerfile.director"));
  assert.equal(ignore, await read("Dockerfile.director.dockerignore"));
  assert.match(docker,/^USER node$/m);
  assert.ok(docker.indexOf("ffmpeg -nostdin") > docker.indexOf("USER node"));
  assert.match(docker,/ffprobe .* -select_streams v:0 .* = h264/);
  assert.match(docker,/ffprobe .* -select_streams a:0 .* = aac/);
  assert.ok(docker.indexOf("node --experimental-strip-types scripts/director-smoke.mjs")
    > docker.lastIndexOf("ffprobe"));
  assert.match(docker,/^ENTRYPOINT .*director-volume\.sh/m);
  const init = await read("scripts/director-volume.sh");
  assert.match(init,/mountpoint -q \/data/);
  assert.match(init,/mkdir -m 0700 -- \/data\/director/);
  assert.match(init,/exec \/usr\/bin\/setpriv --reuid=node --regid=node --clear-groups --no-new-privs/);
  assert.doesNotMatch(init,/chown -R|chmod |\$@/);
  assert.ok(init.indexOf("setpriv") < init.indexOf("director-boot.mjs"));
  assert.doesNotMatch(docker, /build:railway|railway\.sh|next build|migrate/);
  const entries = new Set(ignore.split("\n"));
  for (const name of ["second-product.png", "perfume-bottle.png"]) {
    const file = "benchmarks/creative/operator/" + name;
    assert.ok(entries.has("!" + file) && docker.includes(file));
    assert.ok((await stat(file)).isFile());
  }
  for (const [file] of docker.matchAll(/scripts\/[a-z-]+\.(?:c|mjs)/g)) {
    assert.ok(entries.has("!" + file), file);
    assert.ok((await stat(file)).isFile(), file);
  }
  const spec = await read("railway.json");
  assert.equal(spec, await read("railway.director.json"));
  const {build,deploy} = JSON.parse(spec);
  assert.equal(build.dockerfilePath, "Dockerfile.director");
  assert.deepEqual(deploy, {restartPolicyType:"NEVER",numReplicas:1});
});

test("storage bootstrap never follows links or changes existing unsafe directories", async t => {
  const base = await realpath(await mkdtemp(join(tmpdir(),"director-init-")));
  t.after(() => rm(base, {recursive:true,force:true}));
  const root = join(base, "director");
  await preparePrivateFolders(root);
  await preparePrivateFolders(root);
  assert.equal((await stat(join(root, "inbox"))).mode & 0o777,0o700);
  await writeFile(join(root,"inbox","existing"), "unchanged");
  await preparePrivateFolders(root);
  assert.deepEqual(await readdir(root), ["inbox"]);
  assert.deepEqual(await readdir(join(root,"inbox")), ["existing"]);
  assert.equal(await read(join(root,"inbox","existing")), "unchanged");
  await chmod(join(root,"inbox"),0o500);
  await assert.rejects(preparePrivateFolders(root), /Unsafe/);
  await chmod(join(root,"inbox"),0o700);
  await symlink(root, join(base, "alias"));
  await assert.rejects(preparePrivateFolders(join(base, "alias")), /Unsafe/);
  await mkdir(join(base,"wrong"));
  await chmod(join(base,"wrong"),0o755);
  await assert.rejects(preparePrivateFolders(join(base,"wrong")), /Unsafe/);
  const env = {ADPILOT_DIRECTOR_STAGING:"1", RAILWAY_ENVIRONMENT_NAME:"staging"};
  assert.equal(await storageStatus({}),"staging-required");
  assert.equal(await storageStatus(env),"mount-required");
  assert.equal(await storageStatus({...env,RAILWAY_VOLUME_MOUNT_PATH:"/data/director"}),"check-mount-path");
  assert.equal(await storageStatus({...env,RAILWAY_VOLUME_MOUNT_PATH:"/data"}),"check-stage-root");
  assert.equal(await storageStatus({...env, RAILWAY_VOLUME_MOUNT_PATH:"/data",
    DIRECTOR_STAGE_ROOT:"/data/director", DATABASE_URL:"blocked"}),"isolation-settings-required");
});

test("standby checks the isolated encoder and emits no credentials when a volume is pending",
  {skip:process.platform!=="linux",timeout:35000},async t => {
    const proc = spawn(process.execPath,["--experimental-strip-types","scripts/director-boot.mjs"],
      {env:{PATH:process.env.PATH,ADPILOT_DIRECTOR_STAGING:"1", RAILWAY_ENVIRONMENT_NAME:"staging",
             OPENAI_API_KEY:"never-send-or-log"}, stdio:["ignore","pipe","pipe"]});
    t.after(() => { if (proc.exitCode === null) proc.kill(); });
    const exit = once(proc,"exit");
    const [line]=await once(proc.stdout,"data");
    assert.deepEqual(JSON.parse(line.toString()),{service:"director",state:"standby",
      storage:"mount-required",renderer:"ready",canSpend:false});
    proc.kill("SIGTERM");
    await exit;
  });
