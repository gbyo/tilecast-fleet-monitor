# Validation of the initial 0.1.0 build

Target: Tilecast v1.6.0, SDK revision 9b4d72986844f4e918ceacabd9619ad29f95a4c3.

Passed locally on Linux x86_64:

- Rust formatting and five Rust unit tests.
- Wasm-target Clippy, warnings treated as errors.
- Locked release build for wasm32-unknown-unknown.
- Tilecast's actual Go package validator and OCI packer.
- Five tests executing the compiled guest's Wasm ABI against mocked host services.
- Two separate checkout builds produced byte-identical Wasm and OCI digest after stripping compiler-generated symbols.

OCI artifact digest:
`sha256:86525cb924d7fcf1d8c237649adcb94003e2c4b83d73d2eddbd9abea713699b2`

Not run: PostgreSQL-backed public package installation fixture, CI on GitHub, installation on a running Tilecast Server, actual Player playback or signed GHCR publication. The repository check workflow includes the public installation fixture. This is an initial build, not a published or qualified release.

Known 1.6 limit: managed manual-record snapshots have no enforced Player cache expiration. The display visibly timestamps each snapshot; an unavailable read writes an unavailable status when the host permits the managed write.
