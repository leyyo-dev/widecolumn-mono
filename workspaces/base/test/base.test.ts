import { afterEach, describe, expect, it } from 'vitest';
import { DeveloperError, Injectable } from '@leyyo/core';
import {
  InjectWidecolumn,
  WidecolumnDatabaseError,
  WidecolumnHost,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnUnavailableError,
  widecolumns,
  type WidecolumnBase,
} from '@leyyo/widecolumn';
import { FakeDatabase, FakeLibraryError, OtherDatabase } from './fake.ts';

/** The key of a developer error, or `undefined` for anything else. */
function codeOf(call: () => unknown): string | undefined {
  try {
    call();
  } catch (e) {
    return e instanceof DeveloperError ? e.code : undefined;
  }
  return undefined;
}

/** The error a promise rejects with, or `undefined`. */
async function errorOf(promise: Promise<unknown>): Promise<unknown> {
  return promise.then(
    () => undefined,
    (e: unknown) => e,
  );
}

/** The key of the developer error a promise rejects with. */
async function codeOfAsync(promise: Promise<unknown>): Promise<string | undefined> {
  const error = await errorOf(promise);
  return error instanceof DeveloperError ? error.code : undefined;
}

/** An open fake connection. */
async function opened(name?: string): Promise<FakeDatabase> {
  const db = FakeDatabase.create(name).configure({}).attach();
  await db.connect();
  return db;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

afterEach(() => {
  widecolumns.$testReset();
});

describe('[3.1] pool', () => {
  it('[3.1.1] finds an attached connection by its name, `main` without one', () => {
    const main = FakeDatabase.create().configure({}).attach();
    const profiles = FakeDatabase.create('profiles').configure({}).attach();
    expect(main.name).toBe('main');
    expect(widecolumns.get('main')).toBe(main);
    expect(widecolumns.get()).toBe(main);
    expect(widecolumns.get('profiles')).toBe(profiles);
    expect(widecolumns.find('other')).toBeUndefined();
    expect(widecolumns.list()).toEqual([main, profiles]);
  });

  it('[3.1.2] get throws for a missing name', () => {
    expect(codeOf(() => widecolumns.get('other'))).toBe('leyyo.widecolumn.not-found');
  });

  it('[3.1.3] gets a connection typed by its class, and checks the class', () => {
    const main = FakeDatabase.create('main').configure({}).attach();
    expect(widecolumns.get(FakeDatabase, 'main')).toBe(main);
    expect(codeOf(() => widecolumns.get(OtherDatabase, 'main'))).toBe(
      'leyyo.widecolumn.wrong-class',
    );
  });

  it('[3.1.4] refuses a second connection of the same name', () => {
    FakeDatabase.create('main').configure({}).attach();
    expect(codeOf(() => FakeDatabase.create('main').configure({}).attach())).toBe(
      'leyyo.widecolumn.duplicate-name',
    );
  });
});

describe('[3.2] setup', () => {
  it('[3.2.1] a setup is attached once', () => {
    const setup = FakeDatabase.create('a').configure({});
    setup.attach();
    expect(codeOf(() => setup.attach())).toBe('leyyo.widecolumn.attached');
  });

  it('[3.2.2] each method is called once', () => {
    expect(codeOf(() => FakeDatabase.create('a').configure({}).configure({}))).toBe(
      'leyyo.widecolumn.repeated-option',
    );
    expect(codeOf(() => FakeDatabase.create('b').native({}).native({}))).toBe(
      'leyyo.widecolumn.repeated-option',
    );
  });

  it('[3.2.3] .configure(...) is required; the options are read when the connection opens', async () => {
    expect(codeOf(() => FakeDatabase.create('a').native({}).attach())).toBe(
      'leyyo.widecolumn.missing-options',
    );
    const db = FakeDatabase.create('c').configure({ timeoutMs: 5 }).attach();
    await db.connect();
    expect(db.options).toEqual({ timeoutMs: 5 });
  });

  it('[3.2.4] a name is kebab-case', () => {
    expect(codeOf(() => FakeDatabase.create('Main').configure({}).attach())).toBe(
      'leyyo.widecolumn.invalid-name',
    );
  });
});

describe('[3.3] host', () => {
  it('[3.3.1] opens every connection at bootstrap and closes them at shutdown', async () => {
    const one = FakeDatabase.create('one').configure({}).attach();
    const two = FakeDatabase.create('two').configure({}).attach();
    const host = new WidecolumnHost();
    await host.connect();
    expect([one.isConnected, two.isConnected]).toEqual([true, true]);
    const native = one.native;
    await host.close();
    expect([one.isConnected, two.isConnected]).toEqual([false, false]);
    expect(native.isClosed).toBe(true);
  });

  it('[3.3.2] a setup left without attach() and its options stops the bootstrap', async () => {
    FakeDatabase.create('lost');
    await expect(new WidecolumnHost().connect()).rejects.toThrow(DeveloperError);
  });

  it('[3.3.3] a connection that cannot open stops the bootstrap with a mapped error', async () => {
    const db = FakeDatabase.create('broken').configure({}).attach();
    db.failOpen = new FakeLibraryError('other', 'refused');
    const error = await errorOf(new WidecolumnHost().connect());
    expect(error).toBeInstanceOf(WidecolumnDatabaseError);
    expect((error as WidecolumnDatabaseError).params).toMatchObject({
      database: 'broken',
      op: 'connect',
    });
  });
});

describe('[3.4] tables', () => {
  it('[3.4.1] passes the table and its families to the driver, once each', async () => {
    const db = await opened();
    await db.createTable('users', ['profile', 'stats', 'profile']);
    await db.dropTable('users');
    expect(db.native.calls).toEqual([
      { op: 'makeTable', table: 'users', families: ['profile', 'stats'] },
      { op: 'removeTable', table: 'users' },
    ]);
  });

  it('[3.4.2] checks the table name and the families', async () => {
    const db = await opened();
    expect(await codeOfAsync(db.createTable('', ['f']))).toBe('leyyo.widecolumn.invalid-table');
    expect(await codeOfAsync(db.createTable('t', []))).toBe('leyyo.widecolumn.invalid-family');
    expect(await codeOfAsync(db.createTable('t', ['a:b']))).toBe('leyyo.widecolumn.invalid-family');
    expect(await codeOfAsync(db.dropTable(''))).toBe('leyyo.widecolumn.invalid-table');
    expect(db.native.calls).toEqual([]);
  });
});

describe('[3.5] rows', () => {
  it('[3.5.1] find decodes the values as text, or keeps the bytes', async () => {
    const db = await opened();
    const row = { key: 'k', cells: { f: { q: bytes('Çağ') } } };
    db.native.next = row;
    expect(await db.find('t', 'k')).toEqual({ key: 'k', cells: { f: { q: 'Çağ' } } });
    db.native.next = row;
    expect(await db.find('t', 'k', { as: 'bytes' })).toEqual(row);
    expect(await db.find('t', 'other')).toBeUndefined();
  });

  it('[3.5.2] find passes the columns and filters the cells again', async () => {
    const db = await opened();
    db.native.next = {
      key: 'k',
      cells: { f: { a: bytes('1'), b: bytes('2') }, g: { c: bytes('3') } },
    };
    expect(await db.find('t', 'k', { columns: ['f:b', 'h'] })).toEqual({
      key: 'k',
      cells: { f: { b: '2' } },
    });
    db.native.next = { key: 'k', cells: { g: { c: bytes('3') } } };
    expect(await db.find('t', 'k', { columns: ['f'] })).toBeUndefined();
    expect(db.native.calls[0]).toEqual({
      op: 'readRow',
      table: 't',
      key: 'k',
      columns: [{ family: 'f', qualifier: 'b' }, { family: 'h' }],
    });
  });

  it('[3.5.3] put encodes text, keeps bytes and skips empty families', async () => {
    const db = await opened();
    const raw = Uint8Array.from([1, 2]);
    await db.put('t', 'k', { f: { a: 'ş', b: raw }, g: {} });
    await db.put('t', 'k', {});
    expect(db.native.calls).toEqual([
      {
        op: 'writeRow',
        table: 't',
        key: 'k',
        cells: new Map([
          [
            'f',
            new Map([
              ['a', bytes('ş')],
              ['b', raw],
            ]),
          ],
        ]),
      },
    ]);
  });

  it('[3.5.4] delete passes the row, or its columns', async () => {
    const db = await opened();
    await db.delete('t', 'k');
    await db.delete('t', 'k', ['f', 'g:q']);
    await db.delete('t', 'k', []);
    expect(db.native.calls).toEqual([
      { op: 'removeRow', table: 't', key: 'k', columns: [] },
      {
        op: 'removeRow',
        table: 't',
        key: 'k',
        columns: [{ family: 'f' }, { family: 'g', qualifier: 'q' }],
      },
    ]);
  });

  it('[3.5.5] checks keys, families, qualifiers and columns', async () => {
    const db = await opened();
    expect(await codeOfAsync(db.find('t', ''))).toBe('leyyo.widecolumn.invalid-key');
    expect(await codeOfAsync(db.find('', 'k'))).toBe('leyyo.widecolumn.invalid-table');
    expect(await codeOfAsync(db.find('t', 'k', { columns: [':q'] }))).toBe(
      'leyyo.widecolumn.invalid-column',
    );
    expect(await codeOfAsync(db.delete('t', 'k', ['f:']))).toBe('leyyo.widecolumn.invalid-column');
    expect(await codeOfAsync(db.put('t', 'k', { '': { q: 'v' } }))).toBe(
      'leyyo.widecolumn.invalid-family',
    );
    expect(await codeOfAsync(db.put('t', 'k', { f: { '': 'v' } }))).toBe(
      'leyyo.widecolumn.invalid-qualifier',
    );
    expect(db.native.calls).toEqual([]);
  });

  it('[3.5.6] runs nothing before connect', async () => {
    const db = FakeDatabase.create().configure({}).attach();
    await expect(db.find('t', 'k')).rejects.toThrow(WidecolumnUnavailableError);
    await expect(db.put('t', 'k', { f: { q: 'v' } })).rejects.toThrow(WidecolumnUnavailableError);
    await expect(db.delete('t', 'k')).rejects.toThrow(WidecolumnUnavailableError);
    await expect(db.scan('t')).rejects.toThrow(WidecolumnUnavailableError);
    await expect(db.createTable('t', ['f'])).rejects.toThrow(WidecolumnUnavailableError);
    await expect(db.dropTable('t')).rejects.toThrow(WidecolumnUnavailableError);
    expect(codeOf(() => db.native)).toBe('leyyo.widecolumn.not-open');
  });
});

describe('[3.6] scan', () => {
  it('[3.6.1] passes the range with the default limit', async () => {
    const db = await opened();
    await db.scan('t');
    await db.scan('t', { prefix: 'a', limit: 5, columns: ['f'] });
    await db.scan('t', { start: 'a', end: 'b' });
    await db.scan('t', { prefix: '' });
    expect(db.native.calls.map((c) => (c.op === 'scanRows' ? c.range : undefined))).toEqual([
      { limit: 100, columns: [] },
      { prefix: 'a', limit: 5, columns: [{ family: 'f' }] },
      { start: 'a', end: 'b', limit: 100, columns: [] },
      { limit: 100, columns: [] },
    ]);
  });

  it('[3.6.2] filters and decodes the rows, and keeps to the limit', async () => {
    const db = await opened();
    db.native.next = [
      { key: 'a', cells: { f: { q: bytes('1') } } },
      { key: 'b', cells: { g: { q: bytes('2') } } },
      { key: 'c', cells: { f: { q: bytes('3') } } },
      { key: 'd', cells: { f: { q: bytes('4') } } },
    ];
    expect(await db.scan('t', { columns: ['f'], limit: 2 })).toEqual([
      { key: 'a', cells: { f: { q: '1' } } },
      { key: 'c', cells: { f: { q: '3' } } },
    ]);
  });

  it('[3.6.3] checks the range and the limit', async () => {
    const db = await opened();
    expect(await codeOfAsync(db.scan('t', { prefix: 'a', start: 'a' }))).toBe(
      'leyyo.widecolumn.invalid-range',
    );
    expect(await codeOfAsync(db.scan('t', { start: 'b', end: 'a' }))).toBe(
      'leyyo.widecolumn.invalid-range',
    );
    expect(await codeOfAsync(db.scan('t', { limit: 0 }))).toBe('leyyo.widecolumn.invalid-limit');
    expect(await codeOfAsync(db.scan('t', { limit: 1.5 }))).toBe('leyyo.widecolumn.invalid-limit');
    expect(db.native.calls).toEqual([]);
  });

  it('[3.6.4] a database without key order refuses scan', async () => {
    const db = FakeDatabase.create().configure({}).native({ hasScan: false }).attach();
    await db.connect();
    expect(await codeOfAsync(db.scan('t'))).toBe('leyyo.widecolumn.no-scan');
  });
});

describe('[3.7] errors', () => {
  it('[3.7.1] maps the errors of the library, the original as the cause', async () => {
    const db = await opened();
    const original = new FakeLibraryError('quota', 'too many requests');
    db.native.next = original;
    const error = await errorOf(db.put('t', 'k', { f: { q: 'v' } }));
    expect(error).toBeInstanceOf(WidecolumnQuotaError);
    expect((error as WidecolumnQuotaError).params).toMatchObject({
      database: 'main',
      op: 'put',
    });
    expect((error as WidecolumnQuotaError).$causes).toContain(original);
  });

  it('[3.7.2] names the operation of every method', async () => {
    const db = await opened();
    const calls: [string, () => Promise<unknown>][] = [
      ['find', () => db.find('t', 'k')],
      ['delete', () => db.delete('t', 'k')],
      ['scan', () => db.scan('t')],
      ['createTable', () => db.createTable('t', ['f'])],
      ['dropTable', () => db.dropTable('t')],
      ['ping', () => db.ping()],
    ];
    for (const [op, call] of calls) {
      db.native.next = new FakeLibraryError('query');
      const error = await errorOf(call());
      expect(error, op).toBeInstanceOf(WidecolumnQueryError);
      expect((error as WidecolumnQueryError).params['op']).toBe(op);
    }
  });

  it('[3.7.3] an unknown error is WidecolumnDatabaseError; an error of the platform stays', () => {
    const db = FakeDatabase.create().configure({}).attach();
    expect(db.mapError(new FakeLibraryError('other'))).toBeInstanceOf(WidecolumnDatabaseError);
    expect(db.mapError(new FakeLibraryError('other')).params['op']).toBe('native');
    const own = new WidecolumnUnavailableError({ database: 'x', op: 'y' });
    expect(db.mapError(own)).toBe(own);
    const developer = new DeveloperError('x.y', 'z');
    expect(db.mapError(developer)).toBe(developer);
  });
});

describe('[3.8] injection', () => {
  it('[3.8.1] injects a connection by its name and by its class', () => {
    @Injectable()
    class ProfileService {
      @InjectWidecolumn() accessor main!: WidecolumnBase;
      @InjectWidecolumn('profiles') accessor profiles!: WidecolumnBase;
      @InjectWidecolumn(FakeDatabase, 'profiles') accessor typed!: FakeDatabase;
      @InjectWidecolumn(OtherDatabase, 'profiles') accessor wrong!: OtherDatabase;
    }
    const service = new ProfileService();
    const main = FakeDatabase.create().configure({}).attach();
    const profiles = FakeDatabase.create('profiles').configure({}).attach();
    expect(service.main).toBe(main);
    expect(service.profiles).toBe(profiles);
    expect(service.typed).toBe(profiles);
    expect(codeOf(() => service.wrong)).toBe('leyyo.widecolumn.wrong-class');
  });
});
