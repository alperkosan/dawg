/** Where the line of the window stands: limitOf() of public/worklets/deesser/ess.js, which a page module cannot import. */
export const lineOf = {
  db: (amount) => 10 - 32 * amount,
  amount: (db) => Math.min(1, Math.max(0, (10 - db) / 32)),
};
