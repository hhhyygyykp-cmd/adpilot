import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: false,
  serverExternalPackages: ["@electric-sql/pglite", "ffmpeg-static", "pg"],
  // The media renderer loads these by path at runtime.
  outputFileTracingIncludes: {
    "/*": ["./assets/fonts/**/*"],
    "/api/video-studio": ["./node_modules/ffmpeg-static/ffmpeg"],
    "/api/campaigns/**/*": ["./node_modules/ffmpeg-static/ffmpeg"],
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
