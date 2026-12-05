import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import vm from 'node:vm'

const sourceUrl = new URL('../index.js', import.meta.url)
const original = await readFile(sourceUrl, 'utf8')
const instrumented = original
  .replace("import { createHash } from 'node:crypto'", '')
  .replaceAll('export const ', 'const ')
  .replace('export function apply', 'function apply')
  + '\nglobalThis.__hostTest = { CACHE_TTL_MS, META_CACHE, cachedMetadata, storeMetadata, metadataOfItem, metadataFor, mappedReasoningLevel, reasoningBody, candidateReasoningLevels, effectiveReasoningEfforts }\n'

const context = {
  AbortSignal,
  Date,
  JSON,
  Map,
  Number,
  Object,
  Promise,
  Response,
  Set,
  String,
  URL,
  createHash,
  fetch: undefined,
}
context.globalThis = context
vm.runInNewContext(instrumented, context, { filename: 'index.js' })
const core = context.__hostTest

function piAdapter(model = {}) {
  const profile = {
    api: 'openai-completions',
    baseURL: 'https://provider.example/v1',
    headers: {},
    piProvider: { getModels: () => [{ id: 'vendor/model-a', api: 'openai-completions', ...model }] },
  }
  return {
    config: {
      profiles: () => new Map([['wb', profile]]),
      resolveApiKey: async () => 'secret',
    },
  }
}

test('reasoning probes preserve normalized UI levels but send exact provider wire values', () => {
  const target = {
    kind: 'pi-ai',
    api: 'openai-completions',
    thinkingLevelMap: { off: 'none', minimal: null, high: 'provider-high-v2', max: null },
  }
  assert.deepEqual(Array.from(core.candidateReasoningLevels(target, [])), ['off', 'low', 'medium', 'high'])
  assert.equal(core.reasoningBody(target, 'vendor/model-a', 'high').reasoning_effort, 'provider-high-v2')
  assert.equal(core.reasoningBody(target, 'vendor/model-a', 'off').reasoning_effort, 'none')
  assert.equal('reasoning_effort' in core.reasoningBody({ ...target, thinkingLevelMap: {} }, 'vendor/model-a', 'off'), false)

  const responses = { ...target, api: 'openai-responses' }
  assert.equal(core.reasoningBody(responses, 'vendor/model-a', 'high').reasoning.effort, 'provider-high-v2')
  assert.equal(core.reasoningBody({ ...responses, thinkingLevelMap: {} }, 'vendor/model-a', 'off').reasoning.effort, 'none')

  const anthropic = core.reasoningBody({ ...target, api: 'anthropic-messages' }, 'vendor/model-a', 'high')
  assert.equal(anthropic.thinking.type, 'enabled')
  assert.equal(anthropic.thinking.budget_tokens, 8192)
  const google = core.reasoningBody({ ...target, api: 'google-generative-ai' }, 'vendor/model-a', 'high')
  assert.equal(google.generationConfig.thinkingConfig.thinkingBudget, 8192)
})

test('provider metadata retains exact reasoning wire mappings', () => {
  const metadata = core.metadataOfItem({
    modalities: { input: ['text', 'image'] },
    reasoning_levels: ['low', 'high', 'max'],
    supported_reasoning_levels: [
      { level: 'low', effort: 'provider-low-v2' },
      { level: 'high', effort: 'provider-high-v2' },
    ],
  })
  assert.deepEqual(Array.from(metadata.reasoningLevels), ['low', 'high', 'max'])
  assert.equal(metadata.reasoningEfforts.low, 'provider-low-v2')
  assert.equal(metadata.reasoningEfforts.high, 'provider-high-v2')
  assert.equal(metadata.reasoningEfforts.max, 'max')
})

test('metadata cache uses an absolute TTL and does not refresh on reads', () => {
  core.META_CACHE.clear()
  const value = new Map([['vendor/model-a', { inputModalities: ['text'] }]])
  core.storeMetadata('key', value)
  const savedAt = core.META_CACHE.get('key').savedAt
  assert.strictEqual(core.cachedMetadata('key'), value)
  assert.equal(core.META_CACHE.get('key').savedAt, savedAt)

  core.META_CACHE.get('key').savedAt = Date.now() - core.CACHE_TTL_MS - 1
  assert.equal(core.cachedMetadata('key'), null)
  assert.equal(core.META_CACHE.has('key'), false)
})

test('effective inherited reasoning maps preserve every supported level', () => {
  assert.deepEqual({ ...core.effectiveReasoningEfforts({
    reasoning: true,
    thinkingLevelMap: { minimal: null, high: 'wire-high' },
  }) }, {
    off: null,
    low: 'low',
    medium: 'medium',
    high: 'wire-high',
  })
  assert.deepEqual({ ...core.effectiveReasoningEfforts({ reasoning: false }) }, { off: null })
  assert.equal(core.effectiveReasoningEfforts(undefined), null)
})

test('conflicting reasoning declarations fail closed instead of picking one', () => {
  const metadata = core.metadataOfItem({
    supported_reasoning_levels: [
      { level: 'low', effort: 'wire-low-a' },
      { level: 'low', effort: 'wire-low-b' },
    ],
    reasoning_levels: ['low', 'high'],
  })
  assert.equal('low' in metadata.reasoningEfforts, false)
  assert.equal(metadata.reasoningEfforts.high, 'high')
})

test('verified corrections drop reasoning levels the gateway over-declares', () => {
  const metadata = core.metadataOfItem({
    modalities: { input: ['text', 'image'] },
    reasoning_levels: ['low', 'medium', 'high', 'xhigh', 'max'],
    supported_reasoning_levels: [
      { level: 'low', effort: 'low' },
      { level: 'medium', effort: 'medium' },
      { level: 'high', effort: 'high' },
      { level: 'xhigh', effort: 'xhigh' },
      { level: 'max', effort: 'max' },
    ],
  }, 'workbuddy/step-5')
  assert.deepEqual(Array.from(metadata.reasoningLevels), ['low', 'medium', 'high', 'max'])
  assert.equal('xhigh' in metadata.reasoningEfforts, false)

  const target = {
    kind: 'pi-ai',
    api: 'openai-completions',
    reasoning: true,
    thinkingLevelMap: {
      low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max',
    },
  }
  assert.deepEqual(
    Array.from(core.candidateReasoningLevels(target, [], 'workbuddy/step-5')),
    ['off', 'low', 'medium', 'high', 'max'],
  )
})

test('transient or malformed metadata responses are never negative-cached', async () => {
  const adapter = piAdapter()
  core.META_CACHE.clear()
  context.fetch = async () => ({ ok: false, text: async () => '{"error":"temporary"}' })
  assert.equal((await core.metadataFor(adapter, 'wb', false)).size, 0)
  assert.equal(core.META_CACHE.size, 0)

  context.fetch = async () => ({ ok: true, text: async () => 'not-json' })
  assert.equal((await core.metadataFor(adapter, 'wb', false)).size, 0)
  assert.equal(core.META_CACHE.size, 0)

  context.fetch = async () => ({ ok: true, text: async () => '{"data":[]}' })
  assert.equal((await core.metadataFor(adapter, 'wb', false)).size, 0)
  assert.equal(core.META_CACHE.size, 1)
})
