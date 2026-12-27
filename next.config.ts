import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    cpus: 1,
  },
  // The School247 app is a single page built into public/portal. These addresses all open it.
  async rewrites() {
    return ["/portal", "/parent", "/team", "/enquiry/:slug", "/s/:token"].map((source) => ({ source, destination: "/portal/index.html" }));
  },
  async headers() {
    return ["/portal/:path*", "/parent", "/team", "/enquiry/:slug", "/s/:token"].map((source) => ({
      source,
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex" },
      ],
    }));
  },
};

export default nextConfig;
