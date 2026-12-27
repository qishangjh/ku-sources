# manga-sources

精简后的 Legado / KUreader 书源规则库：仅保留校验脚本与分类完成的「可行版」书源 JSON。全部条目均为 `enabled=true`，已通过字段类型、规则完整性与根键唯一性校验，无状态标签残留，不含个人凭据或令牌。

## 目录结构

```
.gitignore
README.md
sources/
  all.json      总：合并去重后的全部启用且通过校验的书源（含漫画、成人向及工具）
  books.json    书源：常规可用书源（不含 bookSourceType=2、成人向及非书源工具）
  manga.json    漫画源：bookSourceType=2 子集（原实测可用源与清洗包合并去重）
scripts/
  validate_json.py        标准库 JSON / 字段类型 / 规则完整性 / 去重校验
  CheckGsonCompat.java    Gson 2.11.0 LENIENT 反序列化兼容性验证
```

## 快速导入（KUreader）

1. 打开 KUreader → **书源管理**（主界面 → 书源 → 书源管理）。
2. 右上角菜单选择导入方式：
   - **网络导入**：粘贴 raw JSON 直链，例如
     `https://raw.githubusercontent.com/qishangjh/manga-sources/main/sources/all.json`
     （按需替换为 `books.json` 或 `manga.json`）；
   - **本地导入**：下载对应 JSON 文件后选择该文件导入。
3. 在导入预览中勾选需要的书源并确认；导入后可在书源管理执行「校验书源」复核可用性。
4. 导入漫画源请确认 **设置 → 漫画设置 → 漫画浏览** 已开启。

> `sources/all.json` 含成人向站点规则，仅作技术存档；首次导入推荐 `books.json` 或 `manga.json`。

## 校验命令

```bash
# 混合类型书源（all.json / books.json）：跳过类型一致性校验
python3 -c "from pathlib import Path; import sys; sys.path.insert(0, 'scripts'); import validate_json as v; f='sources/all.json'; e,w,s=v.validate_file(Path(f), expected_type=None, strict=False); print(f, s, e); sys.exit(bool(e))"

# 漫画源（bookSourceType=2）：使用 CLI 默认契约
python3 scripts/validate_json.py --input sources/manga.json --expected-type 2
```

## 免责声明

1. 本仓库仅收录公开网络上流传的第三方书源规则，不 hosting、不分发、不代言任何作品内容，也不保证第三方站点的合法性、版权状态或内容合规。
2. 本仓库不包含任何个人账户凭据、密码、GitHub PAT 或 API Token；请勿在调试时自行填入 Cookie/登录信息并提交到公开仓库。
3. 成人向站点规则仅作为技术存档，不面向未成年人，请勿在受限环境或面向公众的场景分发。
4. 本仓库按「现状」提供，不做在线复验，不提供可用性承诺或技术支持保证；第三方站点随时可能改版、失效或变更访问策略。
