import type { NextConfig } from "next";

const isDesktopBuild = process.env.TAURI_DESKTOP_BUILD === "1";

const nextConfig: NextConfig = {
  images: {
    unoptimized: true,
  },
  ...(isDesktopBuild
    ? {
        output: "export",
        trailingSlash: true,
      }
    : {}),
};

export default nextConfig;
