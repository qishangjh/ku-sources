/** 完整 BookSource 契约字段定义（8 个分区 / 86 个字段）与示例源 */
const F = (k, label, type = 'text', opt = {}) => Object.assign({ k, label, type }, opt);

export const FORM_SCHEMA = [
  { id: 'base', title: '基础信息', key: '', desc: '身份标识、入口地址与全局开关', fields: [
    F('bookSourceName', '书源名称', 'text', { req: 1, full: 1 }),
    F('bookSourceUrl', '站点地址', 'text', { req: 1, full: 1, hint: '以 http:// 或 https:// 开头，作为 identity_key 组成部分' }),
    F('bookSourceType', '书源类型', 'select', { req: 1, opts: [['0','0 小说'],['1','1 音频'],['2','2 漫画'],['3','3 文件'],['4','4 视频'],['8','8 其他']] }),
    F('bookSourceGroup', '分组', 'text', { hint: '多个分组用英文逗号分隔' }),
    F('bookSourceComment', '书源备注', 'text', { full: 1, hint: '仅说明，不参与规则求值' }),
    F('searchUrl', '搜索入口 searchUrl', 'area', { full: 1, hint: '支持 {{key}} / {{page}} 与 ,{"charset":"gbk"} 选项' }),
    F('exploreUrl', '发现入口 exploreUrl', 'area', { full: 1, hint: '可为 URL 或 JSON 分类数组（含 style）' }),
    F('bookUrlPattern', '详情页 URL 正则', 'mono', { full: 1, hint: '用于识别书籍详情页链接' }),
    F('weight', '权重 weight', 'num', { req: 1, hint: '契约必需数值，默认 0' }),
    F('customOrder', '自定义排序 customOrder', 'num'),
    F('lastUpdateTime', '更新时间戳 lastUpdateTime', 'num'),
    F('respondTime', '响应耗时 respondTime', 'num'),
    F('enabled', '启用该源 enabled', 'switch'),
    F('enabledExplore', '启用发现页 enabledExplore', 'switch'),
    F('enabledCookieJar', '启用 CookieJar', 'switch'),
    F('eventListener', '事件监听 eventListener', 'switch'),
    F('customButton', '自定义按钮 customButton', 'switch')
  ]},
  { id: 'search', title: '搜索规则', key: 'ruleSearch', desc: '搜索结果列表与字段映射', fields: [
    F('bookList', '结果列表', 'mono', { req: 1, full: 1 }),
    F('name', '书名', 'mono', { adv: 1 }),
    F('bookUrl', '书籍链接', 'mono'),
    F('author', '作者', 'mono'),
    F('kind', '分类', 'mono'),
    F('intro', '简介', 'mono'),
    F('coverUrl', '封面', 'mono'),
    F('wordCount', '字数', 'mono'),
    F('lastChapter', '最新章节', 'mono'),
    F('checkKeyWord', '关键词校验', 'mono', { adv: 1 }),
    F('updateTime', '更新时间', 'mono', { adv: 1 }),
    F('url', '搜索结果页地址', 'mono', { adv: 1 })
  ]},
  { id: 'book', title: '详情规则', key: 'ruleBookInfo', desc: '书籍详情页信息抽取', fields: [
    F('name', '书名', 'mono', { adv: 1 }),
    F('author', '作者', 'mono'),
    F('kind', '分类', 'mono'),
    F('intro', '简介', 'mono'),
    F('coverUrl', '封面', 'mono'),
    F('lastChapter', '最新章节', 'mono'),
    F('tocUrl', '目录页地址', 'mono'),
    F('wordCount', '字数', 'mono'),
    F('init', '初始化 JS', 'area', { full: 1, hint: '只读沙箱求值，联网脚本会被拦截' }),
    F('canReName', '允许重命名 canReName', 'switch'),
    F('downloadUrls', '下载链接', 'area', { full: 1 }),
    F('updateTime', '更新时间', 'mono', { adv: 1 })
  ]},
  { id: 'toc', title: '目录规则', key: 'ruleToc', desc: '章节列表、翻页与 VIP 判定', fields: [
    F('chapterList', '章节列表', 'mono', { req: 1, full: 1 }),
    F('chapterName', '章节名称', 'mono'),
    F('chapterUrl', '章节链接', 'mono'),
    F('nextTocUrl', '目录下一页', 'mono'),
    F('updateTime', '更新时间', 'mono'),
    F('isVip', 'VIP 判定', 'mono'),
    F('isVolume', '卷判定', 'mono'),
    F('isPay', '付费判定', 'mono'),
    F('preUpdateJs', '更新前 JS', 'area', { full: 1 }),
    F('formatJs', '格式化 JS', 'area', { full: 1 })
  ]},
  { id: 'content', title: '正文规则', key: 'ruleContent', desc: '正文抽取、净化与图片处理', fields: [
    F('content', '正文内容', 'mono', { req: 1, full: 1 }),
    F('imageStyle', '图片样式', 'mono'),
    F('themeAware', '主题感知 themeAware', 'switch'),
    F('nextContentUrl', '下一章地址', 'mono', { full: 1 }),
    F('replaceRegex', '正文替换正则', 'area', { full: 1, hint: '支持多行 replaceRegex / 替换规则' }),
    F('sourceRegex', '源码替换正则', 'area', { full: 1 }),
    F('webJs', '正文 Web JS', 'area', { full: 1 }),
    F('title', '正文标题', 'mono'),
    F('payAction', '付费动作', 'mono'),
    F('imageDecode', '图片解码', 'area', { full: 1 }),
    F('callBackJs', '回调 JS', 'area', { full: 1 })
  ]},
  { id: 'explore', title: '发现规则', key: 'ruleExplore', desc: '发现 / 分类页列表映射（enabledExplore=true 时生效）', fields: [
    F('bookList', '发现列表', 'mono', { full: 1 }),
    F('name', '书名', 'mono'),
    F('bookUrl', '书籍链接', 'mono'),
    F('author', '作者', 'mono'),
    F('kind', '分类', 'mono'),
    F('intro', '简介', 'mono'),
    F('coverUrl', '封面', 'mono'),
    F('wordCount', '字数', 'mono'),
    F('lastChapter', '最新章节', 'mono'),
    F('updateTime', '更新时间', 'mono', { adv: 1 })
  ]},
  { id: 'review', title: '评论规则', key: 'ruleReview', desc: '书评列表抽取（可选扩展）', fields: [
    F('content', '评论对象 JSON', 'area', { full: 1, hint: 'bookSource 中 ruleReview 可为对象，留空则不写入' })
  ]},
  { id: 'advanced', title: '登录与高级', key: '', desc: '请求头、登录态、JS 库、并发与安全边界', fields: [
    F('header', '请求头 header', 'area', { full: 1, hint: '切勿填入个人 Cookie / Token；输出自动脱敏 fail-closed' }),
    F('loginUrl', '登录地址 loginUrl', 'area', { full: 1, hint: 'JSON 格式，例如 {"url":"https://..."}' }),
    F('loginUi', '登录界面 loginUi', 'area', { full: 1 }),
    F('loginCheckJs', '登录检测 JS', 'area', { full: 1 }),
    F('loginJs', '登录 JS', 'area', { full: 1 }),
    F('jsLib', '公共 JS 库 jsLib', 'area', { full: 1, hint: '在只读 node:vm 沙箱内求值，禁止联网' }),
    F('concurrentRate', '并发速率 concurrentRate', 'mono', { full: 1 }),
    F('coverDecodeJs', '封面解码 JS', 'area', { full: 1 }),
    F('variableComment', '变量说明', 'area', { full: 1 }),
    F('exploreScreen', '发现筛选 exploreScreen', 'area', { full: 1 }),
    F('homepageModules', '首页模块 homepageModules', 'area', { full: 1 }),
    F('enabledSearch', '启用搜索 enabledSearch', 'switch'),
    F('enabledReview', '启用评论 enabledReview', 'switch')
  ]}
];

/** 仅保存到书源 JSON、不参与本地 Node 校验引擎求值的字段（客户端/KUreader 扩展或纯元数据）。 */
export const NON_VALIDATED_FIELDS = new Set([
  'header', 'loginUrl', 'loginUi', 'loginCheckJs', 'loginJs', 'concurrentRate',
  'coverDecodeJs', 'variableComment', 'exploreScreen', 'homepageModules',
  'enabledCookieJar', 'enabledSearch', 'enabledReview', 'eventListener', 'customButton',
  'customOrder', 'lastUpdateTime', 'respondTime', 'bookUrlPattern',
  'ruleContent.sourceRegex', 'ruleContent.webJs', 'ruleContent.callBackJs',
  'ruleContent.themeAware', 'ruleContent.imageStyle', 'ruleContent.imageDecode',
  'ruleReview.content',
]);

export const EXAMPLE_SOURCE = {
  bookSourceName: '', bookSourceUrl: '', bookSourceType: 0, weight: 0,
  enabled: true, enabledExplore: false, enabledCookieJar: true, eventListener: false, customButton: false,
  ruleSearch: {}, ruleBookInfo: {}, ruleToc: {}, ruleContent: {}, ruleExplore: {}
};
