import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { hasValidSession } from "@/lib/session-gate";
import { SESSION_COOKIE } from "@/lib/types";

const protectedPaths = ["/monthly-plan", "/create", "/ads", "/business", "/account", "/admin"];

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) {
    if (process.env.ADPILOT_OPENAI_ONLY === "1") {
      const instagram = /^\/api\/(?:admin\/|businesses\/[^/]+\/)?instagram(?:\/|$)/.test(pathname);
      const oauth = /\/(?:callback|connect|complete)\/?$/.test(pathname);
      const standalone = /^\/api\/generate-(?:image|video|logo)\/?$/.test(pathname);
      const publish = /^\/api\/campaigns\/[^/]+\/publication\/?$/.test(pathname);
      // The admin review endpoint also serves local decisions. It checks each action
      // after authentication and CSRF validation, before any publication changes.
      const review = request.method === "POST" && /^\/api\/admin\/instagram\/publications\/[^/]+\/?$/.test(pathname);
      // Only agency login and account maintenance are needed for manual publishing.
      // Customer Instagram, media intake, paid promotions and standalone providers stay off.
      const agency = process.env.ADPILOT_META_PUBLISH_APPROVAL === "1" && (
        (request.method === "POST" && /^\/api\/admin\/instagram(?:\/(?:connect|complete))?\/?$/.test(pathname)) ||
        (request.method === "GET" && /^\/api\/admin\/instagram\/callback\/?$/.test(pathname))
      );
      if ((!agency && instagram && oauth) || (!agency && !review && (instagram || standalone || publish) && !["GET", "HEAD"].includes(request.method))) {
        return NextResponse.json({ error: "This integration is disabled." }, { status: 503 });
      }
    }
    const mode = process.env.ADPILOT_LOCAL_TEST_MODE;
    const blockAdmin = Boolean(mode) && mode !== "full-live";
    if (mode && (
      /^\/api\/(?:generate-(?:image|video|logo)|instagram\/)/.test(pathname) ||
      (blockAdmin && pathname.startsWith("/api/admin/")) ||
      /^\/api\/campaigns\/[^/]+\/(?:approve|publication)(?:\/|$)/.test(pathname) ||
      /^\/api\/businesses\/[^/]+\/instagram(?:\/|$)/.test(pathname)
    )) return NextResponse.json({ error: "Publishing and standalone generation are disabled in local testing." }, { status: 403 });
    if (mode === "live" && /\/api\/campaigns\/[^/]+\/generate$/.test(pathname)) {
      return NextResponse.json({ error: "Media generation is disabled in the local live AI test." }, { status: 403 });
    }
    return NextResponse.next();
  }
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  const hasSession = await hasValidSession(token);
  const needsAuth = protectedPaths.some(
    (path) => pathname === path || pathname.startsWith(`${path}/`),
  );
  if (needsAuth && !hasSession) {
    const login = new URL("/login", request.url);
    login.searchParams.set("next", pathname);
    const response = NextResponse.redirect(login);
    if (token) clearSession(response);
    return response;
  }
  if (hasSession && (pathname === "/login" || pathname === "/register")) {
    return NextResponse.redirect(new URL("/", request.url));
  }
  const response = NextResponse.next();
  if (token && !hasSession) clearSession(response);
  return response;
}

function clearSession(response: NextResponse) {
  response.cookies.set(SESSION_COOKIE, "", { path: "/", maxAge: 0 });
}

export const config = {
  matcher: ["/monthly-plan/:path*", "/create/:path*", "/ads/:path*", "/business/:path*", "/account/:path*", "/admin/:path*", "/login", "/register",
    "/api/generate-image", "/api/generate-video", "/api/generate-logo", "/api/admin/:path*",
    "/api/instagram/:path*", "/api/campaigns/:id/generate", "/api/campaigns/:id/approve",
    "/api/campaigns/:id/publication", "/api/businesses/:id/instagram/:path*"],
};
