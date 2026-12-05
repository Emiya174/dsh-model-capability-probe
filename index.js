/**
 * Host half of the Model Capability Probe bundle.
 *
 * The route is served through the Harness connection fence so the browser
 * component can call it with the same session cookie it uses for every other
 * setting. Probing is deliberately performed with raw HTTP instead of going
 * through LlmRuntime.stream(): the pi-ai and DeepSeek adapters both reject an
 * image before dispatch when the model config does not declare image input,
 * which is exactly the declaration this probe needs to test.
 */

import { createHash } from 'node:crypto'

export const name = 'dsh-model-capability-probe'
export const inject = ['connection', 'llm']

const ROUTE = '/api/model-capability'
const PROBE_TIMEOUT_MS = 45_000
const CACHE_SCHEMA = 3
const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
const CACHE = new Map()
const META_CACHE = new Map()
const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

/**
 * Some gateways advertise more reasoning levels than the underlying model
 * actually documents. Keep verified corrections here; models not listed keep
 * the provider declaration as-is.
 */
const VERIFIED_REASONING_LEVELS = new Map([
  ['workbuddy/step-5', ['low', 'medium', 'high', 'max']],
])

function verifiedReasoningLevels(model) {
  if (typeof model !== 'string') return null
  const levels = VERIFIED_REASONING_LEVELS.get(model)
  return levels === undefined ? null : [...levels]
}

function restrictToVerifiedLevels(levels, efforts, model) {
  const verified = verifiedReasoningLevels(model)
  if (verified === null) return { levels, efforts }
  const allowed = new Set(verified)
  return {
    levels: levels.filter(level => allowed.has(level)),
    efforts: Object.fromEntries(
      Object.entries(efforts).filter(([level]) => allowed.has(level)),
    ),
  }
}

/**
 * A 256x256 PNG: white background with a centered red square. Small enough for
 * every supported protocol, large enough to survive provider-side minimum
 * dimension checks.
 */
const TEST_IMAGE_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAQAAAAEACAIAAADTED8xAAACFUlEQVR42u3VMQ0AIRREweOCDSr8S6JCyFJggYSCGQcsefklyQev+k2AAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAcBp1QTbaO2p9/Y5fboLgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAGAAEAAIAAQAAgABAACAAHATSWJFXABQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAgABAACAAEAAIAAYAAQAAIwAQIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABgABAACAAEAAIAAQAAgABwCkLFF8K+19Ln9YAAAAASUVORK5CYII='

function envelope(value) {
  return Response.json({ ok: true, value })
}

function failure(code, message, status = 200) {
  return Response.json({ ok: false, error: { code, message } }, { status })
}

function errorMessage(error) {
  if (error instanceof Error) return error.message
  return String(error)
}

function normalizeHeaders(input) {
  const headers = {}
  if (input === undefined || input === null) return headers
  try {
    for (const [key, value] of new Headers(input)) headers[key] = value
  } catch {
    for (const [key, value] of Object.entries(input)) {
      if (value !== undefined && value !== null) headers[key] = String(value)
    }
  }
  return headers
}

function trimBase(baseURL) {
  return String(baseURL ?? '').replace(/\/+$/, '')
}

function normalizedHeaders(headers) {
  return Object.entries(headers ?? {})
    .map(([key, value]) => [String(key).toLowerCase(), String(value)])
    .sort(([left], [right]) => left.localeCompare(right))
}

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

function probeFingerprint(provider, model, target) {
  const opaque = digest(JSON.stringify({
    schema: CACHE_SCHEMA,
    provider,
    model,
    kind: target.kind,
    api: target.api,
    baseURL: trimBase(target.baseURL),
    headers: normalizedHeaders(target.headers),
    apiKey: target.apiKey ?? null,
    reasoning: target.reasoning ?? null,
    thinkingLevelMap: target.thinkingLevelMap ?? null,
  }))
  return `v${CACHE_SCHEMA}:${opaque.slice(0, 32)}`
}

function cachedResult(key) {
  const result = CACHE.get(key)
  if (result === undefined) return null
  const testedAt = Date.parse(result.testedAt ?? '')
  if (!Number.isFinite(testedAt) || Date.now() - testedAt > CACHE_TTL_MS) {
    CACHE.delete(key)
    return null
  }
  return result
}

function cachedMetadata(key) {
  const entry = META_CACHE.get(key)
  if (entry === undefined) return null
  if (!Number.isFinite(entry.savedAt) || Date.now() - entry.savedAt > CACHE_TTL_MS
    || !(entry.value instanceof Map)) {
    META_CACHE.delete(key)
    return null
  }
  return entry.value
}

function storeMetadata(key, value) {
  META_CACHE.set(key, { savedAt: Date.now(), value })
  return value
}

/**
 * Translate a resolved pi-ai model's reasoning capability into the exact map a
 * settings write would need in order to preserve every currently supported
 * level. A declared `reasoningEfforts` dict pins undeclared levels to
 * unsupported, so callers must write the whole effective map rather than only
 * the levels they add.
 * @param {object|undefined} modelDef - materialized pi-ai model descriptor.
 * @returns {Record<string, string|null>|null} level-to-wire map, or null when unknown.
 */
function effectiveReasoningEfforts(modelDef) {
  if (modelDef === undefined || modelDef === null || typeof modelDef !== 'object') return null
  if (modelDef.reasoning === undefined) return null
  if (modelDef.reasoning !== true) return { off: null }
  const map = {}
  const declared = modelDef.thinkingLevelMap !== null && typeof modelDef.thinkingLevelMap === 'object'
    ? modelDef.thinkingLevelMap : {}
  for (const level of THINKING_LEVELS) {
    const mapped = declared[level]
    if (mapped === null) continue
    if (level === 'off') {
      map.off = typeof mapped === 'string' && mapped.length > 0 ? mapped : null
      continue
    }
    if ((level === 'xhigh' || level === 'max') && mapped === undefined) continue
    map[level] = typeof mapped === 'string' && mapped.length > 0 ? mapped : level
  }
  return map
}

function messagesRoot(baseURL) {
  const base = trimBase(baseURL)
  try {
    const path = new URL(base).pathname.replace(/\/+$/, '')
    if (path.endsWith('/v1') || path.endsWith('/v1beta')) return base
  } catch {
    // Keep the raw endpoint; fetch will report the malformed URL.
  }
  return `${base}/v1`
}

/** @returns {'pi-ai'|'deepseek'|'unknown'} */
function adapterKind(adapter) {
  if (adapter !== null && typeof adapter === 'object'
    && adapter.config !== null && typeof adapter.config === 'object'
    && typeof adapter.config.profiles === 'function') return 'pi-ai'
  if (adapter !== null && typeof adapter === 'object'
    && adapter.dependencies !== null && typeof adapter.dependencies === 'object'
    && typeof adapter.dependencies.options === 'function') return 'deepseek'
  return 'unknown'
}

function adapterFor(ctx, provider) {
  const registration = ctx.llm?.adapters?.get?.(provider)
  if (registration === undefined || registration === null) {
    throw new Error(`没有找到供应商「${provider}」的模型适配器`)
  }
  return registration.adapter
}

/**
 * Resolve one raw endpoint target. This reads adapter-owned configuration that
 * the regular call path already resolved, without depending on a private API
 * that a future DSH release could rename silently.
 */
async function resolveProbeTarget(adapter, provider, model) {
  const kind = adapterKind(adapter)
  if (kind === 'pi-ai') {
    const profile = adapter.config.profiles().get(provider)
    if (profile === undefined) throw new Error(`pi-ai 路由「${provider}」不存在`)
    let modelDef
    try {
      const models = profile.piProvider?.getModels?.() ?? []
      modelDef = models.find(candidate => candidate.id === model)
    } catch {
      modelDef = undefined
    }
    if (modelDef === undefined && Array.isArray(profile.piProvider?.models)) {
      modelDef = profile.piProvider.models.find(candidate => candidate.id === model)
    }
    const api = String(modelDef?.api ?? profile.api ?? 'openai-completions')
    const baseURL = modelDef?.baseUrl ?? profile.baseURL ?? profile.piProvider?.baseUrl
    if (typeof baseURL !== 'string' || baseURL.length === 0) {
      throw new Error(`模型「${model}」没有可用的 baseURL`)
    }
    const apiKey = await adapter.config.resolveApiKey(provider, profile)
    return {
      kind,
      api,
      baseURL,
      headers: normalizeHeaders(profile.headers),
      apiKey,
      reasoning: modelDef?.reasoning === true,
      thinkingLevelMap: modelDef?.thinkingLevelMap,
    }
  }

  if (kind === 'deepseek') {
    const connection = adapter.dependencies.options()
    const auth = await adapter.dependencies.resolveAuth(connection)
    return {
      kind,
      api: 'deepseek-messages',
      baseURL: connection.baseURL,
      headers: normalizeHeaders(auth?.headers),
      apiKey: undefined,
    }
  }

  throw new Error(`供应商「${provider}」的适配器暂不支持能力探测`)
}

function isAnthropic(api) {
  return api === 'anthropic-messages' || api === 'deepseek-messages'
}

function isGoogle(api) {
  return api === 'google-generative-ai'
}

function isResponses(api) {
  return api === 'openai-responses'
}

function endpointFor(target, model) {
  if (target.kind === 'deepseek' || isAnthropic(target.api)) {
    return `${messagesRoot(target.baseURL)}/messages`
  }
  if (isGoogle(target.api)) {
    return `${trimBase(target.baseURL)}/models/${encodeURIComponent(model)}:generateContent`
  }
  if (isResponses(target.api)) {
    return `${trimBase(target.baseURL)}/responses`
  }
  return `${trimBase(target.baseURL)}/chat/completions`
}

function requestHeaders(target) {
  const headers = {
    ...target.headers,
    'content-type': 'application/json',
    accept: 'application/json',
  }
  if (target.apiKey !== undefined && target.apiKey !== null && target.apiKey !== '') {
    if (isAnthropic(target.api)) {
      if (headers['x-api-key'] === undefined) headers['x-api-key'] = target.apiKey
    } else if (isGoogle(target.api)) {
      if (headers['x-goog-api-key'] === undefined) headers['x-goog-api-key'] = target.apiKey
    } else {
      const hasAuthorization = Object.keys(headers).some(key => key.toLowerCase() === 'authorization')
      if (!hasAuthorization) headers.authorization = `Bearer ${target.apiKey}`
    }
  }
  if (isAnthropic(target.api)) headers['anthropic-version'] = '2023-06-01'
  return headers
}

async function requestJson(target, model, body, signal) {
  const url = endpointFor(target, model)
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
  const started = Date.now()
  try {
    const response = await fetch(url, {
      method: 'POST',
      redirect: 'error',
      signal: combined,
      headers: requestHeaders(target),
      body: JSON.stringify(body),
    })
    const text = await response.text()
    let parsed
    try { parsed = JSON.parse(text) } catch { parsed = undefined }
    return {
      url,
      status: response.status,
      ok: response.ok,
      text,
      parsed,
      latencyMs: Date.now() - started,
    }
  } catch (error) {
    if (signal?.aborted) throw error
    return {
      url,
      status: 0,
      ok: false,
      text: errorMessage(error),
      parsed: undefined,
      latencyMs: Date.now() - started,
      timedOut: error?.name === 'TimeoutError' || /abort/i.test(errorMessage(error)),
    }
  }
}

/**
 * Read the provider's model catalog without touching the inference endpoint.
 * Gateways such as WorkBuddy expose `modalities.input` and `reasoning_levels`
 * there, which lets the UI show declared capabilities at zero token cost.
 */
function metadataUrl(target) {
  if (isGoogle(target.api)) return `${trimBase(target.baseURL)}/models?pageSize=1000`
  if (isAnthropic(target.api)) return `${messagesRoot(target.baseURL)}/models?limit=1000`
  return `${trimBase(target.baseURL)}/models`
}

function metadataOfItem(item, model) {
  if (item === null || typeof item !== 'object') return null
  const input = item.modalities?.input
    ?? item.input_modalities
    ?? item.architecture?.input_modalities
    ?? item.inputModalities
  const levels = []
  const structuredWires = new Map()
  const fallbackWires = new Map()
  const structuredConflicts = new Set()
  const fallbackConflicts = new Set()
  const addEffort = (normalizedValue, wireValue, source = 'structured') => {
    const normalized = normalizedValue === 'none' ? 'off' : normalizedValue
    if (!['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(normalized)) return
    if (!levels.includes(normalized)) levels.push(normalized)
    if (typeof wireValue !== 'string' || wireValue.length === 0 || wireValue.length > 64
      || /[\u0000-\u001f\u007f]/u.test(wireValue)) return
    // A level must have one exact wire spelling within its source tier.
    // Conflicting declarations are ambiguous, so drop the mapping and let the
    // write path fail closed rather than choosing whichever arrived first.
    const wires = source === 'fallback' ? fallbackWires : structuredWires
    const conflicts = source === 'fallback' ? fallbackConflicts : structuredConflicts
    if (conflicts.has(normalized)) return
    if (wires.has(normalized)) {
      if (wires.get(normalized) !== wireValue) {
        conflicts.add(normalized)
        wires.delete(normalized)
      }
      return
    }
    wires.set(normalized, wireValue)
  }
  if (Array.isArray(item.supported_reasoning_levels)) {
    for (const entry of item.supported_reasoning_levels) {
      if (typeof entry === 'string') addEffort(entry, entry, 'structured')
      else if (entry !== null && typeof entry === 'object') {
        const wire = entry.effort ?? entry.value ?? entry.id
        const normalized = entry.level ?? entry.name ?? wire
        addEffort(normalized, wire, 'structured')
      }
    }
  }
  if (Array.isArray(item.reasoning_levels)) {
    for (const level of item.reasoning_levels) addEffort(level, level, 'fallback')
  }
  const reasoningEfforts = {}
  for (const [level, wire] of structuredWires) {
    if (!structuredConflicts.has(level)) reasoningEfforts[level] = wire
  }
  for (const [level, wire] of fallbackWires) {
    if (!structuredConflicts.has(level) && !fallbackConflicts.has(level)
      && reasoningEfforts[level] === undefined) reasoningEfforts[level] = wire
  }
  const restricted = restrictToVerifiedLevels(levels, reasoningEfforts, model)
  return {
    inputModalities: Array.isArray(input) ? input.filter(value => typeof value === 'string') : undefined,
    reasoningLevels: restricted.levels,
    reasoningEfforts: restricted.efforts,
  }
}

async function metadataFor(adapter, provider, refresh) {
  const target = await resolveProbeTarget(adapter, provider)
  const cacheKey = probeFingerprint(provider, '__metadata__', target)
  const cached = refresh ? null : cachedMetadata(cacheKey)
  if (cached !== null) return cached
  const map = new Map()
  if (target.kind === 'deepseek') return storeMetadata(cacheKey, map)
  const timeout = AbortSignal.timeout(PROBE_TIMEOUT_MS)
  try {
    const response = await fetch(metadataUrl(target), {
      method: 'GET',
      redirect: 'error',
      signal: timeout,
      headers: requestHeaders(target),
    })
    if (!response.ok) return map
    const text = await response.text()
    const parsed = (() => { try { return JSON.parse(text) } catch { return undefined } })()
    const list = Array.isArray(parsed?.data) ? parsed.data
      : Array.isArray(parsed?.models) ? parsed.models
        : null
    if (list === null) return map
    for (const item of list) {
      const id = typeof item?.id === 'string'
        ? item.id
        : typeof item?.name === 'string' ? item.name.replace(/^models\//u, '') : undefined
      if (id === undefined || id.length === 0) continue
      const metadata = metadataOfItem(item, id)
      if (metadata !== null) map.set(id, metadata)
    }
  } catch {
    // Metadata is best-effort; a caller can still use the live probe. Do not
    // cache transient failures as an empty provider catalog.
    return map
  }
  return storeMetadata(cacheKey, map)
}

function responseDetail(result) {
  if (result.status === 0) {
    return result.timedOut ? `请求超时（${PROBE_TIMEOUT_MS / 1000}s）` : result.text.slice(0, 240)
  }
  const error = result.parsed?.error
  if (error !== undefined) {
    if (typeof error === 'string') return error.slice(0, 240)
    if (typeof error.message === 'string') return error.message.slice(0, 240)
  }
  if (typeof result.parsed?.message === 'string') return result.parsed.message.slice(0, 240)
  return result.text.slice(0, 240)
}

function bodyText(parsed) {
  if (parsed === undefined || parsed === null) return ''
  const choices = Array.isArray(parsed.choices) ? parsed.choices : []
  for (const choice of choices) {
    const content = choice?.message?.content
    if (typeof content === 'string') return content
    if (Array.isArray(content)) {
      const text = content.filter(part => typeof part?.text === 'string').map(part => part.text).join(' ')
      if (text.length > 0) return text
    }
    if (typeof choice?.text === 'string') return choice.text
  }
  const content = parsed.content
  if (Array.isArray(content)) {
    const text = content.filter(part => typeof part?.text === 'string').map(part => part.text).join(' ')
    if (text.length > 0) return text
  }
  const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : []
  for (const candidate of candidates) {
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
    const text = parts.filter(part => typeof part?.text === 'string').map(part => part.text).join(' ')
    if (text.length > 0) return text
  }
  return ''
}

function reasoningEvidence(parsed) {
  if (parsed === undefined || parsed === null) return false
  const choices = Array.isArray(parsed.choices) ? parsed.choices : []
  for (const choice of choices) {
    const message = choice?.message
    if (message === undefined || message === null) continue
    for (const key of ['reasoning_content', 'reasoning', 'thinking']) {
      const value = message[key]
      if (typeof value === 'string' && value.trim().length > 0) return true
      if (Array.isArray(value) && value.length > 0) return true
    }
  }
  const details = parsed.usage?.completion_tokens_details
  if (typeof details?.reasoning_tokens === 'number' && details.reasoning_tokens > 0) return true
  // Anthropic Messages returns thinking blocks in `content`.
  const content = Array.isArray(parsed.content) ? parsed.content : []
  if (content.some(part => part?.type === 'thinking' || part?.type === 'redacted_thinking'
    || (typeof part?.thinking === 'string' && part.thinking.trim().length > 0))) return true
  // OpenAI Responses returns reasoning items in `output`.
  const output = Array.isArray(parsed.output) ? parsed.output : []
  if (output.some(item => item?.type === 'reasoning' || item?.type === 'thinking')) return true
  const candidates = Array.isArray(parsed.candidates) ? parsed.candidates : []
  for (const candidate of candidates) {
    const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : []
    if (parts.some(part => part?.thought === true || part?.thought === 'true')) return true
  }
  return false
}

function classifyFailure(result, category) {
  const text = `${responseDetail(result)} ${result.text ?? ''}`.toLowerCase()
  if (result.status === 401 || result.status === 403
    || text.includes('unauthorized') || text.includes('authentication') || text.includes('api key')
    || text.includes('api_key') || text.includes('invalid key') || text.includes('invalid api')) return 'auth'
  if (result.status === 429 || text.includes('rate limit') || text.includes('too many requests')) return 'rate-limited'
  if (result.status === 404 || text.includes('model not found') || text.includes('unknown model')) return 'model-not-found'
  if (result.status === 0) return 'network'
  if (category === 'image') {
    if (text.includes('image') || text.includes('vision') || text.includes('modality')
      || text.includes('multimodal') || text.includes('unsupported') || text.includes('not support')) return 'unsupported'
  }
  if (category === 'reasoning') {
    if (text.includes('reasoning') || text.includes('thinking') || text.includes('effort')
      || text.includes('unsupported') || text.includes('not support') || text.includes('invalid value')
      || text.includes('unknown parameter') || text.includes('unrecognized')) return 'unsupported'
  }
  return 'error'
}

function imageBody(target, model) {
  const prompt = 'What color is the square in this image? Answer with one word.'
  const dataUrl = `data:image/png;base64,${TEST_IMAGE_BASE64}`
  if (target.kind === 'deepseek' || isAnthropic(target.api)) {
    return {
      model,
      max_tokens: 64,
      stream: false,
      messages: [{
        role: 'user',
        content: [
          { type: 'text', text: prompt },
          { type: 'image', source: { type: 'base64', media_type: 'image/png', data: TEST_IMAGE_BASE64 } },
        ],
      }],
    }
  }
  if (isGoogle(target.api)) {
    return {
      contents: [{
        role: 'user',
        parts: [
          { text: prompt },
          { inline_data: { mime_type: 'image/png', data: TEST_IMAGE_BASE64 } },
        ],
      }],
      generationConfig: { maxOutputTokens: 64 },
    }
  }
  if (isResponses(target.api)) {
    return {
      model,
      max_output_tokens: 64,
      input: [{
        role: 'user',
        content: [
          { type: 'input_text', text: prompt },
          { type: 'input_image', image_url: dataUrl },
        ],
      }],
    }
  }
  return {
    model,
    max_tokens: 64,
    stream: false,
    messages: [{
      role: 'user',
      content: [
        { type: 'text', text: prompt },
        { type: 'image_url', image_url: { url: dataUrl } },
      ],
    }],
  }
}

function mappedReasoningLevel(target, level) {
  const map = target.thinkingLevelMap
  const mapped = map !== null && typeof map === 'object' ? map[level] : undefined
  return {
    wire: typeof mapped === 'string' && mapped.length > 0 ? mapped : level,
    omit: level === 'off' && mapped === undefined,
  }
}

function reasoningBody(target, model, level) {
  const prompt = 'Reply with the single word OK.'
  const mapped = mappedReasoningLevel(target, level)
  if (target.kind === 'deepseek') {
    const effort = level
    return {
      model,
      max_tokens: 32,
      stream: false,
      messages: [{ role: 'user', content: prompt }],
      thinking: { type: effort === 'off' ? 'disabled' : 'enabled' },
      ...effort === 'off' ? {} : { output_config: { effort } },
    }
  }
  if (isAnthropic(target.api)) {
    // Anthropic expresses effort through protocol-native token budgets here;
    // arbitrary OpenAI-style wire spellings are not valid on this endpoint.
    if (level === 'off') {
      return {
        model,
        max_tokens: 32,
        stream: false,
        messages: [{ role: 'user', content: prompt }],
      }
    }
    const budgets = { minimal: 1024, low: 1024, medium: 4096, high: 8192, max: 16384 }
    const budget = budgets[level] ?? 4096
    return {
      model,
      max_tokens: budget + 32,
      stream: false,
      messages: [{ role: 'user', content: prompt }],
      thinking: { type: 'enabled', budget_tokens: budget },
    }
  }
  if (isGoogle(target.api)) {
    // Google likewise uses a protocol-native budget rather than a free-form
    // effort string. Keep the normalized level for UI/result reporting.
    const budgets = { off: 0, minimal: 512, low: 1024, medium: 4096, high: 8192, max: 16384 }
    return {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        maxOutputTokens: 64,
        thinkingConfig: { thinkingBudget: budgets[level] ?? 4096 },
      },
    }
  }
  if (isResponses(target.api)) {
    // Responses encodes the default normalized `off` level explicitly as
    // `none`; Chat Completions represents the same default by omission.
    const effort = level === 'off' && mapped.omit ? 'none' : mapped.wire
    return {
      model,
      max_output_tokens: 64,
      input: [{ role: 'user', content: [{ type: 'input_text', text: prompt }] }],
      reasoning: { effort },
    }
  }
  return {
    model,
    max_tokens: 64,
    stream: false,
    messages: [{ role: 'user', content: prompt }],
    ...mapped.omit ? {} : { reasoning_effort: mapped.wire },
  }
}

function candidateReasoningLevels(target, declared, model) {
  if (target.kind === 'deepseek') return ['off', 'low', 'high', 'max']
  if (target.kind === 'pi-ai' && target.reasoning === false) return ['off']
  const order = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  const map = target.thinkingLevelMap
  let levels
  if (map !== null && typeof map === 'object') {
    levels = order.filter(level => {
      const mapped = map[level]
      if (mapped === null) return false
      if (level === 'xhigh' || level === 'max') return mapped !== undefined
      return true
    })
  } else {
    const set = new Set([...declared, 'off', 'minimal', 'low', 'medium', 'high'])
    levels = order.filter(level => set.has(level))
  }
  const verified = verifiedReasoningLevels(model)
  return verified === null
    ? levels
    : order.filter(level => (level === 'off' && levels.includes('off')) || verified.includes(level))
}

async function probeImage(target, model, signal) {
  const result = await requestJson(target, model, imageBody(target, model), signal)
  const base = {
    statusCode: result.status,
    latencyMs: result.latencyMs,
    detail: result.ok ? '' : responseDetail(result),
  }
  if (!result.ok) {
    return { ...base, status: classifyFailure(result, 'image') === 'unsupported' ? 'unsupported' : 'error' }
  }
  const text = bodyText(result.parsed)
  if (/\bred\b/i.test(text)) return { ...base, status: 'supported', detail: text.slice(0, 120) }
  if (/(can't|cannot|unable|no image|not able|don't see|does not contain|not an image)/i.test(text)
    || /(无法|不能|看不到|没有图片|不是图片|不支持图片|未看到)/i.test(text)) {
    return { ...base, status: 'unsupported', detail: text.slice(0, 120) }
  }
  if (/\b(blue|green|yellow|black|orange|purple|pink|gray|grey)\b/i.test(text)) {
    return { ...base, status: 'unsupported', detail: text.slice(0, 120) }
  }
  return { ...base, status: 'accepted', detail: text.slice(0, 120) }
}

async function probeReasoning(target, model, levels, signal) {
  const tested = []
  for (const level of levels) {
    const result = await requestJson(target, model, reasoningBody(target, model, level), signal)
    if (result.ok) {
      const evidence = reasoningEvidence(result.parsed)
      tested.push({
        level,
        status: evidence ? 'supported' : 'accepted',
        statusCode: result.status,
        latencyMs: result.latencyMs,
        detail: bodyText(result.parsed).slice(0, 120),
      })
      continue
    }
    const category = classifyFailure(result, 'reasoning')
    tested.push({
      level,
      status: category === 'unsupported' ? 'unsupported' : 'error',
      statusCode: result.status,
      latencyMs: result.latencyMs,
      detail: responseDetail(result),
    })
  }
  return tested
}

async function modelsFor(ctx, provider, refresh) {
  if (refresh) CACHE.clear()
  const adapter = adapterFor(ctx, provider)
  const metadata = await metadataFor(adapter, provider, refresh).catch(() => new Map())
  const listed = await ctx.llm.listModels(provider)
  const models = []
  for (const item of listed) {
    let info = item
    try {
      info = await ctx.llm.resolveModelInfo(provider, item.id)
    } catch {
      // listModels metadata is enough when exact resolution fails; the probe
      // itself reports the actionable error.
    }
    const configuredLevels = info.reasoning?.efforts?.map(effort => effort.id) ?? []
    const meta = metadata.get(item.id) ?? null
    let fingerprint = null
    let liveProbeRequests = null
    let cached = null
    let effectiveEfforts = null
    let reasoningSupported = null
    try {
      const target = await resolveProbeTarget(adapter, provider, item.id)
      fingerprint = probeFingerprint(provider, item.id, target)
      liveProbeRequests = 1 + candidateReasoningLevels(target, configuredLevels, item.id).length
      cached = cachedResult(`${fingerprint}\u0000${provider}\u0000${item.id}`)
      effectiveEfforts = target.kind === 'pi-ai' ? effectiveReasoningEfforts(target) : null
      reasoningSupported = target.kind === 'pi-ai' ? target.reasoning === true : null
    } catch {
      // A listed model can remain visible even when its endpoint is
      // incomplete. The live probe reports the actionable resolution error.
    }
    let effectiveLevels = effectiveEfforts !== null ? Object.keys(effectiveEfforts) : configuredLevels
    const verified = verifiedReasoningLevels(item.id)
    if (verified !== null) {
      effectiveLevels = verified
      if (effectiveEfforts !== null) {
        effectiveEfforts = Object.fromEntries(
          Object.entries(effectiveEfforts).filter(([level]) => verified.includes(level)),
        )
      }
    }
    models.push({
      provider,
      id: item.id,
      name: info.name ?? item.name ?? item.id,
      inputModalities: meta?.inputModalities ?? info.inputModalities ?? null,
      reasoningLevels: meta?.reasoningLevels?.length ? meta.reasoningLevels : effectiveLevels,
      configuredInputModalities: info.inputModalities ?? null,
      configuredReasoningLevels: effectiveLevels,
      configuredReasoning: reasoningSupported,
      configuredReasoningEfforts: effectiveEfforts,
      declaredReasoningEfforts: meta?.reasoningEfforts ?? null,
      metadata: meta,
      fingerprint,
      liveProbeRequests,
      cached,
    })
  }
  return models
}

async function probeOne(ctx, provider, model, signal, metadataOnly = false) {
  const adapter = adapterFor(ctx, provider)
  const info = await ctx.llm.resolveModelInfo(provider, model)
  const target = await resolveProbeTarget(adapter, provider, model)
  const fingerprint = probeFingerprint(provider, model, target)
  const configuredLevels = info.reasoning?.efforts?.map(effort => effort.id) ?? []
  const declared = {
    inputModalities: info.inputModalities ?? null,
    reasoningLevels: configuredLevels,
  }
  if (metadataOnly) {
    const meta = (await metadataFor(adapter, provider, false).catch(() => new Map())).get(model) ?? null
    const inputs = meta?.inputModalities ?? declared.inputModalities
    const levels = meta?.reasoningLevels?.length ? meta.reasoningLevels : configuredLevels
    const imageStatus = Array.isArray(inputs) && inputs.length > 0
      ? inputs.includes('image') ? 'declared' : 'unsupported'
      : 'unknown'
    return {
      provider,
      model,
      testedAt: new Date().toISOString(),
      mode: 'metadata',
      cacheSchema: CACHE_SCHEMA,
      fingerprint,
      declared,
      metadata: meta,
      image: {
        status: imageStatus,
        detail: meta === null ? '供应商没有返回模型元数据' : `元数据声明：${Array.isArray(inputs) ? inputs.join(', ') : '未知'}`,
      },
      reasoning: levels.map(level => ({ level, status: 'declared' })),
    }
  }
  const levels = candidateReasoningLevels(target, configuredLevels, model)
  const [image, reasoning] = await Promise.all([
    probeImage(target, model, signal),
    probeReasoning(target, model, levels, signal),
  ])
  const result = {
    provider,
    model,
    testedAt: new Date().toISOString(),
    mode: 'live',
    cacheSchema: CACHE_SCHEMA,
    fingerprint,
    declared,
    image,
    reasoning,
  }
  CACHE.set(`${fingerprint}\u0000${provider}\u0000${model}`, result)
  return result
}

async function handle(ctx, request) {
  if (request.method === 'GET') {
    const url = new URL(request.url, 'http://dsh.local')
    const provider = url.searchParams.get('provider')
    if (provider === null || provider.length === 0) return failure('bad-request', '缺少 provider 参数', 400)
    try {
      const models = await modelsFor(ctx, provider, url.searchParams.get('refresh') === '1')
      return envelope({ provider, models })
    } catch (error) {
      return failure('models-failed', errorMessage(error))
    }
  }

  if (request.method !== 'POST') return failure('method-not-allowed', '仅支持 GET 或 POST', 405)
  const mediaType = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase()
  if (mediaType !== 'application/json') return failure('unsupported-media-type', '请求必须使用 application/json', 415)
  const payload = await request.json().catch(() => null)
  const provider = payload?.provider
  const model = payload?.model
  const metadataOnly = payload?.metadataOnly === true
  if (typeof provider !== 'string' || provider.length === 0 || typeof model !== 'string' || model.length === 0) {
    return failure('bad-request', '缺少 provider 或 model', 400)
  }
  try {
    return envelope(await probeOne(ctx, provider, model, request.signal, metadataOnly))
  } catch (error) {
    return failure('probe-failed', errorMessage(error))
  }
}

export function apply(ctx) {
  ctx.effect(() => ctx.connection.fetch.register({
    path: ROUTE,
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    async fetch(request) {
      try {
        return await handle(ctx, request)
      } catch (error) {
        return failure('internal', errorMessage(error))
      }
    },
  }), 'model-capability: exact API route')
}
