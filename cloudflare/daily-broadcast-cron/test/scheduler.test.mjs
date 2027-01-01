import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { test } from 'node:test';
import scheduler from '../src/index.js';

const schedule = [
  ['0 0,12,19 * * *', 0, [0, 12, 19]],
  ['15 0 * * *', 15, [0]],
  ['30 1,23 * * *', 30, [1, 23]],
  ['30 5,12,13 * * *', 30, [5, 12, 13]],
  ['0 6,7,8,10 * * *', 0, [6, 7, 8, 10]],
];
const config = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
const configuredCrons = JSON.parse(config.match(/^crons\s*=\s*(\[.*\])$/m)[1]);
const env = { GITHUB_REPO: 'ramustha/storybook-video-generator', GITHUB_TOKEN: 'fake-test-token-never-network' };
const stamp = (day, hour, minute) => Date.UTC(2027, 0, day, hour, minute);
const workflow = (name, inputs) => ({ name, body: { ref: 'main', ...(inputs && { inputs }) } });
const broadcast = (action, slot, lang) => workflow('daily-broadcast.yml', {action, slot, book:'auto', lang, dry_run:false});
const readiness = slot => workflow('readiness-check.yml', {slot, dry_run:false});

async function dispatches(worker, cron, scheduledTime, {delay=0, omitTimestamp=false}={}) {
  const oldFetch = globalThis.fetch;
  const oldNow = Date.now;
  const oldLog = console.log;
  const calls = [], tasks = [];
  Date.now = () => scheduledTime + delay;
  console.log = () => {};
  globalThis.fetch = async (url, options) => {
    assert.match(url, /^https:\/\/api\.github\.com\/repos\/ramustha\/storybook-video-generator\/actions\/workflows\/[^/]+\/dispatches$/);
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, `Bearer ${env.GITHUB_TOKEN}`);
    calls.push({name: url.split('/').at(-2), body: JSON.parse(options.body)});
    return {status: 204}; // Stub: no real network requests or secrets.
  };
  try {
    await worker.scheduled({cron, ...(omitTimestamp ? {} : {scheduledTime})}, env, {waitUntil(promise) { tasks.push(promise); }});
    await Promise.all(tasks);
    return calls;
  } finally {
    globalThis.fetch = oldFetch;
    Date.now = oldNow;
    console.log = oldLog;
  }
}

function expected(cron, day, hour) {
  const motion = day === 0 || day === 3;
  const motionLang = day === 0 ? 'en' : 'id';
  if (cron === schedule[0][0]) {
    if (hour === 0) return [workflow('daily-story-ingest.yml', {book:'auto', batch_size:'1', force:false, dry_run:false, skip_qc:false}), ...(day === 1 ? [workflow('weekly-analytics.yml'), workflow('storage-cleanup.yml', {dry_run:false, keep_latest:'1', min_age_hours:'48'})] : [])];
    if (hour === 12) return [broadcast('broadcast', 'evening', 'id')];
    return [workflow('buffer-prerender.yml', {days:'3', force:false, dry_run:false})];
  }
  if (cron === schedule[1][0]) return [broadcast('announcement', 'daily', 'auto')];
  if (cron === schedule[2][0]) return hour === 1 ? [broadcast('broadcast', 'morning', 'en')] : [readiness('morning')];
  if (cron === schedule[3][0]) {
    if (hour === 5) return [broadcast('wave2', 'morning', 'en')];
    if (hour === 13) return [broadcast('wave3', 'evening', 'id')];
    return day === 5 ? [broadcast('broadcast', 'compilation', 'id')] : day === 0 ? [broadcast('broadcast', 'compilation', 'en')] : [];
  }
  if (hour === 10) return [readiness('evening'), ...(motion ? [broadcast('motion-after', 'motion', motionLang)] : [])];
  if (!motion) return [];
  if (hour === 6) return [readiness('motion')];
  return [broadcast(hour === 7 ? 'motion-before' : 'broadcast', 'motion', motionLang)];
}

test('exact five production cron expressions; future alternatives dormant', () => {
  assert.deepEqual(configuredCrons, schedule.map(([cron]) => cron));
});

for (let day = 1; day <= 7; day++) {
  for (const [cron, minute, hours] of schedule) {
    for (const hour of hours) {
      const when = stamp(day, hour, minute);
      test(`production dispatch parity ${new Date(when).toISOString()} ${cron}`, async () => {
        assert.deepEqual(await dispatches(scheduler, cron, when), expected(cron, new Date(when).getUTCDay(), hour));
      });
    }
  }
}

for (const cron of [schedule[3][0], '30 12 * * 5,0']) {
  for (const [label, when, options] of [
    ['wrong minute', stamp(1,12,29), {}],
    ['missing scheduled timestamp', stamp(1,12,30), {omitTimestamp:true}],
    ['late', stamp(1,12,30), {delay:30*60*1000+1}],
    ['early', stamp(1,12,30), {delay:-1}],
    ['weekday no-op', stamp(2,12,30), {}],
  ]) {
    test(`compilation rejects ${label} (${cron})`, async () => {
      assert.deepEqual(await dispatches(scheduler, cron, when, options), []);
    });
  }
  test(`Friday ID boundary delay accepted (${cron})`, async () => {
    assert.deepEqual(await dispatches(scheduler, cron, stamp(1,12,30), {delay:30*60*1000}), [broadcast('broadcast','compilation','id')]);
  });
  test(`Sunday EN boundary delay accepted (${cron})`, async () => {
    assert.deepEqual(await dispatches(scheduler, cron, stamp(3,12,30), {delay:30*60*1000}), [broadcast('broadcast','compilation','en')]);
  });
}

test('future EN prime-time and social handlers remain available but are not scheduled', async () => {
  assert.deepEqual(await dispatches(scheduler, '0 0,12,15,19 * * *', stamp(1,15,0)), [broadcast('broadcast','morning','en')]);
  assert.deepEqual(await dispatches(scheduler, '30 13,16 * * *', stamp(1,16,30)), [broadcast('wave2','morning','en')]);
  assert.deepEqual(await dispatches(scheduler, '30 13,16 * * *', stamp(1,13,30)), [broadcast('wave3','evening','id')]);
  assert.deepEqual(await dispatches(scheduler, '30 12 * * 5,0', stamp(1,11,30)), []);
});

// Optional local-only parity against an authorized exact live bundle backup.
// Never supply credentials, a URL, or downloaded unreviewed code here.
if (process.env.LIVE_SCHEDULER_BUNDLE) {
  const { default: live } = await import(pathToFileURL(resolve(process.env.LIVE_SCHEDULER_BUNDLE)));
  for (let day = 1; day <= 7; day++) {
    for (const [cron, minute, hours] of schedule) for (const hour of hours) {
      const when = stamp(day, hour, minute);
      test(`exact live bundle comparison ${new Date(when).toISOString()} ${cron}`, async () => {
        assert.deepEqual(await dispatches(scheduler, cron, when), await dispatches(live, cron, when));
      });
    }
  }
}
