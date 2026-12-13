/**
 * Returns the jobs of an email (the value of its `jobs` field) as the text
 * the admin panel shows: the job ids joined with a comma and a space.
 *
 * The value holds ids when the email was read without `depth`, which is how
 * the admin panel reads it, and job documents when it was read with `depth`
 * by a user who can read the jobs collection. Both give the id. Anything
 * else, such as the `null` of an email that was read without the field,
 * gives an empty string.
 */
export const formatJobIds = (value: unknown): string => {
  if (!Array.isArray(value)) {
    return ''
  }
  return value
    .map((job: unknown) => (typeof job === 'object' && job !== null ? (job as { id?: unknown }).id : job))
    .filter((id): id is number | string => typeof id === 'number' || (typeof id === 'string' && id !== ''))
    .join(', ')
}
