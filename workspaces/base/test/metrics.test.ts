import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config, testResets } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { widecolumnMetrics, widecolumns } from '@leyyo/widecolumn';
import { FakeDatabase, fakeLibraryError } from './fake.ts';
import { recordedCount, recordedLabelValues, recordedTotal } from './recorded.ts';

afterEach(async () => {
  widecolumnMetrics.$testReset();
  widecolumns.$testReset();
  config.$testReset();
  await testResets.$testRun();
});

const bytes = new TextEncoder();

describe('metrics', () => {
  test('[widecolumn-t94] operations are counted by result and timed, labelled by connection and op', async () => {
    config.load({ sources: [testTool.source()] });
    const infra = testTool.infra();
    const db = FakeDatabase.create('main').configure({}).attach();
    await db.connect();
    await db.createTable('people', ['profile']);
    await db.put('people', 'user-42', { profile: { name: 'Ada' } });
    db.native.next = { key: 'user-42', cells: { profile: { name: bytes.encode('Ada') } } };
    await db.find('people', 'user-42');
    await db.find('people', 'user-43');
    db.native.next = fakeLibraryError('query', 'no such table');
    await assert.rejects(db.find('missing', 'user-44'));
    await db.scan('people', { prefix: 'user-' });
    await db.delete('people', 'user-42');
    await db.dropTable('people');
    await db.ping();
    const total = (op: string, result: string): number =>
      recordedTotal(infra, 'widecolumn_operations_total', { connection: 'main', op, result });
    for (const op of ['connect', 'create-table', 'put', 'scan', 'delete', 'drop-table', 'ping']) {
      assert.equal(total(op, 'ok'), 1, op);
    }
    assert.equal(total('find', 'ok'), 1);
    assert.equal(total('find', 'not-found'), 1);
    assert.equal(total('find', 'error'), 1);
    const duration = 'widecolumn_operation_duration_seconds';
    assert.equal(recordedCount(infra, duration, { connection: 'main', op: 'find' }), 3);
    // Never a table, a key or a value (inf.4.3).
    const values = recordedLabelValues(infra);
    assert.ok(!values.some((v) => v.includes('people')));
    assert.ok(!values.some((v) => v.includes('user-4')));
    assert.ok(!values.some((v) => v.includes('Ada')));
    await db.close();
  });
});
