# syntax=docker/dockerfile:1
#
# The Tenvik platform image.
#
# MULTI-STAGE, AND WHY THE STAGES SPLIT WHERE THEY DO
#
# The build stage needs the full toolchain — the TypeScript compiler, the
# Prisma engines, the whole node_modules tree. The runtime stage needs
# almost none of it. A single-stage image ships 400MB of build tooling to
# a server that runs none of it, and every one of those packages is a
# package somebody has to keep patched.
#
# So the dependencies are installed ONCE, in a stage that is thrown away,
# and the runtime stage copies the result. The Prisma client is generated
# in the build stage too, because generating it needs the schema and the
# engines — neither of which belongs in a production image.
#
# THE PRISMA ENGINES ARE THE AWKWARD PART
#
# Prisma downloads query engines that match the platform's libc and
# architecture. If the engines are generated on the build platform and
# copied into a different runtime image, they do not run. So the build
# stage and the runtime stage are both `node:22-bookworm-slim`, and the
# engines generated in one are the engines the other has.
#
# The alternative — generating the client at container start — was
# rejected for a specific reason: it needs the schema at runtime, which
# means shipping the schema and the Prisma CLI in the production image,
# and it makes every cold start slower. The schema is not secret, but the
# client is better generated at build time where a failure breaks the
# build instead of the first request.
#
# RUNNING AS A NON-ROOT USER
#
# The container runs as `nextjs`, which is not root. A container that runs
# as root that gets compromised is a container that can write to the host's
# volumes and pivot. The user is created in the image rather than
# specified at run time, so it exists even when somebody forgets the
# `--user` flag.

# ---------------------------------------------------------------------------
# Stage 1 — the dependencies
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS deps

WORKDIR /app

# The manifest and Prisma schema are copied before install. Prisma's
# postinstall hook runs `prisma generate`, which requires the schema to be
# present even though the application source is not needed yet.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
COPY prisma/schema.prisma ./prisma/schema.prisma

RUN corepack enable \
    && corepack prepare pnpm@10.34.9 --activate \
    && pnpm install --frozen-lockfile

# ---------------------------------------------------------------------------
# Stage 2 — the build
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS builder

WORKDIR /app

RUN corepack enable \
    && corepack prepare pnpm@10.34.9 --activate

COPY --from=deps /app/node_modules ./node_modules
COPY . .

# The build needs a DATABASE_URL-shaped value to generate the Prisma
# client, but it never connects — `prisma generate` only reads the
# schema. The value is a placeholder precisely so that nobody mistakes
# this for a real connection, and so that no real credential has to be
# present to build the image.
#
# The environment is scoped to this one command rather than set with ENV,
# so it cannot leak into a later layer.
RUN DATABASE_URL="postgresql://build:build@localhost:5432/build" \
    pnpm prisma generate \
    && pnpm build

# ---------------------------------------------------------------------------
# Stage 3 — the runtime
# ---------------------------------------------------------------------------
FROM node:22-bookworm-slim AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV PORT=3000
ENV HOSTNAME=0.0.0.0

# `openssl` is needed by Prisma's query engine, and `curl` by the health
# check. `ca-certificates` is needed for outbound HTTPS — without it, every
# M-Pesa call fails with a certificate error that looks like a network
# problem.
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        openssl \
        ca-certificates \
        curl \
        tini \
    && rm -rf /var/lib/apt/lists/*

RUN groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs nextjs

COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/.next ./.next
COPY --from=builder --chown=nextjs:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=nextjs:nodejs /app/package.json ./package.json
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/next.config.ts ./next.config.ts

# The scripts, one by one.
#
# This used to copy the whole `scripts/` directory, and that put the
# development tooling into the production image: the console seeder
# (which creates an operator with a KNOWN PASSWORD), the end-to-end
# harnesses, the live verification scripts, the sandbox Postgres
# bootstrap, the deployment gate and the console screenshotter.
#
# None of them belong in a running product. The seeder is the one that
# matters: `scripts/seed-console.ts` creates an operator called
# "operator@riverside.co.ke" with the password "Tenvik#2026". One
# `npm run db:seed` away from being a real, signed-in administrator of a
# real tenant, in an image that ships it.
#
# So the list is an ALLOWLIST rather than a blocklist. A blocklist has to
# be updated every time a script is added, and the failure mode is
# silent: the new script ships, and nobody notices until somebody reads
# the Dockerfile. An allowlist fails closed — a new script does not ship
# until somebody has decided that it should.
#
# What is here is what the container actually runs:
#
#   entrypoint.sh        the container's own entrypoint
#   apply-migrations.mjs the schema, applied before the first request
#   load-env.mjs         its dependency
#   migrations.mjs       its dependency
#   worker.sh            the worker's own entrypoint
#   collector-agent.mjs  the agent that runs AT a site
#
# The operator tooling — backups, restore drills, the gate, the live
# verifiers, the seeder — is run from a checkout, not from the image.
COPY --from=builder --chown=nextjs:nodejs /app/scripts/entrypoint.sh ./scripts/entrypoint.sh
COPY --from=builder --chown=nextjs:nodejs /app/scripts/apply-migrations.mjs ./scripts/apply-migrations.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/load-env.mjs ./scripts/load-env.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrations.mjs ./scripts/migrations.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/worker.sh ./scripts/worker.sh
COPY --from=builder --chown=nextjs:nodejs /app/scripts/collector-agent.mjs ./scripts/collector-agent.mjs
RUN chmod +x /app/scripts/entrypoint.sh /app/scripts/worker.sh

# The backups directory. It is a volume in the deployment, so a `pg_dump`
# written here survives a container restart.
RUN mkdir -p /app/backups /app/storage && chown -R nextjs:nodejs /app/backups /app/storage

USER nextjs

EXPOSE 3000

# The health check uses the platform's own endpoint rather than a static
# file, because a static file answers even when the database is down — and
# an orchestrator that keeps a broken container in the load balancer is
# worse than one that restarts it.
#
# `start-period` is generous because the first request after a cold start
# compiles and connects, and a container that is killed during its own
# warm-up never becomes ready.
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD curl -fsS http://127.0.0.1:3000/api/health || exit 1

# `tini` reaps the zombies that a Node process leaves behind when it
# spawns `pg_dump`. Without an init, a long-running container accumulates
# them until the process table is full.
ENTRYPOINT ["/usr/bin/tini", "--"]

# The entrypoint applies the database migrations before the application
# starts, and then execs the command below.
#
# It has to be here. The image ships the schema and the migrations, and the
# deployment sets the database URL, but nothing else in the pipeline ever ran
# them — the CI job applies migrations to its own throwaway Postgres, and the
# container's command was `next start`. So the image and the database were
# allowed to drift apart, and the drift surfaced as a signup that answered
# "the service is temporarily unavailable" with no way to tell why.
#
# The migrations are recorded as they are applied, so this is a no-op on
# every start after the first, and an advisory lock inside the runner means
# three replicas starting together take turns rather than race.
CMD ["scripts/entrypoint.sh", "node_modules/.bin/next", "start"]
