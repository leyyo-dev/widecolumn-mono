import {
  WidecolumnDatabase,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnSetup,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawRow,
  type WidecolumnSetupOptions,
} from '@leyyo/widecolumn';

/** A call the fake driver got. */
type FakeCall =
  | { op: 'makeTable'; table: string; families: readonly string[] }
  | { op: 'removeTable'; table: string }
  | { op: 'readRow'; table: string; key: string; columns: readonly WidecolumnColumn[] }
  | { op: 'writeRow'; table: string; key: string; cells: WidecolumnRawCells }
  | { op: 'removeRow'; table: string; key: string; columns: readonly WidecolumnColumn[] }
  | { op: 'scanRows'; table: string; range: WidecolumnRange }
  | { op: 'check' };

/** A fake native client: what was called, and what the next call gives or throws. */
export interface FakeClient {
  readonly calls: FakeCall[];
  next?: WidecolumnRawRow | WidecolumnRawRow[] | Error | undefined;
  isClosed: boolean;
}

/** An error of the fake library, with the kind the fake maps it by. */
export class FakeLibraryError extends Error {
  readonly kind: 'query' | 'quota' | 'other';

  constructor(kind: 'query' | 'quota' | 'other', message = '') {
    super(message);
    this.kind = kind;
  }
}

/** The options of the fake driver's own method. */
export interface FakeOptions {
  readonly hasScan?: boolean;
}

/** Options a fake setup collects, by setup method. */
export interface FakeSetupOptions extends WidecolumnSetupOptions {
  readonly fake?: FakeOptions;
  readonly other?: FakeOptions;
}

/** The setup of `FakeDatabase`: `.fake(...)` or `.other(...)`, never both. */
export class FakeSetup extends WidecolumnSetup<FakeDatabase, FakeSetupOptions> {
  /** The fake's own options. */
  fake(options: FakeOptions): this {
    return this.set('fake', options);
  }

  /** The fake's second mode. */
  other(options: FakeOptions): this {
    return this.set('other', options);
  }
}

/** A wide-column driver over the fake client, for the tests of the base. */
export class FakeDatabase extends WidecolumnDatabase<FakeClient> {
  /** When set, `open` fails with it. */
  failOpen: Error | undefined;
  /** The options the setup collected. */
  readonly options: Readonly<FakeSetupOptions>;
  override readonly hasScan: boolean;

  static create(name?: string): FakeSetup {
    return new FakeSetup(name, (o, n) => new FakeDatabase(n, o), ['fake', 'other']);
  }

  protected constructor(name: string | undefined, options: Readonly<FakeSetupOptions>) {
    super('fake', name);
    this.options = options;
    this.hasScan = (options.fake ?? options.other)?.hasScan ?? true;
  }

  protected open(): Promise<FakeClient> {
    if (this.failOpen !== undefined) {
      return Promise.reject(this.failOpen);
    }
    return Promise.resolve({ calls: [], isClosed: false });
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
    families: readonly string[],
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
  ): Promise<void> {
    native.calls.push({ op: 'writeRow', table, key, cells });
    await this._next(native);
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

  protected async scanRows(
    native: FakeClient,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    native.calls.push({ op: 'scanRows', table, range });
    return ((await this._next(native)) as WidecolumnRawRow[] | undefined) ?? [];
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    if (!(e instanceof FakeLibraryError)) {
      return undefined;
    }
    return e.kind === 'query'
      ? WidecolumnQueryError
      : e.kind === 'quota'
        ? WidecolumnQuotaError
        : undefined;
  }

  /** Gives or throws what the test set for the next call. */
  private _next(native: FakeClient): Promise<unknown> {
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
    return new FakeSetup(name, (o, n) => new OtherDatabase(n, o), ['fake', 'other']);
  }
}
