/**
 * Browser half of the Model Capability Probe bundle.
 *
 * Adds a compact panel to every provider card in Settings -> Models. The panel
 * probes the provider's advertised models through the Host route and shows:
 *   - whether the endpoint actually accepts an image for that model;
 *   - which reasoning/thinking levels the endpoint accepts.
 *
 * Results are cached by provider, model, and endpoint/account fingerprint. Live
 * probes require explicit confirmation; metadata-only probes remain automatic.
 */

window.__ModuleLoader__.load({
  id: '@local/dsh-model-capability-probe',
  factory(require) {
    const React = require('react')
    const NS = 'modelCapability'
    const AUTO_KEY = 'dsh.model-capability.auto'
    const AUTO_ENABLE_KEY = 'dsh.model-capability.auto-enable'
    const METADATA_KEY = 'dsh.model-capability.metadata'
    const RESULT_PREFIX = 'dsh.model-capability.result.v2.'
    const CACHE_SCHEMA = 2
    const CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000
    const WRITABLE_REASONING_LEVELS = new Set(['minimal', 'low', 'medium', 'high', 'xhigh', 'max'])
    const PROBE_CONCURRENCY = 3

    // All provider cards share this queue so opening Settings does not fire one
    // request burst per provider. At most a few model probes run at a time.
    let activeProbes = 0
    const probeQueue = []
    function enqueueProbe(task) {
      return new Promise((resolve, reject) => {
        probeQueue.push({ task, resolve, reject })
        pumpProbeQueue()
      })
    }
    function pumpProbeQueue() {
      while (activeProbes < PROBE_CONCURRENCY && probeQueue.length > 0) {
        const item = probeQueue.shift()
        activeProbes += 1
        Promise.resolve()
          .then(item.task)
          .then(item.resolve, item.reject)
          .finally(() => {
            activeProbes -= 1
            pumpProbeQueue()
          })
      }
    }
    const dictionaries = {
      en: {
        'title': 'Model capability probe',
        'subtitle': 'Reads provider metadata by default (zero tokens); live testing is optional.',
        'auto': 'Auto-detect',
        'autoEnable': 'Auto-enable',
        'metadataOnly': 'Metadata only (no tokens)',
        'metadataHint': 'Reads provider model metadata without calling the model.',
        'declared': 'Declared',
        'runAll': 'Test untested',
        'stop': 'Stop',
        'stopping': 'Stopping',
        'liveConfirm': 'Live testing will call {models} model(s) with up to {requests} inference request(s), which may consume tokens and incur charges. Continue?',
        'liveWaiting': '{count} model(s) are waiting. Choose “Test untested” to review the request estimate and confirm live testing.',
        'stopped': 'Stopped after {done}/{total} completed model(s). No remaining model will be started; an in-flight request may already have reached the provider and incurred charges.',
        'enableAll': 'Enable all',
        'enable': 'Enable',
        'enabled': 'Enabled',
        'enabling': 'Enabling',
        'enableDone': 'Enabled {count} model(s).',
        'enableSummary': 'Enable finished: {complete} complete, {partial} partial, {failed} failed.',
        'enableNone': 'No detected capability to enable.',
        'enableFailed': 'Enable failed',
        'enableHint': 'Enable writes detected capabilities into this provider configuration.',
        'enableInvalidModels': 'The current models setting is invalid; no capability settings were changed.',
        'enableInvalidOverrides': 'The current modelOverrides setting is invalid; no capability settings were changed.',
        'enableMixedCatalog': 'Explicit models and modelOverrides are both configured; refusing an unsafe write.',
        'enableModelMissing': 'The model is not present exactly once in the explicit model list; refusing to replace the inherited catalog.',
        'enableInputUnknown': 'The current input modalities cannot be resolved safely; no capability settings were changed.',
        'enableReasoningUnsafe': 'Reasoning levels could not be added safely because the provider wire mapping is unavailable. Existing levels were preserved.',
        'enableReasoningDisabled': 'Reasoning is disabled in the current provider configuration and was left unchanged. The remaining detected capabilities will still be applied.',
        'enableConfigChanged': 'The provider configuration changed after detection. Refresh and detect the model again before enabling.',
        'refresh': 'Refresh',
        'updateModels': 'Update model list',
        'updatingModels': 'Updating list',
        'updateModelsDone': 'Provider returned {found}; added {added}, kept {kept}.',
        'updateModelsCurrent': 'Model list is already up to date ({found} advertised).',
        'updateModelsEmpty': 'The provider returned no models; the configured list was left unchanged.',
        'updateModelsHint': 'Fetch the provider model directory and add new IDs without overwriting existing settings. If live auto-detect is enabled, new models may consume tokens.',
        'updateModelsFailed': 'Model-list update failed',
        'updateModelsCatalog': 'This provider inherits its installed catalog. Updating would replace it with a fixed list, so no changes were made.',
        'updateModelsOverrides': 'This provider uses modelOverrides; converting its catalog to a fixed models list would be unsafe, so no changes were made.',
        'updateModelsInvalidConfig': 'The current models setting is not a list; no changes were made.',
        'testing': 'Testing',
        'models': 'models',
        'image': 'Image',
        'thinking': 'Thinking',
        'notTested': 'Not tested',
        'supported': 'Supported',
        'accepted': 'Accepted',
        'unsupported': 'Unsupported',
        'error': 'Failed',
        'none': 'None',
        'unknown': 'Unknown',
        'needKey': 'Configure an API key to probe this provider.',
        'empty': 'No models are available yet.',
        'runOne': 'Test',
        'progress': 'Testing {done}/{total}: {model}',
        'failed': 'Probe failed',
        'clear': 'Clear results',
      },
      zh: {
        'title': '模型能力检测',
        'subtitle': '默认读取供应商元数据（不耗 token），也可切换真实检测。',
        'auto': '自动检测',
        'autoEnable': '自动启用',
        'metadataOnly': '仅元数据（不耗 token）',
        'metadataHint': '只读取供应商模型元数据，不调用模型。',
        'declared': '声明',
        'runAll': '检测未测模型',
        'stop': '停止',
        'stopping': '正在停止',
        'liveConfirm': '真实检测将调用 {models} 个模型，最多发起 {requests} 次推理请求，可能消耗 token 并产生费用。是否继续？',
        'liveWaiting': '有 {count} 个模型等待检测。请选择“检测未测模型”，查看请求上限并确认真实检测。',
        'stopped': '已在完成 {done}/{total} 个模型后停止，不会再启动剩余检测；进行中的请求可能已到达供应商并产生费用。',
        'enableAll': '启用全部',
        'enable': '启用',
        'enabled': '已启用',
        'enabling': '启用中',
        'enableDone': '已启用 {count} 个模型。',
        'enableSummary': '启用完成：成功 {complete} 个，部分完成 {partial} 个，失败 {failed} 个。',
        'enableNone': '暂无可启用的检测结果。',
        'enableFailed': '启用失败',
        'enableHint': '启用会把检测到的能力写入当前供应商配置。',
        'enableInvalidModels': '当前 models 配置无效，未写入任何能力设置。',
        'enableInvalidOverrides': '当前 modelOverrides 配置无效，未写入任何能力设置。',
        'enableMixedCatalog': '同时存在显式 models 和 modelOverrides，为避免破坏配置，已拒绝写入。',
        'enableModelMissing': '目标模型未在显式模型列表中恰好出现一次，为避免替换继承目录，已拒绝写入。',
        'enableInputUnknown': '无法安全解析当前输入模态，未写入任何能力设置。',
        'enableReasoningUnsafe': '缺少供应商精确 wire 映射，无法安全新增思考档位；现有档位已保留。',
        'enableReasoningDisabled': '当前供应商配置已关闭思考档位，未作修改；其余检测到的能力仍会继续写入。',
        'enableConfigChanged': '检测后供应商配置已变化，请刷新并重新检测该模型后再启用。',
        'refresh': '刷新',
        'updateModels': '更新模型列表',
        'updatingModels': '正在更新列表',
        'updateModelsDone': '供应商返回 {found} 个模型；新增 {added} 个，保留 {kept} 个。',
        'updateModelsCurrent': '模型列表已是最新（供应商返回 {found} 个）。',
        'updateModelsEmpty': '供应商未返回模型，已保留当前配置。',
        'updateModelsHint': '从供应商目录获取模型，仅按 ID 添加新模型，不覆盖现有配置；若开启真实自动检测，新模型可能消耗 token。',
        'updateModelsFailed': '更新模型列表失败',
        'updateModelsCatalog': '当前供应商继承内置模型目录；更新会把它替换成固定列表，因此未作修改。',
        'updateModelsOverrides': '该供应商使用 modelOverrides；转换成固定 models 列表可能破坏目录继承，因此未作修改。',
        'updateModelsInvalidConfig': '当前 models 配置不是列表，因此未作修改。',
        'testing': '检测中',
        'models': '个模型',
        'image': '图片',
        'thinking': '思考',
        'notTested': '未检测',
        'supported': '支持',
        'accepted': '接受',
        'unsupported': '不支持',
        'error': '失败',
        'none': '无',
        'unknown': '未知',
        'needKey': '请先配置 API Key，再检测该供应商。',
        'empty': '暂无可用模型。',
        'runOne': '检测',
        'progress': '正在检测 {done}/{total}：{model}',
        'failed': '检测失败',
        'clear': '清除结果',
      },
    }

    const STATUS_STYLE = {
      supported: {
        color: 'var(--dsw-alias-state-success-primary, #15803d)',
        background: 'var(--dsw-alias-state-success-tertiary, #f0fdf4)',
        border: 'var(--dsw-alias-state-success-secondary, #bbf7d0)',
      },
      accepted: {
        color: 'var(--dsw-alias-state-warning-primary, #a16207)',
        background: 'var(--dsw-alias-state-warning-tertiary, #fefce8)',
        border: 'var(--dsw-alias-state-warning-secondary, #fef08a)',
      },
      declared: {
        color: 'var(--dsw-alias-state-info-primary, #1d4ed8)',
        background: 'var(--dsw-alias-state-info-tertiary, #eff6ff)',
        border: 'var(--dsw-alias-state-info-secondary, #bfdbfe)',
      },
      unsupported: {
        color: 'var(--dsw-alias-label-tertiary, #777)',
        background: 'var(--dsw-alias-bg-l2, rgba(0, 0, 0, 0.04))',
        border: 'var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.1))',
      },
      error: {
        color: 'var(--dsw-alias-state-error-primary, #b91c1c)',
        background: 'var(--dsw-alias-state-error-tertiary, #fef2f2)',
        border: 'var(--dsw-alias-state-error-secondary, #fecaca)',
      },
      idle: {
        color: 'var(--dsw-alias-label-tertiary, #888)',
        background: 'transparent',
        border: 'var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12))',
      },
    }

    const chipStyle = (tone) => ({
      display: 'inline-flex',
      alignItems: 'center',
      boxSizing: 'border-box',
      minHeight: '10px',
      padding: '0px 6px',
      borderRadius: '5px',
      border: `1px solid ${(STATUS_STYLE[tone] ?? STATUS_STYLE.idle).border}`,
      background: (STATUS_STYLE[tone] ?? STATUS_STYLE.idle).background,
      color: (STATUS_STYLE[tone] ?? STATUS_STYLE.idle).color,
      fontSize: '11px',
      lineHeight: '18px',
      whiteSpace: 'nowrap',
    })

    function Chip({ tone, children, title }) {
      return React.createElement('span', { style: chipStyle(tone), title }, children)
    }

    function readAuto() {
      try { return localStorage.getItem(AUTO_KEY) !== '0' } catch { return true }
    }

    function writeAuto(value) {
      try { localStorage.setItem(AUTO_KEY, value ? '1' : '0') } catch { /* private mode */ }
    }

    function readCache(provider) {
      try {
        const parsed = JSON.parse(localStorage.getItem(`${RESULT_PREFIX}${provider}`) ?? '{}')
        if (parsed?.version !== CACHE_SCHEMA || parsed.results === null
          || typeof parsed.results !== 'object' || Array.isArray(parsed.results)) return {}
        return parsed.results
      } catch {
        return {}
      }
    }

    function writeCache(provider, results) {
      try {
        localStorage.setItem(`${RESULT_PREFIX}${provider}`, JSON.stringify({
          version: CACHE_SCHEMA,
          savedAt: new Date().toISOString(),
          results,
        }))
      } catch { /* private mode */ }
    }

    function clearCache(provider) {
      try { localStorage.removeItem(`${RESULT_PREFIX}${provider}`) } catch { /* private mode */ }
    }

    function resultMatchesModel(result, model, now = Date.now()) {
      if (result === null || typeof result !== 'object' || result.cacheSchema !== CACHE_SCHEMA) return false
      if (typeof result.fingerprint !== 'string' || result.fingerprint.length === 0
        || result.fingerprint !== model?.fingerprint) return false
      const testedAt = Date.parse(result.testedAt ?? '')
      return Number.isFinite(testedAt) && now - testedAt <= CACHE_TTL_MS
    }

    function readAutoEnable() {
      try { return localStorage.getItem(AUTO_ENABLE_KEY) === '1' } catch { return false }
    }

    function writeAutoEnable(value) {
      try { localStorage.setItem(AUTO_ENABLE_KEY, value ? '1' : '0') } catch { /* private mode */ }
    }

    function readMetadataOnly() {
      try { return localStorage.getItem(METADATA_KEY) !== '0' } catch { return true }
    }

    function writeMetadataOnly(value) {
      try { localStorage.setItem(METADATA_KEY, value ? '1' : '0') } catch { /* private mode */ }
    }

    function getPath(root, path) {
      let node = root
      for (const part of path) {
        if (node === null || typeof node !== 'object') return undefined
        node = node[part]
      }
      return node
    }

    function setPath(root, path, value) {
      let node = root
      for (let index = 0; index < path.length - 1; index += 1) {
        const part = path[index]
        if (node[part] === null || typeof node[part] !== 'object') node[part] = {}
        node = node[part]
      }
      node[path[path.length - 1]] = value
    }

    function modelListUpdateTarget(current, overrides, isPiAi) {
      if (overrides !== undefined) {
        if (overrides === null || typeof overrides !== 'object' || Array.isArray(overrides)
          || Object.keys(overrides).length > 0) return { error: 'updateModelsOverrides' }
      }
      if (current !== undefined && !Array.isArray(current)) return { error: 'updateModelsInvalidConfig' }
      if (isPiAi && (current === undefined || current.length === 0)) return { error: 'updateModelsCatalog' }
      return { entries: Array.isArray(current) ? current.slice() : [] }
    }

    function uniqueValues(values) {
      return [...new Set(values.filter(value => typeof value === 'string' && value.length > 0))]
    }

    function sameEfforts(left, right) {
      const leftKeys = Object.keys(left ?? {}).sort()
      const rightKeys = Object.keys(right ?? {}).sort()
      if (leftKeys.length !== rightKeys.length) return false
      return leftKeys.every((key, index) => key === rightKeys[index]
        && left[key] === right[key])
    }

    function desiredCapabilities(result, isPiAi) {
      const image = result?.image?.status === 'supported' || result?.image?.status === 'declared'
      const reasoning = isPiAi && Array.isArray(result?.reasoning)
        ? uniqueValues(result.reasoning
          .filter(item => item !== null && typeof item === 'object'
            && (item.status === 'supported' || item.status === 'declared')
            && item.level !== 'off' && WRITABLE_REASONING_LEVELS.has(item.level))
          .map(item => item.level))
        : []
      return { image, reasoning, applicable: image || reasoning.length > 0 }
    }

    function configuredInputs(model) {
      return Array.isArray(model?.configuredInputModalities)
        ? uniqueValues(model.configuredInputModalities)
        : []
    }

    function configuredReasoning(model) {
      return Array.isArray(model?.configuredReasoningLevels)
        ? uniqueValues(model.configuredReasoningLevels)
        : []
    }

    function reconcileEnabledResult(model, result, isPiAi) {
      if (result === null || typeof result !== 'object') return result
      const desired = desiredCapabilities(result, isPiAi)
      if (!desired.applicable) {
        const next = { ...result, enabled: false, enableState: 'not-applicable' }
        delete next.enabledAt
        delete next.enabledChanged
        return next
      }
      const inputs = configuredInputs(model)
      const efforts = configuredReasoning(model)
      const imageMatches = !desired.image || inputs.includes('image')
      const matchedEfforts = desired.reasoning.filter(level => efforts.includes(level)).length
      const enabled = imageMatches && matchedEfforts === desired.reasoning.length
      const matched = (desired.image && imageMatches ? 1 : 0) + matchedEfforts
      const next = {
        ...result,
        enabled,
        enableState: enabled ? 'enabled' : matched > 0 ? 'partial' : 'not-enabled',
      }
      if (enabled) delete next.enableError
      else {
        delete next.enabledAt
        delete next.enabledChanged
      }
      return next
    }

    function capabilityConfigError(code) {
      const error = new Error(code)
      error.code = code
      return error
    }

    function planCapabilityWrite(config, settingsPath, isPiAi, model, result) {
      const desired = desiredCapabilities(result, isPiAi)
      if (!desired.applicable) return { changed: false, applicable: false, model: model.id }
      const profileConfig = getPath(config, settingsPath)
      if (profileConfig === null || typeof profileConfig !== 'object' || Array.isArray(profileConfig)) {
        throw capabilityConfigError('enableInvalidModels')
      }
      const currentModels = profileConfig.models
      if (currentModels !== undefined && !Array.isArray(currentModels)) {
        throw capabilityConfigError('enableInvalidModels')
      }
      const currentOverrides = profileConfig.modelOverrides
      if (currentOverrides !== undefined
        && (currentOverrides === null || typeof currentOverrides !== 'object' || Array.isArray(currentOverrides))) {
        throw capabilityConfigError('enableInvalidOverrides')
      }
      const entries = Array.isArray(currentModels) ? currentModels.slice() : []
      const overrides = currentOverrides !== undefined ? { ...currentOverrides } : {}
      const explicit = entries.length > 0
      if (explicit && Object.keys(overrides).length > 0) throw capabilityConfigError('enableMixedCatalog')
      const inputField = isPiAi ? 'input' : 'inputModalities'
      const applyDesired = (existing) => {
        const next = { ...existing }
        const effectiveInputs = uniqueValues([
          ...configuredInputs(model),
          ...(Array.isArray(existing[inputField]) ? existing[inputField] : []),
        ])
        let changed = false
        if (desired.image && !effectiveInputs.includes('image')) {
          if (effectiveInputs.length === 0
            || effectiveInputs.some(modality => modality !== 'text' && modality !== 'image')) {
            throw capabilityConfigError('enableInputUnknown')
          }
          next[inputField] = uniqueValues([...effectiveInputs, 'image'])
          changed = true
        }
        const currentEfforts = existing.reasoningEfforts
        const currentEffortsValid = currentEfforts === undefined
          || (currentEfforts !== null && typeof currentEfforts === 'object' && !Array.isArray(currentEfforts))
        let changedReasoning = false
        let reasoningComplete = true
        let reasoningWarning
        if (desired.reasoning.length > 0) {
          // A declared `reasoningEfforts` dict pins every undeclared level to
          // unsupported, so writing only the levels we add would silently erase
          // inherited levels. Rebuild the complete effective map instead, and
          // refuse the reasoning write when any effective wire is unknown.
          const effectiveMap = model?.configuredReasoningEfforts
          const mapKnown = effectiveMap !== null && typeof effectiveMap === 'object'
            && !Array.isArray(effectiveMap)
          const unresolvedEfforts = []
          const nextEfforts = {}
          if (!mapKnown) {
            unresolvedEfforts.push(...desired.reasoning)
          } else {
            for (const [level, wire] of Object.entries(effectiveMap)) {
              if (wire === null) {
                if (level === 'off') nextEfforts[level] = null
                else unresolvedEfforts.push(level)
              } else if (typeof wire === 'string' && wire.length > 0) {
                nextEfforts[level] = wire
              } else {
                unresolvedEfforts.push(level)
              }
            }
            const declaredEfforts = model?.declaredReasoningEfforts !== null
              && typeof model?.declaredReasoningEfforts === 'object'
              && !Array.isArray(model.declaredReasoningEfforts)
              ? model.declaredReasoningEfforts : {}
            for (const level of desired.reasoning) {
              if (Object.prototype.hasOwnProperty.call(nextEfforts, level)) continue
              const wire = declaredEfforts[level]
              if (typeof wire === 'string' && wire.length > 0 && wire.length <= 64
                && !/[\u0000-\u001f\u007f]/u.test(wire)) {
                nextEfforts[level] = wire
              } else {
                unresolvedEfforts.push(level)
              }
            }
          }
          if (currentEfforts === false) {
            // `reasoningEfforts: false` is a valid, explicit opt-out. Respect it
            // and still allow an independently safe image write to proceed.
            reasoningComplete = false
            reasoningWarning = 'enableReasoningDisabled'
          } else if (unresolvedEfforts.length === 0) {
            if (!currentEffortsValid) throw capabilityConfigError('enableReasoningUnsafe')
            const alreadyEffective = desired.reasoning.every(level =>
              Object.prototype.hasOwnProperty.call(effectiveMap ?? {}, level))
            if (!alreadyEffective && !sameEfforts(nextEfforts, currentEfforts ?? {})) {
              next.reasoningEfforts = nextEfforts
              changedReasoning = true
            }
          } else {
            reasoningComplete = false
            reasoningWarning = 'enableReasoningUnsafe'
          }
        }
        return {
          next,
          changed: changed || changedReasoning,
          complete: reasoningComplete,
          warning: reasoningWarning,
        }
      }

      if (explicit) {
        const positions = entries
          .map((item, index) => item !== null && typeof item === 'object' && item.id === model.id ? index : -1)
          .filter(index => index >= 0)
        if (positions.length !== 1) throw capabilityConfigError('enableModelMissing')
        const position = positions[0]
        const applied = applyDesired(entries[position])
        if (!applied.changed) {
          return { changed: false, applicable: true, complete: applied.complete, warning: applied.warning, model: model.id }
        }
        entries[position] = applied.next
        return {
          changed: true,
          applicable: true,
          complete: applied.complete,
          warning: applied.warning,
          model: model.id,
          path: [...settingsPath, 'models'],
          value: entries,
        }
      }

      if (!isPiAi) throw capabilityConfigError('enableModelMissing')
      const existingOverride = overrides[model.id]
      if (existingOverride !== undefined && (existingOverride === null
        || typeof existingOverride !== 'object' || Array.isArray(existingOverride)
        || Object.prototype.hasOwnProperty.call(existingOverride, 'id'))) {
        throw capabilityConfigError('enableInvalidOverrides')
      }
      const applied = applyDesired(existingOverride ?? {})
      if (!applied.changed) {
        return { changed: false, applicable: true, complete: applied.complete, warning: applied.warning, model: model.id }
      }
      overrides[model.id] = applied.next
      return {
        changed: true,
        applicable: true,
        complete: applied.complete,
        warning: applied.warning,
        model: model.id,
        path: [...settingsPath, 'modelOverrides'],
        value: overrides,
      }
    }

    function adoptDiscoveredModel(candidate, isPiAi) {
      const entry = { id: candidate.id }
      if (typeof candidate.name === 'string' && candidate.name.length > 0) entry.name = candidate.name
      if (typeof candidate.contextWindow === 'number' && candidate.contextWindow > 0) entry.contextWindow = candidate.contextWindow
      if (typeof candidate.maxTokens === 'number' && candidate.maxTokens > 0) entry.maxTokens = candidate.maxTokens
      const modalities = Array.isArray(candidate.inputModalities)
        ? uniqueValues(candidate.inputModalities).filter(modality => modality === 'text' || modality === 'image')
        : []
      if (modalities.length > 0) entry[isPiAi ? 'input' : 'inputModalities'] = modalities
      return entry
    }

    // Settings writes from different provider cards share one namespace. Keep
    // them in one promise chain so two cards cannot race each other's revision
    // and produce a settings/conflict that looks like a probe failure.
    let settingsWriteChain = Promise.resolve()
    function queueSettingsWrite(task) {
      const run = settingsWriteChain.then(task, task)
      settingsWriteChain = run.catch(() => undefined)
      return run
    }

    function statusLabel(t, status) {
      if (status === 'supported') return t('supported')
      if (status === 'declared') return t('declared')
      if (status === 'accepted') return t('accepted')
      if (status === 'unsupported') return t('unsupported')
      if (status === 'error') return t('error')
      if (status === 'unknown') return t('unknown')
      return t('notTested')
    }

    function summaryText(t, models, results) {
      const tested = models.filter(model => results[model.id] !== undefined)
      const image = tested.filter(model => {
        const status = results[model.id]?.image?.status
        return status === 'supported' || status === 'declared'
      }).length
      if (tested.length === 0) return `${models.length} ${t('models')}`
      return `${models.length} ${t('models')} · ${t('image')} ${image}/${tested.length}`
    }

    function ProviderCapabilityPanel(props) {
      const provider = props?.provider
      const providerId = provider?.provider
      const settingsNsForProvider = provider?.settingsNs
      const isPiAiProvider = settingsNsForProvider === 'llm-pi-ai' || String(settingsNsForProvider).includes('pi-ai')
      const configured = props?.configured !== false
      const keyConfigured = props?.keyConfigured !== false
      const [models, setModels] = React.useState([])
      const [results, setResults] = React.useState({})
      const [loading, setLoading] = React.useState(false)
      const [running, setRunning] = React.useState(false)
      const [progress, setProgress] = React.useState(null)
      const [probeMessage, setProbeMessage] = React.useState('')
      const [error, setError] = React.useState('')
      const [auto, setAuto] = React.useState(readAuto)
      const [autoEnable, setAutoEnable] = React.useState(readAutoEnable)
      const [metadataOnly, setMetadataOnly] = React.useState(readMetadataOnly)
      const [enabling, setEnabling] = React.useState(false)
      const [enableMessage, setEnableMessage] = React.useState('')
      const [updatingModels, setUpdatingModels] = React.useState(false)
      const [updateMessage, setUpdateMessage] = React.useState('')
      const mounted = React.useRef(true)
      const runningRef = React.useRef(false)
      const autoRef = React.useRef(auto)
      const autoEnableRef = React.useRef(autoEnable)
      const metadataOnlyRef = React.useRef(metadataOnly)
      const resultsRef = React.useRef(results)
      const updatingModelsRef = React.useRef(false)
      const stopRequestedRef = React.useRef(false)
      const abortControllerRef = React.useRef(null)
      const loadSequenceRef = React.useRef(0)
      const loadModelsRef = React.useRef(null)

      React.useEffect(() => () => {
        mounted.current = false
        stopRequestedRef.current = true
        abortControllerRef.current?.abort()
      }, [])
      React.useEffect(() => { autoRef.current = auto }, [auto])
      React.useEffect(() => { autoEnableRef.current = autoEnable }, [autoEnable])
      React.useEffect(() => { metadataOnlyRef.current = metadataOnly }, [metadataOnly])
      React.useEffect(() => { resultsRef.current = results }, [results])

      const probeOne = async (model, signal) => {
        const response = await fetch('api/model-capability', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          signal,
          body: JSON.stringify({ provider: providerId, model, metadataOnly: metadataOnlyRef.current }),
        })
        let payload
        try { payload = await response.json() } catch { throw new Error('transport') }
        if (payload?.ok !== true) throw new Error(payload?.error?.message ?? 'probe failed')
        return payload.value
      }

      const loadCurrentModel = async (id) => {
        const response = await fetch(`api/model-capability?provider=${encodeURIComponent(providerId)}`)
        const payload = await response.json()
        if (payload?.ok !== true) throw new Error(payload?.error?.message ?? 'models failed')
        const loaded = Array.isArray(payload.value?.models) ? payload.value.models : []
        return loaded.find(candidate => candidate?.id === id) ?? null
      }

      const enableModel = async (model, result) => {
        const settingsApi = ProviderCapabilityPanel.settings
        if (settingsApi === undefined || settingsApi === null || typeof settingsApi.mutate !== 'function') {
          throw new Error('settings remote unavailable')
        }
        const settingsNs = provider?.settingsNs
        if (!settingsNs) throw new Error('settings namespace unavailable')
        const settingsPath = Array.isArray(provider?.settingsPath) ? provider.settingsPath.slice() : []
        const isPiAi = settingsNs === 'llm-pi-ai' || String(settingsNs).includes('pi-ai')
        return queueSettingsWrite(async () => {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            const described = await settingsApi.describe()
            if (described?.ok !== true) throw new Error(described?.error?.message ?? 'settings read failed')
            const namespaces = Array.isArray(described.value?.namespaces) ? described.value.namespaces : []
            const nsView = namespaces.find(item => item !== null && typeof item === 'object' && item.ns === settingsNs)
            if (!nsView) throw new Error(`settings namespace ${settingsNs} not found`)
            const config = JSON.parse(JSON.stringify(nsView.value ?? {}))
            // Re-read the model descriptor at write time so an endpoint,
            // credential, protocol, or reasoning-map change between detection
            // and enabling cannot persist a stale wire mapping.
            const currentModel = await loadCurrentModel(model.id)
            if (currentModel === null || currentModel.fingerprint !== model.fingerprint
              || !resultMatchesModel(result, currentModel)) {
              throw new Error(label('enableConfigChanged'))
            }
            let plan
            try {
              plan = planCapabilityWrite(config, settingsPath, isPiAi, currentModel, result)
            } catch (exception) {
              if (typeof exception?.code === 'string' && exception.code.startsWith('enable')) {
                throw new Error(label(exception.code))
              }
              throw exception
            }
            if (!plan.changed) return plan
            const response = await settingsApi.mutate(settingsNs, [{
              op: 'set',
              path: plan.path,
              value: plan.value,
            }], nsView.revision)
            if (response?.ok === true) return plan
            if (response?.error?.code === 'settings/conflict' && attempt === 0) continue
            throw new Error(response?.error?.message ?? 'settings write refused')
          }
          throw new Error('settings conflict')
        })
      }

      const updateModelList = async () => {
        if (runningRef.current || enabling || updatingModelsRef.current) return
        const settingsApi = ProviderCapabilityPanel.settings
        const llmApi = ProviderCapabilityPanel.llm
        const settingsNs = provider?.settingsNs
        if (!settingsNs || settingsApi === undefined || llmApi === undefined
          || typeof settingsApi.describe !== 'function' || typeof settingsApi.mutate !== 'function'
          || typeof llmApi.discoverModels !== 'function') {
          setUpdateMessage(`${label('updateModelsFailed')}: DSH remote unavailable`)
          return
        }
        updatingModelsRef.current = true
        loadSequenceRef.current += 1
        setUpdatingModels(true)
        setUpdateMessage('')
        setError('')
        try {
          const settingsPath = Array.isArray(provider?.settingsPath) ? provider.settingsPath.slice() : []
          const modelPath = [...settingsPath, 'models']
          const isPiAi = settingsNs === 'llm-pi-ai' || String(settingsNs).includes('pi-ai')
          const outcome = await queueSettingsWrite(async () => {
            for (let attempt = 0; attempt < 2; attempt += 1) {
              const described = await settingsApi.describe()
              if (described?.ok !== true) throw new Error(described?.error?.message ?? 'settings read failed')
              const namespaces = Array.isArray(described.value?.namespaces) ? described.value.namespaces : []
              const nsView = namespaces.find(item => item !== null && typeof item === 'object' && item.ns === settingsNs)
              if (!nsView) throw new Error(`settings namespace ${settingsNs} not found`)
              const config = JSON.parse(JSON.stringify(nsView.value ?? {}))
              const profileConfig = getPath(config, settingsPath)
              const overrides = profileConfig?.modelOverrides
              const current = getPath(config, modelPath)
              const target = modelListUpdateTarget(current, overrides, isPiAi)
              if (target.error !== undefined) throw new Error(label(target.error))
              const entries = target.entries
              const baseURL = typeof profileConfig?.baseURL === 'string' && profileConfig.baseURL.length > 0
                ? profileConfig.baseURL
                : typeof provider?.defaultBaseURL === 'string' && provider.defaultBaseURL.length > 0 ? provider.defaultBaseURL : undefined
              const api = typeof profileConfig?.api === 'string' && profileConfig.api.length > 0 ? profileConfig.api : undefined
              const discovery = await llmApi.discoverModels(settingsNs, {
                provider: providerId,
                ...(baseURL === undefined ? {} : { baseURL }),
                ...(api === undefined ? {} : { api }),
              })
              if (discovery?.ok !== true) throw new Error(discovery?.error?.message ?? 'model discovery refused')
              const candidates = [...new Map((Array.isArray(discovery.value) ? discovery.value : [])
                .filter(item => item !== null && typeof item === 'object'
                  && typeof item.id === 'string' && item.id.length > 0)
                .map(item => [item.id, item])).values()]
              if (candidates.length === 0) return { empty: true, found: 0, added: 0, kept: entries.length }
              const existingIds = new Set(entries
                .filter(item => item !== null && typeof item === 'object' && typeof item.id === 'string')
                .map(item => item.id))
              const additions = candidates
                .filter(candidate => !existingIds.has(candidate.id))
                .map(candidate => adoptDiscoveredModel(candidate, isPiAi))
              if (additions.length === 0) {
                return { empty: false, found: candidates.length, added: 0, kept: entries.length }
              }
              const response = await settingsApi.mutate(settingsNs, [{
                op: 'set',
                path: modelPath,
                value: [...entries, ...additions],
              }], nsView.revision)
              if (response?.ok === true) {
                return { empty: false, found: candidates.length, added: additions.length, kept: entries.length }
              }
              if (response?.error?.code === 'settings/conflict' && attempt === 0) continue
              throw new Error(response?.error?.message ?? 'settings write refused')
            }
            throw new Error('settings conflict')
          })
          setUpdateMessage(outcome.empty
            ? label('updateModelsEmpty')
            : outcome.added > 0 ? label('updateModelsDone', outcome) : label('updateModelsCurrent', outcome))
          if (outcome.added > 0) {
            await new Promise(resolve => setTimeout(resolve, 120))
            await loadModelsRef.current?.(false, false, true)
          }
        } catch (exception) {
          if (mounted.current) setUpdateMessage(`${label('updateModelsFailed')}: ${String(exception?.message ?? exception)}`)
        } finally {
          updatingModelsRef.current = false
          if (mounted.current) setUpdatingModels(false)
        }
      }

      const applyEnableOutcome = (result, outcome) => {
        const complete = outcome.complete === true
        const updated = {
          ...result,
          enabled: complete,
          enableState: complete ? 'enabled' : 'partial',
          enabledChanged: outcome.changed === true,
        }
        if (complete) {
          updated.enabledAt = new Date().toISOString()
          delete updated.enableError
        } else {
          delete updated.enabledAt
          updated.enableError = label(outcome.warning ?? 'enableReasoningUnsafe')
        }
        return updated
      }

      const liveRequestCount = (list) => list.reduce((total, model) => {
        const count = Number.isInteger(model?.liveProbeRequests) && model.liveProbeRequests > 0
          ? model.liveProbeRequests : 6
        return total + count
      }, 0)

      const stopRun = () => {
        if (!runningRef.current) return
        stopRequestedRef.current = true
        abortControllerRef.current?.abort()
        setProbeMessage(label('stopping'))
      }

      const runModels = async (list, options = {}) => {
        if (runningRef.current || list.length === 0) return
        if (!metadataOnlyRef.current && options.confirmedLive !== true) {
          setProbeMessage(label('liveWaiting', { count: list.length }))
          return
        }
        stopRequestedRef.current = false
        const controller = new AbortController()
        abortControllerRef.current = controller
        runningRef.current = true
        setRunning(true)
        setProbeMessage('')
        setError('')
        const shouldEnable = options.enable === undefined ? autoEnableRef.current : options.enable === true
        const next = { ...resultsRef.current }
        let completed = 0
        try {
          for (let index = 0; index < list.length; index += 1) {
            if (stopRequestedRef.current) break
            const model = list[index]
            setProgress({ done: completed, total: list.length, model: model.id })
            try {
              const result = await enqueueProbe(() => probeOne(model.id, controller.signal))
              if (stopRequestedRef.current) break
              if (!resultMatchesModel(result, model)) {
                setError('The provider configuration changed during detection. Refresh and try again.')
                continue
              }
              let value = result
              if (shouldEnable && result !== null && typeof result === 'object') {
                try {
                  const outcome = await enableModel(model, result)
                  if (outcome.applicable !== false) value = applyEnableOutcome(result, outcome)
                } catch (enableError) {
                  value = { ...result, enabled: false, enableError: String(enableError?.message ?? enableError) }
                }
              } else {
                value = reconcileEnabledResult(model, result, isPiAiProvider)
              }
              next[model.id] = value
            } catch (exception) {
              if (stopRequestedRef.current || exception?.name === 'AbortError') break
              next[model.id] = {
                provider: providerId,
                model: model.id,
                testedAt: new Date().toISOString(),
                cacheSchema: CACHE_SCHEMA,
                fingerprint: model.fingerprint,
                error: String(exception?.message ?? exception),
              }
            }
            completed += 1
            if (!mounted.current) return
            resultsRef.current = { ...next }
            setResults({ ...next })
            writeCache(providerId, next)
          }
        } finally {
          const stopped = stopRequestedRef.current
          abortControllerRef.current = null
          runningRef.current = false
          if (mounted.current) {
            setRunning(false)
            setProgress(null)
            if (stopped) setProbeMessage(label('stopped', { done: completed, total: list.length }))
          }
        }
      }

      const requestRun = (list, options = {}) => {
        if (runningRef.current || list.length === 0) return
        if (!metadataOnlyRef.current) {
          const requests = liveRequestCount(list)
          if (!window.confirm(label('liveConfirm', { models: list.length, requests }))) return
          void runModels(list, { ...options, confirmedLive: true })
          return
        }
        void runModels(list, options)
      }

      const enableOne = async (model) => {
        if (runningRef.current || enabling) return
        const result = resultsRef.current[model.id]
        if (result === undefined || result?.error) {
          setEnableMessage(label('enableNone'))
          return
        }
        setEnabling(true)
        setEnableMessage('')
        try {
          const outcome = await enableModel(model, result)
          if (outcome.applicable === false) {
            setEnableMessage(label('enableNone'))
            return
          }
          const updated = applyEnableOutcome(result, outcome)
          const next = { ...resultsRef.current, [model.id]: updated }
          resultsRef.current = next
          setResults(next)
          writeCache(providerId, next)
          setEnableMessage(outcome.complete === true
            ? (outcome.changed ? label('enableDone', { count: 1 }) : label('enabled'))
            : updated.enableError)
        } catch (exception) {
          setEnableMessage(`${label('enableFailed')}: ${String(exception?.message ?? exception)}`)
        } finally {
          if (mounted.current) setEnabling(false)
        }
      }

      const enableAll = async () => {
        if (runningRef.current || enabling) return
        const list = models.filter(model => resultsRef.current[model.id] !== undefined)
        if (list.length === 0) {
          setEnableMessage(label('enableNone'))
          return
        }
        setEnabling(true)
        setEnableMessage('')
        let count = 0
        let partialCount = 0
        let failedCount = 0
        try {
          const next = { ...resultsRef.current }
          for (const model of list) {
            const result = next[model.id]
            if (result === undefined || result?.error) continue
            try {
              const outcome = await enableModel(model, result)
              if (outcome.applicable === false) continue
              next[model.id] = applyEnableOutcome(result, outcome)
              if (outcome.complete === true) count += 1
              else partialCount += 1
              resultsRef.current = { ...next }
              setResults({ ...next })
              writeCache(providerId, next)
            } catch (exception) {
              failedCount += 1
              next[model.id] = { ...result, enabled: false, enableError: String(exception?.message ?? exception) }
              resultsRef.current = { ...next }
              setResults({ ...next })
              writeCache(providerId, next)
            }
          }
          const attempted = count + partialCount + failedCount
          setEnableMessage(attempted > 0
            ? label('enableSummary', { complete: count, partial: partialCount, failed: failedCount })
            : label('enableNone'))
        } finally {
          if (mounted.current) setEnabling(false)
        }
      }

      const loadModels = async (refresh, quiet = false, suppressAuto = false) => {
        if (providerId === undefined || providerId === null || providerId === '') return
        const loadSequence = ++loadSequenceRef.current
        if (!quiet) setLoading(true)
        setError('')
        if (refresh) {
          clearCache(providerId)
          resultsRef.current = {}
          setResults({})
        }
        try {
          const response = await fetch(`api/model-capability?provider=${encodeURIComponent(providerId)}${refresh ? '&refresh=1' : ''}`)
          const payload = await response.json()
          if (payload?.ok !== true) throw new Error(payload?.error?.message ?? 'models failed')
          if (loadSequence !== loadSequenceRef.current) return
          const loaded = Array.isArray(payload.value?.models) ? payload.value.models : []
          const local = readCache(providerId)
          const merged = {}
          for (const model of loaded) {
            const localResult = resultMatchesModel(local[model.id], model) ? local[model.id] : undefined
            const hostResult = resultMatchesModel(model.cached, model) ? model.cached : undefined
            const localTime = Date.parse(localResult?.testedAt ?? '')
            const hostTime = Date.parse(hostResult?.testedAt ?? '')
            const selected = hostResult !== undefined && (!Number.isFinite(localTime) || hostTime > localTime)
              ? hostResult : localResult
            if (selected !== undefined) merged[model.id] = reconcileEnabledResult(model, selected, isPiAiProvider)
          }
          setModels(loaded)
          resultsRef.current = merged
          setResults(merged)
          writeCache(providerId, merged)
          if (!suppressAuto && autoRef.current && !runningRef.current) {
            const missing = loaded.filter(model => resultsRef.current[model.id] === undefined)
            if (missing.length > 0) {
              if (metadataOnlyRef.current) void runModels(missing)
              else setProbeMessage(label('liveWaiting', { count: missing.length }))
            }
          }
        } catch (exception) {
          if (mounted.current && loadSequence === loadSequenceRef.current) setError(String(exception?.message ?? exception))
        } finally {
          if (mounted.current && !quiet) setLoading(false)
        }
      }
      loadModelsRef.current = loadModels

      React.useEffect(() => {
        if (configured && keyConfigured && providerId) void loadModels(false)
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [providerId, configured, keyConfigured])

      React.useEffect(() => {
        const timer = setInterval(() => {
          if (document.visibilityState !== 'hidden' && !updatingModelsRef.current) void loadModelsRef.current?.(false, true)
        }, 10_000)
        return () => clearInterval(timer)
      }, [])

      if (!providerId) return null
      const translator = ProviderCapabilityPanel.translator
      const translate = typeof translator === 'function' ? translator : (key) => key
      const label = (key, params) => translate(key, params)

      const panelStyle = {
        marginTop: '10px',
        paddingTop: '10px',
        borderTop: '1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.08))',
        color: 'var(--dsw-alias-label-primary, #111)',
        fontFamily: 'inherit',
        fontSize: '12px',
      }
      const headerStyle = {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '8px',
        flexWrap: 'wrap',
      }
      const titleStyle = { fontWeight: 600, lineHeight: '20px' }
      const hintStyle = {
        marginLeft: '6px',
        fontWeight: 400,
        color: 'var(--dsw-alias-label-tertiary, #888)',
        fontSize: '11px',
      }
      const buttonStyle = {
        padding: '4px 9px',
        borderRadius: '7px',
        border: '1px solid var(--dsw-alias-border-l2, rgba(0, 0, 0, 0.12))',
        background: 'transparent',
        color: 'inherit',
        font: 'inherit',
        cursor: running || loading || enabling || updatingModels ? 'default' : 'pointer',
        opacity: running || loading || enabling || updatingModels ? 0.55 : 1,
      }
      const primaryStyle = {
        ...buttonStyle,
        background: 'var(--dsw-alias-brand-primary, #4f46e5)',
        borderColor: 'transparent',
        color: '#fff',
      }
      const rowStyle = {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: '10px',
        padding: '7px 0',
        borderTop: '1px solid var(--dsw-alias-border-l1, rgba(0, 0, 0, 0.05))',
        flexWrap: 'wrap',
      }
      const nameStyle = { minWidth: 0, flex: '1 1 190px' }
      const idStyle = {
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
        color: 'var(--dsw-alias-label-tertiary, #888)',
        fontSize: '11px',
      }
      const tagsStyle = { display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }
      const tagLabelStyle = { color: 'var(--dsw-alias-label-tertiary, #888)', fontSize: '11px' }

      const rows = models.map((model) => {
        const result = results[model.id]
        const imageStatus = result?.image?.status
        const reasoningItems = Array.isArray(result?.reasoning) ? result.reasoning : []
        const supported = reasoningItems.filter(item => item.status === 'supported').map(item => item.level)
        const declared = reasoningItems.filter(item => item.status === 'declared').map(item => item.level)
        const accepted = reasoningItems.filter(item => item.status === 'accepted').map(item => item.level)
        const errors = reasoningItems.filter(item => item.status === 'error')
        const allUnsupported = reasoningItems.length > 0 && reasoningItems.every(item => item.status === 'unsupported')
        return React.createElement('div', { key: model.id, style: rowStyle },
          React.createElement('div', { style: nameStyle },
            React.createElement('div', { style: { fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, model.name || model.id),
            React.createElement('div', { style: idStyle },
              model.id,
              model.inputModalities ? ` · ${model.inputModalities.join(' / ')}` : ` · ${label('unknown')}`)),
          React.createElement('div', { style: tagsStyle },
            React.createElement('span', { style: tagLabelStyle }, `${label('image')}:`),
            result?.error
              ? React.createElement(Chip, { tone: 'error', title: result.error }, label('error'))
              : React.createElement(Chip, { tone: imageStatus ?? 'idle', title: result?.image?.detail ?? '' }, imageStatus ? statusLabel(label, imageStatus) : label('notTested')),
            React.createElement('span', { style: tagLabelStyle }, `${label('thinking')}:`),
            supported.length > 0 || declared.length > 0 || accepted.length > 0
              ? React.createElement(React.Fragment, null,
                supported.map(level => React.createElement(Chip, { key: `s-${level}`, tone: 'supported' }, level)),
                declared.filter(level => !supported.includes(level)).map(level => React.createElement(Chip, { key: `d-${level}`, tone: 'declared' }, level)),
                accepted.filter(level => !supported.includes(level) && !declared.includes(level)).map(level => React.createElement(Chip, { key: `a-${level}`, tone: 'accepted' }, level)))
              : allUnsupported
                ? React.createElement(Chip, { tone: 'unsupported' }, label('none'))
                : errors.length > 0 && reasoningItems.length === errors.length
                  ? React.createElement(Chip, { tone: 'error' }, label('error'))
                  : React.createElement(Chip, { tone: 'idle' }, label('notTested')),
            result?.enabled === true
              ? React.createElement(Chip, { tone: 'supported' }, label('enabled'))
              : result?.enableError
                ? React.createElement(React.Fragment, null,
                  React.createElement(Chip, { tone: 'error', title: result.enableError }, label('enableFailed')),
                  React.createElement('span', {
                    style: {
                      color: 'var(--dsw-alias-state-error-primary, #b91c1c)',
                      fontSize: '11px',
                      maxWidth: '260px',
                      whiteSpace: 'normal',
                    },
                  }, result.enableError))
                : null,
            React.createElement('button', {
              type: 'button',
              style: { ...buttonStyle, padding: '2px 7px', fontSize: '11px' },
              disabled: running || loading || enabling || updatingModels,
              onClick: () => { requestRun([model]) },
            }, label('runOne')),
            React.createElement('button', {
              type: 'button',
              style: { ...buttonStyle, padding: '2px 7px', fontSize: '11px' },
              title: label('enableHint'),
              disabled: running || loading || enabling || updatingModels || result === undefined || result?.error !== undefined || result?.enabled === true,
              onClick: () => { void enableOne(model) },
            }, enabling ? label('enabling') : label('enable'))))
      })

      return React.createElement('div', { style: panelStyle, 'data-model-capability-provider': String(providerId) },
        React.createElement('div', { style: headerStyle },
          React.createElement('div', { style: { minWidth: 0 } },
            React.createElement('span', { style: titleStyle }, label('title')),
            React.createElement('span', { style: hintStyle }, summaryText(label, models, results))),
          React.createElement('div', { style: { display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' } },
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary, #555)', fontSize: '11px' } },
              React.createElement('input', {
                type: 'checkbox',
                checked: auto,
                disabled: running || loading || enabling || updatingModels,
                onChange: event => {
                  const next = event.target.checked
                  autoRef.current = next
                  setAuto(next)
                  writeAuto(next)
                  if (next && !runningRef.current) {
                    const missing = models.filter(model => resultsRef.current[model.id] === undefined)
                    if (missing.length > 0) {
                      if (metadataOnlyRef.current) void runModels(missing)
                      else setProbeMessage(label('liveWaiting', { count: missing.length }))
                    }
                  }
                },
              }),
              label('auto')),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary, #555)', fontSize: '11px' }, title: label('metadataHint') },
              React.createElement('input', {
                type: 'checkbox',
                checked: metadataOnly,
                disabled: running || loading || enabling || updatingModels,
                onChange: event => {
                  const next = event.target.checked
                  metadataOnlyRef.current = next
                  setMetadataOnly(next)
                  writeMetadataOnly(next)
                  clearCache(providerId)
                  resultsRef.current = {}
                  setResults({})
                  if (next && autoRef.current && !runningRef.current && models.length > 0) {
                    void runModels(models)
                  } else if (!next && autoRef.current && models.length > 0) {
                    setProbeMessage(label('liveWaiting', { count: models.length }))
                  }
                },
              }),
              label('metadataOnly')),
            React.createElement('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '4px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary, #555)', fontSize: '11px' } },
              React.createElement('input', {
                type: 'checkbox',
                checked: autoEnable,
                disabled: running || loading || enabling || updatingModels,
                onChange: event => {
                  const next = event.target.checked
                  autoEnableRef.current = next
                  setAutoEnable(next)
                  writeAutoEnable(next)
                },
              }),
              label('autoEnable')),
            running
              ? React.createElement('button', {
                type: 'button',
                style: {
                  ...buttonStyle,
                  cursor: stopRequestedRef.current ? 'not-allowed' : 'pointer',
                  opacity: stopRequestedRef.current ? 0.55 : 1,
                  borderColor: 'var(--dsw-alias-state-error-primary, #b91c1c)',
                },
                disabled: stopRequestedRef.current,
                onClick: stopRun,
              }, stopRequestedRef.current ? label('stopping') : label('stop'))
              : React.createElement('button', {
                type: 'button',
                style: {
                  ...primaryStyle,
                  cursor: loading || enabling || updatingModels || models.length === 0 ? 'not-allowed' : 'pointer',
                  opacity: loading || enabling || updatingModels || models.length === 0 ? 0.55 : 1,
                },
                disabled: loading || enabling || updatingModels || models.length === 0,
                onClick: () => { requestRun(models.filter(model => results[model.id] === undefined)) },
              }, label('runAll')),
            React.createElement('button', {
              type: 'button', style: buttonStyle, disabled: running || loading || enabling || updatingModels || models.length === 0,
              onClick: () => { void enableAll() },
            }, enabling ? label('enabling') : label('enableAll')),
            React.createElement('button', {
              type: 'button', style: buttonStyle, title: label('updateModelsHint'),
              disabled: running || loading || enabling || updatingModels || !configured || !keyConfigured,
              onClick: () => { void updateModelList() },
            }, updatingModels ? label('updatingModels') : label('updateModels')),
            React.createElement('button', {
              type: 'button', style: buttonStyle, disabled: running || loading || enabling || updatingModels,
              onClick: () => { void loadModels(true) },
            }, label('refresh')))),
        React.createElement('div', { style: hintStyle }, label('subtitle')),
        loading ? React.createElement('div', { role: 'status', 'aria-live': 'polite', style: { ...hintStyle, marginTop: '6px' } }, label('testing')) : null,
        updatingModels ? React.createElement('div', { role: 'status', 'aria-live': 'polite', style: { ...hintStyle, marginTop: '6px' } }, label('updatingModels')) : null,
        running && progress ? React.createElement('div', { role: 'status', 'aria-live': 'polite', style: { ...hintStyle, marginTop: '6px' } }, label('progress', { done: progress.done + 1, total: progress.total, model: progress.model })) : null,
        probeMessage ? React.createElement('div', { role: 'status', style: { ...hintStyle, marginTop: '6px' } }, probeMessage) : null,
        error ? React.createElement('div', { role: 'alert', style: { ...hintStyle, marginTop: '6px', color: 'var(--dsw-alias-state-error-primary, #b91c1c)' } }, error) : null,
        updateMessage ? React.createElement('div', { role: 'status', style: { ...hintStyle, marginTop: '6px' } }, updateMessage) : null,
        enableMessage ? React.createElement('div', { role: 'status', style: { ...hintStyle, marginTop: '6px' } }, enableMessage) : null,
        !configured || !keyConfigured
          ? React.createElement('div', { style: { ...hintStyle, marginTop: '6px' } }, label('needKey'))
          : models.length === 0 && !loading
            ? React.createElement('div', { style: { ...hintStyle, marginTop: '6px' } }, label('empty'))
            : React.createElement('div', { 'aria-busy': running || loading || enabling || updatingModels }, rows))
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.settings', 'remote.llm'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, dictionaries), 'model-capability: dictionaries')
        const t = ctx.locale.bind(NS)
        ProviderCapabilityPanel.translator = t
        ProviderCapabilityPanel.settings = ctx.remote.settings
        ProviderCapabilityPanel.llm = ctx.remote.llm
        // The Models page declares this slot as keyed by provider settingsNs.
        // Register the adapter families this build serves; a provider card for
        // any other namespace simply shows no probe panel.
        for (const key of ['llm-pi-ai', 'llm-deepseek']) {
          ctx.slots.inject('settings.models.provider-card', () => ctx.slots.register({
            name: 'settings.models.provider-card',
            key,
            locale: NS,
          }, ProviderCapabilityPanel))
        }
      },
    }
  },
})
