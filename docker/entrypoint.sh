#!/bin/sh
# Container start: migrations -> seed -> server (any failure stops the container).
set -e
node dist/db/migrate.js
node dist/seed/seed.js
exec node dist/server.js
