#!/bin/sh
# Updates each earlier release that wrote a managed presentation to the
# current build, through Tilecast's real verifier, installer, and host. Every
# release must hand its table or wallboard to the feed, keep the legacy
# Widget's renderer, and refuse a rollback. Run scripts/build.sh first, and
# start PostgreSQL with `docker compose up -d`.
set -eu
cd "$(dirname "$0")/.."
root="$(pwd)"
sdk="$(cd ".tilecast-sdk" && pwd)"
export TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgres://postgres:postgres@localhost:5432/postgres?sslmode=disable}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT INT TERM
# 0.1.0 published a table and 0.2.0 a wallboard. Both releases commit
# their built runtime, so the tag is the package directory.
for release in v0.1.0 v0.2.0; do
	git fetch --quiet --depth 1 origin "refs/tags/$release:refs/tags/$release" 2>/dev/null || true
	mkdir "$work/$release"
	git archive "$release" | tar -x -C "$work/$release"
	echo "update-test: $release to the current build"
	(cd "$sdk/apps/server" &&
		TILECAST_LEGACY_PACKAGE_FIXTURE="$work/$release" TILECAST_FEED_PACKAGE_FIXTURE="$root" \
			go test ./internal/extensions/wasm -run '^TestExternalPackageUpdateAdoptsLegacyFixture$' -count=1 -v)
done
