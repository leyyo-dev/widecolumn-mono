import { closing, transportPolicy } from '@leyyo/core';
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
  type WidecolumnRange,
  type WidecolumnRawCells,
  type WidecolumnRawCheck,
  type WidecolumnRawRow,
  type WidecolumnHook,
  type WidecolumnSettings,
} from '@leyyo/widecolumn';
// Types only: the library is loaded when the connection opens (`open`).
import type { BigtableOptions, CreateRulesResponse, Instance, Row } from '@google-cloud/bigtable';
import { gcpCredentials } from '@leyyo/cloud-gcp';
import {
  WidecolumnBigtableConfig,
  type WidecolumnBigtableOptions,
} from './config/bigtable.config.ts';

/**
 * The library's own options of `.native(...)`: the client options of `@google-cloud/bigtable`
 * (`authClient`, `credentials`, `keyFilename`, gRPC settings); a login given here wins over the
 * credentials of the options. The project, the app profile and the endpoint are the options'.
 */
export type WidecolumnBigtableNative = Omit<
  BigtableOptions,
  'projectId' | 'appProfileId' | 'apiEndpoint'
>;

/**
 * The setup of `WidecolumnBigtable`: `.configure(...)`, `.native(...)` with the client options of
 * `@google-cloud/bigtable`, `.attach()`.
 */
export class WidecolumnBigtableSetup extends WidecolumnSetup<
  WidecolumnBigtable,
  WidecolumnBigtableOptions,
  WidecolumnBigtableOptions,
  WidecolumnBigtableNative
> {}

/** The keys of the client's options that the options of the connection set. */
const OWN_KEYS = ['projectId', 'appProfileId', 'apiEndpoint'] as const;

/** The keys of the client's options that log in; one of them wins over the credential options. */
const LOGIN_KEYS = ['authClient', 'credentials', 'keyFilename'] as const;

/** A filter of `@google-cloud/bigtable`, in its object form. */
type Filter = Record<string, unknown> | Filter[];

/** The cells of a row as `@google-cloud/bigtable` gives them with `decode: false`. */
type RowData = Record<string, Record<string, { value: Uint8Array | string | number }[]>>;

/** The gRPC status codes of Google's APIs. */
const CODES: Readonly<Record<number, WidecolumnErrorClass>> = {
  1: WidecolumnUnavailableError, // cancelled
  3: WidecolumnQueryError, // invalid argument: an unknown family, a value too large
  4: WidecolumnTimeoutError, // deadline exceeded
  5: WidecolumnQueryError, // not found: an unknown table
  6: WidecolumnQueryError, // already exists
  7: WidecolumnAuthenticationError, // permission denied
  8: WidecolumnQuotaError, // resource exhausted
  9: WidecolumnQueryError, // failed precondition
  10: WidecolumnTimeoutError, // aborted: the server gave this operation up
  11: WidecolumnQueryError, // out of range
  14: WidecolumnUnavailableError, // unavailable
  16: WidecolumnAuthenticationError, // unauthenticated
};

/** The characters RE2 reads as syntax. */
const RE2_SYNTAX = /[\\^$.|?*+()[\]{}]/g;

/**
 * Google Cloud Bigtable on `@google-cloud/bigtable`:
 * `WidecolumnBigtable.create().configure(WIDECOLUMN_BIGTABLE_CONFIG).attach()` reads
 * `WIDECOLUMN_BIGTABLE_*`, `.configure({ projectId, instanceId })` takes the options. `native` is
 * the instance. Families keep one version of a cell (the garbage collection rule of
 * `createTable`), and reads take the latest one. A `put` is one atomic mutation of the row.
 */
export class WidecolumnBigtable extends WidecolumnBase<Instance, WidecolumnBigtableOptions> {
  private readonly _library: WidecolumnBigtableNative;

  /** The setup of a Bigtable connection. */
  static create(name?: string): WidecolumnBigtableSetup {
    return new WidecolumnBigtableSetup(
      name,
      (settings, n, library, hooks) => new WidecolumnBigtable(n, settings, library, hooks),
      WidecolumnBigtableConfig,
    );
  }

  protected constructor(
    name: string,
    settings: WidecolumnSettings<WidecolumnBigtableOptions, WidecolumnBigtableOptions>,
    library: WidecolumnBigtableNative | undefined,
    hooks?: HookSet<WidecolumnHook>,
  ) {
    super('bigtable', name, settings, library, hooks);
    this._library = library ?? {};
    // Options given in code are checked at attach; a config section when it is read.
    if ('options' in settings) {
      this._checkTransport(settings.options);
    }
  }

  /**
   * The options of the config, checked by the transport policy when they are read (at start).
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  protected override toOptions(values: WidecolumnBigtableOptions): WidecolumnBigtableOptions {
    this._checkTransport(values);
    return values;
  }

  /**
   * Reports another endpoint to the transport policy of `@leyyo/core` (common-1660): the library
   * opens an `apiEndpoint`, or the `BIGTABLE_EMULATOR_HOST` it reads itself, without TLS, so it goes
   * only on loopback (the emulator) or with an exception (`insecure`). Google's own endpoint, the
   * default, has TLS and is not reported.
   * @throws {DeveloperError} `leyyo.core.transport.refused`, `leyyo.core.transport.no-reason`.
   */
  private _checkTransport(options: WidecolumnBigtableOptions): void {
    const endpoint = options.apiEndpoint ?? process.env['BIGTABLE_EMULATOR_HOST'];
    if (endpoint === undefined || endpoint === '') {
      return;
    }
    transportPolicy.check({
      kind: 'bigtable',
      name: this.name,
      address: endpoint,
      tls: 'none',
      // The library sends no login over an endpoint without TLS; the rows still travel.
      hasCredentials: false,
      insecure: options.insecure,
      setting:
        'WIDECOLUMN_BIGTABLE_API_ENDPOINT or BIGTABLE_EMULATOR_HOST (loopback only), or WIDECOLUMN_BIGTABLE_INSECURE_REASON',
    });
  }

  /** The call options of every request: the timeout of the options. */
  private get _gax(): { timeout: number } | undefined {
    const timeoutMs = this.timeoutMs;
    return timeoutMs === undefined ? undefined : { timeout: timeoutMs };
  }

  /**
   * Loads `@google-cloud/bigtable`, makes the client and checks the instance. The login is the one of `.native(...)` (`authClient`,
   * `credentials`, `keyFilename`) when it gives one, else the credentials of `@leyyo/cloud-gcp`
   * when the options name a source, else Application Default Credentials; never one on the
   * emulator (`BIGTABLE_EMULATOR_HOST`).
   * @throws {DeveloperError} `leyyo.cloud.gcp.invalid-credentials` when `credentialsJson` is not a
   * JSON object.
   */
  protected async open(): Promise<Instance> {
    const options = this.resolved();
    const { projectId, instanceId, appProfileId, apiEndpoint } = options;
    this.warnOverridden(this._library, OWN_KEYS);
    // Read by name: the library marks `credentials` and `keyFilename` deprecated, yet they still log in.
    const hasOwnLogin = LOGIN_KEYS.some(
      (i) => (this._library as Record<string, unknown>)[i] !== undefined,
    );
    const isEmulator = process.env['BIGTABLE_EMULATOR_HOST'] !== undefined;
    const login =
      hasOwnLogin || isEmulator || !gcpCredentials.hasSource(options)
        ? {}
        : {
            // google-gax nests its own google-auth-library, so the class types differ; the client is duck typed.
            authClient: (await (
              await gcpCredentials.authOf(options)
            ).getClient()) as unknown as NonNullable<BigtableOptions['authClient']>,
          };
    const client: BigtableOptions = {
      ...this._library,
      ...login,
      ...(projectId === undefined ? {} : { projectId }),
      ...(appProfileId === undefined ? {} : { appProfileId }),
      ...(apiEndpoint === undefined ? {} : { apiEndpoint }),
    };
    const { Bigtable } = await import('@google-cloud/bigtable');
    const instance = new Bigtable(client).instance(instanceId);
    try {
      await this.check(instance);
    } catch (e) {
      await closing.quietly(() => instance.bigtable.close(), {
        area: 'widecolumn',
        tech: 'bigtable',
        what: 'bigtable',
      });
      throw e;
    }
    return instance;
  }

  protected async shut(native: Instance): Promise<void> {
    await native.bigtable.close();
  }

  protected async check(native: Instance): Promise<void> {
    await native.getTables({ view: 'name', pageSize: 1, ...this._gaxOption() });
  }

  protected async makeTable(
    native: Instance,
    table: string,
    families: readonly string[],
  ): Promise<void> {
    try {
      await native.createTable(table, {
        families: families.map((name) => ({ name, rule: { versions: 1 } })),
        ...this._gaxOption(),
      });
    } catch (e) {
      if (this._codeOf(e) !== 6) {
        throw e;
      }
    }
  }

  protected async removeTable(native: Instance, table: string): Promise<void> {
    try {
      await native.table(table).delete(this._gax);
    } catch (e) {
      if (this._codeOf(e) !== 5) {
        throw e;
      }
    }
  }

  protected async readRow(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<WidecolumnRawRow | undefined> {
    const [rows] = await native.table(table).getRows({
      keys: [key],
      filter: this._filterOf(columns),
      decode: false,
      ...this._gaxOption(),
    });
    const row = rows[0];
    return row === undefined ? undefined : this._rowOf(row);
  }

  protected override async readRows(
    native: Instance,
    table: string,
    keys: readonly string[],
    columns: readonly WidecolumnColumn[],
  ): Promise<readonly WidecolumnRawRow[]> {
    // One ReadRows call with the keys; a key without cells gives no row.
    const [rows] = await native.table(table).getRows({
      keys: [...keys],
      filter: this._filterOf(columns),
      decode: false,
      ...this._gaxOption(),
    });
    return rows.map((r) => this._rowOf(r));
  }

  protected async writeRow(
    native: Instance,
    table: string,
    key: string,
    cells: WidecolumnRawCells,
  ): Promise<void> {
    await native
      .table(table)
      .mutate({ key, data: this._dataOf(cells), method: 'insert' }, this._gaxOption());
  }

  protected override async writeRows(
    native: Instance,
    table: string,
    rows: readonly { readonly key: string; readonly cells: WidecolumnRawCells }[],
  ): Promise<void> {
    // One MutateRows call; each row's mutation is atomic, the rows are not.
    await native.table(table).mutate(
      rows.map((r) => ({ key: r.key, data: this._dataOf(r.cells), method: 'insert' })),
      this._gaxOption(),
    );
  }

  protected async writeRowIf(
    native: Instance,
    table: string,
    key: string,
    check: WidecolumnRawCheck,
    cells: WidecolumnRawCells,
  ): Promise<boolean> {
    const insert = { method: 'insert', data: this._dataOf(cells) };
    const row = native.table(table).row(key);
    if (check.value === undefined) {
      // The predicate matches when the cell exists; the cells go in only when it does not.
      const [matched] = await row.filter(this._checkFilterOf(check), {
        onNoMatch: [insert],
        ...this._gaxOption(),
      });
      return matched !== true;
    }
    const [matched] = await row.filter(this._checkFilterOf(check), {
      onMatch: [insert],
      ...this._gaxOption(),
    });
    return matched === true;
  }

  /** In the database: one `ReadModifyWriteRow` adds `by` to the 64-bit big-endian cell. */
  protected override async incrementCell(
    native: Instance,
    table: string,
    key: string,
    cell: { readonly family: string; readonly qualifier: string },
    by: bigint,
  ): Promise<bigint> {
    const { family, qualifier } = cell;
    if (by === 0n) {
      // A rule of 0 reaches the server as no rule at all, which it refuses: read the cell instead.
      const row = await this.readRow(native, table, key, [{ family, qualifier }]);
      return this.counterOf(row?.cells[family]?.[qualifier], family, qualifier);
    }
    let response: CreateRulesResponse[0];
    try {
      [response] = await native
        .table(table)
        .row(key)
        .createRules({ column: `${family}:${qualifier}`, increment: Number(by) }, this._gax);
    } catch (e) {
      // A cell of other than 8 bytes: Bigtable answers FAILED_PRECONDITION, mapped to
      // WidecolumnQueryError; its emulator UNKNOWN ("increment on non-64-bit value").
      if (this._codeOf(e) === 2 && e instanceof Error && e.message.includes('non-64-bit')) {
        throw WidecolumnQueryError.from(e, {
          connection: this.name,
          driver: this.tech,
          op: 'increment',
          column: `${family}:${qualifier}`,
        });
      }
      throw e;
    }
    const value = response.row?.families
      ?.find((f) => f.name === family)
      ?.columns?.find((c) => Buffer.from(c.qualifier ?? '').toString('utf8') === qualifier)
      ?.cells?.[0]?.value;
    return this.counterOf(
      value === undefined || value === null ? undefined : Uint8Array.from(Buffer.from(value)),
      family,
      qualifier,
    );
  }

  protected async removeRowIf(
    native: Instance,
    table: string,
    key: string,
    check: WidecolumnRawCheck & { readonly value: Uint8Array },
    columns: readonly WidecolumnColumn[],
  ): Promise<boolean> {
    const remove =
      columns.length === 0
        ? { method: 'delete' }
        : {
            method: 'delete',
            data: columns.map((c) =>
              c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`,
            ),
          };
    const [matched] = await native
      .table(table)
      .row(key)
      .filter(this._checkFilterOf(check), { onMatch: [remove], ...this._gaxOption() });
    return matched === true;
  }

  protected async removeRow(
    native: Instance,
    table: string,
    key: string,
    columns: readonly WidecolumnColumn[],
  ): Promise<void> {
    const row = native.table(table).row(key);
    if (columns.length === 0) {
      await row.delete(this._gax);
      return;
    }
    await row.deleteCells(
      columns.map((c) => (c.qualifier === undefined ? c.family : `${c.family}:${c.qualifier}`)),
      this._gax,
    );
  }

  protected async scanRows(
    native: Instance,
    table: string,
    range: WidecolumnRange,
  ): Promise<WidecolumnRawRow[]> {
    const { prefix, start, end, after, limit, columns } = range;
    // A prefix and a range would be two ranges of the library (their union), so a prefix with
    // `after` becomes one range: after the key, before the first key past the prefix.
    const isRange = start !== undefined || end !== undefined || after !== undefined;
    const last = prefix === undefined ? end : this._after(prefix);
    const [rows] = await native.table(table).getRows({
      ...(prefix === undefined || after !== undefined ? {} : { prefix }),
      ...(!isRange
        ? {}
        : {
            ranges: [
              {
                ...(after !== undefined
                  ? { start: { value: after, inclusive: false } }
                  : start === undefined
                    ? {}
                    : { start: { value: start, inclusive: true } }),
                ...(last === undefined ? {} : { end: { value: last, inclusive: false } }),
              },
            ],
          }),
      limit,
      filter: this._filterOf(columns),
      decode: false,
      ...this._gaxOption(),
    });
    return rows.map((r) => this._rowOf(r));
  }

  protected errorClassOf(e: unknown): WidecolumnErrorClass | undefined {
    const code = this._codeOf(e);
    return code === undefined ? undefined : CODES[code];
  }

  /** `gaxOptions` with the timeout of the connection, when it has one. */
  private _gaxOption(): { gaxOptions?: { timeout: number } } {
    return this._gax === undefined ? {} : { gaxOptions: this._gax };
  }

  /** The latest cell of every column, of the columns asked for when there are any. */
  private _filterOf(columns: readonly WidecolumnColumn[]): Filter {
    const latest: Filter = { column: { cellLimit: 1 } };
    if (columns.length === 0) {
      return latest;
    }
    // A chain is an array; the columns are joined by interleave.
    const each = columns.map(({ family, qualifier }): Filter[] => {
      const byFamily = { family: `^${this._literal(family)}$` };
      return qualifier === undefined
        ? [byFamily]
        : [byFamily, { column: `^${this._literal(qualifier)}$` }];
    });
    const [first] = each;
    return each.length === 1 && first !== undefined
      ? [...first, latest]
      : [{ interleave: each }, latest];
  }

  /** The cells of a write in the form of the library's mutations. */
  private _dataOf(cells: WidecolumnRawCells): Record<string, Record<string, Buffer>> {
    const data: Record<string, Record<string, Buffer>> = {};
    for (const [family, values] of cells) {
      data[family] = {};
      for (const [qualifier, value] of values) {
        data[family][qualifier] = Buffer.from(value);
      }
    }
    return data;
  }

  /**
   * The predicate of a conditional write: the latest cell of the checked column, and its value when
   * the check has one. The library escapes a `Buffer` value into an RE2 pattern of its bytes, and
   * Bigtable matches a value pattern against the whole value.
   */
  private _checkFilterOf(check: WidecolumnRawCheck): Filter {
    const cell: Filter[] = [
      { family: `^${this._literal(check.family)}$` },
      { column: `^${this._literal(check.qualifier)}$` },
      { column: { cellLimit: 1 } },
    ];
    return check.value === undefined
      ? cell
      : [...cell, { value: { value: Buffer.from(check.value) } }];
  }

  /** A name as an RE2 pattern that matches only itself. */
  private _literal(name: string): string {
    return name.replace(RE2_SYNTAX, '\\$&');
  }

  /** A row of the library as a row of the base. */
  /** The first key after every key that starts with `prefix`, as the library builds it. */
  private _after(prefix: string): string {
    const last = prefix.charCodeAt(prefix.length - 1);
    return `${prefix.slice(0, -1)}${String.fromCharCode(last + 1)}`;
  }

  private _rowOf(row: Row): WidecolumnRawRow {
    const cells: Record<string, Record<string, Uint8Array>> = {};
    for (const [family, qualifiers] of Object.entries(row.data as RowData)) {
      for (const [qualifier, versions] of Object.entries(qualifiers)) {
        const value = versions[0]?.value;
        if (value === undefined) {
          continue;
        }
        cells[family] ??= {};
        cells[family][qualifier] = this._bytesOf(value);
      }
    }
    const id: unknown = row.id;
    const key = typeof id === 'string' ? id : new TextDecoder().decode(id as Uint8Array);
    return { key, cells };
  }

  /**
   * The bytes of a cell as the library gives them. With `decode: false` it still turns every cell
   * of 8 bytes into a number when the bytes hold a safe integer (`Mutation.convertFromBytes`,
   * `isPossibleNumber`), the signed big-endian 64-bit integer of a counter; those 8 bytes are
   * written back as they were.
   */
  private _bytesOf(value: string | number | Uint8Array): Uint8Array {
    if (typeof value === 'string') {
      return new TextEncoder().encode(value);
    }
    if (typeof value === 'number') {
      const bytes = new Uint8Array(8);
      new DataView(bytes.buffer).setBigInt64(0, BigInt(value), false);
      return bytes;
    }
    return new Uint8Array(value);
  }

  /**
   * The gRPC status code of an error of the library; for a failed mutation (`PartialFailureError`)
   * that of its first entry.
   */
  private _codeOf(e: unknown): number | undefined {
    if (typeof e !== 'object' || e === null) {
      return undefined;
    }
    if ('code' in e && typeof e.code === 'number') {
      return e.code;
    }
    if ('errors' in e && Array.isArray(e.errors)) {
      return this._codeOf((e.errors as unknown[])[0]);
    }
    return undefined;
  }
}
