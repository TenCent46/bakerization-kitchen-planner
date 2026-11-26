const configuredPath = process.env.NEXT_PUBLIC_KITCHEN_BASE_PATH || "";
const basePath = configuredPath === "/" ? "" : configuredPath;

if (basePath && !/^\/(?:[A-Za-z0-9_.~-]+\/)*[A-Za-z0-9_.~-]+$/.test(basePath)) {
  throw new Error("NEXT_PUBLIC_KITCHEN_BASE_PATH must be an absolute path without a trailing slash");
}

const config = {
  output: "export",
  basePath,
  trailingSlash: Boolean(basePath),
  env: { NEXT_PUBLIC_KITCHEN_REVISION: process.env.GITHUB_SHA || "local" },
  poweredByHeader: false,
  reactStrictMode: true,
};

export default config;
