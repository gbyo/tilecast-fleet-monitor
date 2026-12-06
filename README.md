# Fleet Monitor for Tilecast

A first-party-style, independent Tilecast 1.6+ package for a trusted operations display. It shows fleet-wide screen reachability, playback health, the last reported presentation and contact time, using Tilecast's built-in Table widget.

## What it does

- Refreshes automatically every five minutes, the minimum regular background job interval in Tilecast 1.6.
- Summarizes the entire scanned **measured fleet** (enabled, non-archived, enrolled screens with a live device credential). Unpaired, disabled and archived screens are not in this population.
- Shows up to eleven screen rows, with offline, impaired and unmeasured screens ahead of healthy ones. The first row shows fleet totals, coverage and a UTC snapshot time.
- Uses the host's actual Activity classification. Online is reachability, not proof of healthy playback. An unreachable screen never claims to have a currently playing presentation.
- Clearly identifies partial scans (at most 20 cursor pages of up to 100 records, with a 15-second scan budget), and publishes an unavailable state when a read fails but the writer is still available.

The snapshot's requested cache expiration is 15 minutes. Tilecast 1.6 manual-record managed presentations do **not** enforce this expiration when building Player manifests; an offline Player or unavailable Server can continue to show the last snapshot. Always check the visible UTC snapshot time. This is an informational operations display, not a safety-critical alerting system.

## Install after the first verified release

1. In Tilecast Studio's Extensions area, choose custom package installation.
2. Enter `https://github.com/gbyo/tilecast-fleet-monitor` and review the two service grants.
3. Install and wait for the first background refresh.
4. In a screen's default content picker or a Display Group's Presentation field, select **Fleet Monitor** under **From extension packages**.
5. If Content Review is enabled, have a reviewer approve the managed playlist before assignment.

The package needs no settings or external account. It uses a managed data source, native Table widget, and managed playlist; it does not inject custom HTML into Players. Native table playback on specific devices must still be qualified.

### Privacy

The background Activity read covers the installation, not the installing operator's screen scope. The wallboard exposes screen names, health and presentation names. Assign it only to trusted staff displays, not public signage. The guest never publishes screen IDs, IP addresses, device credentials, diagnostic payloads, or the raw service response. It has no outbound HTTP, storage, secrets, device command, or custom Player runtime grants.

The package cannot change any screen, schedule or authored presentation. Removal uses Tilecast's normal managed playlist protections; unassign the wallboard before removing the package.

## Development

Tilecast 1.6.0 SDK revision: `9b4d72986844f4e918ceacabd9619ad29f95a4c3`.

Requires Git, Go (matching the pinned SDK's Server go.mod), Rust via rustup, and Node.js 22+ for the Wasm ABI smoke tests. PostgreSQL 17 (Docker Compose or an existing test database) is needed for the real install path test.

```sh
scripts/sdk.sh
cargo fmt --manifest-path guest/Cargo.toml --check
cargo test --manifest-path guest/Cargo.toml --locked
cargo clippy --manifest-path guest/Cargo.toml --locked --target wasm32-unknown-unknown -- -D warnings
scripts/build.sh
node --test tests/guest.test.mjs
docker compose up -d
scripts/host-test.sh
```

The build compiles the guest, validates the package with Tilecast's packing tool, and writes an OCI layout and digest under `build/`. The checked-in WASM is included for inspection; builds replace it from locked sources. The host test uses the SDK's real public-package install pipeline with test doubles for upstream GitHub, OCI and provenance endpoints. The separate Wasm test invokes the actual guest with fake service responses to verify first publication, refresh, cursor use and errors.

### Release qualification

Require green CI before pushing a release tag. After the signed release is published, qualify the package on a 1.6 Server before announcing it or adding it to Marketplace:

- Install with the final signed release artifact, first job creates the playlist, and assign it to a screen and a Display Group.
- Confirm healthy, offline, impaired, not-yet-reporting and playback-not-expected states agree with Studio Activity; confirm a presentation name is not shown for an unreachable device.
- Confirm refresh preserves the managed playlist ID, updating content without editing assignment; verify visible snapshot time on a disconnected Player.
- Verify table readability on at least one actual Player. Verify removal is blocked while assigned, succeeds after unassignment, and removes managed content.

The `release.yml` workflow follows Tilecast's package starter: tag version must match the manifest, locked build and Wasm tests run, OCI artifact is pushed to GHCR, provenance is attested, and the GitHub release is published last. Ensure the GHCR package is publicly readable for custom installation. Never replace an existing version digest. Marketplace listing is a separate step after verified installation.

## License

Apache-2.0.
