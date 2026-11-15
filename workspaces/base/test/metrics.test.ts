import { afterEach, describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { config } from '@leyyo/core';
import { testTool } from '@leyyo/core/testing';
import { MetricsService } from '@leyyo/app-infra';
import { widecolumnMetrics, widecolumns } from '@leyyo/widecolumn';
import { FakeDatabase, fakeLibraryError } from './fake.ts';

afterEach(() => {
  widecolumnMetrics.$testReset();
  widecolumns.$testReset();
  config.$testReset();
});

const bytes = new TextEncoder();

describe('[7.1] metrics', () => {
  test('[7.1.1] operations are counted by result and timed, labelled by connection and op', async () => {
    config.load({ sources: [testTool.source()] });
    const service = new MetricsService();
    widecolumnMetrics.attach(service);
    widecolumnMetrics.attach(service);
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
    const text = await service.render();
    for (const op of ['connect', 'create-table', 'put', 'scan', 'delete', 'drop-table', 'ping']) {
      assert.ok(
        text.includes(`widecolumn_operations_total{connection="main",op="${op}",result="ok"} 1`),
      );
    }
    assert.ok(
      text.includes('widecolumn_operations_total{connection="main",op="find",result="ok"} 1'),
    );
    assert.ok(
      text.includes(
        'widecolumn_operations_total{connection="main",op="find",result="not-found"} 1',
      ),
    );
    assert.ok(
      text.includes('widecolumn_operations_total{connection="main",op="find",result="error"} 1'),
    );
    assert.ok(
      text.includes('widecolumn_operation_duration_seconds_count{connection="main",op="find"} 3'),
    );
    // Never a table, a key or a value (inf.4.3).
    assert.ok(!text.includes('people'));
    assert.ok(!text.includes('user-4'));
    assert.ok(!text.includes('Ada'));
    await db.close();
  });
});
