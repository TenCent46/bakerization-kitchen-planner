declare global {
  var kitchenDemoAssets: Readonly<Record<string, string>> | undefined;
}

export function asset(name: string) {
  const configuredPath = process.env.NEXT_PUBLIC_KITCHEN_BASE_PATH || "";
  const basePath = configuredPath === "/" ? "" : configuredPath;
  return globalThis.kitchenDemoAssets?.[name] ?? basePath + "/demo/" + name;
}
