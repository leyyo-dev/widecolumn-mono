/** The smallest and the largest value a counter cell holds: a signed 64-bit integer. */
const MIN = -(2n ** 63n);
const MAX = 2n ** 63n - 1n;

/**
 * The bytes of a counter cell, as `increment` writes them: a signed 64-bit integer, big-endian
 * (two's complement), the form Bigtable's `ReadModifyWriteRow` and HBase's `Bytes.toBytes(long)`
 * use, so a counter written by another client of the same table reads the same.
 */
export interface WidecolumnCounter {
  /** The 8 bytes of `value`; `undefined` when it does not fit in a signed 64-bit integer. */
  encode(value: bigint): Uint8Array | undefined;
  /** The value of a counter cell; `undefined` when the cell does not hold 8 bytes. */
  decode(bytes: Uint8Array): bigint | undefined;
}

class WidecolumnCounterImpl implements WidecolumnCounter {
  encode(value: bigint): Uint8Array | undefined {
    if (value < MIN || value > MAX) {
      return undefined;
    }
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigInt64(0, value, false);
    return bytes;
  }

  decode(bytes: Uint8Array): bigint | undefined {
    if (bytes.byteLength !== 8) {
      return undefined;
    }
    return new DataView(bytes.buffer, bytes.byteOffset, 8).getBigInt64(0, false);
  }
}

/** Encodes and decodes the cells of `increment`. */
export const widecolumnCounter: WidecolumnCounter = new WidecolumnCounterImpl();
