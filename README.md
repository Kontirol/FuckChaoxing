# 超星学习通作业助手

[![CI](https://github.com/Kontirol/FuckChaoxing/actions/workflows/ci.yml/badge.svg)](https://github.com/Kontirol/FuckChaoxing/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

一个基于 Node.js 的超星学习通作业自动化工具：解析作业内容，调用大模型作答，支持保存草稿或直接提交。选择题、判断题、填空题、简答题（含代码/图表）、文件类作业（网页/Word/PPT/PDF/zip）已经跑通，程序题可生成代码与说明。

> **免责声明**
> 本项目仅用于个人学习、自动化脚本研究与技术交流。请遵守所在学校的规章制度和超星平台的服务条款，不要用于代写、作弊或其他违规用途。使用本工具产生的一切后果由使用者自行承担。

## 功能

- 课程列表、作业列表、作业详情解析
- 支持题型：
  - 单选题、多选题、判断题：批量作答，自动归一化选项
  - 填空题：按页面上的空逐个作答，支持多空
  - 简答题：文本作答；需要代码/图表的题目会在沙箱运行并上传结果图片
  - 程序题：生成实现说明和关键代码
  - 文件类作业：生成 html/css/js、docx/pptx/pdf 或 zip，作为附件上传并嵌入答案
- 登录态持久化：Cookie 存入本地 `.session.json`，请求自动携带并吸收 `Set-Cookie`
- OpenAI 兼容接口：可接 DeepSeek、OpenAI 或其他兼容服务
- 代码执行沙箱：默认 Docker，也支持本机 `local` 模式（无隔离，仅供调试）
- 输出方式：仅打印答案、保存草稿、正式提交
- 交互式菜单 + 非交互命令，方便脚本化

## 项目进度

已完成并实测：

- 选择题/判断题：整份作业自动作答并提交，实测 100 分
- 图表类简答：沙箱运行代码、生成图片并上传，多份作业已提交
- 填空题：多空写入与草稿回读验证通过
- 文件类作业：网页作业生成 HTML 并自动渲染截图；附件以超星附件卡片（`attach-iframe`）形式嵌入，网页端和手机端都能正常显示
- Word / PPT / PDF：已验证能生成有效文件（中文排版正常，PDF 可留出盖章位置），并作为附件提交

仍在完善：

- 部分作业打开后解析不到题目，可能与 iframe、章节任务点限制有关
- 音频、弹奏、口语类作业无法自动完成
- 图像处理类只能生成合成图片，不能替代真实的 PS 操作
- Docker 模式默认不联网，docx/pptx/pdf 依赖需要预装到镜像或放开 `SANDBOX_NETWORK`

## 环境要求

- Node.js >= 20.12（推荐 22 LTS，项目使用 ESM 和 `process.loadEnvFile`）
- 一个 OpenAI 兼容的大模型 API Key
- 可选：Docker Desktop（运行代码题时更安全）

## 快速开始

```bash
git clone https://github.com/Kontirol/FuckChaoxing.git
cd FuckChaoxing
npm install
```

复制配置模板并填写：

```bash
cp .env.example .env
```

```dotenv
LLM_BASE_URL = https://api.deepseek.com
LLM_API_KEY = sk-xxxxxxxxxxxxxxxx
LLM_MODEL = deepseek-flash

# 没有 Docker 时，代码题在本机执行（无隔离，注意风险）
SANDBOX = local
```

### 登录

推荐用扫码登录：

```bash
node index.js login --qr
```

命令会打开二维码图片，用学习通 App 扫码并在手机上确认即可。二维码过期会自动刷新，成功后登录态直接写入 `.session.json`，并自动验证课程列表。

也支持手动粘贴 Cookie：

1. 浏览器登录超星学习通，打开任意课程页面
2. F12 → Network → 任意请求 → 复制请求头里的完整 `Cookie`
3. 写入本地会话：

```bash
node index.js login --cookie "fid=...; _uid=...; ..."
# 或
node index.js login --cookie-file cookie.txt
```

登录态保存在 `.session.json`（已在 `.gitignore` 中），后续命令自动使用。可用 `node index.js session` 查看状态。

## 使用

```bash
# 交互模式
node index.js

# 课程列表
node index.js courses

# 某门课的作业列表（--course 支持课程ID或课程名）
node index.js works --course 268315263
# 也可以直接写课程名
node index.js works --course "AI新技术"

# 同名课程（甚至课程ID相同）用班级ID区分
node index.js works --course 262947508 --class 145139545

# 作业详情（解析题干、选项、图片、附件、填空数量）
node index.js detail "<taskUrl>"

# 求解作业：默认只打印答案
node index.js solve "<taskUrl>"

# 求解并保存草稿（不提交）
node index.js solve "<taskUrl>" --save

# 求解并正式提交
node index.js solve "<taskUrl>" --submit

# 某门课所有未交作业：默认存草稿，加 --submit 才提交
node index.js auto --course 268315263 --limit 5
```

`courses`、`works`、`detail`、`solve`、`auto`、`session` 都支持 `--json`，便于和其他脚本组合。提交前会调用平台的 `/work/validate` 检查账号状态；遇到验证码会中止，不会强行提交。

## 配置项

| 变量 | 说明 | 默认值 |
| --- | --- | --- |
| `LLM_BASE_URL` | OpenAI 兼容接口地址 | `https://api.openai.com/v1` |
| `LLM_API_KEY` | 模型 API Key | 无 |
| `LLM_MODEL` | 模型名称 | `gpt-4o-mini` |
| `LLM_VISION` | 设为 `0` 时不向模型发送题目图片 | 开启 |
| `LLM_IMAGE_INLINE` | 设为 `1` 时把图片转成 base64 再发给模型 | 外链 |
| `SANDBOX` | 代码执行方式：`docker` / `local` | `docker` |
| `SANDBOX_IMAGE` | 自定义 Docker 镜像 | 按语言选择 |
| `SANDBOX_MEMORY` / `SANDBOX_CPUS` | 容器资源限制 | `1g` / `1` |
| `SANDBOX_NETWORK` | 容器网络模式，如 `bridge` | 无网络 |
| `SANDBOX_HARDEN` | 设为 `0` 关闭容器加固参数 | 开启 |
| `SESSION_FILE` | 会话文件路径 | `.session.json` |

## 工作流程

```text
作业详情 ──► 规划（判断题型/是否需要代码）
                 │
                 ├─ 选择题/判断题 ──► 批量作答
                 ├─ 填空题       ──► 按空逐个作答
                 ├─ 程序题       ──► 生成说明和代码
                 ├─ 文件类作业   ──► 生成文件/截图，上传附件
                 └─ 简答题       ──► 文本 / 代码沙箱 + 图片上传
                                      │
                                      ▼
                              答案组装 ──► 保存草稿 / 提交
```

目录结构：

```text
index.js              CLI 入口、交互菜单、命令分发
utilis/
  api.js              课程/作业列表、作业详情解析
  submit.js           表单组装、草稿保存、提交、图片/附件上传
  session.js          Cookie 持久化与 Set-Cookie 吸收
  qrlogin.js          扫码登录（二维码获取、状态轮询、Cookie 写入）
  http.js             axios 实例与请求/响应拦截器
  headers.js          通用请求头（不要在此写 Cookie）
agent/
  llm.js              OpenAI 兼容接口、图片输入、JSON 解析
  planner.js          逐题规划，选择题/填空题/程序题跳过
  solver.js           选择题批量、填空、简答、程序题、代码题、文件作业求解
  sandbox.js          Docker / 本地代码执行
  pipeline.js         详情 → 规划 → 求解 → 答案汇总
```

## 已支持题型

| 题型 | 状态 | 说明 |
| --- | --- | --- |
| 单选题 / 多选题 / 判断题 | 已支持 | 批量作答，含真实提交验证 |
| 填空题 | 已支持 | 多空按 `answerEditor<题目id><序号>` 写入 |
| 简答题（文字） | 已支持 | 写入 UEditor 字段并保存/提交 |
| 简答题（代码/图表） | 已支持 | 沙箱运行，生成图片并上传 |
| 程序题 | 部分支持 | 生成完整代码和说明，无法验证真实工程运行 |
| 文件类作业（网页/JS/Word/PPT/PDF/zip） | 已支持 | 生成文件、上传附件并嵌入答案，多文件自动打包 |
| 音频 / 弹奏 / 口语 | 未支持 | 需要真实录音，程序无法替代 |
| 图像处理（PS） | 部分支持 | 能合成图片，但不等于真实的图层/蒙版操作 |

## 开发与测试

```bash
npm start   # 交互模式
npm test    # 单元测试（node:test）
```

CI 配置在 `.github/workflows/ci.yml`，会做语法检查和单元测试。

## 路线图

欢迎认领以下方向，括号里是建议的 Issue 标签：

- [x] 文件类作业附件上传（网页/Word/PPT/PDF/zip）
- [x] 网页类作业自动渲染截图
- [ ] 排查“打开后解析不到题目”的作业页面（`help wanted`）
- [ ] 构建预装 `python-docx`、`python-pptx`、`reportlab` 的 Docker 镜像（`help wanted`）
- [ ] 支持更多题型：连线题、排序题、阅读理解、计算题（`enhancement`）
- [ ] 音频/口语类作业的上传与作答（`enhancement`）
- [ ] 提交前答案预检、失败重试和更清晰的错误提示（`enhancement`）
- [ ] 补充解析和表单组装的单元测试，提高覆盖率（`good first issue`）
- [ ] 英文文档和更多使用示例（`good first issue`）

## 参与贡献

完整流程和代码风格见 [CONTRIBUTING.md](CONTRIBUTING.md)。无论你是想修 bug、加题型，还是只改文档，都欢迎提交 PR。

第一次参与可以从这些任务开始：

- 补充使用示例或英文 README（`good first issue`）
- 为作业详情解析写 HTML fixture 测试（`good first issue`）
- 认领上面路线图里标注 `help wanted` 的条目，在 Issue 下留言即可

1. Fork 本仓库，从 `main` 拉出分支：`feat/xxx`、`fix/xxx`、`docs/xxx`
2. 安装依赖：`npm install`
3. 本地验证登录：`node index.js courses`
4. 修改后提交 PR，说明改动目的、影响范围和验证方式

注意事项：

- 测试时优先使用 `detail` 或不带 `--save/--submit` 的 `solve`，避免向真实作业写入内容；建议使用测试账号
- 代码风格：ESM、4 空格缩进、注释用中文；新增依赖前请先开 Issue 讨论
- **不要提交任何凭据**：`.env`、`.session.json`、Cookie、API Key 都已被忽略，也不要硬编码到源码里
- 提交 PR 前请确认 `git status` 中没有个人数据或临时脚本

## 安全与合规

- 本工具不会绕过验证码，也不会伪造登录
- 会话文件只保存在本地，请勿分享
- 如果仓库历史中曾包含 Cookie，发布前请重写历史或重建仓库，并重新登录使旧 Cookie 失效

## License

MIT，见 [LICENSE](LICENSE)。
