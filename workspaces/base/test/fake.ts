import type { HookSet } from '@leyyo/core';
import {
  WidecolumnAuthenticationError,
  WidecolumnBase,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnHook,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawFamily,
  type WidecolumnRawRow,
  type WidecolumnRawVersionedRow,
  type WidecolumnRawWrite,
  type WidecolumnOptions,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';

/** A call the fake driver got. */
type FakeCall =
  | { op: 'makeTable'; table: string; families: readonly WidecolumnRawFamily[] }
  | { op: 'removeTable'; table: string }
  | { op: 'readRow'; table: string; key: string; columns: readonly WidecolumnColumn[] }
  | {
      op: 'writeRow';
      table: string;
      key: string;
      cells: WidecolumnRawCells;
      write?: WidecolumnRawWrite;
    }
  | {
      op: 'readVersions';
      table: string;
      key: string;
      columns: readonly WidecolumnColumn[];
      maxVersions: number | undefined;
    }
  | { op: 'removeRow'; table: string; key: string; columns: readonly WidecolumnColumn[] }
  | {
      op: 'writeRowIf';
      table: string;
      key: string;
      check: WidecolumnRawCheck;
      cells: WidecolumnRawCells;
    }
  | {
      op: 'removeRowIf';
      table: string;
      key: string;
      check: WidecolumnRawCheck;
      columns: readonly WidecolumnColumn[];
    }
  | { op: 'scanRows'; table: string; range: WidecolumnRange }
  | { op: 'check' };

/** A fake native client: what was called, and what the next call gives or throws. */
export interface FakeClient {
  readonly calls: FakeCall[];
  next?: WidecolumnRawRow | WidecolumnRawRow[] | WidecolumnRawVersionedRow | Error | undefined;
  isClosed: boolean;
}

/** The kinds of error the fake library throws; the fake driver maps them. */
export type FakeKind = 'query' | 'quota' | 'unavailable' | 'auth' | 'timeout' | 'other';

/** An error of the fake library, with the kind the fake maps it by: a native error, like a library's. */
export type FakeLibraryError = Error & {
  readonly name: 'FakeLibraryError';
  readonly kind: FakeKind;
};

/** Creates an error of the fake library. */
export function fakeLibraryError(kind: FakeKind, message = ''): FakeLibraryError {
  return Object.assign(new Error(message), { name: 'FakeLibraryError' as const, kind });
}

/** Whether `e` is an error of the fake library; matched by its name, like a library's class. */
function isFakeLibraryError(e: unknown): e is FakeLibraryError {
  return e instanceof Error && e.name === 'FakeLibraryError';
}

/** What `.native(...)` gives the fake driver. */
export interface FakeNative {
  readonly hasScan?: boolean;
  /** Whether the fake has timestamps, versions and both kinds of time to live; none by default. */
  readonly hasAll?: boolean;
}

/** The setup of `FakeDatabase`: `.configure({})`, `.native(...)`, `.attach()`. */
export class FakeSetup extends WidecolumnSetup<
  FakeDatabase,
  WidecolumnOptions,
  WidecolumnOptions,
  FakeNative
> {}

/** A wide-column driver over the fake client, for the tests of the base. */
export class FakeDatabase extends WidecolumnBase<FakeClient> {
  /** When set, `open` fails with it. */
  failOpen: Error | undefined;
  /** When set, `open` waits for it before it gives the client. */
  openGate: Promise<void> | undefined;
  /** When set, the open client's server does not answer, as after a network cut or a restart. */
  isDropped = false;
  /** The clients `open` gave, in order. */
  readonly clients: FakeClient[] = [];
  override readonly hasScan: boolean;
  override readonly hasTimestamps: boolean;
  override readonly hasVersions: boolean;
  override readonly hasCellTtl: boolean;
  override readonly hasFamilyTtl: boolean;

  static create(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, library, hooks) => new FakeDatabase(n, settings, library, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnOptions, WidecolumnOptions>,
    library: FakeNative | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('fake', name, settings, library, hooks);
    this.hasScan = library?.hasScan ?? true;
    const hasAll = library?.hasAll ?? false;
    this.hasTimestamps = hasAll;
    this.hasVersions = hasAll;
    this.hasCellTtl = hasAll;
    this.hasFamilyTtl = hasAll;
  }

  /** The time limit of one operation, as a driver reads it (`timeoutMs` of the base). */
  get limitMs(): number | undefined {
    return this.timeoutMs;
  }

  /** The options, as the driver reads them when it opens. */
  get options(): WidecolumnOptions {
    return this.resolved();
  }

  protected async open(): Promise<FakeClient> {
    if (this.failOpen !== undefined) {
      throw this.failOpen;
    }
    await this.openGate;
    const client: FakeClient = { calls: [], isClosed: false };
    this.clients.push(client);
    return client;
  }

  protected shut(native: FakeClient): Promise<void> {
    native.isClosed = true;
    return Promise.resolve();
  }

  protected async check(native: FakeClient): Promise<void> {
    native.calls.push({ op: 'check' });
    await this._next(native);
  }

  protected async makeTable(
    native: FakeClient,
    table: string,
    families: readonly WidecolumnRawFamily[],
  ): Promise<void> {
    native.calls.push({ op: 'makeTable', table, families });
    await this._next(native);
  }

  protected async removeTable(native: FakeClient, table: string): Promise<void> {
    native.calls.push({ op: 'removeTable', table });
    await this._next(native);
  }

  protected async readRow(
    native: FakeClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    native.calls.push({ op: 'readRow', table, key, columns });
    return (await this._next(native)) as WidecolumnRawRow | undefined;
  }

  protected async writeRow(
    native: FakeClient,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    native.calls.push(
      Object.keys(write).length === 0
        ? { op: 'writeRow', table, key, cells }
        : { op: 'writeRow', table, key, cells, write },
    );
    await this._next(native);
  }

  protected async readVersions(
    native: FakeClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
    maxVersions: number | undefined,
  ): Promise<WidecolumnRawVersionedRow | undefined> {
    native.calls.push({ op: 'readVersions', table, key, columns, maxVersions });
    return (await this._next(native)) as WidecolumnRawVersionedRow | undefined;
  }

  protected async removeRow(
    native: FakeClient,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    native.calls.push({ op: 'removeRow', table, key, columns });
    await this._next(native);
  }

  protected async writeRowIf(
    native: FakeClient,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean> {
    native.calls.push({ op: 'writeRowIf', table, key, check, cells });
    return (await this._next(native)) !== false;
  }

  protected async removeRowIf(
    native: FakeClient,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean> {
    native.calls.push({ op: 'removeRowIf', table, key, check, columns });
    return (await this._next(native)) !== false;
  }

  protected async scanRows(
    native: FakeClient,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    native.calls.push({ op: 'scanRows', table, range });
    return ((await this._next(native)) as WidecolumnRawRow[] | undefined) ?? [];
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    if (!isFakeLibraryError(e)) {
      return undefined;
    }
    return e.kind === 'query'
      ? WidecolumnQueryError
      : e.kind === 'quota'
        ? WidecolumnQuotaError
        : e.kind === 'unavailable'
          ? WidecolumnUnavailableError
          : e.kind === 'auth'
            ? WidecolumnAuthenticationError
            : e.kind === 'timeout'
              ? WidecolumnTimeoutError
              : undefined;
  }

  /** Gives or throws what the test set for the next call. */
  private _next(native: FakeClient): Promise<unknown> {
    if (this.isDropped) {
      return Promise.reject(fakeLibraryError('unavailable', 'dropped'));
    }
    const next = native.next;
    native.next = undefined;
    if (next instanceof Error) {
      return Promise.reject(next);
    }
    return Promise.resolve(next);
  }
}

/** Another driver class, for the class checks of the pool. */
export class OtherDatabase extends FakeDatabase {
  static override create(name?: string): FakeSetup {
    return new FakeSetup(
      name,
      (settings, n, library, hooks) => new OtherDatabase(n, settings, library, hooks),
      undefined,
    );
  }
}
