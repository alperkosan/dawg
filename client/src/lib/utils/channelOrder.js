/** The instruments as the rack shows them. One the order does not know stands at the end. */
export function inRackOrder(instruments, order) {
  if (!order?.length) return instruments;
  const place = new Map(order.map((id, i) => [id, i]));
  const at = ({ id }) => place.get(id) ?? Infinity;
  return [...instruments].sort((a, b) => (at(a) === at(b) ? 0 : at(a) - at(b)));
}

/** The order with `ids` one place up (-1) or down (1), each past its neighbour. Those that stand at the end stay there. */
export function stepped(order, ids, by) {
  const next = by < 0 ? [...order] : [...order].reverse(), moving = new Set(ids);
  for (let i = 1; i < next.length; i++) if (moving.has(next[i]) && !moving.has(next[i - 1])) [next[i - 1], next[i]] = [next[i], next[i - 1]];
  return by < 0 ? next : next.reverse();
}

/** What both orders know, as in `wanted`. Channels that came since keep their place, those that went stay away. */
export function arranged(order, wanted) {
  const here = new Set(order), known = wanted.filter((id) => here.has(id)), its = new Set(known);
  return order.map((id) => (its.has(id) ? known.shift() : id));
}
