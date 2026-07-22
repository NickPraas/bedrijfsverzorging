import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));

export const PROJECT_ROOT = join(__dirname, "..", "..");

export function resolveProjectPath(targetPath, fallbackPath = "") {
  const candidate = String(targetPath || fallbackPath || "").trim();
  if (!candidate) return candidate;
  return isAbsolute(candidate) ? candidate : join(PROJECT_ROOT, candidate);
}
