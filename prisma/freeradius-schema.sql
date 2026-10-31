-- ---------------------------------------------------------------------------
-- The stock FreeRADIUS schema, as it ships.
--
-- This is what the platform writes into when it provisions a subscriber.
-- It is here so that the provisioner can be tested against the real tables
-- rather than against a description of them: a writer that gets the table
-- wrong — the reply attributes in radcheck instead of radreply, say —
-- passes against a fake and fails against FreeRADIUS.
--
-- The three tables the platform touches:
--
--   radcheck        CHECK attributes. The password is here.
--   radreply        REPLY attributes. The plan's rate limit is here.
--   radusergroup    Which group a user belongs to.
--
-- radacct is here too because the accounting reader reads it, and because
-- a subscriber who cannot be accounted for is a subscriber nobody is
-- billing.
--
-- This is the unmodified FreeRADIUS schema. The platform adds rows to it;
-- it does not redefine it.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS radcheck (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(64) NOT NULL DEFAULT '',
    attribute       VARCHAR(64) NOT NULL DEFAULT '',
    op              VARCHAR(2) NOT NULL DEFAULT '=',
    value           VARCHAR(253) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS radgroupcheck (
    id              BIGSERIAL PRIMARY KEY,
    groupname       VARCHAR(64) NOT NULL DEFAULT '',
    attribute       VARCHAR(64) NOT NULL DEFAULT '',
    op              VARCHAR(2) NOT NULL DEFAULT '=',
    value           VARCHAR(253) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS radreply (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(64) NOT NULL DEFAULT '',
    attribute       VARCHAR(64) NOT NULL DEFAULT '',
    op              VARCHAR(2) NOT NULL DEFAULT '=',
    value           VARCHAR(253) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS radgroupreply (
    id              BIGSERIAL PRIMARY KEY,
    groupname       VARCHAR(64) NOT NULL DEFAULT '',
    attribute       VARCHAR(64) NOT NULL DEFAULT '',
    op              VARCHAR(2) NOT NULL DEFAULT '=',
    value           VARCHAR(253) NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS radusergroup (
    id              BIGSERIAL PRIMARY KEY,
    username        VARCHAR(64) NOT NULL DEFAULT '',
    groupname       VARCHAR(64) NOT NULL DEFAULT '',
    priority        INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS radacct (
    radacctid       BIGSERIAL PRIMARY KEY,
    username        VARCHAR(64) NOT NULL DEFAULT '',
    acctsessionid   VARCHAR(128) NOT NULL DEFAULT '',
    acctstarttime   TIMESTAMP WITH TIME ZONE,
    acctstoptime    TIMESTAMP WITH TIME ZONE,
    acctinterval    INTEGER,
    acctsessiontime INTEGER,
    nasipaddress    VARCHAR(15) NOT NULL DEFAULT '',
    nasport         INTEGER,
    acctinputoctets BIGINT,
    acctoutputoctets BIGINT,
    calledstationid VARCHAR(250) NOT NULL DEFAULT '',
    callingstationid VARCHAR(250) NOT NULL DEFAULT ''
);

-- ---------------------------------------------------------------------------
-- The NAS table
--
-- FreeRADIUS has to know which routers are allowed to talk to it, and
-- under which shared secret, before it will answer a single Access-Request.
--
-- Without this table, the operator has to generate a secret in the
-- platform, copy it into the router by hand, and copy it into FreeRADIUS
-- by hand. Two copies of the same secret, one of which nothing in the
-- product manages — so the copy in FreeRADIUS drifts from the copy in the
-- router, and every login fails with a message that says nothing useful.
--
-- The platform owns this table now. The secret is generated once, stored
-- encrypted in the platform's database, and written to BOTH the router and
-- here. The operator never copies it.
--
-- `secret` is plaintext here, and it has to be: FreeRADIUS reads it in
-- the clear to authenticate the NAS. The protection that matters is that
-- the platform's own copy is encrypted at rest and bound to its tenant.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS nas (
    id              BIGSERIAL PRIMARY KEY,
    nasname         VARCHAR(32) NOT NULL DEFAULT '',
    shortname       VARCHAR(32),
    type            VARCHAR(30) NOT NULL DEFAULT 'other',
    secret          VARCHAR(60) NOT NULL DEFAULT '',
    server          VARCHAR(64),
    community       VARCHAR(50),
    ports           INTEGER,
    reply_window    INTEGER
);

CREATE UNIQUE INDEX IF NOT EXISTS nas_nasname_idx ON nas (nasname);
CREATE INDEX IF NOT EXISTS nas_shortname_idx ON nas (shortname);

-- ---------------------------------------------------------------------------
-- RADIUS groups
--
-- A group carries the reply attributes shared by its members, so an
-- operator can set a plan's speed in ONE place and every subscriber on
-- that plan inherits it.
--
-- The platform referenced these groups for a long time without ever
-- creating them. `Plan.radiusGroup` said "plan-5m", the platform wrote
-- subscribers into `radusergroup` with that name, and no `radgroup` row
-- existed — so the group was a name in a table and nothing more. It
-- worked only because the platform ALSO wrote per-user `radreply` rows
-- carrying the same attributes.
--
-- Now the group is real. The per-user rows are still written, because a
-- deployment that upgrades must not break the subscribers who are online
-- right now.
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS radgroup (
    id              BIGSERIAL PRIMARY KEY,
    groupname       VARCHAR(64) NOT NULL DEFAULT '',
    priority        INTEGER NOT NULL DEFAULT 0,
    default_flag    BOOLEAN NOT NULL DEFAULT false
);

CREATE INDEX IF NOT EXISTS radgroup_groupname_idx ON radgroup (groupname);

CREATE TABLE IF NOT EXISTS radgroupreply (
    id              BIGSERIAL PRIMARY KEY,
    groupname       VARCHAR(64) NOT NULL DEFAULT '',
    attribute       VARCHAR(64) NOT NULL DEFAULT '',
    op              VARCHAR(2) NOT NULL DEFAULT '=',
    value           VARCHAR(253) NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS radgroupreply_groupname_idx ON radgroupreply (groupname);

CREATE INDEX IF NOT EXISTS radcheck_username_idx ON radcheck (username);
CREATE INDEX IF NOT EXISTS radreply_username_idx ON radreply (username);
CREATE INDEX IF NOT EXISTS radusergroup_username_idx ON radusergroup (username);
CREATE INDEX IF NOT EXISTS radacct_username_idx ON radacct (username);
