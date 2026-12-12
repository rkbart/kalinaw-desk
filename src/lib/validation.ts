/** Thrown by services; forms show `fields[name]` next to each input and `message` at the top. */
export class ValidationError extends Error {
  name = 'ValidationError';
  constructor(public fields: Record<string, string>) {
    super(Object.values(fields)[0] ?? 'Please check the highlighted fields.');
  }
}

/** check({ name: !name.trim() && 'Name is required' }) — every truthy value is an error message. */
export function check(rules: Record<string, string | false | null | undefined | 0>) {
  const fields = Object.fromEntries(Object.entries(rules).filter(([, v]) => v)) as Record<string, string>;
  if (Object.keys(fields).length) throw new ValidationError(fields);
}
