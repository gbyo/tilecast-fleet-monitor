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
const summary = 'activity.read@1/proof.summary';
const hours = Array(24).fill(summary);
const revision = 'feeds.publish@1/revision';
const publish = 'feeds.publish@1/publish';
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
    ['activity.read', 'feeds.publish']);
  assert.deepEqual(manifest.feeds.map(f => f.id), ['fleet']);
  assert.deepEqual(manifest.migrations.managedPresentation,
    { dataSource: manifest.packageId + '.fleet', feed: 'fleet', fromVersions: '<0.3.0' });
});

// The feed record values, in board order.
const published = (call) => call.input.records.map(record => record.values);


test('pages through activity and publishes the fleet over the revision it read first', () => {
  const fixture = host((op, input) => {
    if (op === revision) return ok({ revision: 4 });
    if (op === activity && !input.cursor) return ok({ items: [report('private-1', 'Lobby', 'healthy', 'playing', true)], nextCursor: 'opaque' });
    if (op === activity && input.cursor === 'opaque') return ok({ items: [report('private-2', 'Hall', 'offline', 'heartbeat_grace_exceeded', false)] });
    if (op === summary) return ok({ items: [{ key: 'private-1', label: 'Lobby', confirmedScreenPlaybackMs: 3_600_000 }] });
    if (op === publish) return ok({ revision: 5, records: input.records.length });
    throw new Error('Unexpected operation ' + op);
  });
  assert.equal(fixture.run(), 0);
  assert.deepEqual(fixture.calls.map(c => c.op), [revision, activity, activity, ...hours, publish]);
  const call = fixture.calls.at(-1);
  assert.equal(call.input.feed, 'fleet');
  assert.equal(call.input.replaces, 4);
  assert.equal(call.input.validUntil, '2026-12-06T06:00:00Z');
  assert.deepEqual(call.input.records.map(record => record.id), ['fleet', 'screen-01', 'screen-02']);
  const rows = published(call);
  assert.deepEqual(rows[0], {
    kind: 'fleet', screen: 'All screens', state: 'ok', reachability: '', health: '1 of 2 playing', presentation: '',
    contact: '2026-12-06T05:00:00Z', history: Array(24).fill('1').join(' ').replace(/1$/, '2'), counts: '1 0 1 0 1',
  });
  assert.deepEqual(rows[1], {
    kind: 'screen', screen: 'Hall', state: 'offline', reachability: 'Not reachable', health: 'Offline', presentation: '',
    contact: '2026-12-06T04:59:00Z', history: '0'.repeat(24), counts: '',
  });
  assert.equal(rows[2].presentation, 'Operations');
  assert.equal(rows[2].history, '9'.repeat(24));
  // Every field the feed declares, and no other.
  assert.deepEqual(Object.keys(rows[0]).sort(), manifest.feeds[0].fields.map(f => f.key).sort());
  assert.doesNotMatch(JSON.stringify(call.input), /private-|192\.0\.2\.1/);
});

test('an empty fleet publishes the fleet record, and a newer publication wins', () => {
  const fixture = host(op => op === revision ? ok({ revision: 0 })
    : op === publish ? fail('revision_conflict') : ok({ items: [] }));
  assert.equal(fixture.run(), 0);
  assert.deepEqual(fixture.calls.map(c => c.op), [revision, activity, ...hours, publish]);
  const records = published(fixture.calls.at(-1));
  assert.equal(records.length, 1);
  assert.equal(records[0].counts, '0 0 0 0 0');
});

test('a fleet larger than the board still fits one publication', () => {
  const screens = Array.from({ length: 100 }, (_, i) => report(String(i), `North Hall display ${i}`, 'healthy', 'playing', true));
  const fixture = host((op, input) => {
    if (op === revision) return ok({ revision: 1 });
    if (op === publish) return ok({ revision: 2, records: input.records.length });
    if (op === summary) return ok({ items: screens.map(s => ({ key: s.screenId, confirmedScreenPlaybackMs: 3_600_000 })) });
    const page = Number(input.cursor ?? 0);
    return ok({ items: screens.map(s => ({ ...s, screenId: `${page}-${s.screenId}` })), ...(page < 3 ? { nextCursor: String(page + 1) } : {}) });
  });
  assert.equal(fixture.run(), 0);
  const { input } = fixture.calls.at(-1);
  assert.ok(JSON.stringify(input).length <= 640 * 1024);
  const records = published(fixture.calls.at(-1));
  assert.equal(records.length, 100);
  assert.equal(records[0].counts, '0 0 400 0 400');
});

test('without history the board still says what plays now', () => {
  const fixture = host(op => op === summary ? fail('unavailable')
    : op === revision ? ok({ revision: 1 })
      : op === publish ? ok({ revision: 2, records: 2 })
        : ok({ items: [report('1', 'Lobby', 'healthy', 'playing', true)] }));
  assert.equal(fixture.run(), 0);
  const records = published(fixture.calls.at(-1));
  assert.equal(records.length, 2);
  assert.ok(records.every(record => record.history === ''));
});

test('read failure replaces old status with unavailable and fails the job', () => {
  const fixture = host(op => op === activity ? fail('unavailable')
    : op === revision ? ok({ revision: 1 }) : ok({ revision: 2, records: 1 }));
  assert.equal(fixture.run(), -1);
  assert.deepEqual(fixture.calls.map(c => c.op), [revision, activity, publish]);
  const records = published(fixture.calls[2]);
  assert.equal(records.length, 1);
  assert.equal(records[0].state, 'unavailable');
});

test('unexpected job or denied publication fails closed', () => {
  const unexpected = host(() => { throw new Error('unexpected service call'); });
  assert.equal(unexpected.run('anything-else'), -1);
  assert.equal(unexpected.calls.length, 0);
  const denied = host(op => op === revision ? ok({ revision: 1 })
    : op === publish ? fail('forbidden') : ok({ items: [] }));
  assert.equal(denied.run(), -1);
  assert.equal(denied.calls.at(-1).op, publish);
});
