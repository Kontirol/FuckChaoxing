# 参与贡献

感谢你愿意改进本项目。动手前请先阅读 README 的免责声明和安全说明。

## 开发环境

- Node.js >= 20.12
- npm
- 可选：Docker Desktop（代码题沙箱）

## 本地运行

```bash
git clone <你的 fork 地址>
cd chaoxing
npm install
cp .env.example .env   # 填入 LLM_API_KEY
node index.js login --cookie "..."   # 首次需要登录
node index.js courses                # 验证登录态
npm test
```

## 提交改动

1. 从 `main` 拉分支：`feat/xxx`、`fix/xxx`、`docs/xxx`
2. 提交信息用动词开头，简要说明改了什么
3. PR 中说明：改动目的、影响范围、验证方式
4. 新增依赖前先开 Issue 讨论

## 测试建议

- 优先使用 `detail` 或不带 `--save/--submit` 的 `solve`，避免向真实作业写入内容
- 建议使用测试账号；示例数据务必脱敏
- 新增解析逻辑时，在 `test/` 下补充对应的单元测试

## 代码风格

- ESM，4 空格缩进
- 注释使用中文，保持简洁
- 不引入 TypeScript，不新增构建步骤

## 安全要求

- **不要提交** `.env`、`.session.json`、Cookie、API Key 或任何账号信息
- 不要在源码里硬编码凭据
- Issue 和 PR 中的截图、日志请先隐藏姓名、学号、Cookie 等信息

## 可以做什么

见 README 的路线图，或 Issue 中带 `good first issue` 标签的任务。
