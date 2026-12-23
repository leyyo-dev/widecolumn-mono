import type { ProviderFactory } from '@leyyo/core';
import {
  HttpClientProvider,
  HttpClientSetup,
  type HttpClientReply,
  type HttpClientRequest,
  type HttpClientSetupOptions,
} from '@leyyo/http';

/** A version of a cell of the fake server. */
interface FakeVersion {
  readonly value: Uint8Array;
  readonly timestamp: number;
}

/** A family of the fake server: `VERSIONS` and `TTL` (seconds) of its schema. */
interface FakeFamily {
  readonly versions: number;
  readonly ttl: number | undefined;
}

/**
 * A table of the fake server: its families, and its rows by key with the versions of each cell by
 * `family:qualifier`, the newest first.
 */
interface FakeTable {
  readonly families: Map<string, FakeFamily>;
  readonly rows: Map<string, Map<string, FakeVersion[]>>;
}

/** A cell of the REST server's JSON. */
interface JsonCell {
  column: string;
  $: string;
  timestamp?: number;
}

/** A cell set of the REST server's JSON. */
interface CellSet {
  Row?: { key: string; Cell?: JsonCell[] }[];
}

/** A request as the fake keeps it: a streamed body read whole. */
type WholeRequest = HttpClientRequest & { readonly body?: Uint8Array };

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * An http-client provider that answers like the HBase REST server, from tables in memory: the
 * schema, rows by key, cells by column, the stateless scanner. Like HBase it keeps the newest
 * `VERSIONS` of a cell by timestamp (a write with the timestamp of a version replaces it), reads
 * the latest one unless `?v=` asks for more, and never reads a cell past the `TTL` of its family.
 * What it does not know answers 400.
 */
export class FakeHbaseServer extends HttpClientProvider<undefined> {
  readonly native = undefined;
  /** The requests it got. */
  readonly sent: WholeRequest[] = [];
  /** The tables by name. */
  readonly tables = new Map<string, FakeTable>();
  /** When set, the next request answers it. */
  next: { status: number; text: string } | undefined;

  static create(): HttpClientSetup<FakeHbaseServer> {
    const factory: ProviderFactory<FakeHbaseServer, HttpClientSetupOptions> = (o, n) =>
      new FakeHbaseServer(n, o);
    return new HttpClientSetup(undefined, factory);
  }

  protected constructor(name: string | undefined, options: Readonly<HttpClientSetupOptions>) {
    super('fake-hbase', name, options.client);
  }

  async send(given: HttpClientRequest): Promise<HttpClientReply> {
    const request = await this.wholeBody(given);
    this.sent.push(request);
    const next = this.next;
    this.next = undefined;
    return next === undefined ? this._answer(request) : this._text(next.status, next.text);
  }

  /** The answer of the server to a request. */
  private _answer(request: WholeRequest): HttpClientReply {
    const url = new URL(request.url);
    const raw = url.pathname.split('/').filter((s) => s !== '');
    const [rawTable, rawRow, rawColumns] = raw;
    if (rawTable === 'version') {
      return this._json(200, { Version: 'fake' });
    }
    if (rawTable === undefined || rawRow === undefined) {
      return this._text(400, 'Bad request');
    }
    const name = decodeURIComponent(rawTable);
    const table = this.tables.get(name);
    if (rawRow === 'schema') {
      return this._schema(request, name, table);
    }
    if (table === undefined) {
      return this._text(404, 'Not found\n\norg.apache.hadoop.hbase.TableNotFoundException');
    }
    if (rawRow.endsWith('*')) {
      return this._scan(table, decodeURIComponent(rawRow.slice(0, -1)), url.searchParams);
    }
    const key = decodeURIComponent(rawRow);
    const columns = rawColumns?.split(',').map((c) => decodeURIComponent(c)) ?? [];
    if (request.method === 'GET') {
      return this._get(table, key, columns, Number(url.searchParams.get('v') ?? '1'));
    }
    const check = url.searchParams.get('check');
    if (request.method === 'PUT' && check !== null) {
      return this._checkAnd(table, key, check, request.body);
    }
    if (request.method === 'PUT') {
      return this._put(table, request.body);
    }
    return request.method === 'DELETE'
      ? this._delete(table, key, columns)
      : this._text(400, 'Bad request');
  }

  private _schema(
    request: WholeRequest,
    name: string,
    table: FakeTable | undefined,
  ): HttpClientReply {
    if (request.method === 'PUT') {
      const body = JSON.parse(decoder.decode(request.body)) as {
        ColumnSchema: { name: string; VERSIONS?: string; TTL?: string }[];
      };
      this.tables.set(name, {
        families: new Map(
          body.ColumnSchema.map((c) => [
            c.name,
            {
              versions: Number(c.VERSIONS ?? '1'),
              ttl: c.TTL === undefined ? undefined : Number(c.TTL),
            },
          ]),
        ),
        rows: new Map(),
      });
      return this._text(201, '');
    }
    if (table === undefined) {
      return this._text(404, 'Not found');
    }
    if (request.method === 'DELETE') {
      this.tables.delete(name);
      return this._text(200, '');
    }
    return this._json(200, {
      name,
      ColumnSchema: [...table.families.keys()].map((f) => ({ name: f })),
    });
  }

  private _get(
    table: FakeTable,
    key: string,
    columns: readonly string[],
    versions: number,
  ): HttpClientReply {
    const row = table.rows.get(key);
    const cells = row === undefined ? [] : this._cellsOf(table, row, columns, versions);
    return cells.length === 0
      ? this._text(404, 'Not found')
      : this._json(200, { Row: [{ key: this._b64(key), Cell: cells }] });
  }

  private _put(table: FakeTable, body: Uint8Array | undefined): HttpClientReply {
    const cellSet = JSON.parse(decoder.decode(body)) as CellSet;
    for (const row of cellSet.Row ?? []) {
      for (const cell of row.Cell ?? []) {
        const family = this._text64(cell.column).split(':')[0] ?? '';
        if (!table.families.has(family)) {
          return this._text(
            404,
            'Not found\n\norg.apache.hadoop.hbase.regionserver.NoSuchColumnFamilyException',
          );
        }
      }
      const key = this._text64(row.key);
      const stored = table.rows.get(key) ?? new Map<string, FakeVersion[]>();
      for (const cell of row.Cell ?? []) {
        const column = this._text64(cell.column);
        const timestamp = cell.timestamp ?? Date.now();
        const versions = this._liveOf(table, column, stored.get(column) ?? [])
          .filter((v) => v.timestamp !== timestamp)
          .concat({ value: Buffer.from(cell.$, 'base64'), timestamp })
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, table.families.get(column.split(':')[0] ?? '')?.versions ?? 1);
        stored.set(column, versions);
      }
      table.rows.set(key, stored);
    }
    return this._text(200, '');
  }

  /**
   * Check-and-put and check-and-delete as HBase's REST server does them: one row, the last cell is
   * the cell to compare (an empty value matches a missing or empty cell); 304 when it differs.
   */
  private _checkAnd(
    table: FakeTable,
    key: string,
    check: string,
    body: Uint8Array | undefined,
  ): HttpClientReply {
    const cellSet = JSON.parse(decoder.decode(body)) as CellSet;
    const cells = cellSet.Row?.[0]?.Cell ?? [];
    const last = cells.at(-1);
    if (cellSet.Row?.length !== 1 || last === undefined) {
      return this._text(400, 'Bad request: Number of rows specified is not 1.');
    }
    const column = this._text64(last.column);
    if (!column.includes(':')) {
      return this._text(400, 'Bad request: Column incorrectly specified.');
    }
    const rest = cells.slice(0, -1);
    if (check === 'put') {
      if (rest.length === 0 || !rest.some((c) => c.column === last.column)) {
        return this._text(400, 'Bad request: The column to put and check do not match.');
      }
    } else if (check !== 'delete') {
      return this._text(400, 'Bad request: Invalid check value');
    }
    const now = this._liveOf(table, column, table.rows.get(key)?.get(column) ?? [])[0]?.value;
    const expected = Buffer.from(last.$, 'base64');
    const holds =
      expected.length === 0
        ? now === undefined || now.length === 0
        : now !== undefined && Buffer.compare(Buffer.from(now), expected) === 0;
    if (!holds) {
      return this._text(304, check === 'put' ? 'Value not Modified' : ' Delete check failed.');
    }
    if (check === 'put') {
      return this._put(
        table,
        encoder.encode(JSON.stringify({ Row: [{ key: this._b64(key), Cell: rest }] })),
      );
    }
    // One cell alone deletes that cell; otherwise the cells before the last are deleted.
    const targets = rest.length === 0 ? [column] : rest.map((c) => this._text64(c.column));
    const row = table.rows.get(key);
    if (row !== undefined) {
      for (const c of [...row.keys()].filter((c) => this._matches(c, targets))) {
        row.delete(c);
      }
      if (row.size === 0) {
        table.rows.delete(key);
      }
    }
    return this._text(200, '');
  }

  private _delete(table: FakeTable, key: string, columns: readonly string[]): HttpClientReply {
    const row = table.rows.get(key);
    if (row === undefined) {
      return this._text(404, 'Not found');
    }
    if (columns.length === 0) {
      table.rows.delete(key);
      return this._text(200, '');
    }
    const [column = ''] = columns;
    const matched = [...row.keys()].filter((c) => this._matches(c, [column]));
    if (matched.length === 0) {
      return this._text(404, 'Not found');
    }
    for (const c of matched) {
      row.delete(c);
    }
    if (row.size === 0) {
      table.rows.delete(key);
    }
    return this._text(200, '');
  }

  /**
   * The stateless scanner as HBase 2.1.2 answers (checked on a real server, 2026-12-23): the
   * prefix of the path (`/<table>/<prefix>*`) is only the first row when there is no `startrow`,
   * never a filter, so the scan reads on past the keys of the prefix up to `endrow`; a range
   * without rows is an empty cell set with 200.
   */
  private _scan(table: FakeTable, prefix: string, query: URLSearchParams): HttpClientReply {
    const start = query.get('startrow') ?? (prefix === '' ? null : prefix);
    const end = query.get('endrow');
    const limit = Number(query.get('limit') ?? '1000');
    const columns = query.getAll('column');
    const keys = [...table.rows.keys()].sort((a, b) =>
      Buffer.compare(encoder.encode(a), encoder.encode(b)),
    );
    const before = (a: string, b: string): boolean =>
      Buffer.compare(encoder.encode(a), encoder.encode(b)) < 0;
    const rows: { key: string; Cell: { column: string; $: string }[] }[] = [];
    for (const key of keys) {
      if (
        rows.length >= limit ||
        (start !== null && before(key, start)) ||
        (end !== null && !before(key, end))
      ) {
        continue;
      }
      const cells = this._cellsOf(table, table.rows.get(key) ?? new Map(), columns, 1);
      if (cells.length > 0) {
        rows.push({ key: this._b64(key), Cell: cells });
      }
    }
    return this._json(200, { Row: rows });
  }

  /** The versions of a cell that are not past the `TTL` of its family, the newest first. */
  private _liveOf(
    table: FakeTable,
    column: string,
    versions: readonly FakeVersion[],
  ): FakeVersion[] {
    const ttl = table.families.get(column.split(':')[0] ?? '')?.ttl;
    return versions.filter((v) => ttl === undefined || v.timestamp + ttl * 1000 > Date.now());
  }

  /** The newest `versions` live cells of a row that match the columns, as JSON. */
  private _cellsOf(
    table: FakeTable,
    row: ReadonlyMap<string, readonly FakeVersion[]>,
    columns: readonly string[],
    versions: number,
  ): JsonCell[] {
    return [...row]
      .filter(([column]) => columns.length === 0 || this._matches(column, columns))
      .flatMap(([column, all]) =>
        this._liveOf(table, column, all)
          .slice(0, versions)
          .map((v) => ({
            column: this._b64(column),
            timestamp: v.timestamp,
            $: Buffer.from(v.value).toString('base64'),
          })),
      );
  }

  /** Whether `family:qualifier` is one of the columns, or in one of their families. */
  private _matches(column: string, columns: readonly string[]): boolean {
    return columns.some((c) => (c.includes(':') ? c === column : column.startsWith(`${c}:`)));
  }

  private _b64(text: string): string {
    return Buffer.from(text).toString('base64');
  }

  private _text64(base64: string): string {
    return Buffer.from(base64, 'base64').toString();
  }

  private _json(status: number, body: unknown): HttpClientReply {
    return {
      status,
      headers: { 'content-type': 'application/json' },
      body: encoder.encode(JSON.stringify(body)),
    };
  }

  private _text(status: number, text: string): HttpClientReply {
    return { status, headers: { 'content-type': 'text/plain' }, body: encoder.encode(text) };
  }
}
