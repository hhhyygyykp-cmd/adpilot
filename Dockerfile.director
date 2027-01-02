# Private director staging branch only. Keep the default build and the explicit override identical.
FROM node:24-trixie-slim AS build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends gcc libc6-dev linux-libc-dev \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
# Ajv is in the application's devDependencies and Sharp uses optional platform
# packages. Skip install scripts. FFmpeg comes from the runtime distribution.
RUN npm ci --include=dev --include=optional --ignore-scripts --no-audit --no-fund \
    && ln -sf /usr/bin/ffmpeg node_modules/ffmpeg-static/ffmpeg
COPY scripts/director-prepare.mjs scripts/director-isolate.c ./scripts/
RUN node scripts/director-prepare.mjs

FROM node:24-trixie-slim
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates ffmpeg fontconfig \
    && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production VIPS_CONCURRENCY=2
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY assets/fonts/ ./assets/fonts/
COPY benchmarks/creative/operator/second-product.png benchmarks/creative/operator/perfume-bottle.png ./benchmarks/creative/operator/
COPY src/lib/ ./src/lib/
COPY scripts/director-boot.mjs scripts/director-engine.mjs scripts/director-framing.mjs scripts/director-grant.mjs scripts/director-model.mjs \
    scripts/director-preflight.mjs scripts/director-prepare.mjs scripts/director-production.mjs \
    scripts/director-quote.mjs scripts/director-render.mjs scripts/director-smoke.mjs scripts/director-staging.mjs \
    scripts/director-tools.mjs scripts/film-loader.mjs scripts/film-offline.mjs ./scripts/
RUN ln -s /app/assets/fonts /usr/local/share/fonts/adpilot && fc-cache -f \
    && install -d -m 700 -o node -g node /data/director
USER node
RUN node --check scripts/director-boot.mjs \
    && node_modules/ffmpeg-static/ffmpeg -version \
    && test -x node_modules/.cache/director/isolate \
    && node --experimental-strip-types scripts/director-staging.mjs \
    && node --experimental-strip-types --input-type=module -e 'import "./scripts/film-loader.mjs"; await import("./scripts/director-engine.mjs"); await import("./src/lib/creative/reference-image.ts"); await import("./src/lib/media/studio-render.ts");'
# First verify the packaged codecs independently from the sandbox.
RUN trial="$(mktemp -d)" \
    && env -i PATH="$PATH" ffmpeg -nostdin -v error -f lavfi -i color=s=36x64:r=25 \
       -f lavfi -i anullsrc=r=48000:cl=stereo -t 0.08 -c:v libx264 -threads 1 \
       -pix_fmt yuv420p -c:a aac "$trial/check.mp4" \
    && test "$(ffprobe -v error -select_streams v:0 -show_entries stream=codec_name -of csv=p=0 "$trial/check.mp4")" = h264 \
    && test "$(ffprobe -v error -select_streams a:0 -show_entries stream=codec_name -of csv=p=0 "$trial/check.mp4")" = aac \
    && rm -rf -- "$trial"
# Then verify the packaged entry point under isolation. The actual runtime
# repeats this at startup and before any authorized request.
RUN env -i PATH="$PATH" node --experimental-strip-types scripts/director-smoke.mjs
# Smoke-test the real input path without any credentials or provider fetches.
RUN trial="$(mktemp -d)" \
    && env -i PATH="$PATH" NODE_ENV=production DIRECTOR_STAGE_ROOT="$trial" \
       node --experimental-strip-types --input-type=module -e 'globalThis.fetch = () => { throw Error("Offline test"); }; const { runStage } = await import("./scripts/director-staging.mjs"); const q = await runStage(["--draft","smoke","VELORA","بدي إعلان لشركتي","second-product.png"]); if (q.state !== "estimate" || q.canSpend !== false) throw Error("Unexpected trial status");' \
    && test -s "$trial/inbox/smoke/product.png" && test ! -e "$trial/results" \
    && rm -rf -- "$trial"
# One-time preparation of the new staging mount. No app process runs as root.
COPY scripts/director-volume.sh ./scripts/
USER 0
RUN /bin/sh -n scripts/director-volume.sh && test -x /usr/bin/mountpoint \
    && /usr/bin/setpriv --reuid=node --regid=node --clear-groups --no-new-privs /usr/bin/test -w /data/director
ENTRYPOINT ["/bin/sh", "/app/scripts/director-volume.sh"]
