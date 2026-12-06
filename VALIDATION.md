# Validation of 0.2.0

Target: Tilecast 1.6.0, SDK revision 9b4d72986844f4e918ceacabd9619ad29f95a4c3.

Passed on macOS (Apple silicon):

- Rust formatting, Clippy for the Wasm target, and 9 unit tests.
- TypeScript type check, and 10 tests of the built guest and the wallboard's data.
- Tilecast's package validator and packer, and its public install test against PostgreSQL.
- Installation, the first refresh, the Store page, and playlist preview on a local Tilecast Server with sample screens and playback. The release source and provenance were local stand-ins.
- The wallboard in Chrome at landscape, portrait, and small sizes, with 1 to 244 screens.

Not run: a Linux build, playback on a Player, Android WebView or WebView2, and the signed release.
