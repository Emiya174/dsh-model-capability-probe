# @local/dsh-model-capability-probe

DSH 插件：在「设置 → 模型」的每个模型供应商卡片中自动检测模型能力。

## 功能

- **零 token 元数据模式（默认）**：只读取供应商的 `/models` 元数据（`modalities.input`、`reasoning_levels`），不调用模型；显示为蓝色 `声明`。
- **真实检测（可选）**：取消「仅元数据」后向模型发送一张 256×256 的白色背景 + 红色方块测试图，要求模型回答颜色。
  - `支持`：模型正确回答红色
  - `不支持`：模型明确拒绝图片，或回答其他颜色
  - `已接受`：接口返回 2xx，但没有可判定的视觉证据
- **思考档位**：元数据模式直接显示供应商声明的档位；真实模式逐个测试模型声明/协议支持的思考档位，检查回复中是否存在推理内容或推理 token 用量。OpenAI Responses/Completions 请求会保留 DSH 模型配置里的精确供应商 wire 映射；Anthropic/Google 使用各自协议原生的 thinking budget，界面统一显示标准化档位名。
- 结果按供应商、模型和当前端点/账号配置的不可逆指纹缓存在浏览器 `localStorage`；缓存有效期为 7 天。修改 `baseURL`、协议、请求头或密钥后，旧结果不会继续使用。
- 打开「模型」设置页后每 10 秒静默重读当前已配置模型。元数据模式可自动检测未缓存模型；真实检测绝不会静默启动。
- **真实检测费用保护**：每次真实检测前显示模型数和最多请求数，必须明确确认。运行中可点「停止」，当前请求会取消，剩余模型不会启动；已完成结果会保留。
- **更新模型列表**：点击供应商卡片中的「更新模型列表」，从供应商目录获取最新模型并写入 DSH。显式模型列表只添加新的模型 ID，保留现有模型及其名称、上下文、图片和思考档位等自定义配置，不会因为供应商目录暂时缺项而删除模型。pi-ai 的内置目录继承模式（无/空 `models`，无论是否存在 `modelOverrides`）会安全拒绝转换，避免把动态目录冻结或截断成一次发现结果。新模型在真实检测模式下只会进入等待状态，不会自动产生 token 消耗。
- 默认自动检测尚未缓存的元数据，可在每个供应商卡片上取消「自动检测」。
- **一键启用**：检测结果中的 `支持` / `声明` 项可以写入当前供应商配置。可按模型点「启用」，或点「启用全部」。
  - pi-ai 显式模型列表只修改目标条目；继承安装目录时只合并目标 `modelOverrides`，不会把完整目录替换成单个模型。
  - pi-ai 图片能力写入 `input`；DeepSeek 图片能力写入 `inputModalities`。
  - 推理档位只采用现有有效配置或当前供应商 `/models` 明确返回的精确 wire 映射；插件不会凭通用档位名猜测。新增任意档位时会基于当前有效完整映射重建，保留安装目录继承的所有已支持层级和 `off`，不会因局部写入把未写出的层级变成不支持。供应商未提供原始值时会保留原配置并明确提示。
  - 若配置显式写有 `reasoningEfforts: false`，视为用户主动关闭思考能力：不会覆盖该值，仍会应用图片等其它已检测能力，并提示思考档位未写入。
  - “已启用”状态每次按当前有效配置重新核对，不依赖浏览器中的历史标记。
  - 「自动启用」默认关闭；勾选后仅按上述安全规则写入。

## 安装

```powershell
git clone https://github.com/Emiya174/dsh-model-capability-probe.git D:\path\to\dsh-model-capability-probe
plugin_manager install_bundle target "D:\path\to\dsh-model-capability-probe"
```

安装到当前 profile 后，如需重新加载宿主代码：

```powershell
plugin_manager remove_bundle target "@local/dsh-model-capability-probe"
plugin_manager install_bundle target "D:\path\to\dsh-model-capability-probe"
```

## 结构

- `index.js`：宿主端 HTTP 路由 `GET/POST /api/model-capability`，负责解析供应商配置、读取模型元数据，并在需要时做真实 HTTP 探测
- `client.js`：浏览器端模型设置页卡片扩展
- `cordis.patch.yml`：插件注册
- `locale/{en,zh}.json`：文案
- `icon.svg`：插件图标

## 测试

```powershell
npm test
```

核心测试覆盖目录继承写入、继承映射完整重建、`off` 保留、冲突映射拒绝、模型列表更新拒绝冻结继承目录、显式模型保留、非法配置拒绝、真实探测的推理 wire 映射、元数据负缓存保护、缓存指纹/过期和启用状态回读。

## 注意

- 默认的元数据模式不调用模型，不产生 token 消耗；只有取消「仅元数据」并在确认对话框中同意后的真实检测才会调用供应商接口并产生 token 消耗。
- 元数据是供应商声明，未必经过实际调用验证；真实检测中的「已接受」只代表供应商接受了该档位参数，不等同于已独立验证该档位具有可观测的推理效果。
