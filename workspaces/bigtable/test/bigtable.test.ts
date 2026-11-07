import { afterEach, describe, expect, it } from 'vitest';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
} from '@leyyo/widecolumn';
import { widecolumnSuite } from '@leyyo/widecolumn/testing';
import { BigtableDatabase } from '@leyyo/widecolumn-bigtable';

// The emulator tests run when BIGTABLE_EMULATOR_URL is set (localhost:8086); Bigtable itself
// when BIGTABLE_PROJECT and BIGTABLE_INSTANCE are set, with Application Default Credentials.
const emulator = process.env['BIGTABLE_EMULATOR_URL'];
const project = process.env['BIGTABLE_PROJECT'];
const instance = process.env['BIGTABLE_INSTANCE'];

afterEach(() => {
  widecolumns.$testReset();
});

describe.skipIf(emulator === undefined)('[2] Bigtable emulator', () => {
  widecolumnSuite(2, {
    attach: (name) =>
      BigtableDatabase.create(name)
        .bigtable({ projectId: 'leyyo', instanceId: 'suite', apiEndpoint: emulator ?? '' })
        .attach(),
    gaps: {
      '5.2': 'the emulator answers an unknown family with INTERNAL, Bigtable with NOT_FOUND',
    },
  });
});

describe.skipIf(project === undefined || instance === undefined)('[3] Bigtable', () => {
  widecolumnSuite(3, {
    attach: (name) =>
      BigtableDatabase.create(name)
        .bigtable({ projectId: project ?? '', instanceId: instance ?? '' })
        .attach(),
  });
});

describe('[4.1] Bigtable without a server', () => {
  it('[4.1.1] maps the gRPC status codes', () => {
    const db = BigtableDatabase.create('errors')
      .bigtable({ projectId: 'p', instanceId: 'i' })
      .attach();
    const cases: [number, unknown][] = [
      [3, WidecolumnQueryError],
      [5, WidecolumnQueryError],
      [7, WidecolumnAuthenticationError],
      [16, WidecolumnAuthenticationError],
      [8, WidecolumnQuotaError],
      [4, WidecolumnUnavailableError],
      [14, WidecolumnUnavailableError],
      [13, WidecolumnDatabaseError],
    ];
    for (const [code, cls] of cases) {
      const error = Object.assign(new Error(`code ${String(code)}`), { code });
      expect(db.mapError(error), error.message).toBeInstanceOf(cls);
    }
    expect(db.mapError(new Error('plain'))).toBeInstanceOf(WidecolumnDatabaseError);
    const partial = Object.assign(new Error('partial'), { errors: [{ code: 5 }] });
    expect(db.mapError(partial)).toBeInstanceOf(WidecolumnQueryError);
  });
});
