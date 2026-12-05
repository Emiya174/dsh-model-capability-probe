import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import vm from 'node:vm'
import test from 'node:test'

const sourceUrl = new URL('../client.js', import.meta.url)
const original = await readFile(sourceUrl, 'utf8')
const marker = "    return {\n      inject:"
assert.equal(original.includes(marker), true, 'client test export marker must exist')
const instrumented = original.replace(marker, `    return {\n      __test: {\n        desiredCapabilities,\n        modelListUpdateTarget,\n        planCapabilityWrite,\n        reconcileEnabledResult,\n        resultMatchesModel,\n        readCache,\n        writeCache,\n      },\n      inject:`)

const storage = new Map()
globalThis.localStorage = {
  getItem(key) { return storage.has(key) ? storage.get(key) : null },
  setItem(key, value) { storage.set(key, String(value)) },
  removeItem(key) { storage.delete(key) },
}
let clientModule
globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      clientModule = definition.factory(() => ({}))
    },
  },
}
vm.runInThisContext(instrumented, { filename: 'client.js' })
const core = clientModule.__test

const model = (overrides = {}) => ({
  id: 'vendor/model-a',
  fingerprint: 'fp-a',
  configuredInputModalities: ['text'],
  configuredReasoningLevels: ['off', 'high'],
  configuredReasoning: true,
  configuredReasoningEfforts: { off: null, high: 'high' },
  ...overrides,
})
const result = (overrides = {}) => ({
  cacheSchema: 2,
  fingerprint: 'fp-a',
  testedAt: new Date().toISOString(),
  image: { status: 'declared' },
  reasoning: [{ level: 'high', status: 'declared' }],
  ...overrides,
})

function throwsCode(fn, code) {
  assert.throws(fn, error => error?.code === code)
}

test('catalog mode writes one override and preserves sibling overrides', () => {
  const config = { profiles: { wb: { modelOverrides: { sibling: { compat: { foo: true } } } } } }
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, model(), result())
  assert.deepEqual(plan.path, ['profiles', 'wb', 'modelOverrides'])
  assert.equal(plan.complete, true)
  assert.deepEqual(plan.value.sibling, { compat: { foo: true } })
  assert.deepEqual(plan.value['vendor/model-a'], { input: ['text', 'image'] })
  assert.equal(config.profiles.wb.models, undefined)
})

test('missing provider reasoning mapping is never synthesized', () => {
  const config = { profiles: { wb: {} } }
  const unresolved = model({
    configuredReasoningLevels: ['off'],
    configuredReasoning: false,
    configuredReasoningEfforts: { off: null },
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, unresolved, result())
  assert.equal(plan.changed, true)
  assert.equal(plan.complete, false)
  assert.equal(plan.warning, 'enableReasoningUnsafe')
  assert.deepEqual(plan.value['vendor/model-a'], { input: ['text', 'image'] })
  assert.equal('reasoningEfforts' in plan.value['vendor/model-a'], false)
})

test('provider-declared exact reasoning mappings are added without guessing', () => {
  const config = { profiles: { wb: { models: [{ id: 'vendor/model-a', input: ['text', 'image'] }] } } }
  const unresolved = model({
    configuredInputModalities: ['text', 'image'],
    configuredReasoningLevels: ['off'],
    configuredReasoning: false,
    configuredReasoningEfforts: { off: null },
    declaredReasoningEfforts: { low: 'provider-low-v2', high: 'provider-high-v2' },
  })
  const detected = result({
    reasoning: [
      { level: 'low', status: 'declared' },
      { level: 'high', status: 'declared' },
    ],
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, unresolved, detected)
  assert.equal(plan.changed, true)
  assert.equal(plan.complete, true)
  assert.deepEqual(plan.value[0].reasoningEfforts, {
    off: null,
    low: 'provider-low-v2',
    high: 'provider-high-v2',
  })
})

test('explicit reasoning opt-out still allows a safe image write', () => {
  const config = {
    profiles: {
      wb: {
        models: [{ id: 'vendor/model-a', input: ['text'], reasoningEfforts: false }],
      },
    },
  }
  const optedOut = model({
    configuredInputModalities: ['text'],
    configuredReasoningLevels: ['off'],
    configuredReasoning: false,
    configuredReasoningEfforts: { off: null },
    declaredReasoningEfforts: { high: 'provider-high-v2' },
  })
  const detected = result({
    image: { status: 'declared' },
    reasoning: [{ level: 'high', status: 'declared' }],
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, optedOut, detected)
  assert.equal(plan.changed, true)
  assert.equal(plan.complete, false)
  assert.equal(plan.warning, 'enableReasoningDisabled')
  assert.deepEqual(plan.value[0].input, ['text', 'image'])
  assert.equal(plan.value[0].reasoningEfforts, false)
})

test('inherited override opt-out still allows a safe image write', () => {
  const config = {
    profiles: {
      wb: {
        modelOverrides: {
          'vendor/model-a': { reasoningEfforts: false },
          sibling: { compat: { foo: true } },
        },
      },
    },
  }
  const optedOut = model({
    configuredInputModalities: ['text'],
    configuredReasoningLevels: ['off'],
    configuredReasoning: false,
    configuredReasoningEfforts: { off: null },
    declaredReasoningEfforts: { high: 'provider-high-v2' },
  })
  const detected = result({
    image: { status: 'declared' },
    reasoning: [{ level: 'high', status: 'declared' }],
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, optedOut, detected)
  assert.equal(plan.changed, true)
  assert.equal(plan.complete, false)
  assert.equal(plan.warning, 'enableReasoningDisabled')
  assert.deepEqual(plan.value['vendor/model-a'].input, ['text', 'image'])
  assert.equal(plan.value['vendor/model-a'].reasoningEfforts, false)
  assert.deepEqual(plan.value.sibling, { compat: { foo: true } })
})

test('adding one level rebuilds the complete inherited map instead of erasing levels', () => {
  const config = { profiles: { wb: { models: [{ id: 'vendor/model-a' }] } } }
  const inherited = model({
    configuredInputModalities: ['text', 'image'],
    configuredReasoningLevels: ['off', 'low', 'medium', 'high'],
    configuredReasoningEfforts: {
      off: null,
      low: 'wire-low',
      medium: 'wire-medium',
      high: 'wire-high',
    },
    declaredReasoningEfforts: { xhigh: 'wire-xhigh' },
  })
  const detected = result({
    image: { status: 'declared' },
    reasoning: [
      { level: 'low', status: 'declared' },
      { level: 'medium', status: 'declared' },
      { level: 'high', status: 'declared' },
      { level: 'xhigh', status: 'declared' },
    ],
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, inherited, detected)
  assert.equal(plan.changed, true)
  assert.equal(plan.complete, true)
  assert.deepEqual(plan.value[0].reasoningEfforts, {
    off: null,
    low: 'wire-low',
    medium: 'wire-medium',
    high: 'wire-high',
    xhigh: 'wire-xhigh',
  })
})

test('declared off is never dropped from a complete reasoning map', () => {
  const config = { profiles: { wb: { models: [{ id: 'vendor/model-a' }] } } }
  const inherited = model({
    configuredInputModalities: ['text', 'image'],
    configuredReasoningLevels: ['off', 'high'],
    configuredReasoningEfforts: { off: null, high: 'wire-high' },
    declaredReasoningEfforts: { low: 'wire-low' },
  })
  const detected = result({
    reasoning: [
      { level: 'low', status: 'declared' },
      { level: 'high', status: 'declared' },
    ],
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, inherited, detected)
  assert.deepEqual(plan.value[0].reasoningEfforts, {
    off: null,
    low: 'wire-low',
    high: 'wire-high',
  })
})

test('unknown inherited wire mapping refuses the reasoning write', () => {
  const config = { profiles: { wb: { models: [{ id: 'vendor/model-a' }] } } }
  const unknown = model({
    configuredInputModalities: ['text'],
    configuredReasoningLevels: ['off', 'high'],
    configuredReasoningEfforts: null,
    declaredReasoningEfforts: { high: 'wire-high' },
  })
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, unknown, result())
  assert.equal(plan.complete, false)
  assert.equal(plan.warning, 'enableReasoningUnsafe')
  assert.equal('reasoningEfforts' in plan.value[0], false)
})


test('explicit mode preserves order, unknown fields, and exact wire mappings', () => {
  const first = {
    id: 'vendor/model-a',
    name: 'Custom name',
    input: ['text'],
    reasoningEfforts: { off: null, high: 'provider-high-v2' },
    compat: { custom: true },
    futureField: { keep: 1 },
  }
  const second = { id: 'vendor/model-b', input: ['text'], another: 2 }
  const config = { profiles: { wb: { models: [first, second] } } }
  const plan = core.planCapabilityWrite(config, ['profiles', 'wb'], true, model(), result())
  assert.deepEqual(plan.path, ['profiles', 'wb', 'models'])
  assert.deepEqual(plan.value.map(entry => entry.id), ['vendor/model-a', 'vendor/model-b'])
  assert.deepEqual(plan.value[0].reasoningEfforts, { off: null, high: 'provider-high-v2' })
  assert.deepEqual(plan.value[0].compat, { custom: true })
  assert.deepEqual(plan.value[0].futureField, { keep: 1 })
  assert.deepEqual(plan.value[0].input, ['text', 'image'])
  assert.strictEqual(plan.value[1], second)
})

test('model-list updates never materialize an inherited catalog', () => {
  assert.deepEqual(core.modelListUpdateTarget(undefined, undefined, true), { error: 'updateModelsCatalog' })
  assert.deepEqual(core.modelListUpdateTarget([], {}, true), { error: 'updateModelsCatalog' })
  assert.deepEqual(core.modelListUpdateTarget(undefined, { sibling: {} }, true), { error: 'updateModelsOverrides' })
  assert.deepEqual(core.modelListUpdateTarget({ id: 'bad' }, undefined, true), { error: 'updateModelsInvalidConfig' })
  const explicit = [{ id: 'vendor/model-a', future: true }]
  const planned = core.modelListUpdateTarget(explicit, {}, true)
  assert.deepEqual(planned.entries, explicit)
  assert.notStrictEqual(planned.entries, explicit)
})

test('unsafe model shapes fail closed', () => {
  throwsCode(() => core.planCapabilityWrite(
    { profiles: { wb: { models: [{ id: 'vendor/model-a' }], modelOverrides: { sibling: {} } } } },
    ['profiles', 'wb'], true, model(), result()), 'enableMixedCatalog')
  throwsCode(() => core.planCapabilityWrite(
    { profiles: { wb: { models: [{ id: 'vendor/model-a' }, { id: 'vendor/model-a' }] } } },
    ['profiles', 'wb'], true, model(), result()), 'enableModelMissing')
  throwsCode(() => core.planCapabilityWrite(
    { profiles: { wb: { modelOverrides: { 'vendor/model-a': { id: 'wrong' } } } } },
    ['profiles', 'wb'], true, model(), result()), 'enableInvalidOverrides')
  throwsCode(() => core.planCapabilityWrite(
    { profiles: { wb: {} } }, ['profiles', 'wb'], true,
    model({ configuredInputModalities: [] }), result({ reasoning: [] })), 'enableInputUnknown')
})

test('cache requires current schema, fingerprint, and TTL', () => {
  const now = Date.now()
  const current = result({ testedAt: new Date(now - 1_000).toISOString() })
  assert.equal(core.resultMatchesModel(current, model(), now), true)
  assert.equal(core.resultMatchesModel({ ...current, fingerprint: 'other' }, model(), now), false)
  assert.equal(core.resultMatchesModel({ ...current, cacheSchema: 1 }, model(), now), false)
  assert.equal(core.resultMatchesModel({ ...current, testedAt: new Date(now - 8 * 24 * 60 * 60 * 1000).toISOString() }, model(), now), false)

  storage.clear()
  core.writeCache('wb', { 'vendor/model-a': current })
  assert.deepEqual(core.readCache('wb'), { 'vendor/model-a': current })
  storage.set('dsh.model-capability.result.v2.wb', JSON.stringify({ version: 1, results: { stale: current } }))
  assert.deepEqual(core.readCache('wb'), {})
})

test('enabled state is derived from current configuration, not enabledAt', () => {
  const cached = result({ enabledAt: new Date().toISOString(), enabled: true })
  const enabled = core.reconcileEnabledResult(model(), cached, true)
  assert.equal(enabled.enabled, false, 'image is detected but not configured yet')
  assert.equal(enabled.enableState, 'partial', 'reasoning is configured, image is not')
  assert.equal('enabledAt' in enabled, false)

  const configured = model({ configuredInputModalities: ['text', 'image'] })
  const reconciled = core.reconcileEnabledResult(configured, cached, true)
  assert.equal(reconciled.enabled, true)
  assert.equal(reconciled.enableState, 'enabled')
})
