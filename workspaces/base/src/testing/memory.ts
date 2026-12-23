import type { HookSet } from '@leyyo/core';
import {
  WidecolumnBase,
  WidecolumnQueryError,
  WidecolumnSetup,
  type WidecolumnHook,
  type WidecolumnSettings,
  type WidecolumnColumn,
  type WidecolumnErrorClass,
  type WidecolumnOptions,
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawFamily,
  type WidecolumnRawRow,
  type WidecolumnRawVersionedRow,
  type WidecolumnRawWrite,
} from '@leyyo/widecolumn';

/** One version of a cell of the memory database. */
export interface MemoryWidecolumnCell {
  readonly value: Uint8Array;
  /** The timestamp of the write, in milliseconds since the epoch. */
  readonly timestampMs: number;
  /** When the time to live of the write is over; missing without one. */
  readonly expiresAtMs?: number;
}

/** A table of the memory database: its families and its rows by key. */
export interface MemoryWidecolumnTable {
  /** The column families of the table by name: the versions each keeps, its time to live. */
  readonly families: ReadonlyMap<string, WidecolumnRawFamily>;
  /** The rows by key: family, qualifier, the versions of the cell, the newest first. */
  readonly rows: Map<string, Map<string, Map<string, MemoryWidecolumnCell[]>>>;
}

/** The tables of a memory database, by name: its native client. */
export type MemoryWidecolumnStore = Map<string, MemoryWidecolumnTable>;

/** The options of a memory database: none but those every driver shares. */
export type WidecolumnMemoryOptions = WidecolumnOptions;

/** The setup of `WidecolumnMemory`: `.configure({})`, `.attach()`. */
export class WidecolumnMemorySetup extends WidecolumnSetup<
  WidecolumnMemory,
  WidecolumnMemoryOptions
> {}

const encoder = new TextEncoder();

/**
 * A wide-column database in memory (the leyyo rule `prv.6.8`), for tests without a server:
 * `WidecolumnMemory.create('profiles').configure({}).attach()`. It sorts rows by the UTF-8 bytes
 * of their keys like Bigtable and HBase, and refuses an unknown table or family with
 * `WidecolumnQueryError`. It has every feature a driver may lack: timestamps, the versions a
 * family keeps (the newest ones; a write with the timestamp of a version replaces it, as on
 * Bigtable and HBase), a time to live per family (counted from the timestamp of a cell, as on
 * Bigtable and HBase) and per write (counted from the write, as on Cassandra). A cell whose time
 * is over is never read; a delete removes every version. It has no config: `.configure(...)`
 * takes only options. Its tables are gone when it closes.
 */
export class WidecolumnMemory extends WidecolumnBase<MemoryWidecolumnStore> {
  /**
   * Opens at start unless `eager: false` (or `WIDECOLUMN_EAGER=false`) says otherwise: it loads no
   * library, so its `native` reads right after the start.
   */
  static override defaultEager = true;

  override readonly hasTimestamps = true;
  override readonly hasVersions = true;
  override readonly hasCellTtl = true;
  override readonly hasFamilyTtl = true;

  /** The setup of a memory database. */
  static create(name?: string): WidecolumnMemorySetup {
    return new WidecolumnMemorySetup(
      name,
      (settings, n, _native, hooks) => new WidecolumnMemory(n, settings, hooks),
      undefined,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnMemoryOptions, WidecolumnMemoryOptions>,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('memory', name, settings, undefined, hooks);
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
    families: readonly WidecolumnRawFamily[],
  ): Promise<void> {
    if (!native.has(table)) {
      native.set(table, {
        families: new Map(families.map((f) => [f.name, f])),
        rows: new Map(),
      });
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
    return Promise.resolve(row === undefined ? undefined : this._rowOf(found, key, row, columns));
  }

  protected readVersions(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
    maxVersions: number | undefined,
  ): Promise<WidecolumnRawVersionedRow | undefined> {
    const found = this._tableOf(native, table, 'findVersions');
    this._checkFamilies(
      found,
      columns.map((c) => c.family),
      'findVersions',
    );
    const cells: WidecolumnRawVersionedRow['cells'] = {};
    let count = 0;
    for (const [family, values] of found.rows.get(key) ?? []) {
      for (const [qualifier, versions] of values) {
        const live = this._liveOf(found, family, versions).slice(0, maxVersions);
        if (live.length > 0 && this.matches(columns, family, qualifier)) {
          cells[family] ??= {};
          cells[family][qualifier] = live.map((v) => ({
            value: Uint8Array.from(v.value),
            timestampMs: v.timestampMs,
          }));
          count++;
        }
      }
    }
    return Promise.resolve(count === 0 ? undefined : { key, cells });
  }

  protected writeRow(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
    write: WidecolumnRawWrite = {},
  ): Promise<void> {
    const found = this._tableOf(native, table, 'put');
    this._checkFamilies(found, [...cells.keys()], 'put');
    const now = Date.now();
    const timestampMs = write.timestampMs ?? now;
    const row = found.rows.get(key) ?? new Map<string, Map<string, MemoryWidecolumnCell[]>>();
    for (const [family, values] of cells) {
      const stored = row.get(family) ?? new Map<string, MemoryWidecolumnCell[]>();
      for (const [qualifier, value] of values) {
        const cell: MemoryWidecolumnCell = {
          value: Uint8Array.from(value),
          timestampMs,
          ...(write.ttlSeconds === undefined ? {} : { expiresAtMs: now + write.ttlSeconds * 1000 }),
        };
        // A write with the timestamp of a version replaces it; the family keeps the newest ones.
        const versions = this._liveOf(found, family, stored.get(qualifier) ?? [], now)
          .filter((v) => v.timestampMs !== timestampMs)
          .concat(cell)
          .sort((a, b) => b.timestampMs - a.timestampMs)
          .slice(0, found.families.get(family)?.maxVersions ?? 1);
        stored.set(qualifier, versions);
      }
      row.set(family, stored);
    }
    found.rows.set(key, row);
    return Promise.resolve();
  }

  protected writeRowIf(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean> {
    if (!this._holds(native, table, key, check, 'put-if')) {
      return Promise.resolve(false);
    }
    return this.writeRow(native, table, key, cells).then(() => true);
  }

  protected removeRowIf(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean> {
    if (!this._holds(native, table, key, check, 'delete-if')) {
      return Promise.resolve(false);
    }
    return this.removeRow(native, table, key, columns).then(() => true);
  }

  /** Whether the cell of a check holds its value now (or is missing for `undefined`). */
  private _holds(
    native: MemoryWidecolumnStore,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    op: string,
  ): boolean {
    const found = this._tableOf(native, table, op);
    const versions = found.rows.get(key)?.get(check.family)?.get(check.qualifier) ?? [];
    const now = this._liveOf(found, check.family, versions)[0]?.value;
    if (check.value === undefined || now === undefined) {
      return check.value === now;
    }
    return now.length === check.value.length && now.every((b, i) => b === check.value?.[i]);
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
      const row = this._rowOf(found, key, found.rows.get(key) ?? new Map(), range.columns);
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
      throw new WidecolumnQueryError({ connection: this.name, driver: this.tech, op, table });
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
      throw new WidecolumnQueryError({
        connection: this.name,
        driver: this.tech,
        op,
        family: unknown,
      });
    }
  }

  /**
   * The versions of a cell that are still alive at `now`, the newest first: neither past the time
   * to live of their write, nor past that of their family (counted from their timestamp).
   */
  private _liveOf(
    found: MemoryWidecolumnTable,
    family: string,
    versions: readonly MemoryWidecolumnCell[],
    now = Date.now(),
  ): MemoryWidecolumnCell[] {
    const ttlSeconds = found.families.get(family)?.ttlSeconds;
    return versions.filter(
      (v) =>
        (v.expiresAtMs === undefined || v.expiresAtMs > now) &&
        (ttlSeconds === undefined || v.timestampMs + ttlSeconds * 1000 > now),
    );
  }

  /**
   * A copy of the latest live value of the cells of a row that match `columns`; `undefined` when
   * none does.
   */
  private _rowOf(
    found: MemoryWidecolumnTable,
    key: string,
    row: ReadonlyMap<string, ReadonlyMap<string, readonly MemoryWidecolumnCell[]>>,
    columns: readonly WidecolumnColumn[],
  ): WidecolumnRawRow | undefined {
    const cells: Record<string, Record<string, Uint8Array>> = {};
    let count = 0;
    for (const [family, values] of row) {
      for (const [qualifier, versions] of values) {
        const [latest] = this._liveOf(found, family, versions);
        if (latest !== undefined && this.matches(columns, family, qualifier)) {
          cells[family] ??= {};
          cells[family][qualifier] = Uint8Array.from(latest.value);
          count++;
        }
      }
    }
    return count === 0 ? undefined : { key, cells };
  }

  /** Whether a key is in the prefix or the range of a scan. */
  private _inRange(key: string, range: WidecolumnRange): boolean {
    if (range.after !== undefined && this._compare(key, range.after) <= 0) {
      return false;
    }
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
