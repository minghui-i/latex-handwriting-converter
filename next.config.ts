import type { NextConfig } from "next";

// Next.js blocks dev assets for non-localhost hosts, which breaks hydration
// when the app is opened via 127.0.0.1 or from an iPad on the LAN.
// Add LAN IPs/hostnames via DEV_ORIGINS=192.168.1.20,my-mac.local
const extraOrigins = (process.env.DEV_ORIGINS ?? "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const nextConfig: NextConfig = {
  // Self-contained server bundle for the Docker image (see Dockerfile).
  output: "standalone",
  allowedDevOrigins: ["127.0.0.1", "*.local", ...extraOrigins],
};

export default nextConfig;
