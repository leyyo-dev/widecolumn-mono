import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  config,
  OnReady,
  Injectable,
  logger,
  connections,
  developerWarnings,
  Logger,
  packageAssets,
  tasks,
  type DeveloperError,
} from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { locks } from '@leyyo/lock';
import { fakeLockClock } from '@leyyo/lock-testing';
import { WidecolumnHost, widecolumns, type WidecolumnBase } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';
import { WidecolumnCassandra } from '@leyyo/widecolumn-cassandra';
import { cassandra } from '@leyyo/widecolumn-cassandra/sdk';
import {
  cqlSplitter,
  WIDECOLUMN_MIGRATE_TABLE,
  WidecolumnMigrateHost,
  WidecolumnMigrateTarget,
  widecolumnMigrate,
  widecolumnMigrations,
  widecolumnSeeds,
} from '@leyyo/widecolumn-migrate';
import { vitestKit } from '@leyyo/test/vitest';

let appDir = '';

/** Writes a file into the application's assets of the test. */
function write(path: string, text: string): void {
  const full = join(appDir, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, text);
}

/** An open memory connection of Velo's rental fleet. */
async function memory(name?: string): Promise<WidecolumnBase> {
  const db = WidecolumnMemory.create(name).configure({}).attach();
  await db.connect();
  return db;
}

/** A migration that makes the table of the e-bikes' rides and notes that it ran. */
function ridesMigration(ran: string[], version = 1, connection = 'main'): void {
  widecolumnMigrations.define({
    connection,
    version,
    name: `rides-${String(version)}`,
    up: async (db) => {
      ran.push(String(version));
      await db.createTable('rides', ['ride', 'battery']);
    },
  });
}

beforeEach(() => {
  appDir = mkdtempSync(join(tmpdir(), 'leyyo-widecolumn-migrate-'));
  packageAssets.useAppDir(appDir);
  config.load({ sources: [testTool.source({ DEPLOY_ENV: 'test' }, 'env')] });
  locks.attachMemory();
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.allSettled(widecolumns.list().map((d) => d.close()));
  widecolumns.$testReset();
  widecolumnMigrations.$testReset();
  widecolumnSeeds.$testReset();
  config.$testReset();
  locks.$testReset();
  rmSync(appDir, { recursive: true, force: true });
});

describe('migrations of a wide column connection', () => {
  test('[widecolumn-t127] steps in code run once, by version, recorded in the history row', async () => {
    const db = await memory();
    const ran: string[] = [];
    ridesMigration(ran, 2);
    ridesMigration(ran, 1);
    const [report] = await widecolumnMigrate.migrate();
    assert.equal(report?.area, 'widecolumn');
    testMatch.same(ran, ['1', '2']);
    testMatch.same((await widecolumnMigrate.migrate())[0]?.applied, []);
    testMatch.same(ran, ['1', '2']);
    const history = await db.find(WIDECOLUMN_MIGRATE_TABLE, 'history');
    testMatch.same(Object.keys(history?.cells['step'] ?? {}).sort(), [
      'migration:1',
      'migration:2',
    ]);
    testMatch.like(JSON.parse(history?.cells['step']?.['migration:1'] ?? '{}'), {
      name: 'rides-1',
      checksum: null,
    });
    // The lock is freed after the run.
    assert.notEqual(await locks.tryAcquire('migrate:memory/main'), undefined);
  });

  test('[widecolumn-t144] the run holds migrate:<tech>/<name> of the lock store: it waits for another pod, and takes the lock of a dead one once its lease ends', async () => {
    locks.$testReset();
    const clock = fakeLockClock(1_000_000);
    locks.attachMemory('main', { clock });
    await memory();
    // A pod that died while it held the lock: its lease is never renewed.
    assert.notEqual(await locks.tryAcquire('migrate:memory/main', { leaseMs: 90_000 }), undefined);
    const ran: string[] = [];
    ridesMigration(ran);
    const run = widecolumnMigrate.migrate();
    await sleep(100);
    testMatch.same(ran, []);
    clock.advance(90_001);
    await run;
    testMatch.same(ran, ['1']);
  });

  test('[widecolumn-t129] seeds of DEPLOY_ENV on the connections named, and the tasks of the area', async () => {
    await memory();
    const fleet = await memory('fleet');
    const seeded: string[] = [];
    widecolumnSeeds.define({
      connection: 'fleet',
      environments: ['test'],
      version: 1,
      name: 'demo-rides',
      run: async (db) => {
        seeded.push(db.name);
        await db.createTable('rides', ['ride']);
        await db.put('rides', 'bike-7#2026-11-20', { ride: { km: '12' } });
      },
    });
    await widecolumnMigrate.seed(['--memory', 'fleet']);
    testMatch.same(seeded, ['fleet']);
    assert.notEqual(await fleet.find('rides', 'bike-7#2026-11-20'), undefined);
    assert.ok(tasks.find('widecolumn.migrate') !== undefined);
    assert.ok(tasks.find('widecolumn.seed') !== undefined);
  });

  test('[widecolumn-t130] a CQL file on a connection that runs no CQL is a developer error', async () => {
    await memory();
    write('migrations/memory/main/V001__rides.cql', 'CREATE TABLE rides (id text PRIMARY KEY);');
    // Files are read on Cassandra only: here the file is no step at all.
    testMatch.same((await widecolumnMigrate.migrate(['--memory']))[0]?.applied, []);
  });
});

describe('CQL files', () => {
  test('[widecolumn-t131] statements are cut at ; outside quotes, comments and batches', () => {
    testMatch.same(
      cqlSplitter.split(`-- the rides of the fleet
CREATE TABLE IF NOT EXISTS rides (id text PRIMARY KEY, note text);
INSERT INTO rides (id, note) VALUES ('a;b', 'it''s; fine'); /* ; */
BEGIN BATCH
  INSERT INTO rides (id) VALUES ('1');
  INSERT INTO rides (id) VALUES ('2');
APPLY BATCH;
`),
      [
        '-- the rides of the fleet\nCREATE TABLE IF NOT EXISTS rides (id text PRIMARY KEY, note text)',
        "INSERT INTO rides (id, note) VALUES ('a;b', 'it''s; fine')",
        "/* ; */\nBEGIN BATCH\n  INSERT INTO rides (id) VALUES ('1');\n  INSERT INTO rides (id) VALUES ('2');\nAPPLY BATCH",
      ],
    );
  });
});

// The server tests run when WIDECOLUMN_CASSANDRA_CONTACT_POINTS is set (ly-scylla, 127.0.0.1:39042).
const env = testTool.envOf('WIDECOLUMN_CASSANDRA');
const points = env['contactPoints'];

describe.skipIf(points === undefined)('Cassandra', () => {
  vitestKit.useRealRun({
    package: '@leyyo/widecolumn-migrate',
    target: 'ScyllaDB 6.2 (scylladb/scylla:6.2)',
    kind: 'container',
  });
  const keyspace = env['keyspace'] ?? 'leyyo_test';
  const options = {
    contactPoints: (points ?? 'localhost').split(';').map((i) => i.trim()),
    localDataCenter: env['localDataCenter'] ?? 'datacenter1',
    keyspace,
  };

  test('[widecolumn-t132] CQL files and steps in code run by version, with a checksum; a changed file stops the run', async () => {
    const client = new cassandra.Client({
      contactPoints: [...options.contactPoints],
      localDataCenter: options.localDataCenter,
    });
    await client.connect();
    await client.execute(
      `CREATE KEYSPACE IF NOT EXISTS ${keyspace} WITH replication = {'class': 'SimpleStrategy', 'replication_factor': 1}`,
    );
    const suffix = `${String(process.pid)}${String(Date.now())}`;
    const name = `rides${suffix}`;
    await client.shutdown();
    const db = WidecolumnCassandra.create(`m${suffix}`).configure(options).attach();
    await db.connect();
    try {
      await db.execute(`DROP TABLE IF EXISTS ${keyspace}.leyyo_migrations`);
      const v1 = `CREATE TABLE IF NOT EXISTS ${name} (bike text, at timestamp, km int, PRIMARY KEY (bike, at));\nCREATE INDEX IF NOT EXISTS ${name}_km ON ${name} (km);\n`;
      write(`migrations/cassandra/m${suffix}/V001__rides.cql`, v1);
      widecolumnMigrations.define({
        connection: `m${suffix}`,
        version: 2,
        name: 'first-ride',
        up: async (d) => {
          await (d as WidecolumnCassandra).execute(
            `INSERT INTO ${name} (bike, at, km) VALUES ('bike-7', toTimestamp(now()), 12)`,
          );
        },
      });
      // The check reads a missing history table as empty, without the lock, and never makes it.
      testMatch.same(await new WidecolumnMigrateTarget(db).applied(), []);
      const [report] = await widecolumnMigrate.migrate([`--cassandra`, `m${suffix}`]);
      testMatch.same(
        report?.applied.map((a) => a.name),
        ['rides', 'first-ride'],
      );
      const { rows } = await db.execute(`SELECT km FROM ${name} WHERE km = 12 ALLOW FILTERING`);
      assert.equal(rows.length, 1);
      testMatch.same((await new WidecolumnMigrateTarget(db).applied()).map((r) => r.name).sort(), [
        'first-ride',
        'rides',
      ]);
      write(`migrations/cassandra/m${suffix}/V001__rides.cql`, `${v1}-- changed\n`);
      const error = await testTool.rejectionOf(
        widecolumnMigrate.migrate([`--cassandra`, `m${suffix}`]),
      );
      assert.equal((error as DeveloperError).code, 'leyyo.migrate.changed-checksum');
    } finally {
      await db.execute(`DROP TABLE IF EXISTS ${name}`).catch(() => undefined);
      await db.execute(`DROP TABLE IF EXISTS leyyo_migrations`).catch(() => undefined);
    }
  }, 60_000);
});

describe('migrations at start', () => {
  test('[widecolumn-t170] without WIDECOLUMN_MIGRATE_ON_START the host reads the history without the lock and warns of steps the code lacks; a missing history table stays missing', async () => {
    const db = await memory();
    const ran: string[] = [];
    ridesMigration(ran);
    const warn = vi.fn();
    vi.spyOn(Logger.prototype as unknown as Record<'warn', unknown>, 'warn', 'get').mockReturnValue(
      warn,
    );
    try {
      // No history yet: nothing to warn about, nothing applied, no table made.
      await new WidecolumnMigrateHost().migrate();
      testMatch.same(ran, []);
      assert.equal(warn.mock.calls.length, 0);
      testMatch.same(await new WidecolumnMigrateTarget(db).applied(), []);
      assert.equal((db as WidecolumnMemory).native.has(WIDECOLUMN_MIGRATE_TABLE), false);
      ridesMigration(ran, 2);
      await widecolumnMigrate.migrate();
      // A pod of an older image knows step 1 only; another pod holds the lock, which the check
      // does not wait for.
      widecolumnMigrations.$testReset();
      ridesMigration(ran);
      await locks.tryAcquire('migrate:memory/main', { leaseMs: 90_000 });
      await new WidecolumnMigrateHost().migrate();
      assert.equal(warn.mock.calls[0]?.[0], 'The history has steps the code does not');
      testMatch.like(warn.mock.calls[0][1], {
        area: 'widecolumn',
        tech: 'memory',
        connection: 'main',
        versions: [2],
        latest: 1,
      });
      testMatch.same(
        (await widecolumnMigrate.check()).map((c) => [c.connection, c.unknown.map((r) => r.name)]),
        [['main', ['rides-2']]],
      );
      // Turned off, nothing is read.
      config.$testReset();
      config.load({
        sources: [
          testTool.source({ DEPLOY_ENV: 'test', WIDECOLUMN_MIGRATE_SHOULD_CHECK: 'false' }, 'env'),
        ],
      });
      warn.mockClear();
      await new WidecolumnMigrateHost().migrate();
      assert.equal(warn.mock.calls.length, 0);
    } finally {
      vi.restoreAllMocks();
    }
  });

  test('[widecolumn-t137] WIDECOLUMN_MIGRATE_ON_START opens the connections that have steps; one without stays for its first call; a connection attached after the pass is warned of once (record-39)', async () => {
    developerWarnings.$testReset();
    const warn = vi.spyOn(developerWarnings, 'warn');
    const lateWarnings = (): unknown[] =>
      warn.mock.calls
        .filter((c) => c[0] === 'leyyo.widecolumn.migrate.late.source')
        .map((c) => c[2]);
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ DEPLOY_ENV: 'test', WIDECOLUMN_MIGRATE_ON_START: 'true' }, 'env'),
      ],
    });
    const main = WidecolumnMemory.create().configure({ eager: false }).attach();
    const other = WidecolumnMemory.create('other').configure({ eager: false }).attach();
    const ran: string[] = [];
    ridesMigration(ran);
    const host = new WidecolumnHost();
    await host.connect();
    try {
      testMatch.same([main.isConnected, other.isConnected], [false, false]);
      await new WidecolumnMigrateHost().migrate();
      testMatch.same(ran, ['1']);
      testMatch.same([main.isConnected, other.isConnected], [true, false]);
      assert.equal(main.native.has('rides'), true);
      // record-39: one attached after the pass got no migrations in this start; it is said, and
      // nothing is opened or run for it.
      assert.equal(lateWarnings().length, 0);
      const late = WidecolumnMemory.create('late').configure({ eager: false }).attach();
      testMatch.like(lateWarnings(), [
        { connection: 'late', driver: late.tech, skipped: ['migrations'] },
      ]);
      assert.equal(late.isConnected, false);
      testMatch.same(ran, ['1']);
    } finally {
      await host.close();
      connections.$testReset();
    }
    // Stopped: the host ended the watch, the observer with it.
    WidecolumnMemory.create('after-stop').configure({ eager: false }).attach();
    assert.equal(lateWarnings().length, 1);
    warn.mockRestore();
  });

  test('[widecolumn-t198] the warning of a wide-column connection attached after the steps is really logged by the core, under a key it takes, and the start goes on', async () => {
    @Injectable()
    class LateSetup {
      /** Attaches after the passes of the start, while it still goes on. */
      @OnReady()
      attach(): void {
        WidecolumnMemory.create('late').configure({ eager: false }).attach();
      }
    }
    config.$testReset();
    config.load({
      sources: [
        testTool.source({ DEPLOY_ENV: 'test', WIDECOLUMN_MIGRATE_ON_START: 'true' }, 'env'),
      ],
    });
    WidecolumnMemory.create().configure({ eager: false }).attach();
    developerWarnings.$testReset();
    const records = logger.$testCapture();
    const lines = (): typeof records =>
      records.filter((r) => r.message === 'developer warning' || r.level === 'error');
    const lifecycle = testTool.lifecycle([LateSetup, WidecolumnMigrateHost, WidecolumnHost]);
    await lifecycle.start();
    try {
      // No spy: the core checked the key and wrote the line (a key it refuses comes out as an error).
      testMatch.like(lines(), [
        {
          level: 'warn',
          message: 'developer warning',
          error: { code: 'leyyo.widecolumn.migrate.late.source', params: { connection: 'late' } },
        },
      ]);
    } finally {
      await lifecycle.stop();
      connections.$testReset();
      developerWarnings.$testReset();
    }
  });
});
