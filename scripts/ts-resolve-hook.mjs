/**
 * A resolver hook that lets Node's built-in type stripping load the repo's
 * extensionless relative imports ("../lib/network/routeros") as .ts files.
 *
 * The repo is normally run through tsx, which does this already. This exists
 * so the live verification script can be run with plain `node` in an
 * environment where the dependency tree has not been installed.
 */
import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

export async function resolve(specifier, context, nextResolve) {
  try {
    return await nextResolve(specifier, context);
  } catch (err) {
    const looksRelative = specifier.startsWith("./") || specifier.startsWith("../");
    const hasExtension = /\.[cm]?[jt]sx?$|\.json$/i.test(specifier);
    if (!looksRelative || hasExtension) throw err;

    const parentPath = context.parentURL
      ? fileURLToPath(new URL(".", context.parentURL))
      : process.cwd();
    const candidate = new URL(specifier + ".ts", pathToFileURL(parentPath + "/"));
    if (existsSync(fileURLToPath(candidate))) {
      return nextResolve(specifier + ".ts", context);
    }
    throw err;
  }
}
