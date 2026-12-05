# @local/dsh-model-capability-probe

DSH 插件：在「设置 → 模型」的每个模型供应商卡片中自动检测模型能力。

## 功能

- **零 token 元数据模式（默认）**：只读取供应商的 `/models` 元数据（`modalities.input`、`reasoning_levels`），不调用模型；显示为蓝色 `声明`。
- **真实检测（可选）**：取消「仅元数据」后向模型发送一张 256×256 的白色背景 + 红色方块测试图，要求模型回答颜色。
  - `支持`：模型正确回答红色
  - `不支持`：模型明确拒绝图片，或回答其他颜色
  - `已接受`：接口返回 2xx，但没有可判定的视觉证据
- **思考档位**：元数据模式直接显示供应商声明的档位；真实模式逐个测试模型声明/协议支持的思考档位，检查回复中是否存在推理内容或推理 token 用量。
- 结果按 provider + model 缓存在浏览器 `localStorage`，刷新页面或重启 DSH 后仍保留。
- 打开「模型」设置页后每 10 秒静默重读当前已配置模型；新增模型会自动加入待检测队列。
- **更新模型列表**：点击供应商卡片中的「更新模型列表」，从供应商目录获取最新模型并写入 DSH。合并时只添加新的模型 ID，保留现有模型及其名称、上下文、图片和思考档位等自定义配置，不会因为供应商目录暂时缺项而删除模型。使用 `modelOverrides` 的目录继承配置会安全拒绝转换；若同时开启「自动检测」并关闭元数据模式，新模型的后续真实检测可能消耗 token。
- 默认自动检测尚未缓存的模型，可在每个供应商卡片上取消「自动检测」。
- **一键启用**：检测结果中的 `支持` / `声明` 项可以写入当前供应商配置。可按模型点「启用」，或点「启用全部」。
  - pi-ai 供应商写入 `input` 的 `image` 和 `reasoningEfforts`。
  - DeepSeek 供应商写入 `inputModalities` 的 `image`。
  - 「自动启用」默认关闭；勾选后检测完成会自动写入，适合批量新增模型时使用。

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

## 注意

- 默认的元数据模式不调用模型，不产生 token 消耗；只有取消「仅元数据」后的真实检测才会调用供应商接口并产生 token 消耗。
- 元数据是供应商声明，未必经过实际调用验证；真实检测中的「已接受」只代表供应商接受了该档位参数，不等同于已独立验证该档位具有可观测的推理效果。
