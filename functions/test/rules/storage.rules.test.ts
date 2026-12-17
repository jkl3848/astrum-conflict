import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { getBytes, ref, uploadString } from 'firebase/storage'

const rules = readFileSync(fileURLToPath(new URL('../../../storage.rules', import.meta.url)), 'utf8')
let env: RulesTestEnvironment

beforeAll(async () => {
  env = await initializeTestEnvironment({ projectId: 'demo-astrum-rules', storage: { rules } })
  await env.withSecurityRulesDisabled(async (ctx) => {
    await uploadString(ref(ctx.storage(), 'art/card.png'), 'png-bytes')
    await uploadString(ref(ctx.storage(), 'other/file.txt'), 'secret')
  })
})

afterAll(async () => {
  await env?.cleanup()
})

describe('storage', () => {
  it('signed-in users can read art; unauthenticated visitors cannot', async () => {
    await assertSucceeds(getBytes(ref(env.authenticatedContext('u1').storage(), 'art/card.png')))
    await assertFails(getBytes(ref(env.unauthenticatedContext().storage(), 'art/card.png')))
  })

  it('nobody can upload art or touch other paths', async () => {
    await assertFails(uploadString(ref(env.authenticatedContext('u1').storage(), 'art/new.png'), 'x'))
    await assertFails(getBytes(ref(env.authenticatedContext('u1').storage(), 'other/file.txt')))
    await assertFails(uploadString(ref(env.authenticatedContext('u1').storage(), 'other/x.txt'), 'x'))
  })
})
