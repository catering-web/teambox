import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The whole app runs in the browser and talks to Supabase directly, so it is
  // exported as plain files (the "out" folder) and hosted free on Cloudflare Pages.
  output: "export",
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
