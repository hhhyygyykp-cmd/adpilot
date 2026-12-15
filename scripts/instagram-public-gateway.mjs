import http from "node:http";
import { pathToFileURL } from "node:url";

const targetHost = "127.0.0.1";
const targetPort = Number(process.env.ADPILOT_GATEWAY_TARGET_PORT ?? 3149);
const listenHost = "127.0.0.1";
const listenPort = Number(process.env.ADPILOT_GATEWAY_PORT ?? 3194);

const mediaPath = /^\/api\/instagram\/media\/[A-Za-z0-9_-]{20,200}$/;

export function publicInstagramRequestAllowed(method, pathname) {
  const verb = String(method ?? "").toUpperCase();
  if (verb !== "GET" && verb !== "HEAD") return false;
  if (mediaPath.test(pathname)) return true;
  return pathname === "/api/admin/instagram/callback";
}

function reject(response) {
  response.writeHead(404, {
    "content-type": "text/plain; charset=utf-8",
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end("Not found");
}

export function startInstagramPublicGateway() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (!publicInstagramRequestAllowed(request.method, url.pathname)) {
      reject(response);
      return;
    }
    const headers = { accept: request.headers.accept ?? "*/*" };
    const proxy = http.request(
      {
        host: targetHost,
        port: targetPort,
        method: request.method,
        path: `${url.pathname}${url.search}`,
        headers,
      },
      (upstream) => {
        const outgoing = {};
        for (const name of ["content-type", "cache-control", "location", "content-length", "x-content-type-options"]) {
          const value = upstream.headers[name];
          if (value) outgoing[name] = value;
        }
        outgoing["cache-control"] = "no-store";
        response.writeHead(upstream.statusCode ?? 502, outgoing);
        if (request.method === "HEAD") {
          response.end();
          upstream.resume();
          return;
        }
        upstream.pipe(response);
      },
    );
    proxy.on("error", () => reject(response));
    request.pipe(proxy);
  });
  server.listen(listenPort, listenHost);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const server = startInstagramPublicGateway();
  server.on("listening", () => {
    console.log(`Instagram public gateway: http://${listenHost}:${listenPort}`);
    console.log("Forwarding only the media link and the Instagram login callback.");
  });
}
