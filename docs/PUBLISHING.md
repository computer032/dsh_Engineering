# 发布与 GitHub 安装说明

目标仓库：<https://github.com/computer032/dsh_Engineering>  
仓库根目录即本插件包根目录（含 `package.json`、`cordis.patch.yml`、`index.js`）。

## 1. 仓库内容应包含什么

`package.json` 的 `files` 列出了 npm/Git 安装需要打包的内容：

```text
index.js
lib/                (paths.js, state.js, guard.js, preset.js, markdown.js, session.js, tool-definitions.js)
cordis.patch.yml
locale/zh.json, locale/en.json
icon.svg
docs/               (DESIGN.md, USAGE.md, PUBLISHING.md, 完工报告.md 等)
README.md
LICENSE
```

`tests/`、`tools/`、`docs/superpowers/plans/` 可以不进入发布包（不影响安装）；把它们放在仓库里便于维护。

## 2. 首次上传

在 `gong_cheng_mod/` 下执行（需要 GitHub 账号授权；推送时如果提示输入用户名/密码或令牌，按提示提供，不要把密码写进文件）：

```powershell
git init -b main
git config user.name "computer032"
git config user.email "你的 GitHub 邮箱"
git add -A
git commit -m "feat: engineering mode DSH plugin v1.0.0"
git remote add origin https://github.com/computer032/dsh_Engineering.git
git push -u origin main
```

如果远程仓库不是空的（已有 README 等），先 `git pull --rebase origin main` 再推。

GitHub 从 2021 年起不再接受账号密码作为 Git HTTPS 密码，通常需要 **Personal Access Token (classic，需要 `repo` 权限)** 或已登录的 Git Credential Manager。粘贴到密码提示处的是令牌，不是 GitHub 账号密码本身。若本机没有保存任何凭据，推送会失败并需要用户提供。不要把令牌写进脚本、提交或本说明。

## 3. 发布后验证 GitHub 安装路径

在 DSH 的 **插件 → 添加插件** 中粘贴：

```text
https://github.com/computer032/dsh_Engineering
```

安装流程（`@deepseek-ai/dsh-plugin-manager`）会：

1. 解析为 git spec（`parseInstallSpec` 接受 `https://github.com/<owner>/<repo>`）；
2. 用 `git ls-remote` 检查仓库可达；
3. 用 pnpm 从该 Git 地址安装到 profile，读取 `package.json` 的 `dsh.bundle.patch`；
4. 合并 `cordis.patch.yml` 的 Host 插件行并激活。

本插件没有依赖、没有构建/安装脚本（不会要求批准 build scripts、也不会执行任意 `prepare`），因此 Git 安装不需要构建步骤。

## 4. 版本与更新

- 当前 `engines.dsh` 为 `^0.3.0-rc.5`，对运行中的 DSH `0.3.0-rc.5` 验证。
- 修改插件后，本地开发安装（`link:` 目录）可在插件管理中重新开关本行来重载；GitHub 安装版本需要在插件页移除再安装，或使用插件更新流程。
- 任何版本变更请同步改 `package.json.version`，并在 `docs/CHANGELOG.md` 记录（如有）。
