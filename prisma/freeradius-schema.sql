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

CREATE INDEX IF NOT EXISTS radcheck_username_idx ON radcheck (username);
CREATE INDEX IF NOT EXISTS radreply_username_idx ON radreply (username);
CREATE INDEX IF NOT EXISTS radusergroup_username_idx ON radusergroup (username);
CREATE INDEX IF NOT EXISTS radacct_username_idx ON radacct (username);
