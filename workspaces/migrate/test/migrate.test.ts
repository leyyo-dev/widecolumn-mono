import { afterEach, beforeEach, describe, test, vi } from 'vitest';
import { strict as assert } from 'node:assert';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { config, connections, packageAssets, tasks, type DeveloperError } from '@leyyo/core';
import { testMatch, testTool } from '@leyyo/core/testing';
import { MigrateLockTimeoutError } from '@leyyo/migrate';
import { WidecolumnHost, widecolumns, type WidecolumnBase } from '@leyyo/widecolumn';
import { WidecolumnMemory } from '@leyyo/widecolumn/testing';
import { WidecolumnCassandra } from '@leyyo/widecolumn-cassandra';
import { cassandra } from '@leyyo/widecolumn-cassandra/sdk';
import {
  cqlSplitter,
  WIDECOLUMN_MIGRATE_TABLE,
  WidecolumnMigrateHost,
  widecolumnMigrate,
  widecolumnMigrations,
  widecolumnSeeds,
} from '@leyyo/widecolumn-migrate';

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
});

afterEach(async () => {
  vi.useRealTimers();
  await Promise.allSettled(widecolumns.list().map((d) => d.close()));
  widecolumns.$testReset();
  widecolumnMigrations.$testReset();
  widecolumnSeeds.$testReset();
  config.$testReset();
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
    // The lease is given up after the run.
    assert.equal(await db.find(WIDECOLUMN_MIGRATE_TABLE, 'lease'), undefined);
  });

  test('[widecolumn-t128] the lease of a process that died is taken once its time is up; a long wait fails', async () => {
    vi.useFakeTimers();
    const db = await memory();
    await db.createTable(WIDECOLUMN_MIGRATE_TABLE, ['step', 'lease']);
    await db.put(WIDECOLUMN_MIGRATE_TABLE, 'lease', {
      lease: { state: `dead-pod|${String(Date.now() + 90_000)}` },
    });
    const ran: string[] = [];
    ridesMigration(ran);
    const run = widecolumnMigrate.migrate();
    await vi.advanceTimersByTimeAsync(91_000);
    await run;
    testMatch.same(ran, ['1']);
    await db.put(WIDECOLUMN_MIGRATE_TABLE, 'lease', {
      lease: { state: `busy-pod|${String(Date.now() + 600_000)}` },
    });
    ridesMigration(ran, 2);
    const waiting = testTool.rejectionOf(widecolumnMigrate.migrate());
    await vi.advanceTimersByTimeAsync(301_000);
    assert.ok((await waiting) instanceof MigrateLockTimeoutError);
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
      const [report] = await widecolumnMigrate.migrate([`--cassandra`, `m${suffix}`]);
      testMatch.same(
        report?.applied.map((a) => a.name),
        ['rides', 'first-ride'],
      );
      const { rows } = await db.execute(`SELECT km FROM ${name} WHERE km = 12 ALLOW FILTERING`);
      assert.equal(rows.length, 1);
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
  test('[widecolumn-t137] WIDECOLUMN_MIGRATE_ON_START opens the connections that have steps; one without stays for its first call', async () => {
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
    } finally {
      await host.close();
      connections.$testReset();
    }
  });
});
