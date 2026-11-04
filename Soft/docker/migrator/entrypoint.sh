#!/bin/bash
set -e

# Program.cs resolves CONNECTION_SLAG/CONNECTION_AUTH/CONNECTION_AGLO or shared DB_*.
# Do not put secrets in CLI arguments (process lists) or shell trace output.
echo "Applying migrations for SlagModeContext..."
dotnet ef database update \
    --context SlagModeContext \
    --project DBStructure \
    --startup-project AglomSlagServer

echo "Applying migrations for AuthContext..."
dotnet ef database update \
    --context AuthContext \
    --project DBStructure \
    --startup-project AglomSlagServer

# Npgsql creates the target database if missing, including on an existing volume
# where PostgreSQL no longer runs docker-entrypoint-initdb.d scripts.
echo "Applying migrations for AgloContext..."
dotnet ef database update \
    --context AgloContext \
    --project DBStructure \
    --startup-project AglomSlagServer

echo "All migrations applied."
