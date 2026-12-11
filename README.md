# Fleet Monitor for Tilecast

A wallboard that shows how every screen in your Tilecast installation is doing.

![9 of 12 screens are playing. One is offline and one has a playback error. A timeline shows each screen's last 24 hours.](store/01-wallboard.webp)

It shows:

- how many screens are playing
- the screens that need attention, and what is wrong
- how many screens played during the last 24 hours
- when each screen played, and what it plays now

Fleet Monitor 0.3 needs Tilecast 1.7 or later. Versions 0.1 and 0.2 need Tilecast 1.6.

## Install

1. In Tilecast Studio, open **Plugins** and find **Fleet Monitor** under **Explore**.
2. Review what it can read and install it. Installing it creates the **Fleet status** Data Source, which fills on the first update, about five minutes later.
3. On the Fleet Monitor page, under **Widgets**, select **Create Widget**. The editor connects **Fleet status**. Name the Widget and save it.
4. Use the Widget like any other: **Show now**, **Assign to screen**, or add it to a Playlist or a Layout zone. If Content Review is on, a reviewer must approve it first.

The board shows screen and playlist names from the whole installation, whatever screens the person who installed it can see. Use it on screens for staff.

### Update from 0.1 or 0.2

Versions 0.1 and 0.2 created a **Fleet Monitor** Playlist and Widget that Tilecast manages. Version 0.1 created a table, and version 0.2 a wallboard. The update review names them and asks you to move their data to the **Fleet status** feed. After the update:

- The managed Playlist and Widget keep playing on the same screens, with the same schedules and approvals. A table stays a table.
- You cannot edit them. To change the Widget, or to get the wallboard in place of a 0.1 table, select **Create editable copy** on the Playlist in Studio, or create a new Widget, and use it in place of the managed Playlist.
- You cannot go back to 0.1 or 0.2.

Every Player that shows Fleet Monitor must be able to remove data when it expires. The update review names any screen whose Player must update first.

## How it works

The board updates every five minutes. If an update is more than 15 minutes old, the board says so. A Player stops showing data that is more than an hour old, also when it is offline.

A screen counts as playing, offline, or in need of attention by the same rules as **Activity** in Studio. Screens that are disabled, archived, or not paired are left out. A screen that has nothing to play is idle, which is not a problem.

The timeline comes from proof of play. A red bar starts when Tilecast last heard from a screen that is offline.

Up to 20 screens fit on one page of a landscape screen, and 26 on a portrait screen. A larger fleet changes pages every 12 seconds, with the screens that need attention first. The board lists up to 99 screens. Its totals and graph count up to 2,000.

Fleet Monitor reads Activity and publishes its own feed. It creates no content and has no access to the network, package storage, or secrets. It never publishes screen IDs, IP addresses, or diagnostics.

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
scripts/update-test.sh
```

- `guest/` is the background job. It reads Activity and publishes one record for the fleet and one for each screen to the `fleet` feed.
- `scripts/update-test.sh` updates the 0.1.0 and 0.2.0 releases to the current build through Tilecast's real host.
- `wallboard/` is the widget that draws those records. `npm run preview` opens it in a browser with example fleets.
- `widgets/board/runtime/index.js` and `runtime/fleet_monitor.wasm` are generated locally and in CI, not committed. The build packages them into the OCI artifact.
- `store/` is the artwork for the Tilecast Marketplace.

To publish a version, change `packageVersion` in `tilecast.package.json`, commit the source and lockfiles, and push the tag `v<packageVersion>`. CI builds, tests, packs, and publishes the OCI artifact with build provenance. Then update the listing in Tilecast's `marketplace/catalog.json`.

## License

Apache-2.0. [Third-party notices](THIRD_PARTY_NOTICES.md).
