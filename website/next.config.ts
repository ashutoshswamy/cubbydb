import type { NextConfig } from "next";

const config: NextConfig = {
  // Plain files in out/, which any host can serve.
  output: "export",
  turbopack: { root: import.meta.dirname },
};

export default config;
