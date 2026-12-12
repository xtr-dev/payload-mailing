import { describe, expect, test, vi } from 'vitest'

import { processEmailJob } from './processEmailJob.js'

const run = async (input: Record<string, unknown>) => {
  const processEmailItem = vi.fn().mockResolvedValue(undefined)
  const req = { payload: { mailing: { service: { processEmailItem } } } }
  await processEmailJob.handler({ input, req } as never)
  return { processEmailItem, req }
}

// The fourth argument is the job run's request, which the service hands on to
// `resolveSendTimeVariables` and `beforeSend`.
describe('process-email job', () => {
  test('claims the email for the attempt count in its input', async () => {
    const { processEmailItem, req } = await run({ attempts: 1, emailId: '7' })
    expect(processEmailItem).toHaveBeenCalledWith('7', 'pending', 1, { req })
  })

  test('a count of 0 is passed on, not treated as absent', async () => {
    const { processEmailItem, req } = await run({ attempts: 0, emailId: '7' })
    expect(processEmailItem).toHaveBeenCalledWith('7', 'pending', 0, { req })
  })

  test('a job without a count (queued by an earlier version or by host code) claims on status alone', async () => {
    const { processEmailItem, req } = await run({ emailId: '7' })
    expect(processEmailItem).toHaveBeenCalledWith('7', 'pending', undefined, { req })
  })
})
