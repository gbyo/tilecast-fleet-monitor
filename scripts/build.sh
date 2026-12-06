#!/bin/sh
# Builds the guest and the wallboard, validates the package, and packs its
# OCI image layout into build/oci. For a reproducible artifact digest, use the same host
# triple as the release workflow (Linux x86-64), sources, pinned toolchain
# (rust-toolchain.toml), and Cargo.lock.
# Run scripts/sdk.sh and npm ci first.
set -eu
cd "$(dirname "$0")/.."
root="$(pwd)"
sdk="$(cd ".tilecast-sdk" && pwd)"
cargo_home="${CARGO_HOME:-$HOME/.cargo}"

# A guest embeds source paths in panic locations. Map them to fixed
# prefixes so the module does not depend on the machine or the user.
export CARGO_TARGET_DIR="$root/target"
export RUSTFLAGS="--remap-path-prefix=$root=/package --remap-path-prefix=$cargo_home=/cargo"
cargo build --locked --quiet --manifest-path guest/Cargo.toml --target wasm32-unknown-unknown --release
mkdir -p runtime build
cp "$CARGO_TARGET_DIR/wasm32-unknown-unknown/release/fleet_monitor.wasm" runtime/
npm run --silent build

package() {
	(cd "$sdk/packages/package-sdk/go" && GOWORK=off go run ./cmd/tilecast-package "$@")
}
package validate "$root"
package pack -o "$root/build/oci" -digest-file "$root/build/artifact-digest.txt" "$root"
