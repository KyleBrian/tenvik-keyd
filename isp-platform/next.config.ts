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
}

export default nextConfig
