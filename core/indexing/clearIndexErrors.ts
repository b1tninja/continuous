// Errors that mean the on-disk index is damaged, so the indexer clears it and
// starts again. Errors such as SQLITE_BUSY are left out on purpose: they are
// temporary and clearing the index for them would throw away good work.
export const ERRORS_TO_CLEAR_INDEXES_ON: RegExp[] = [
  /Invalid argument error: Values length \d+ is less than the length \(\d+\) multiplied by the value size \(\d+\)/,
  /SQLITE_CONSTRAINT/,
  /SQLITE_ERROR/,
  /SQLITE_CORRUPT/,
  /SQLITE_IOERR/,
  /SQLITE_FULL/,
];

export function shouldClearIndexesOn(message: string): boolean {
  return ERRORS_TO_CLEAR_INDEXES_ON.some((regex) => regex.test(message));
}
