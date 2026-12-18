import path from "node:path";
import type { NextConfig } from "next";

const config: NextConfig = {
  poweredByHeader: false,
  // Keeps the development badge away from the account menu in the sidebar.
  devIndicators: { position: "bottom-right" },
  transpilePackages: ["@social/content", "@social/platforms", "@social/providers", "@social/sources"],
  turbopack: { root: path.join(import.meta.dirname, "../..") },
  // The browser only talks to this site. Login cookies stay on one address.
  async rewrites() {
    const api = process.env.API_URL ?? "http://127.0.0.1:4000";
    return [{ source: "/api/:path*", destination: `${api}/api/:path*` }];
  },
  // Old addresses still work: emails, Telegram messages and saved notices link to them.
  // The query string carries over, so "?result=" from a platform's sign-in page survives.
  async redirects() {
    return [
      { source: "/review", destination: "/posts", permanent: false },
      { source: "/drafts", destination: "/posts", permanent: false },
      { source: "/schedule", destination: "/posts?tab=scheduled", permanent: false },
      { source: "/plan", destination: "/calendar", permanent: false },
      { source: "/style", destination: "/settings/style", permanent: false },
      { source: "/connections", destination: "/settings/accounts", permanent: false },
    ];
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          // Reset links carry a token in the address, so never pass it to other sites.
          { key: "Referrer-Policy", value: "same-origin" },
        ],
      },
    ];
  },
};

export default config;
