// Add/remove a value in a Set held in React state: setX(toggleInSet(value)).
export const toggleInSet = (value) => (prev) => {
  const next = new Set(prev);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};

export const fmtTime = (ts) => (ts ? new Date(ts).toLocaleTimeString() : '—');
