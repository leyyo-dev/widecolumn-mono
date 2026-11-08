import { afterEach, describe, expect, it } from 'vitest';
import { config } from '@leyyo/core';
import { MetricsService } from '@leyyo/app-infra';
import { widecolumnMetrics, widecolumns } from '@leyyo/widecolumn';
import { FakeDatabase, FakeLibraryError } from './fake.ts';

afterEach(() => {
  widecolumnMetrics.$testReset();
  widecolumns.$testReset();
  config.$testReset();
});

const bytes = new TextEncoder();

describe('[7.1] metrics', () => {
  it('[7.1.1] operations are counted by result and timed, labelled by connection and op', async () => {
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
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
    db.native.next = new FakeLibraryError('query', 'no such table');
    await expect(db.find('missing', 'user-44')).rejects.toThrow();
    await db.scan('people', { prefix: 'user-' });
    await db.delete('people', 'user-42');
    await db.dropTable('people');
    await db.ping();
    const text = await service.render();
    for (const op of ['connect', 'create-table', 'put', 'scan', 'delete', 'drop-table', 'ping']) {
      expect(text).toContain(
        `widecolumn_operations_total{connection="main",op="${op}",result="ok"} 1`,
      );
    }
    expect(text).toContain(
      'widecolumn_operations_total{connection="main",op="find",result="ok"} 1',
    );
    expect(text).toContain(
      'widecolumn_operations_total{connection="main",op="find",result="not-found"} 1',
    );
    expect(text).toContain(
      'widecolumn_operations_total{connection="main",op="find",result="error"} 1',
    );
    expect(text).toContain(
      'widecolumn_operation_duration_seconds_count{connection="main",op="find"} 3',
    );
    // Never a table, a key or a value (inf.4.3).
    expect(text).not.toContain('people');
    expect(text).not.toContain('user-4');
    expect(text).not.toContain('Ada');
    await db.close();
  });

  it('[7.1.2] nothing is measured before the metrics are attached', async () => {
    const db = FakeDatabase.create('quiet').configure({}).attach();
    await db.connect();
    await db.ping();
    config.load({ sources: [{ name: 'test', keys: () => [], get: () => undefined }] });
    const service = new MetricsService();
    widecolumnMetrics.attach(service);
    expect(await service.render()).not.toContain('connection="quiet"');
    await db.close();
  });
});
