import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    cpus: 1,
    // The styles are small, so they travel inside the page and save a visitor one wait.
    inlineCss: true,
  },
  // The School247 app is a single page built into public/portal. These addresses all open it.
  async rewrites() {
    return ["/portal", "/parent", "/team", "/enquiry/:slug", "/s/:token"].map((source) => ({ source, destination: "/portal/index.html" }));
  },
  async headers() {
    const app = ["/portal/:path*", "/parent", "/team", "/enquiry/:slug", "/s/:token"].map((source) => ({
      source,
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Robots-Tag", value: "noindex" },
      ],
    }));
    // The app's files have their version in their name, so a phone can keep them and open the app without asking again.
    return [...app, { source: "/portal/assets/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
};

export default nextConfig;
