import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // A second build can live beside the running one.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  serverExternalPackages: ["mammoth", "unpdf", "@mcp-skeleton/rag", "@qdrant/js-client-rest"],
  experimental: {
    // Bodies passing through proxy.ts are buffered and silently truncated beyond this; uploads allow 25 MB.
    proxyClientMaxBodySize: "26mb",
  },
  async headers() {
    return [
      {
        // Everything except the PDF viewer route, which may be framed by this site only (it sets its own headers).
        source: "/((?!api/docs/[^/]+/view$).*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "same-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        ],
      },
    ];
  },
};

export default nextConfig;
