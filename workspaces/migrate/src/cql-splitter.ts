/**
 * The statements of a CQL file: cut at the `;` that ends each, outside quotes (`'...'`,
 * `"..."`), `$$` strings and comments (`--`, `//`, `/* ... *\/`); a `BEGIN ... BATCH` runs to its
 * `APPLY BATCH` as one statement. Empty statements and comments alone are left out.
 */
export interface CqlSplitter {
  /** The statements of a CQL text, without their final `;`. */
  split(text: string): string[];
}

class CqlSplitterImpl implements CqlSplitter {
  split(text: string): string[] {
    const statements: string[] = [];
    let current = '';
    let index = 0;
    const push = (): void => {
      const statement = current.trim();
      if (statement !== '' && !this._isComment(statement)) {
        statements.push(statement);
      }
      current = '';
    };
    while (index < text.length) {
      const rest = text.slice(index);
      const quoted = /^('(?:[^']|'')*'|"(?:[^"]|"")*"|\$\$[\s\S]*?\$\$)/.exec(rest);
      const comment = /^(--[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\/)/.exec(rest);
      const token = quoted?.[0] ?? comment?.[0];
      if (token !== undefined) {
        current += token;
        index += token.length;
        continue;
      }
      const char = text[index] ?? '';
      if (char === ';' && !this._isInBatch(current)) {
        push();
      } else {
        current += char;
      }
      index++;
    }
    push();
    return statements;
  }

  /** Whether a statement so far opened a batch that it has not applied yet. */
  private _isInBatch(statement: string): boolean {
    const code = statement.replace(
      /'(?:[^']|'')*'|"(?:[^"]|"")*"|--[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,
      ' ',
    );
    return /^\s*BEGIN\b/i.test(code) && !/\bAPPLY\s+BATCH\s*$/i.test(code);
  }

  /** Whether a piece of text is comments only. */
  private _isComment(statement: string): boolean {
    return statement.replace(/--[^\n]*|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, '').trim() === '';
  }
}

/** The statements of a CQL file. */
export const cqlSplitter: CqlSplitter = new CqlSplitterImpl();
