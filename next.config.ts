import fs from "node:fs"
import path from "node:path"
import type { NextConfig } from "next"

function findProjectRoot(startDir: string): string {
  let dir = path.resolve(startDir)

  for (;;) {
    if (fs.existsSync(path.join(dir, "node_modules", "next", "package.json"))) {
      return dir
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  dir = path.resolve(startDir)
  for (;;) {
    const manifest = path.join(dir, "package.json")
    if (fs.existsSync(manifest)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(manifest, "utf8")) as {
          dependencies?: Record<string, string>
          devDependencies?: Record<string, string>
        }
        if (pkg.dependencies?.next || pkg.devDependencies?.next) return dir
      } catch {
        // Continue searching parent directories.
      }
    }
    const parent = path.dirname(dir)
    if (parent === dir) break
    dir = parent
  }

  return path.resolve(startDir)
}

const projectRoot = findProjectRoot(process.cwd())

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  turbopack: { root: projectRoot },
  outputFileTracingRoot: projectRoot,

  /**
   * THE MERGED PAGES.
   *
   * The marketing site used to have nine pages and now has five. Three of
   * them were folded into the pages they belonged to:
   *
   *   /about        → /platform      the story and the principles are the
   *                                  platform's context
   *   /security     → /platform      the controls and the gaps are part of
   *                                  what the platform is
   *   /integrations → /docs         the MikroTik procedure is the thing an
   *                                  operator actually has to do
   *
   * The URLs are kept alive with permanent redirects, because a link that
   * somebody printed on a flyer or put in a message should still arrive
   * somewhere useful, and because the pages had already been indexed.
   */
  async redirects() {
    return [
      { source: "/about", destination: "/platform", permanent: true },
      { source: "/security", destination: "/platform#security", permanent: true },
      { source: "/integrations", destination: "/docs#mikrotik", permanent: true },
    ];
  },
}

export default nextConfig
