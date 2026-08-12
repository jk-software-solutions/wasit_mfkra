import type { NextConfig } from "next";

const appRoutes = ["/offers", "/requests", "/map", "/contacts", "/account", "/admin", "/listing/:path*"];

const nextConfig: NextConfig = {
  async rewrites() {
    return appRoutes.map((source) => ({ source, destination: "/" }));
  },
};

export default nextConfig;
