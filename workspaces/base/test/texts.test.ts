import { describe, test } from 'vitest';
import { strict as assert } from 'node:assert';
import { testMatch } from '@leyyo/core/testing';
import {
  WidecolumnAuthenticationError,
  WidecolumnDatabaseError,
  WidecolumnQueryError,
  WidecolumnQuotaError,
  WidecolumnTimeoutError,
  WidecolumnUnavailableError,
} from '@leyyo/widecolumn';
import en from '../src/assets/i18n/en.json' with { type: 'json' };

// Every exported error class has an en text (the leyyo `txt` rule); the package has no literals.
const texts = en as Record<string, Record<string, string> | undefined>;

describe('en texts', () => {
  test('[widecolumn-t95] every error class has a text', () => {
    const errors = texts['leyyo.widecolumn.error'] ?? {};
    const classes = [
      WidecolumnAuthenticationError,
      WidecolumnDatabaseError,
      WidecolumnQueryError,
      WidecolumnQuotaError,
      WidecolumnTimeoutError,
      WidecolumnUnavailableError,
    ];
    for (const cls of classes) {
      assert.equal(typeof errors[cls.name], 'string', cls.name);
    }
    testMatch.same(Object.keys(errors).sort(), classes.map((c) => c.name).sort());
  });
});
