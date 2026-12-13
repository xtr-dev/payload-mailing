/**
 * Who a dev-app user is to the access rules in dev/payload.config.ts.
 *
 * - `admin` manages the mailing collections and can read `payload-jobs`.
 * - `editor` manages the mailing collections but cannot read `payload-jobs`,
 *   which is what every user of a host is that left Payload's default jobs
 *   access (nobody reads) in place.
 * - `viewer` can only read emails.
 */
export type DevRole = 'admin' | 'editor' | 'viewer'

export const devUser = {
  email: 'dev@payloadcms.com',
  password: 'test',
  firstName: 'Dev',
  lastName: 'User',
  role: 'admin' as DevRole,
}

export const editorUser = {
  email: 'editor@payloadcms.com',
  password: 'test',
  firstName: 'Edith',
  lastName: 'Editor',
  role: 'editor' as DevRole,
}

export const viewerUser = {
  email: 'viewer@payloadcms.com',
  password: 'test',
  firstName: 'Vera',
  lastName: 'Viewer',
  role: 'viewer' as DevRole,
}
