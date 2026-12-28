# 第三方数据与许可证声明

## OpenCC 繁→简映射表（用于 `tools/mvp/src/t2sMap.js`）

- 数据文件：`TSCharacters.txt`、`TSPhrases.txt`
- 上游项目：OpenCC (byvoid)，`https://github.com/BYVoid/OpenCC`
- 分发来源：`yichen0831/opencc-python`，`https://github.com/yichen0831/opencc-python`
- 许可证：Apache License 2.0，`https://github.com/yichen0831/opencc-python/blob/master/opencc/LICENSE`
- 本仓库用法：将其转换为 `CHAR_MAP` / `PHRASE_MAP` 常量（57,874 字节），用于 `java.t2s(text)` 的离线受控繁→简转换；仅做最长词匹配 + 逐字映射，**不包含**酷阅 `fixT2sDict` 台湾用词排除表。
- 再分发要求：保留 `t2sMap.js` 文件头版权/许可说明与本 NOTICE；Apache-2.0 全文见上述上游 LICENSE 链接。
