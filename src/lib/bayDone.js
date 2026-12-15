/* "Work completed": the tech taps it on the bay screen when the car is
   ready, so the front desk knows to check the customer out. It is its own
   small record per ticket, `sd:baydone:<orderId>`:
     { orderId, at, bayId, done }
   never a change to the ticket, which the desk may be editing (or may have
   posted already). Tapping again takes it back. Pure. */

export const isWorkDone = (rec, order) => !!(rec && order && rec.orderId === order.id && rec.done);

/* The record to save. Its time always moves forward, even when the
   tablet's clock runs behind, so the last tap is the one that counts. */
export function doneRecord(order, { now, bayId, done, prev }) {
  const at = Math.max(Number(now) || 0, ((prev && Number(prev.at)) || 0) + 1);
  return { orderId: order.id, at, bayId: bayId || null, done: !!done };
}

/* For the cashier's list: cars the bay has finished come first, in the
   order they were finished; the rest keep the order they were in. */
export function readyFirst(rows, doneMap, idOf = (r) => r.o.id) {
  const at = (r) => {
    const rec = (doneMap || {})[idOf(r)];
    return rec && rec.done ? Number(rec.at) || 1 : 0;
  };
  const ready = rows.filter((r) => at(r)).sort((a, b) => at(a) - at(b));
  return [...ready, ...rows.filter((r) => !at(r))];
}

/* Which of these records should the desk announce? Ones marked done since
   it last looked (`seen`: orderId → the `at` already handled), and recent
   enough to be news rather than history arriving late from a sync. */
export function newlyDone(doneMap, seen, now, maxAgeMs = 10 * 60000) {
  return Object.values(doneMap || {}).filter((r) => r && r.done && (Number(r.at) || 0) > ((seen || {})[r.orderId] || 0) && now - r.at < maxAgeMs && now - r.at > -maxAgeMs);
}
