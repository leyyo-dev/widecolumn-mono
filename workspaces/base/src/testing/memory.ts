import {
  WidecolumnDatabase,
  WidecolumnQueryError,
  WidecolumnSetup,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawRow,
  type WidecolumnSetupOptions,
} from '@leyyo/widecolumn';

/** A table of the memory database: its families and its rows by key. */
export interface MemoryWidecolumnTable {
  /** The column families of the table. */
  readonly families: ReadonlySet<string>;
  /** The rows by key: family, qualifier, value. */
  readonly rows: Map<string, Map<string, Map<string, Uint8Array>>>;
}

/** The tables of a memory database, by name: its native client. */
export type MemoryWidecolumnStore = Map<string, MemoryWidecolumnTable>;

/** The options of `.memory(...)`; none so far. */
export type MemoryWidecolumnOptions = Readonly<Record<string, never>>;

/** Options a memory setup collects, by setup method. */
export interface MemoryWidecolumnSetupOptions extends WidecolumnSetupOptions {
  readonly memory?: MemoryWidecolumnOptions;
}

/** The setup of `MemoryWidecolumnDatabase`: `.memory({})`, `.attach()`. */
export class MemoryWidecolumnSetup extends WidecolumnSetup<
  MemoryWidecolumnDatabase,
  MemoryWidecolumnSetupOptions
> {
  /** The memory database's own method; required. */
  memory(options: MemoryWidecolumnOptions): this {
    return this.set('memory', options);
  }
}

const encoder = new TextEncoder();

/**
 * A wide-column database in memory (the leyyo rule `prv.6.8`), for tests without a server:
 * `MemoryWidecolumnDatabase.create('profiles').memory({}).attach()`. It keeps the latest value of
 * every cell, sorts rows by the UTF-8 bytes of their keys like Bigtable and HBase, and refuses an
 * unknown table or family with `WidecolumnQueryError`. Its tables are gone when it closes.
 */
export class MemoryWidecolumnDatabase extends WidecolumnDatabase<MemoryWidecolumnStore> {
  /** The setup of a memory database. */
  static create(name?: string): MemoryWidecolumnSetup {
    return new MemoryWidecolumnSetup(name, (_o, n) => new MemoryWidecolumnDatabase(n), ['memory']);
  }

  protected constructor(name: string | undefined) {
    super('memory', name);
  }

  protected open(): Promise<MemoryWidecolumnStore> {
    return Promise.resolve(new Map<string, MemoryWidecolumnTable>());
  }

  protected shut(native: MemoryWidecolumnStore): Promise<void> {
    native.clear();
    return Promise.resolve();
  }

  protected check(): Promise<void> {
    return Promise.resolve();
  }

  protected makeTable(
    native: MemoryWidecolumnStore,
    table: string,
    families: readonly string[],
  ): Promise<void> {
    if (!native.has(table)) {
      native.set(table, { families: new Set(families), rows: new Map() });
    }
    return Promise.resolve();
  }

  protected removeTable(native: MemoryWidecolumnStore, table: string): Promise<void> {
    native.delete(table);
    return Promise.resolve();
  }

  protected readRow(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    const found = this._tableOf(native, table, 'find');
    this._checkFamilies(
      found,
      columns.map((c) => c.family),
      'find',
    );
    const row = found.rows.get(key);
    return Promise.resolve(row === undefined ? undefined : this._rowOf(key, row, columns));
  }

  protected writeRow(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
  ): Promise<void> {
    const found = this._tableOf(native, table, 'put');
    this._checkFamilies(found, [...cells.keys()], 'put');
    const row = found.rows.get(key) ?? new Map<string, Map<string, Uint8Array>>();
    for (const [family, values] of cells) {
      const stored = row.get(family) ?? new Map<string, Uint8Array>();
      for (const [qualifier, value] of values) {
        stored.set(qualifier, Uint8Array.from(value));
      }
      row.set(family, stored);
    }
    found.rows.set(key, row);
    return Promise.resolve();
  }

  protected removeRow(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const found = this._tableOf(native, table, 'delete');
    const row = found.rows.get(key);
    if (row === undefined) {
      return Promise.resolve();
    }
    if (columns.length === 0) {
      found.rows.delete(key);
      return Promise.resolve();
    }
    for (const { family, qualifier } of columns) {
      if (qualifier === undefined) {
        row.delete(family);
      } else {
        row.get(family)?.delete(qualifier);
      }
      if (row.get(family)?.size === 0) {
        row.delete(family);
      }
    }
    if (row.size === 0) {
      found.rows.delete(key);
    }
    return Promise.resolve();
  }

  protected scanRows(
    native: MemoryWidecolumnStore,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    const found = this._tableOf(native, table, 'scan');
    this._checkFamilies(
      found,
      range.columns.map((c) => c.family),
      'scan',
    );
    const keys = [...found.rows.keys()].sort((a, b) => this._compare(a, b));
    const rows: WidecolumnRawRow[] = [];
    for (const key of keys) {
      if (rows.length >= range.limit) {
        break;
      }
      if (!this._inRange(key, range)) {
        continue;
      }
      const row = this._rowOf(key, found.rows.get(key) ?? new Map(), range.columns);
      if (row !== undefined) {
        rows.push(row);
      }
    }
    return Promise.resolve(rows);
  }

  protected errorClassOf(): WidecolumnErrorClass | undefined {
    // The memory database throws the error classes of the package itself.
    return undefined;
  }

  /**
   * The table of a name.
   * @throws {WidecolumnQueryError} when there is none.
   */
  private _tableOf(
    native: MemoryWidecolumnStore,
    table: string,
    op: string,
  ): MemoryWidecolumnTable {
    const found = native.get(table);
    if (found === undefined) {
      throw new WidecolumnQueryError({ database: this.name, op, table });
    }
    return found;
  }

  /** @throws {WidecolumnQueryError} for a family the table does not have. */
  private _checkFamilies(
    found: MemoryWidecolumnTable,
    families: readonly string[],
    op: string,
  ): void {
    const unknown = families.find((f) => !found.families.has(f));
    if (unknown !== undefined) {
      throw new WidecolumnQueryError({ database: this.name, op, family: unknown });
    }
  }

  /** A copy of the cells of a row that match `columns`; `undefined` when none does. */
  private _rowOf(
    key: string,
    row: ReadonlyMap<string, ReadonlyMap<string, Uint8Array>>,
    columns: readonly WidecolumnColumn[],
  ): WidecolumnRawRow | undefined {
    const cells: Record<string, Record<string, Uint8Array>> = {};
    let count = 0;
    for (const [family, values] of row) {
      for (const [qualifier, value] of values) {
        if (this.matches(columns, family, qualifier)) {
          cells[family] ??= {};
          cells[family][qualifier] = Uint8Array.from(value);
          count++;
        }
      }
    }
    return count === 0 ? undefined : { key, cells };
  }

  /** Whether a key is in the prefix or the range of a scan. */
  private _inRange(key: string, range: WidecolumnRange): boolean {
    if (range.prefix !== undefined) {
      return key.startsWith(range.prefix);
    }
    return (
      (range.start === undefined || this._compare(key, range.start) >= 0) &&
      (range.end === undefined || this._compare(key, range.end) < 0)
    );
  }

  /** Orders two keys by their UTF-8 bytes, as Bigtable and HBase do. */
  private _compare(a: string, b: string): number {
    return Buffer.compare(encoder.encode(a), encoder.encode(b));
  }
}
