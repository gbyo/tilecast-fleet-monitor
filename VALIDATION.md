# Validation of 0.3.0

Target: Tilecast 1.7.0, SDK revision a02e994ecb399d32ac9c8b35ccbdb24dfc2e084e
(Tilecast `main` on 2026-12-23, before the 1.7.0 release).

Passed on macOS (Apple silicon):

- Rust formatting, Clippy for the Wasm target, and 10 unit tests.
- TypeScript type check, and 11 tests of the built guest and the wallboard's data.
- Tilecast's package validator and packer, and its public install test against PostgreSQL, which also checks that installation creates the Fleet status feed.
- `scripts/update-test.sh`: the 0.1.0 table and the 0.2.0 wallboard each update to this build through Tilecast's real verifier, installer, and host. The feed takes over the legacy records, the legacy Widget keeps its renderer, the new job publishes, and a rollback is refused.

The **Check package** workflow runs the same checks on Linux for every change.

Not run: playback on a Player, Android WebView or WebView2, Studio's Create Widget flow with this package, and the signed release. 0.3.0 is published before Tilecast 1.7.0. Tilecast 1.6 cannot read a version 6 manifest, so installs and update checks that use the repository URL fail on 1.6 while 0.3.0 is the latest release. Marketplace installs use the version pinned in the listing. Run these checks again on the 1.7.0 release.
