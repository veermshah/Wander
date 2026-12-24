import type { NextConfig } from "next";

const forever = [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }];

const config: NextConfig = {
  poweredByHeader: false,
  turbopack: { root: __dirname },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // Lets the on-device model use several CPU threads where there is no WebGPU.
          { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
          { key: "Cross-Origin-Embedder-Policy", value: "require-corp" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(self), microphone=(self), accelerometer=(self), gyroscope=(self), magnetometer=(self)" },
        ],
      },
      { source: "/models/:path*", headers: forever },
      { source: "/figure/:path*", headers: forever },
    ];
  },
};

export default config;
