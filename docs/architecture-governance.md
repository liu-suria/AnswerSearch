# AnswerSearch 架构与回归

页面保留普通脚本加载顺序，直接打开 `index.html` 即可运行。无需打包、服务端或数据库服务。

- `core.js` 只处理表格数据、记录和查询。CSV 和 SheetJS 的输出都交给 `parseSheet`。新记录与旧缓存都通过 `indexRecord` 补全索引。拼音组件不可用时，空拼音不能参与匹配。
- `app.js` 负责文件、IndexedDB 和页面事件。保留 `answersearch-db` 第 1 版及 `banks` 对象仓库，同名文件沿用原 ID。写事务完成后才更新页面。
- 中文组词结束后再检索。高亮在原文上匹配一次，分段转义后插入固定的 mark 标签。新增导入字段时，同时检查索引、渲染转义和缓存恢复。

## 验证记录

以下命令从仓库根目录执行。没有 T3 调度器时，可在 Node.js 24 环境直接执行引号内的命令。首次安装 Playwright 后按工作流运行 `npx playwright install --with-deps chromium`。

```sh
t3-remote-test --light 'hostname && node --test tests/core.test.cjs'
t3-remote-test --medium --browser 'hostname && npm install --no-save --no-package-lock --no-audit --no-fund playwright@1.65.1 xlsx@0.18.5 pinyin-pro@3.26.0 && node tests/browser.cjs'
```

| 范围 | 实际主机 | 结果 |
| --- | --- | --- |
| 基线 d48f903 加入浏览器用例，运行上面的浏览器命令 | YD-1380 | 阻断 CDN 后，模板搜“首都”误命中 2 条，预期 1 条 |
| 单元测试 | YD-1380 | 3 组通过，覆盖 CSV 引号和换行、空表、列映射、旧记录、拼音及多词筛选 |
| 修复后 Chromium | t3-gcp-tw-8c.asia-east1-b.c.t3-test-runner-30c-2612.internal | 离线搜“首都”命中 1 条。1280 和 390 像素宽度均无横向溢出，搜索框在视口内 |

浏览器用例直接打开文件，先阻断 CDN，再用同版本 npm 资源响应页面请求。覆盖真实 XLS/XLSX 双工作表、CSV、输入法组合事件、恶意文本与高亮、空文件报错、类型筛选、快捷键和刷新后的缓存恢复与删除。模拟组合事件和视口宽度，不覆盖系统输入法、真机触控或公网 CDN 可用性。

## Pending User Decisions

无。本次保留原有表头推断策略。短且不重复的首行可能被识别为表头，无表头文件仍有歧义。

## 工作流配置检查

远程 Ubuntu-YD7989 的 `actionlint` 探测返回 127。改用 YAML 解析时远程调度返回 75，未分配节点。本机 dev-ubuntu 回退检查通过，确认两种触发条件、6 个步骤和测试入口。GitHub Actions 尚未在线执行。

```sh
t3-remote-test --light 'hostname && npx --yes --package=actionlint@latest actionlint -version'
t3-remote-test --light 'hostname && npm install --no-save --no-package-lock --no-audit --no-fund yaml@2.8.2 && node -e "const fs=require(\"fs\"),w=require(\"yaml\").parse(fs.readFileSync(\".github/workflows/regression.yml\",\"utf8\"));require(\"assert/strict\").deepEqual(w.on,[\"push\",\"pull_request\"]);const steps=w.jobs.regression.steps;for(const file of [\"tests/core.test.cjs\",\"tests/browser.cjs\"]){fs.accessSync(file);require(\"assert\")(steps.some(s=>s.run?.endsWith(file)))}console.log(steps.length,\"steps\")"'
hostname && python3 - <<'PY'
import pathlib, yaml
w = yaml.load(pathlib.Path(".github/workflows/regression.yml").read_text(), Loader=yaml.BaseLoader)
assert w["on"] == ["push", "pull_request"]
steps = w["jobs"]["regression"]["steps"]
for file in ("tests/core.test.cjs", "tests/browser.cjs"):
    assert pathlib.Path(file).is_file() and any(s.get("run", "").endswith(file) for s in steps)
print(len(steps), "steps")
PY
git diff --cached --check
```
