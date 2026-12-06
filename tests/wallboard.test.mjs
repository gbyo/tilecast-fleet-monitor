// The wallboard's reading of what the guest publishes.
import assert from 'node:assert/strict';
import test from 'node:test';
import { build } from 'esbuild';
import { options } from '../scripts/esbuild.mjs';

const { outputFiles } = await build({ ...options, entryPoints: ['wallboard/model.ts'], format: 'esm', write: false });
const model = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

const record = (row) => ({ id: row.screen ?? 'fleet', values: Object.fromEntries(Object.entries(row).map(([k, text]) => [k, { kind: 'text', text }])) });
const resolve = (rows) => model.resolveBoardData({ dataSourceId: 'fleet' }, {
  dataDocument: () => ({ datasets: [{ kind: 'records', records: rows.map(record) }] }),
});
const fleet = { kind: 'fleet', state: 'ok', contact: '2026-12-06T12:30:00Z', counts: '1 0 2 1 2', history: Array(24).fill('1.5').join(' ') };

test('decodes the fleet and its screens', () => {
  const { state, data } = resolve([fleet, { kind: 'screen', screen: 'Lobby', state: 'healthy', health: 'Playing', history: '9'.repeat(24) }]);
  assert.equal(state, 'ready');
  assert.equal(data.total, 4);
  assert.equal(data.playing.length, 24);
  assert.equal(data.screens[0].hours.length, 24);
  assert.deepEqual(model.headline(data), { lead: '2 of 4', rest: 'screens playing' });
});

test('only screens that are known idle make an idle fleet', () => {
  const fleetOf = (...statuses) => resolve([
    { ...fleet, counts: '0 0 0 2 0' },
    ...statuses.map((health, i) => ({ kind: 'screen', screen: `Screen ${i}`, state: 'idle', health })),
  ]).data;
  assert.deepEqual(model.headline(fleetOf('Idle', 'Idle')), { lead: 'All 2', rest: 'screens idle' });
  assert.deepEqual(model.headline(fleetOf('Idle', 'Waiting for status')), { lead: '0 of 2', rest: 'screens playing' });
});

test('an unreadable record never breaks the board', () => {
  const { data } = resolve([{ ...fleet, counts: 'x', history: '1 2' }, { kind: 'screen', state: 'new', history: 'abc', contact: '?' }]);
  assert.equal(data.total, 0);
  assert.deepEqual(data.playing, []);
  assert.deepEqual(data.screens[0], { name: 'Unnamed screen', state: 'idle', status: '', playing: '', lastContact: null, hours: [] });
  assert.equal(resolve([]).state, 'empty');
  // What 0.1.0 published, until the next refresh.
  assert.equal(resolve([{ screen: 'Fleet: 2 screens', health: '…' }]).state, 'empty');
});

test('a lane joins the hours a screen played', () => {
  const hours = (text) => model.decodeHours(text);
  // Opened during the third hour, closed during the sixth.
  const [only, ...rest] = model.runs(hours('003993' + '0'.repeat(18)), 24);
  assert.deepEqual(rest, []);
  assert.ok(Math.abs(only[0] - 2.667) < 0.01 && Math.abs(only[1] - 5.333) < 0.01);
  // A gap inside an hour.
  assert.equal(model.runs(hours('959' + '0'.repeat(21)), 24).length, 2);
  // An outage across two part hours.
  assert.equal(model.runs(hours('9549' + '0'.repeat(20)), 24).length, 2);
  // Nothing after the snapshot.
  assert.deepEqual(model.runs(hours('9'.repeat(23) + '5'), 23.5), [[0, 23.5]]);
});
