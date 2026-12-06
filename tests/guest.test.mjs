// Exercise the actual built guest over Tilecast's documented Wasm ABI.
// Host services are faked; the real host installation fixture runs separately.
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';

const manifest = JSON.parse(readFileSync(new URL('../tilecast.package.json', import.meta.url)));
const module = new WebAssembly.Module(readFileSync(new URL('../runtime/fleet_monitor.wasm', import.meta.url)));
const now = Date.parse('2026-12-06T05:00:00Z');
const inputAddress = 32 * 1024;
const encode = new TextEncoder();
const decode = new TextDecoder();
const activity = 'activity.read@1/screens.current';
const update = 'managed-presentations.manage@1/update-data';
const ensure = 'managed-presentations.manage@1/ensure';
const report = (id, name, health, healthReason, online) => ({
  screenId: id,
  screenName: name,
  health,
  healthReason,
  online,
  lastContactAt: '2026-12-06T04:59:00Z',
  currentPresentation: { name: 'Operations', id: 'private-presentation-id' },
  ipAddress: '192.0.2.1',
});
const ok = (data) => ({ ok: true, data });
const fail = (code) => ({ ok: false, error: { code, message: 'fixture error' } });

function host(respond) {
  const calls = [];
  const instance = new WebAssembly.Instance(module, { tilecast: {
    now_ms: () => BigInt(now),
    call_v1(opPtr, opLen, inPtr, inLen, outPtr, outCap) {
      const memory = new Uint8Array(instance.exports.memory.buffer);
      const op = decode.decode(memory.subarray(opPtr, opPtr + opLen));
      const input = JSON.parse(decode.decode(memory.subarray(inPtr, inPtr + inLen)));
      calls.push({ op, input });
      const answer = encode.encode(JSON.stringify(respond(op, input)));
      assert.ok(answer.length <= outCap);
      memory.set(answer, outPtr);
      return answer.length;
    },
  } });
  return { calls, run(job = 'refresh') {
    const input = encode.encode(job);
    new Uint8Array(instance.exports.memory.buffer).set(input, inputAddress);
    return instance.exports.run_job(inputAddress, input.length);
  } };
}

test('guest imports only read/write service bridge and host clock; grants are minimal', () => {
  assert.deepEqual(WebAssembly.Module.imports(module).map(i => i.module + '.' + i.name).sort(),
    ['tilecast.call_v1', 'tilecast.now_ms']);
  assert.deepEqual(manifest.capabilities.services.map(s => s.id).sort(),
    ['activity.read', 'managed-presentations.manage']);
});

test('pages through activity and creates native managed wallboard on first run', () => {
  const fixture = host((op, input) => {
    if (op === activity && !input.cursor) return ok({ items: [report('private-1', 'Lobby', 'healthy', 'playing', true)], nextCursor: 'opaque' });
    if (op === activity && input.cursor === 'opaque') return ok({ items: [report('private-2', 'Hall', 'offline', 'heartbeat_grace_exceeded', false)] });
    if (op === update) return fail('conflict');
    if (op === ensure) return ok({ dataSourceId: 'source', playlistId: 'playlist', widgetId: 'widget' });
    throw new Error('Unexpected operation ' + op);
  });
  assert.equal(fixture.run(), 0);
  assert.deepEqual(fixture.calls.map(c => c.op), [activity, activity, update, ensure]);
  const created = fixture.calls.at(-1).input;
  const rows = JSON.parse(created.dataSourceConfiguration).records;
  assert.equal(rows[0].screen, 'Fleet: 2 screens');
  assert.equal(rows[0].contact, 'Checked 2026-12-06T05:00:00Z');
  assert.equal(rows[1].screen, 'Hall');
  assert.equal(rows[1].presentation, '—');
  assert.equal(rows[2].presentation, 'Operations');
  assert.equal(created.dataSourceProvider, manifest.packageId + '.fleet');
  assert.equal(created.widgetProvider, 'table');
  assert.equal(created.cacheExpiresAt, '2026-12-06T05:15:00Z');
  assert.equal(created.cachedPayload, created.dataSourceConfiguration);
  assert.equal(JSON.parse(created.widgetConfiguration).maximumRows, 12);
  assert.doesNotMatch(JSON.stringify(rows), /private-|192\.0\.2\.1/);
});

test('subsequent runs update rather than create, including an empty fleet', () => {
  const fixture = host(op => op === activity ? ok({ items: [] }) : ok({ updated: true }));
  assert.equal(fixture.run(), 0);
  assert.deepEqual(fixture.calls.map(c => c.op), [activity, update]);
  const records = JSON.parse(fixture.calls[1].input.configuration).records;
  assert.equal(records.length, 1);
  assert.equal(records[0].screen, 'No eligible screens');
});

test('read failure replaces old status with unavailable and fails the job', () => {
  const fixture = host(op => op === activity ? fail('unavailable') : ok({ updated: true }));
  assert.equal(fixture.run(), -1);
  assert.deepEqual(fixture.calls.map(c => c.op), [activity, update]);
  const records = JSON.parse(fixture.calls[1].input.configuration).records;
  assert.equal(records[0].screen, 'Fleet status unavailable');
  assert.equal(records[0].reachability, 'Unknown');
});

test('unexpected job or denied managed write fails closed', () => {
  const unexpected = host(() => { throw new Error('unexpected service call'); });
  assert.equal(unexpected.run('anything-else'), -1);
  assert.equal(unexpected.calls.length, 0);
  const denied = host(op => op === activity ? ok({ items: [] }) : fail('forbidden'));
  assert.equal(denied.run(), -1);
  assert.deepEqual(denied.calls.map(c => c.op), [activity, update]);
});
