'use strict';
/**
 * 测试环境变量（跨平台）：仅本地回归测试允许访问 127.0.0.1 mock 站点。
 * 由 package.json 的 test 脚本通过 `node --require` 预加载，替代 POSIX 风格的 `KU_ALLOW_PRIVATE=1 node ...`（Windows cmd 不支持）。
 * 生产运行不加载此文件，保持默认拒绝私网/回环访问。
 */
process.env.KU_ALLOW_PRIVATE = '1';
