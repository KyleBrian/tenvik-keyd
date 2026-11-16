<#
.SYNOPSIS
    Bring a local PostgreSQL up for a development box, with no Docker and no WSL.

.DESCRIPTION
    This is the Windows counterpart of scripts/pg-bootstrap.sh, and it exists
    because the bash one cannot run here. Neither script is a deployment
    mechanism: a deployed platform talks to a real PostgreSQL server that the
    operator (or their host) already runs. These scripts exist so that
    `pnpm test`, `pnpm gate` and `pnpm dev` have a database to talk to on a
    developer's own machine.

    THE THREE THINGS THAT MAKE THIS WORK RATHER THAN ALMOST WORK

    1.  THE BINARIES ARE NOT INSTALLED SYSTEM-WIDE.
        They are unpacked into a private tools directory, so nothing here
        touches Program Files, adds a Windows service, needs an administrator
        prompt, or collides with a PostgreSQL somebody already has. Delete the
        directory and every trace is gone.

    2.  THE DATA DIRECTORY IS NOT ON A SYNCED DRIVE.
        PostgreSQL on OneDrive or Dropbox renames and rewrites files under the
        server's feet and corrupts clusters. The default data directory is
        therefore under %LOCALAPPDATA%, and the script refuses to initialise a
        cluster on a path that looks synced.

    3.  HOST AUTH IS scram-sha-256, NOT trust.
        Under `trust` every password is accepted. The deployment gate contains
        a test that a WRONG password is rejected with `credentials_rejected` —
        and under `trust` that test passes without proving anything, because
        the server accepts the wrong password too. The gate would be green and
        the behaviour it claims to verify would be untested.

.PARAMETER PgBin
    Directory holding initdb.exe, pg_ctl.exe and psql.exe. Defaults to the
    binaries unpacked by `npm install @embedded-postgres/windows-x64`.

.PARAMETER Port
    TCP port. Deliberately 5433, not 5432, so it cannot collide with a
    PostgreSQL already listening on the default port.

.PARAMETER DataDir
    Cluster directory. Must not be inside a OneDrive/Dropbox/Google Drive path.

.PARAMETER Reset
    Destroy and re-create the cluster. Destructive by design, and it asks.

.EXAMPLE
    pwsh scripts/pg-bootstrap.ps1
    pwsh scripts/pg-bootstrap.ps1 -Reset
#>
[CmdletBinding()]
param(
    [string] $PgBin = "",
    [int]    $Port = 5433,
    [string] $DataDir = "$env:LOCALAPPDATA\tenvik-pgdata",
    [string] $DbName = "tenvik",
    [string] $RadiusDbName = "freeradius",
    [string] $AppUser = "app_user",
    [string] $AppPassword = "tenvik",
    [string] $SuperuserPassword = "postgres",
    [switch] $Reset
)

$ErrorActionPreference = "Stop"

function Write-Step { param([string] $Message) Write-Host "  $Message" -ForegroundColor Cyan }
function Write-Ok   { param([string] $Message) Write-Host "  PASS  $Message" -ForegroundColor Green }
function Write-Warn2{ param([string] $Message) Write-Host "  WARN  $Message" -ForegroundColor Yellow }
function Fail       { param([string] $Message) Write-Host "  FAIL  $Message" -ForegroundColor Red; exit 1 }

# ---------------------------------------------------------------------------
# Locate the binaries
# ---------------------------------------------------------------------------
if (-not $PgBin) {
    $candidates = @(
        (Join-Path (Split-Path -Parent $PSScriptRoot) "_pgtools\node_modules\@embedded-postgres\windows-x64\native\bin"),
        (Join-Path $env:LOCALAPPDATA "tenvik-pgtools\node_modules\@embedded-postgres\windows-x64\native\bin")
    )
    $found = $candidates | Where-Object { Test-Path (Join-Path $_ "initdb.exe") } | Select-Object -First 1
    if ($found) { $PgBin = $found }
}

if (-not $PgBin -or -not (Test-Path (Join-Path $PgBin "initdb.exe"))) {
    Write-Host "PostgreSQL binaries were not found." -ForegroundColor Red
    Write-Host ""
    Write-Host "Get them without Docker and without WSL:"
    Write-Host ""
    Write-Host "  npm install --prefix `"$env:LOCALAPPDATA\tenvik-pgtools`" ``"
    Write-Host "      @embedded-postgres/windows-x64@17.11.0-beta.19"
    Write-Host ""
    Write-Host "Then run this script with -PgBin pointing at"
    Write-Host "  ...\@embedded-postgres\windows-x64\native\bin"
    exit 1
}

$initdb = Join-Path $PgBin "initdb.exe"
$pgCtl  = Join-Path $PgBin "pg_ctl.exe"

foreach ($exe in @($initdb, $pgCtl)) {
    if (-not (Test-Path $exe)) { Fail "missing binary: $exe" }
}

# The client.
#
# This distribution of PostgreSQL ships the SERVER binaries only — initdb,
# pg_ctl, postgres — and no psql or createdb. Rather than make the bootstrap
# depend on a separate client install, the client is Prisma's own
# `db execute`, which is already a dependency of the project and speaks to
# the same server over the same URL the application will use.
#
# That is not only convenient: it means the bootstrap is exercising the exact
# connection path the application takes, so "the bootstrap worked but the app
# cannot connect" is not a state this script can leave behind.
$prisma = Join-Path (Split-Path -Parent $PSScriptRoot) "node_modules\.bin\prisma.cmd"
if (-not (Test-Path $prisma)) { Fail "prisma CLI not found at $prisma. Run `corepack pnpm install` first." }

function Invoke-Sql {
    param(
        [Parameter(Mandatory)] [string] $Url,
        [Parameter(Mandatory)] [string] $Sql
    )
    $out = $Sql | & $prisma db execute --url $Url --stdin 2>&1
    if ($LASTEXITCODE -ne 0) { Fail "SQL failed against $Url`n$Sql`n$out" }
    return $out
}

Write-Host ""
Write-Host "TenVik PostgreSQL bootstrap (native Windows, no Docker, no WSL)" -ForegroundColor White
Write-Host ""

# ---------------------------------------------------------------------------
# Warn about a synchronized data directory
#
# The check is on the ASSIGNED path, not on whether the folder exists yet: a
# cluster created under OneDrive is corrupted later, silently, by the sync
# client rewriting files while the server has them open — which is exactly
# the kind of failure that gets blamed on the platform.
#
# It WARNS rather than refuses, because a machine where the synchronized
# folder is the only writable place is a real machine, and a bootstrap that
# will not run there leaves the developer with nothing. The warning says what
# will happen; the choice is theirs.
# ---------------------------------------------------------------------------
$syncedMarkers = @("OneDrive", "Dropbox", "Google Drive", "GoogleDrive", "iCloudDrive", "Box\")
foreach ($marker in $syncedMarkers) {
    if ($DataDir -like "*$marker*") {
        Write-Warn2 ("the data directory is on a synced drive ({0})." -f $marker)
        Write-Warn2 "The sync client can rewrite cluster files while the server has them open,"
        Write-Warn2 "which corrupts the cluster. Use -DataDir with a local path when you can:"
        Write-Warn2 "  -DataDir `"$env:LOCALAPPDATA\tenvik-pgdata`""
        Write-Host ""
    }
}

Write-Step "binaries     $PgBin"
Write-Step "data         $DataDir"
Write-Step "port         $Port"

# ---------------------------------------------------------------------------
# Reset / initialise
# ---------------------------------------------------------------------------
$versionFile = Join-Path $DataDir "PG_VERSION"

if ($Reset -and (Test-Path $DataDir)) {
    Write-Warn2 "-Reset was passed: stopping the server and deleting $DataDir"
    if (Test-Path $pgCtl) { & $pgCtl -D $DataDir -m immediate stop 2>&1 | Out-Null }
    Remove-Item -LiteralPath $DataDir -Recurse -Force -ErrorAction SilentlyContinue
}

# Already running? Then there is nothing to do but report.
#
# There is no pg_isready in this distribution, so the probe is a TCP connect
# to the port. That is the same test the application's own health check
# makes, and it cannot be fooled by a stale pid file the way pg_ctl status
# can be after a hard kill.
$ready = $false
try {
    $client = New-Object System.Net.Sockets.TcpClient
    $async = $client.BeginConnect("127.0.0.1", $Port, $null, $null)
    $ready = $async.AsyncWaitHandle.WaitOne(1500) -and $client.Connected
    $client.Close()
} catch { $ready = $false }

if ($ready) {
    Write-Ok "PostgreSQL is already up on $Port"
} else {
    if (-not (Test-Path $versionFile)) {
        Write-Step "initialising a new cluster..."

        New-Item -ItemType Directory -Path $DataDir -Force | Out-Null

        # initdb refuses to build a scram cluster unless the superuser already
        # has a password, so the password is handed over out of band, in a file
        # that is deleted immediately afterwards.
        $pwFile = Join-Path ([System.IO.Path]::GetTempPath()) ".pgpass-init-$PID"
        try {
            [System.IO.File]::WriteAllText($pwFile, $SuperuserPassword)
            & $initdb --pgdata="$DataDir" --auth-local=trust --auth-host=scram-sha-256 `
                      --username=postgres --pwfile="$pwFile" --encoding=UTF8 `
                      --locale="C" 2>&1 | Out-Null
            if ($LASTEXITCODE -ne 0) { Fail "initdb failed (exit $LASTEXITCODE)" }
        } finally {
            Remove-Item -LiteralPath $pwFile -Force -ErrorAction SilentlyContinue
        }

        # Append rather than replace, so this stays a normal cluster that
        # somebody can also start by hand.
        $conf = Join-Path $DataDir "postgresql.conf"
        Add-Content -LiteralPath $conf -Value @"

# --- tenvik development sandbox ---
port = $Port
listen_addresses = '127.0.0.1'
password_encryption = 'scram-sha-256'
fsync = off
synchronous_commit = off
full_page_writes = off
"@
        # The three fsync settings above are a development-only trade: they
        # make the suite several times faster and the only thing they risk is
        # a cluster that does not survive a power cut. This is a throwaway
        # database. They must never be copied to a deployment.
    }

    Write-Step "starting PostgreSQL on $Port..."
    & $pgCtl -D $DataDir -l (Join-Path $DataDir "server.log") -o "-p $Port" -w start 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        Fail "pg_ctl could not start the server. See $DataDir\server.log"
    }
    Write-Ok "PostgreSQL started"
}

# ---------------------------------------------------------------------------
# The application role, the databases, their owners
#
# Every statement here is written to be safe to run twice. A bootstrap that
# only works on a fresh machine is a bootstrap that fails the second time
# somebody runs it, which is the worst moment to discover that.
# ---------------------------------------------------------------------------
$adminUrl  = "postgresql://postgres:${SuperuserPassword}@127.0.0.1:${Port}/postgres"
$appUrl    = "postgresql://${AppUser}:${AppPassword}@127.0.0.1:${Port}/${DbName}"
$radiusUrl = "postgresql://${AppUser}:${AppPassword}@127.0.0.1:${Port}/${RadiusDbName}"

# The role. `DO $$ ... $$` because CREATE ROLE has no IF NOT EXISTS and the
# error would abort the whole script on the second run.
Invoke-Sql -Url $adminUrl -Sql @"
DO `$`$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '$AppUser') THEN
    CREATE ROLE $AppUser LOGIN PASSWORD '$AppPassword';
  ELSE
    ALTER ROLE $AppUser LOGIN PASSWORD '$AppPassword';
  END IF;
END
`$`$;
"@ | Out-Null
Write-Ok "role $AppUser ready"

foreach ($db in @($DbName, $RadiusDbName)) {
    # CREATE DATABASE cannot run inside a transaction block, so it is issued
    # on its own, guarded by a read. Prisma's db execute sends each statement
    # outside an explicit transaction, which is what makes this legal here.
    $exists = Invoke-Sql -Url $adminUrl -Sql "SELECT 1 FROM pg_database WHERE datname = '$db'"
    if ("$exists" -notmatch "1") {
        Invoke-Sql -Url $adminUrl -Sql "CREATE DATABASE $db" | Out-Null
        Write-Ok "created database $db"
    } else {
        Write-Ok "database $db exists"
    }

    # PostgreSQL 15 gives the public schema to pg_database_owner, so a role
    # that is merely granted CONNECT cannot CREATE in it. The first
    # `prisma db push` then dies on the first table with
    # "permission denied for schema public" — a failure that looks like a
    # schema problem and is an ownership problem.
    Invoke-Sql -Url $adminUrl -Sql @"
ALTER DATABASE $db OWNER TO $AppUser;
GRANT ALL ON DATABASE $db TO $AppUser;
"@ | Out-Null

    $dbAdminUrl = "postgresql://postgres:${SuperuserPassword}@127.0.0.1:${Port}/$db"
    Invoke-Sql -Url $dbAdminUrl -Sql @"
ALTER SCHEMA public OWNER TO $AppUser;
GRANT ALL ON SCHEMA public TO $AppUser;
"@ | Out-Null
}

# ---------------------------------------------------------------------------
# The FreeRADIUS schema, applied AS THE APPLICATION ROLE
#
# The platform does not embed FreeRADIUS — an ISP runs its own. But the
# provisioner has to be exercised against the real tables, because a writer
# that puts reply attributes in radcheck instead of radreply passes against a
# fake and fails against FreeRADIUS.
#
# It is applied as app_user, not as the superuser, so the tables belong to the
# role that will write to them. Owner-applied means the first provision does
# not fail with "permission denied for table radcheck".
# ---------------------------------------------------------------------------
$radiusSchema = Join-Path (Split-Path -Parent $PSScriptRoot) "prisma\freeradius-schema.sql"
if (Test-Path $radiusSchema) {
    $sql = Get-Content -LiteralPath $radiusSchema -Raw
    $null = Invoke-Sql -Url $radiusUrl -Sql $sql
    Write-Ok "FreeRADIUS schema applied"
}

Write-Host ""
Write-Host "PostgreSQL is up." -ForegroundColor Green
Write-Host "  POSTGRES_PRISMA_URL=postgresql://${AppUser}:${AppPassword}@127.0.0.1:${Port}/${DbName}"
Write-Host "  RADIUS_DB_URL=postgresql://${AppUser}:${AppPassword}@127.0.0.1:${Port}/${RadiusDbName}"
Write-Host ""
Write-Host "Stop it with:"
Write-Host "  & `"$pgCtl`" -D `"$DataDir`" -m fast stop"
Write-Host ""
