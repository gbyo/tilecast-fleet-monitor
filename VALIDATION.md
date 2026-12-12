# Validation of 0.3.0

Target: Tilecast 1.7.0, SDK revision 5ed56b775f8e94186b9b995fea4430ad0f2d7d37
(gbyo/tilecast#2330, not yet merged).

Passed on macOS (Apple silicon):

- Rust formatting, Clippy for the Wasm target, and 10 unit tests.
- TypeScript type check, and 11 tests of the built guest and the wallboard's data.
- Tilecast's package validator and packer, and its public install test against PostgreSQL, which also checks that installation creates the Fleet status feed.
- `scripts/update-test.sh`: the 0.1.0 table and the 0.2.0 wallboard each update to this build through Tilecast's real verifier, installer, and host. The feed takes over the legacy records, the legacy Widget keeps its renderer, the new job publishes, and a rollback is refused.

Not run: a Linux build, playback on a Player, Android WebView or WebView2, Studio's Create Widget flow with this package, and the signed release. Do not publish 0.3.0 before a Tilecast release includes gbyo/tilecast#2324, #2325, and #2330 and the package passes on that release.
