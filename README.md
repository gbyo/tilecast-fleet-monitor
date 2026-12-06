# Fleet Monitor for Tilecast

A wallboard that shows how every screen in your Tilecast installation is doing.

![9 of 12 screens are playing. One is offline and one has a playback error. A timeline shows each screen's last 24 hours.](store/01-wallboard.webp)

It shows:

- how many screens are playing
- the screens that need attention, and what is wrong
- how many screens played during the last 24 hours
- when each screen played, and what it plays now

Fleet Monitor needs Tilecast 1.6 or later.

## Install

1. In Tilecast Studio, open **Plugins** and find **Fleet Monitor** under **Explore**.
2. Review what it can read and install it.
3. Wait about five minutes for the first update.
4. Assign **Fleet Monitor** to a screen or Display Group. It is under **From extension packages**. If Content Review is on, a reviewer must approve it first.

The board shows screen and playlist names from the whole installation, whatever screens the person who installed it can see. Use it on screens for staff.

### Update from 0.1

Version 0.1 showed a table, and an update keeps the table. To get the new board, take Fleet Monitor off your screens, remove it, and install it again.

## How it works

The board updates every five minutes. If an update is more than 15 minutes old, the board says so.

A screen counts as playing, offline, or in need of attention by the same rules as **Activity** in Studio. Screens that are disabled, archived, or not paired are left out. A screen that has nothing to play is idle, which is not a problem.

The timeline comes from proof of play. A red bar starts when Tilecast last heard from a screen that is offline.

Up to 20 screens fit on one page of a landscape screen, and 26 on a portrait screen. A larger fleet changes pages every 12 seconds, with the screens that need attention first. The board lists up to 99 screens. Its totals and graph count up to 2,000.

Fleet Monitor reads Activity and updates its own data source, widget, and playlist. It has no access to the network, package storage, or secrets. It never publishes screen IDs, IP addresses, or diagnostics.

## Development

You need Git, Go, Rust through rustup, and Node.js 22 or later. The install test also needs PostgreSQL 17.

```sh
scripts/sdk.sh
npm ci
scripts/build.sh
cargo test --manifest-path guest/Cargo.toml --locked
npm run typecheck
npm test
docker compose up -d
scripts/host-test.sh
```

- `guest/` is the background job. It reads Activity and publishes one record for the fleet and one for each screen.
- `wallboard/` is the widget that draws those records. `npm run preview` opens it in a browser with example fleets.
- `widgets/board/runtime/index.js` and `runtime/fleet_monitor.wasm` are generated locally and in CI, not committed. The build packages them into the OCI artifact.
- `store/` is the artwork for the Tilecast Marketplace.

To publish a version, change `packageVersion` in `tilecast.package.json`, commit the source and lockfiles, and push the tag `v<packageVersion>`. CI builds, tests, packs, and publishes the OCI artifact with build provenance. Then update the listing in Tilecast's `marketplace/catalog.json`.

## License

Apache-2.0. [Third-party notices](THIRD_PARTY_NOTICES.md).
