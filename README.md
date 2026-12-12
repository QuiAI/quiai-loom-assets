# Quiteer Loom 插件运行组件

这里存放 [Quiteer Loom](https://github.com/TaiAiAc/quiteer-loom) 的插件依赖、锁文件和维护脚本。这里的 Release 只包含运行组件，不会更新桌面客户端。

支持组件下载的工作台可在「插件市场 → 插件详情 → 运行组件」中按需下载、检查更新或回退。首次提供 Windows x64 资源。组件供本机当前用户的所有工作区共用，保留各工作区的插件开关、配置和授权。

| 插件 | 资源内容 | 使用时仍需 |
| --- | --- | --- |
| DBHub | @bytebase/dbhub 及其依赖 | 数据库类型和连接信息 |
| Context7 | @upstash/context7-mcp 及其依赖 | 访问 Context7 服务 |
| Web / Electron 验证 | Playwright CLI、Chrome DevTools MCP | 已开放 CDP 的测试目标 |
| Graphify | CPython 嵌入版、Graphify 和 Leiden | 选择项目 |

前三项使用 Loom 随包提供的 Node.js。版本见 [versions.json](./versions.json)，许可证和上游来源见 [第三方声明](./THIRD_PARTY_NOTICES.md)。无需在用户项目内安装依赖。

## 维护流程

每周一 UTC 04:17 的 [版本巡检](./.github/workflows/versions.yml) 也可手动启动。它核对版本锁与 npm、PyPI 上游版本，结果写入 Actions 运行摘要。只读检查不会改版本、签名、上传资源或更新用户电脑。

1. 评估变更和客户端兼容性。DBHub 和 Graphify 还要核对主仓适配器的固定版本。更新 `versions.json` 及对应的 `packages/` 锁文件、校验值和第三方声明。核查许可证、依赖来源及安全公告。
2. 在干净的 Windows x64 构建环境中使用 Node.js 22.14、npm、CPython 3.12 和一份对应的 Loom 源码。以下命令仅供维护者使用。

```powershell
node scripts/check-versions.mjs
node scripts/build-node.mjs
py -3.12 scripts/build-graphify.py --bridge ..\quiteer-loom\modules\plugins\graphify\src\bridge.py
node scripts/pack.mjs
```

3. 核对 `out/` 中的文件只包含运行依赖、声明和必需的版本信息。检查无密钥、真实用户数据、开发机路径及链接。构建脚本会在隔离环境验证工具入口。检查打包结果与各组件的版本、平台一致。
4. 在受信任的签名机上把 `LOOM_RESOURCE_SIGNING_KEY` 设为仓库外的 Ed25519 私钥文件路径，运行 `node scripts/sign.mjs resources-YYYYMMDD.N`，替换为实际日期和递增序号。私钥不得进入仓库、附件或日志。仅在本机使用，公钥已固定在签名工具和客户端中。
5. 使用主仓安装器在隔离用户目录中验证新清单、安装和离线复用，并执行插件体检。用新标签创建资源草稿，只附上 `release/catalog-v1.json`、清单列出的全部 `*.qlr.gz` 以及 `THIRD_PARTY_NOTICES.md`。核对上传后的字节数与 SHA-256，再公开并设为最新。用客户端再次验证真实下载。保留旧资源供固定清单下载，禁止覆盖已发布标签。

## 文件格式

`catalog-v1.json` 由 `catalog` 和 Ed25519 `signature` 组成。签名覆盖 `JSON.stringify(catalog)` 的 UTF-8 字节。每个条目限定插件、版本、平台、文件名、压缩和展开长度及 SHA-256。客户端先验证签名及版本，再验证下载内容，完整解压和入口检查通过后才切换本地版本。

`.qlr.gz` 为 gzip 压缩的 QLR1 文件流。解压后依次为四字节 ASCII 标识 `QLR1`、四字节大端无符号索引长度、UTF-8 JSON 索引以及按索引顺序拼接的文件内容。每条记录为 `[相对路径, 字节数, 可执行标志]`，仅支持普通文件。
