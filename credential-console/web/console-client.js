/* eslint-env browser */
/**
 * The console's client script, served verbatim at a content-addressed URL.
 *
 * A real file rather than a template literal: it used to live inside one, where
 * the parser silently ate every backslash — `/\s+/g` reached the browser as
 * `/s+/g`, which matches the letter s and quietly corrupted every screen-reader
 * announcement. A .js file also gets syntax-checked by `npm run check`.
 */
const translations = {
  'brand-tagline': '私有账号与设备控制平面',
  'member-zone-label': '成员自助区 · 所有成员看到的就是这里',
  'member-heading': '给这台设备开通 AI 工具',
  'member-intro': '选择团队账号并领取本机配置，不需要管理员转发令牌，也不需要登录共享的上游账号。',
  'tailscale-identity': 'Tailscale 身份',
  'open-banner': '本控制台没有任何认证：任何能访问它的人都可以签发和撤销凭据。',
  'no-identity': '无身份',
  'anonymous-visitor': '匿名访问者',
  'member-label': '你的标签（自己填写，不做校验）',
  'member-label-note': '没有人会校验这个标签，它只用来区分不同成员的设备名。',
  'claude-description': '领取一个只属于当前成员和设备、可通过公网使用的配置。上游 OAuth 令牌不会离开服务器。',
  'team-account': '团队账号',
  'device-name': '本机设备名',
  'get-claude': '领取 Claude Code 配置',
  'no-account': '尚无可用账号',
  'waiting-owner': '等待账号所有者录入',
  'owner-add-once': '账号所有者只需在下方管理员区录入一次，之后所有成员都能自行领取。',
  'codex-description': 'refresh center 会持续轮换主凭据。领取不依赖内网的单文件安装器与独立设备 token。',
  'get-codex-gateway': '领取 Codex 配置',
  'gemini-description': 'Google AI Pro / Ultra 订阅，给 Gemini CLI、Paseo 或任何 Gemini API 客户端用。Google 登录凭据留在服务器上；请求经本控制台转发，按设备计量。',
  'get-gemini': '领取 Gemini 配置',
  'gemini-pool-gemini': 'Gemini 模型共用额度',
  'gemini-pool-claude': 'Claude 模型共用额度',
  'gemini-pool-window': '5 小时窗口',
  'gemini-pool-not-started': '未开始计时：第一次使用后才开始算 5 小时',
  'gemini-pool-open': '个模型可用',
  'gemini-pool-blocked': '个被网关规则禁用',
  'gemini-pool-weekly': 'Google 另有周上限，这里读不到；周上限用完后，5 小时刷新也不再恢复，要等到下一周。',
  'gemini-guard-heading': 'Gemini 护栏',
  'gemini-guard-help': '超过这些限制的请求由网关直接拒绝，不会发到 Google。用来挡住探测、扫模型、并发突发这类「像机器」的流量——第一个号就是因为这类流量被封的。',
  'gemini-guard-concurrency': '同时进行的请求数',
  'gemini-guard-per-minute': '每分钟请求数',
  'gemini-guard-per-day': '每天请求数（UTC）',
  'gemini-guard-reserve': '模型剩余额度低于此值（%）就停用该模型',
  'gemini-guard-save': '保存护栏设置',
  'gemini-guard-now': '当前',
  'gemini-guard-active': '进行中',
  'gemini-guard-last-minute': '近一分钟',
  'gemini-guard-today': '今天',
  'gemini-guard-held': '冷却中',
  'gemini-authorization': 'Gemini 账号授权',
  'gemini-auth-heading': 'Gemini 账号授权',
  'gemini-auth-risk': 'Google 的条款不允许通过代理使用 Google AI Pro / Ultra 订阅，并且已经因此封过账号。只有账号拥有者接受这个风险时才在这里登录。',
  'gemini-localhost-expected': '最后一步浏览器打不开是正常的。Google 会把浏览器跳到 http://localhost:51121，而本机并没有程序在监听。出现“无法访问”正是成功的表现——此时地址栏里就是 authorization code。',
  'gemini-auth-step-1': '打开下面的 Google 页面，用拥有 AI Pro 或 Ultra 订阅的 Google 账号登录，并点“允许”。',
  'gemini-auth-step-2': '等浏览器跳到打不开的 localhost 地址后，把地址栏里的完整地址复制下来。',
  'gemini-auth-step-3': '粘贴到这里提交。服务器会向 Google 换取凭据，并为这个账号开通 Antigravity，最多需要半分钟。',
  'open-gemini-authorization': '打开 Google 登录页面',
  'gemini-auth-security': '授权会话一次性有效、15 分钟过期，重新开始会作废旧会话。Google refresh token 加密保存、不会展示；一小时有效的 access token 只在内存里生成。',
  'add-gemini-heading': '录入 Gemini（Google AI Pro / Ultra）账号',
  'add-gemini-help': '先登记别名，再在该账号自己的页面用 Google 登录。控制台按 Antigravity 应用的方式登录，因为消费级订阅现在只能在这个 Google 客户端里用。Google 条款禁止通过代理使用消费级订阅，并已因此封过号；请用你能承受损失的账号。',
  'member-add-gemini': '添加 Gemini（Google AI Pro / Ultra）账号',
  'member-add-gemini-help': '下一页用 Google 登录授权。邮箱可不填；填了的话授权时会核对。通过代理使用订阅可能会被 Google 封号。',
  'codex-unavailable': 'Codex 自助登记尚未配置。管理员需要连接 dispenser enrollment。',
  'admin-zone': '管理员区',
  'admin-heading': '账号、设备与特殊登记',
  'admin-intro': '这里用于一次性录入上游账号、查看设备和撤销访问。普通成员的日常领取发生在上方自助区。',
  'accounts': '账号',
  'healthy': '健康',
  'active-claude-credentials': '有效的 Claude 凭据',
  'account': '账号',
  'provider': '提供商',
  'status': '状态',
  'devices': '设备',
  'expires': '过期时间',
  'usage-quota': '用量额度',
  'usage-five-hour': '5 小时窗口',
  'usage-weekly': '周窗口',
  'usage-remaining': '剩余',
  'usage-resets': '重置于',
  'usage-updated': '更新于',
  'usage-fable-remaining': 'Fable 额度剩余',
  'usage-reset-credits': '重置卡剩余',
  'usage-credits': 'Credits 余额',
  'usage-per-token': '按 token 计费，无额度窗口',
  'codex-reset-usage': '使用一张重置卡',
  'codex-reset-available': '重置卡剩余',
  'usage-fable-resets': 'Fable 重置剩余',
  'member-accounts-heading': '添加我自己的账号',
  'member-accounts-intro': '买了 Claude、ChatGPT 或 Gemini 订阅？在这里添加，下一页登录授权即可。添加后会加入大家共用的账号池。你只能授权自己添加的账号。',
  'member-add-claude': '添加 Claude 账号',
  'member-add-claude-help': '邮箱必须是你登录 Claude 用的邮箱，授权时会核对。',
  'member-add-codex': '添加 Codex（ChatGPT）账号',
  'member-add-codex-help': '下一页登录 ChatGPT 授权。邮箱可不填；填了的话授权时会核对。',
  'member-register-and-authorize': '添加并去授权',
  'member-accounts-mine': '我添加的账号',
  'member-account-pending': '等待授权',
  'member-account-authorize': '去授权',
  'member-account-reauthorize': '重新授权',
  'fable-reset-use': '使用一次 Fable 重置',
  'fable-reset-available': 'Fable 重置剩余',
  'fable-reset-expires': '最早过期',
  'fable-reset-gives-back': '最多返还',
  'fable-reset-nothing': '本周没有 Fable 用量，重置拿不回任何东西。',
  'fable-reset-cooldown': '重置正在冷却中。',
  'fable-reset-not-usable': '当前没有可用的重置。',
  'claude-panel-heading': 'Claude 额度重置',
  'claude-reserve-heading': '给号主保留额度',
  'claude-reserve-enable': '周额度剩余低于此值后，网关停止使用这个账号',
  'claude-reserve-help': '低于保留线后：该账号上的设备按备用链自动换号，别的账号也不会切到它；没有备用账号的设备会收到「账号已进入保留额度」的提示。周额度重置后自动恢复。直接登录该账号的客户端不经过网关，不受影响。',
  'claude-reserve-exempt-heading': '低于保留线后仍可使用的设备',
  'claude-reserve-no-devices': '还没有设备持有 Claude 凭据。',
  'claude-reserve-save': '保存保留额度',
  'claude-reserve-active': '保留额度',
  'claude-reserve-in-force': '生效中：网关已停用该账号',
  'claude-reserve-until': '直到',
  'claude-reserve-standby': '未触发',
  'claude-reserve-exempt-count': '台设备豁免',
  'claude-reserve-pill': '保留中',
  'codex-guard-enable': '低额度保护',
  'codex-guard-threshold': '周额度低于',
  'codex-guard-save': '保存保护设置',
  'codex-guard-help': '低于该阈值后，网关只放行模型名里含',
  'codex-guard-help-tail': '的请求，其余模型一律拒绝。',
  'codex-guard-active': '低额度保护',
  'codex-guard-luna-only': '仅允许 luna 模型',
  'codex-plan': '套餐',
  'codex-plan-unknown': '套餐未知',
  'codex-plan-all-models': '服务全部模型',
  'codex-policy-serves-only': '仅服务',
  'codex-policy-by-account': '账号规则',
  'codex-policy-by-plan': '套餐规则',
  'codex-policy-heading': 'Codex 模型策略',
  'codex-policy-intro': '按用量读取到的套餐、按账号或两者同时，限制某个 Codex 账号可以运行哪些模型。设备对某个模型的请求会发往允许运行该模型且仍有额度的账号；都没有额度时会告知原因。没有生效的规则时，所有账号都可以运行所有模型。',
  'codex-policy-precedence': '一个账号同时符合多条规则时，以最具体的为准：同时指定账号和套餐的规则优先，其次是指定账号的规则，最后是套餐规则。因此 plus 套餐 → *luna* 可以与“某个 Plus 账号允许 *luna*, *astra*”并存：该账号可运行 Astra，其他 Plus 账号不可以。套餐未知的账号不会匹配任何套餐规则。',
  'codex-policy-plan': '套餐',
  'codex-policy-account': '账号',
  'codex-policy-any-account': '该套餐下的任意账号',
  'codex-policy-allowed': '可运行的模型',
  'codex-policy-enabled': '立即生效',
  'codex-policy-on': '生效中',
  'codex-policy-rules': '规则',
  'codex-policy-none': '没有规则：所有账号都可以运行所有模型。',
  'codex-policy-add-rule': '添加模型规则',
  'codex-policy-preferences': '优先顺序',
  'codex-policy-pref-intro': '这里列出的模型会先按所列顺序尝试这些套餐的账号，再尝试其他账号。未设置时按设备自身的账号和故障转移顺序。',
  'codex-policy-pref-models': '模型',
  'codex-policy-pref-plans': '优先尝试的套餐（按顺序）',
  'codex-policy-pref-enabled': '立即启用该优先顺序',
  'codex-policy-add-pref': '添加优先顺序',
  'codex-credit-guard-enable': '网关不消耗 credits',
  'codex-credit-guard-save': '保存 credits 设置',
  'codex-credit-guard-help': '订阅额度用完后，经网关的请求直接拒绝，不再扣 credits。直接登录该账号的客户端不受此开关影响。',
  'codex-credit-guard-active': '订阅额度用完后，网关不消耗 credits',
  'api-spend-heading': 'API 花费（估算）',
  'api-spend-day': '24 小时',
  'api-spend-week': '7 天',
  'api-spend-month': '30 天',
  'api-spend-breakdown': '近 30 天明细（按模型 / 设备）',
  'api-spend-by-model': '按模型',
  'api-spend-by-device': '按设备',
  'api-spend-requests': '次请求',
  'api-spend-tokens': 'token',
  'api-spend-basis': '按记录的 token × OpenAI 官方价估算，价格日期',
  'api-spend-basis-tail': '；含缓存读写，缓存写入按 30 分钟档计价；提示超过 272K token 的请求按长上下文价计。',
  'api-spend-no-usage': '没有记录到用量、未计入的请求：',
  'api-spend-unpriced': '没有价格、按 $0 计入的模型：',
  'api-spend-pending': '正在等待第一次花费统计。',
  'failover-heading': '额度耗尽自动切换',
  'failover-intro': '账号的订阅额度用完、被上游拒绝时，网关会把同一个请求改用备用账号重发，客户端不会看到报错。该设备随之留在备用账号上，原账号额度重置后自动切回。',
  'failover-rules': '按下面的顺序使用第一个可用的备用账号；额度同样用完、凭据失效或已停用的备用账号会被跳过。只有「额度用完」才会触发切换，普通的短时限流不会。',
  'failover-on': '已开启',
  'failover-off': '已关闭',
  'failover-chain-label': '备用顺序',
  'failover-chain-empty': '请先添加至少一个备用账号，才能开启自动切换。',
  'failover-add': '添加',
  'failover-move-up': '前移',
  'failover-move-down': '后移',
  'failover-chain-hint': '（可拖动调整）',
  'admin-page-intro': '共享设置：额度用完时账号之间如何互相顶替，以及网关拒绝哪些模型。这里的每次改动都会连同操作人一起记入审计日志。',
  'failover-remove': '移除',
  'failover-quota-left': '剩余',
  'failover-quota-out': '已用完',
  'failover-resets': '重置于',
  'failover-quota-unknown': '额度未知',
  'failover-moved-devices': '台设备已切到备用账号',
  'failover-enabled-count': '已开启',
  'failover-no-accounts': '还没有登记任何 Claude 或 Codex 账号。',
  'failover-devices-heading': '正在使用备用账号的设备',
  'failover-devices-none': '目前没有设备在使用备用账号。',
  'failover-col-device': '设备',
  'failover-col-member': '成员',
  'failover-col-route': '原账号 → 当前账号',
  'failover-col-since': '切换时间',
  'failover-col-returns': '预计切回',
  'failover-col-action': '操作',
  'failover-failback': '立即切回',
  'expiring-heading': '临近重置优先使用',
  'expiring-intro': '账号临近每周重置、但还剩大量周额度时，备用链里有它的设备会被自动切过去用它，让这部分额度在重置前用掉而不是作废。之后设备会自动切回。',
  'expiring-rules': '在重置前的窗口期内，账号剩余周额度 ≥ 一条阈值线时生效；阈值线从「窗口开始时阈值」匀速降到「重置时阈值」。设备切过去后，在保持时间内即使账号跌到线下也不切回；保持期过后只要账号仍在线上就继续留下。到了每周重置、或账号额度用完，会立即结束。已排除的账号不会被切过去。',
  'expiring-enabled': '把设备切到即将作废的额度上',
  'expiring-field-window_hours': '重置前窗口（小时）',
  'expiring-field-hold_hours': '触发后保持（小时）',
  'expiring-field-start_percent': '窗口开始时阈值（剩余 %）',
  'expiring-field-end_percent': '重置时阈值（剩余 %）',
  'expiring-save': '保存',
  'expiring-col-account': '账号',
  'expiring-col-left': '周额度剩余',
  'expiring-col-reset': '周重置',
  'expiring-col-line': '当前阈值',
  'expiring-col-state': '状态',
  'expiring-state-on': '优先使用中',
  'expiring-reason-excluded': '已排除',
  'expiring-reason-no_reading': '读不到周额度',
  'expiring-reason-not_yet': '未到窗口期',
  'expiring-reason-below_line': '低于阈值',
  'expiring-reason-five_hour_used_up': '5 小时额度已用完',
  'expiring-devices-drawn': '台设备在用',
  'expiring-exclude': '排除',
  'expiring-include': '恢复参与',
  'expiring-outside': '个账号不在每周重置前的窗口期内。',
  'expiring-move-pill': '临近重置优先',
  'expiring-video-open': '看 40 秒说明视频',
  'failover-summary-on': '自动切换已开启',
  'failover-summary-off': '自动切换未开启',
  'restriction-summary-private': '专属',
  'restriction-summary-machines': '台机器',
  'restriction-summary-shared': '所有人共用',
  'restriction-no-machines': '还没有机器上报过机器名。',
  'restriction-note': '专属账号对普通成员不可见；其他机器既不能选它、也不会被自动切换到它，网关也会拒绝它们的请求。签发时没填机器名的凭证不能勾选，先在设备列表里把它「归入机器」。',
  'restriction-save': '保存使用范围',
  'restriction-confirm-heading': '设为专属：',
  'restriction-confirm-intro': '下面这些设备正在用这个账号，但不在勾选的机器上。它们会被迁到你现在选的账号，凭证不变，不需要重新配置。',
  'restriction-confirm-target': '迁到',
  'restriction-confirm-submit': '保存并设为专属',
  'restriction-confirm-disconnect': '不迁移：直接断开（这些设备下一次请求就会被拒绝）',
  'restriction-mode-shared': '所有人共用',
  'restriction-mode-private': '仅限下面勾选的机器',
  'notice-restriction-private': '现在只有勾选的机器能用。',
  'notice-restriction-shared': '所有人共用。',
  'notice-restriction-shared-ticked': '已保存为「所有人共用」。勾选的机器只有在选「仅限下面勾选的机器」时才生效。',
  'notice-machines': '机器：',
  'notice-moved': '迁走设备：',
  'notice-disconnected': '断开设备：',
  'member-switched': '现在使用',
  'member-devices-heading': '设备与账号',
  'member-devices-intro': '按设备名找到你的设备，可以把它换到另一个公共账号。下一次请求就生效，不需要重新安装。',
  'member-devices-current': '当前账号',
  'member-devices-move': '换到',
  'member-no-other-account': '没有其他公共账号',
  'account-switch-restricted': '这台机器不在该专属账号的白名单里。请先在该账号的「账号设置 → 谁可以使用这个账号」里勾选这台机器，再切换。',
  'restriction-confirm-cancel': '取消',
  'restriction-confirm-device': '设备',
  'relay-intro-sources': '其他厂商的模型，用你已有的设备经本网关使用。每一轮会交给所在链里第一个能接的来源，并按那个来源计费；每一轮都会记录在下面。',
  'relay-balance-set': '填入当前余额',
  'relay-tile-free': '免费。',
  'relay-tile-saved': '近 30 天省下',
  'relay-tile-saved-at': '折算价格来自',
  'relay-tile-balance-est': '估算余额',
  'relay-tile-anchor-at': '记于',
  'relay-tile-spent-since': '之后已花',
  'relay-tile-anchor-old': '已超过 30 天，请重新填写',
  'relay-tile-balance-unknown': '余额未知：这个来源没有查余额的接口，请填入它后台显示的余额。',
  'relay-tile-month': '近 30 天',
  'relay-usage-heading': '按来源的用量（近 30 天）',
  'relay-usage-tokens': 'Token',
  'relay-usage-hint': '每天按承接请求的来源拆开，日期按页面顶部选的时区划分。花费按记录的 token 和各来源价格估算；免费来源不计花费。',
  'relay-saved-heading': '免费来源省下的钱',
  'relay-saved-hint': '免费来源承接的 token，按所在链里第一个付费来源的价格折算，也就是这些请求如果走那个来源要花的钱。柱子是每天，折线是累计。',
  'relay-usage-days': '逐日明细',
  'relay-saved-col': '省下',
  'relay-usage-none': '这一项还没有数据。',
  'relay-saved-total': '近 30 天共省下',
  'relay-saved-none': '链里没有免费的来源。',
  'relay-saved-daily': '当天省下',
  'relay-saved-running': '累计',
  'relay-usage-day': '日期',
  'relay-usage-total': '合计',
  'relay-usage-cell': '每格：请求数；下面是失败率和估算花费（免费来源显示的是省下的钱，前面带 −）。',
  'member-visible-on': '成员页可见',
  'member-visible-off': '成员页不显示',
  'member-visible-hide': '隐藏',
  'member-visible-show': '在成员页显示',
  'restriction-confirm-unsaved': '还没有保存。点下方按钮之后才会生效；直接离开或刷新这个页面，账号保持原样。',
  'machine-optional': '机器名（可选）',
  'restriction-panel-heading': '谁可以使用这个账号',
  'enroll-panel-heading': '一次性登记码',
  'account-settings': '账号设置',
  'codex-panel-heading': 'Codex 额度控制',
  'danger-zone-heading': '删除',
  'danger-zone-note': '删除前会进入确认页，需要输入账号名。',
  'merge-new-machine': '新机器（在下面起名）',
  'merge-machine-name': '新机器名',
  'restriction-no-enrollment': '专属账号：请在上方开通表单里填写机器名后签发。',
  'restriction-confirm-member': '成员',
  'admin-users-heading': '管理员',
  'admin-users-intro': '普通成员只能看到自助开通、用量统计和文档；这里的账号登录后可以查看和修改全部内容。',
  'admin-users-you': '你',
  'admin-users-delete': '删除',
  'admin-users-name': '用户名',
  'admin-users-created': '添加时间',
  'admin-users-add': '添加管理员',
  'admin-users-change-password': '修改我的密码',
  'admin-login-heading': '管理员登录',
  'admin-login-intro': '普通成员不需要登录就能开通设备、查看用量。管理账号、设备和设置需要先登录。',
  'admin-login-remember': '登录后这个浏览器会保持登录 30 天，不用再输密码；点「退出」可以提前结束。',
  'admin-login-password': '密码',
  'admin-login-submit': '登录',
  'admin-login-back': '返回自助页面',
  'viewer-admin': '管理员',
  'viewer-sign-out': '退出登录',
  'viewer-sign-in': '管理员登录',
  'failover-summary-edit': '在「管理」中设置',
  'failover-device-moved': '因额度耗尽临时切换自',
  'failover-device-returns': '预计切回时间',
  'failover-device-manage': '管理',
  'codex-reset-quota-not-low': '只有余额低于 5% 时才提供重置。',
  'codex-reset-quota-unknown': '当前读不到额度，因此不提供重置。',
  'bedrock-description': '交进一个设备令牌，换出已计量的 Bedrock 调用——给 Claude Code、Codex 或你自己的 Converse 调用用。AWS key 留在服务端；每个账号固定一个区域和一组模型。',
  'get-bedrock': '获取 Bedrock 令牌',
  'bedrock-scope-note': '支持 Claude 和 Codex 的流式调用。这条路径不归档正文，只记录每次调用的 token 数。',
  'bedrock-unpinned': '已登记的 Bedrock 账号需要区域、模型 id 和密钥齐备后才能使用。',
  'add-bedrock-heading': '录入 AWS Bedrock 账号',
  'add-bedrock-help': '唯一一个粘贴密钥而不是走授权的 provider：Bedrock API key 在 AWS 控制台签发，没有 OAuth 往返可做。提交后即加密保存，不再展示。登记第一个之后，成员侧才会出现 Bedrock 面板。',
  'bedrock-region': 'AWS 区域',
  'bedrock-model-id': '该账号可调用的模型（id 或带 * 的模式，逗号分隔）',
  'bedrock-api-key': 'Bedrock API key',
  'usage-not-reported': '上游未提供',
  'usage-loading': '正在等待首次每小时用量刷新。',
  'usage-reauthorize': '需要为该 Claude 账号重新授权一次，才能显示额度。',
  'usage-authorize-first': '完成该账号的授权后才能显示额度。',
  'usage-quota-hidden': '无法显示额度',
  'machine-search': '搜索机器',
  'machine-search-empty': '没有匹配的机器。',
  'usage-stale': '最新刷新失败，当前显示上一次成功结果。',
  'usage-unavailable': '当前暂时无法取得用量。',
  'action': '操作',
  'last-seen': '最后使用',
  'no-accounts': '尚无账号。',
  'upstream-secret-note': '上游令牌加密保存，提交后不再展示。特殊情况可在账号行生成一次性登记链接。',
  'add-claude-heading': '录入 Claude Code 团队账号',
  'add-claude-help': '只需登记预期的账号所有者邮箱。所有者之后在该账号的固定授权页面自行完成 OAuth，无需把 token 交给管理员。',
  'account-alias': '账号别名',
  'account-email': '账号邮箱标签',
  'register-account': '登记账号',
  'owner-authorization': '账号所有者授权',
  'owner-login-required': '账号所有者完成授权后才能登记成员设备。',
  'owner-auth-heading': '账号所有者授权',
  'owner-auth-account': '预期账号',
  'owner-page-permanent': '这个控制页网址长期有效。账号所有者有空时再打开即可；只有点击“开始授权”后才会创建临时 OAuth 会话。',
  'copy-owner-link': '复制所有者页面链接',
  'start-authorization': '开始一次新的授权',
  'temporary-session-ready': '新的 15 分钟授权会话已准备好。',
  'owner-auth-step-1': '打开下面的 Claude 页面，并使用预期账号登录。',
  'owner-auth-step-2': '同意推理与用量查看权限，然后复制完整 code，包括 # 以及后面的全部内容。',
  'owner-auth-step-3': '返回本页粘贴 code 并提交；服务器会自动兑换和保存凭据。',
  'open-claude-authorization': '打开 Claude 授权页面',
  'authorization-code': '完整 authorization code',
  'complete-authorization': '完成授权',
  'owner-auth-security': '密码、浏览器 Cookie、authorization code 和上游 token 都不会展示给管理员；账号邮箱不匹配时会在保存前拒绝。',
  'codex-authorization': 'Codex 账号授权',
  'codex-auth-heading': 'Codex 账号授权',
  'codex-target-seed': '完成后凭据会直接写入下方的 Codex 凭据目录，不在页面上展示。',
  'codex-target-manual': '未配置 Codex 凭据目录，因此生成的 auth.json 只展示一次供你复制或下载。控制台不写入任何文件。',
  'codex-localhost-expected': '最后一步浏览器打不开是正常的。OpenAI 把这个客户端注册在 http://localhost:1455，会把浏览器跳到那里，而本机并没有程序在监听。出现“无法访问”正是成功的表现，不是故障——此时地址栏里就是 authorization code。',
  'codex-auth-step-1': '打开下面的 OpenAI 页面，使用拥有 Codex 订阅的 ChatGPT 账号登录。',
  'codex-auth-step-2': '等浏览器跳到打不开的 localhost 地址，然后从地址栏复制整条地址。',
  'codex-auth-step-3': '粘贴回本页并提交；只粘 code 也可以。服务器会直接与 OpenAI 兑换。',
  'open-codex-authorization': '打开 OpenAI 授权页面',
  'codex-redirect-label': '打不开的 localhost 地址，或仅 code',
  'codex-auth-security': '授权会话一次性使用、15 分钟过期，并在开始新会话时作废。粘贴整条地址时会校验本控制台签发的 state；只粘 code 时没有 state，依赖 PKCE 和「同时只有一个存活会话」。PKCE verifier 加密保存，生成的凭据不会写入 state.json、审计记录或日志。',
  'session-still-open': '这个授权会话仍然有效，你手上的 code 可以再粘贴一次。开始新的授权会让它作废。',
  'codex-account-authorized': '该 Codex 账号已授权',
  'codex-seeded-ok': '凭据已写入配置的 Codex 凭据目录，不在此展示。',
  'continue': '继续',
  'codex-copy-now': '立即复制或下载此凭据',
  'codex-one-time-json': '这是完整的 auth.json，含一个可用的一次性 refresh token。只展示一次，控制台不保留副本，本页无法再次生成。请限制为仅自己可读，凭据中心播种完成后删除。',
  'download-auth-json': '下载 auth.json',
  'copy-auth-json': '复制 auth.json',
  'codex-seed-command': '用它给凭据中心播种',
  'codex-seed-stale': '播种是交接，不是备份：中心第一次轮换就会换掉 refresh token，这个文件当场失效。用完请删除，不要留存。',
  'add-codex-heading': '录入 Codex 团队账号',
  'add-codex-help': '先登记别名，再在该账号自己的页面完成 ChatGPT 订阅授权，不需要另一台机器上的 codex login。',
  'account-email-optional': '账号邮箱标签（可选，授权时校验）',
  'member-flow': '成员实际流程',
  'member-step-1': '成员加入 tailnet 后打开本页。',
  'member-step-2': '在上方成员自助区选择工具和账号，并填写设备名。',
  'member-step-3': '复制或下载只显示一次的本机安装脚本并运行。',
  'member-step-4': '设备丢失或停用时，只撤销该设备。',
  'same-self-service': '管理员和成员看到的是同一个自助区，不再需要人工分发授权凭证。',
  'machines': '机器',
  'machines-intro': '每台机器一行，其持有的全部凭据折叠在下方。机器由一个不透明的随机句柄标识——由机器上的代理上报，或者在机器没有代理可上报时，由本控制台为该次签发生成。这个句柄不说明使用者是谁，旁边的成员标签是自己填写的、不做校验。',
  'no-machines': '还没有任何机器持有凭据。',
  'unattributed-credential': '无法归属的凭据',
  'unattributed-credentials': '未归属到机器的凭据',
  'unattributed-intro': '这些凭据签发于机器句柄出现之前，或者来自不会上报句柄的路径——浏览器不是代理，没有句柄可报。这里不会根据设备名或成员标签相同就自动合并；把某条凭据归入一台机器后，它才会计入那台机器。',
  'legacy-no-handle': '没有机器句柄',
  'count-active': '个有效',
  'count-revoked': '个已撤销',
  'credential': '凭据',
  'credential-type': '类型',
  'credential-status': '凭据状态',
  'credential-active': '有效',
  'credential-revoked': '已撤销',
  'unknown-account': '未知账号',
  'enrolled-at': '登记于',
  'not-reported-here': '不会上报到本控制台',
  'dispenser-managed': '由 dispenser 管理',
  'no-active-credentials': '没有有效凭据。',
  'revoked-credentials': '已撤销的凭据',
  'retired-machines': '没有有效凭据的机器',
  'merge-into-machine': '把这条凭据归入某台机器',
  'merge-credential': '归并',
  'no-merge-targets': '还没有任何机器上报过句柄，因此没有可归入的对象。',
  'codex-legacy-note': '这条 Codex 凭据没有机器句柄：要么它登记于机器句柄出现之前——那台机器上的代理会在下次登记时上报句柄；要么它是本控制台代为签发的——那种凭据永远不会上报，因为生成的安装脚本运行的是 pull.js，不含 enroll.js。无论哪种情况，控制台只读取 dispenser 的注册表，无法把句柄写进去。',
  'codex-inventory-unavailable': '至少有一个凭据目录的 Codex 机器列表读不到，因此只有 dispenser 知道的机器不会出现在这个列表里。',
  'original-account': '原始账号',
  'allowed-accounts': '允许切换的账号',
  'selected-account': '当前所选账号',
  'switch-account': '切换账号',
  'account-switch-working': '正在切换…',
  'account-switch-saved': '已切换到',
  'account-switch-failed': '切换失败，当前页面未刷新；请重试或重新载入页面。',
  'account-selection-invalid': '账号选择配置无效；系统没有擅自猜测账号。',
  'no-claude-accounts': '尚未登记 Claude 账号。',
  'open-account-switch-warning': 'Open 模式没有可验证的操作人：任何能访问控制台的人都可以切换任意有效设备。操作人记录为 anonymous；成员标签不代表操作人。',
  'ai-onboarding-guide': 'AI 接入指引',
  'ai-onboarding-intro': '这是根据当前部署实时生成的内网 Markdown，包含地址、账号状态和配置版本，但绝不包含 token。',
  'open-onboarding-warning': 'Open 模式下，任何能访问本控制台的人都可以读取这份实时指引及其中的部署/账号元数据。请把控制台保持在私有网络内；成员标签未经验证，也不代表操作人身份。',
  'copy-onboarding-link': '复制指引链接',
  'open-onboarding-guide': '打开指引',
  'metrics-dashboard-link': '查看请求指标',
  'metrics-label': '用量洞察',
  'metrics-heading': 'Token 使用量',
  'metrics-intro': '按小时查看 Claude 网关的 Token 消耗、请求健康和设备趋势，并严格区分未知值与零。',
  'metrics-intro-long': '本页只渲染请求元数据，不展示请求正文或回复正文；符合条件的已捕获 API 轮次会在「对话」中展示。',
  'metrics-claude-only': 'Token 核算只覆盖 Claude 网关流量。Codex 客户端直接连接服务商，不在此统计范围内。',
  'metrics-attribution-disclaimer': '使用者标签由本人填写，未经验证；只能用于观察用量趋势，不得作为追责或计费依据。',
  'metrics-status-coverage': '完整覆盖率',
  'metrics-unknown-zero': '— 表示未知，绝不表示零',
  'metrics-filter-toggle': '筛选条件',
  'metrics-filter-heading': '筛选用量',
  'metrics-filter-machine': '机器',
  'metrics-filter-member': '使用者标签',
  'metrics-filter-account': '账号',
  'metrics-filter-model': '模型',
  'metrics-filter-hours': '时间范围',
  'tab-docs': '文档与 API',
  'tab-admin': '管理',
  'tab-guests': '访客 Key',
  'guest-heading': '访客 Key',
  'guest-intro': '发给团队以外的人用的网关 Key。它不占席位，而是带一笔美元额度：每个有应答的请求按官方 API 标价计费，额度用完后 Key 会被拒绝，直到你给它充值。同一个 Key 同时可用于 Claude Code 和 Codex。',
  'guest-pool-heading': '访客账号池',
  'guest-pool-intro': '访客 Key 只能发在这里开放的账号上。账号额度用完时，访客沿用该账号自己的备用链，和成员设备完全一样。',
  'guest-pool-private-hint': '想让某个账号只给访客用，请同时在「总览」页把它设为私有：池内的私有账号只接纳访客 Key 和你勾选的机器，其他人都用不了。保持公开的账号则由访客和成员共用。',
  'guest-pool-none': '还没有登记 Claude 或 Codex 订阅账号。',
  'guest-pool-no-chain': '没有备用账号',
  'guest-pool-private': '仅访客',
  'guest-pool-shared': '与成员共用',
  'guest-pool-open': '对访客开放',
  'guest-pool-closed': '未开放',
  'guest-pool-add': '对访客开放',
  'guest-pool-close': '停止对访客开放',
  'guest-col-account': '账号',
  'guest-col-pool': '访客池',
  'guest-col-visibility': '还有谁在用',
  'guest-col-chain': '备用链',
  'guest-col-keys': '有效 Key 数',
  'guest-create-heading': '发放访客 Key',
  'guest-create-intro': '下一页会显示 Key 和访客需要的配置；之后也可以在「已发放的 Key」里点「查看 Key」再次查看。额度是一次性总额，不会自动恢复。',
  'guest-create-name': '名称',
  'guest-create-budget': '额度（美元）',
  'guest-create-account': '账号',
  'guest-create-no-provider': '此 Key 不开放',
  'guest-create-note': '备注（可选）',
  'guest-create-submit': '发放访客 Key',
  'guest-create-no-pool': '请先在上方至少开放一个账号给访客。',
  'guest-keys-heading': '已发放的 Key',
  'guest-keys-intro': '花费是按标价估算的：额度用完时已经在进行中的请求仍会完成；Codex 的一轮如果在上报用量前被中断，则不计费。',
  'guest-keys-none': '还没有发放过访客 Key。',
  'guest-col-key': 'Key',
  'guest-col-accounts': '账号',
  'guest-col-budget': '额度',
  'guest-col-spent': '已用',
  'guest-col-remaining': '剩余',
  'guest-col-requests': '请求数 · 最近使用',
  'guest-col-status': '状态',
  'guest-topups': '次充值',
  'guest-on-backup': '在备用账号上',
  'guest-device-revoked': '设备已撤销',
  'guest-status-active': '有效',
  'guest-status-exhausted': '额度已用完',
  'guest-status-revoked': '已吊销',
  'guest-top-up': '充值',
  'guest-revoke': '吊销',
  'guest-copy': '复制',
  'guest-created-notice': '访客 Key 已发放',
  'guest-created-heading': '复制这个 Key',
  'guest-created-intro': '请通过私密渠道发给访客。网关地址只能在 tailnet 内访问。',
  'guest-created-claude': 'Claude Code',
  'guest-created-claude-hint': '在启动 Claude Code 的 shell 里执行，或把这两行 export 写进 shell 配置文件。',
  'guest-created-codex': 'Codex',
  'guest-created-codex-config': '写入 ~/.codex/config.toml（第一行必须放在所有 [section] 之前）：',
  'guest-created-codex-env': '然后带着环境变量里的 Key 启动 Codex：',
  'guest-created-closing': '之后可以在「已发放的 Key」里点「查看 Key」再次查看。如果 Key 泄露，在那里点「换新 Key」替换。',
  'guest-viewed-notice': '访客 Key',
  'guest-rotated-notice': '已换新 Key，旧 Key 已立即失效',
  'guest-created-info-heading': '剩余额度与可用模型',
  'guest-created-info-hint': '访客可以随时向网关查询这个 Key 还剩多少额度、能用哪些模型（含标价）：',
  'guest-created-public-page': '公网说明页里有完整的使用说明，输入口令和 Key 后也能看到同样的信息：',
  'guest-token-view': '查看 Key',
  'guest-token-rotate': '换新 Key',
  'guest-token-legacy': '这个 Key 发放于保存 Key 之前，无法再次查看；点「换新 Key」可换成能查看的新 Key。',
  'guest-created-public-heading': '公网使用（tailnet 外）',
  'guest-created-tailnet-heading': '在 tailnet 内使用',
  'guest-created-intro-public': '请通过私密渠道发给访客。前一套配置在 tailnet 内使用；「公网使用」下面的配置在任何地方都能用。',
  'guest-created-public-hint': '给不在 tailnet 里的访客用。这些配置里除了 Key 还带着访问口令。',
  'guest-public-heading': '公网访客入口',
  'guest-public-intro': '访客 Key 默认只能在 tailnet 内使用。开启「公网使用」的 Key 还可以从任何地方通过下面的地址使用，但必须同时带上访问口令。会员设备的令牌在这个入口一律无效。',
  'guest-public-address': '地址',
  'guest-public-passphrase': '访问口令',
  'guest-public-header': '放在请求头',
  'guest-public-template': '公网访客的配置模板（把 <KEY> 换成他的 Key）',
  'guest-public-off': '本服务器没有开启公网入口。开启需要配置 CREDENTIAL_CONSOLE_PUBLIC_GUEST_PORT、_URL 和 _PASSPHRASE。',
  'guest-public-on': '公网',
  'guest-public-open': '开启公网使用',
  'guest-public-close': '改回仅 tailnet',
  'guest-create-public': '同时允许从公网使用',
  'guest-create-public-hint': '不在 tailnet 里的访客可以通过公网地址使用，同时还需要访问口令。',
  'guest-relay-edit': '修改第三方模型',
  'guest-relay-add': '添加第三方模型',
  'guest-create-relay': '第三方模型（可选）',
  'guest-relay-pick': '选择第三方模型',
  'guest-relay-none': '本控制台没有启用任何第三方模型。',
  'guest-relay-gone': '已不再启用',
  'guest-relay-short': '第三方',
  'guest-relay-save': '保存模型',
  'guest-created-relay': '此 Key 可用的第三方模型',
  'guest-created-relay-switch': '要使用时把模型设为它（Claude Code 里输入 /model 加模型名）。',
  'guest-created-relay-only': '此 Key 没有 Claude / Codex 账号，下面的配置已经把第一个模型设为默认模型。',
  'guest-created-back': '返回访客 Key',
  'admin-page-heading': '管理',
  'admin-block-heading': '禁用模型',
  'admin-block-intro': '请求被禁用的模型时，网关会在请求到达任何账号之前直接拒绝，调用方看到的是下面填写的提示，而不是模型回答。对 Claude 和 Codex 网关上的所有账号、所有设备生效。',
  'admin-block-patterns': '每个名称都要和完整的模型 ID 一致才算命中，不区分大小写。* 代表任意字符：gpt-5.6* 能匹配 gpt-5.6-sol、gpt-5.6-luna；claude-opus-5 只匹配 claude-opus-5，不会误伤 claude-opus-5-5。多个名称用逗号分隔。',
  'admin-block-scope': '只管得到经过本网关的流量。仍在用本地凭证的机器直接连模型服务商，不受这里的规则影响。',
  'admin-block-none': '目前没有禁用任何模型。',
  'admin-block-add-heading': '新增规则',
  'admin-rule-patterns': '模型名称',
  'admin-rule-message-zh': '提示（中文）',
  'admin-rule-message-en': '提示（英文）',
  'admin-rule-enabled': '立即禁用这些模型',
  'admin-rule-updated': '最后修改',
  'admin-rule-on': '禁用中',
  'admin-rule-off': '已关闭',
  'admin-rule-save': '保存规则',
  'admin-rule-delete': '删除规则',
  'admin-rule-add': '添加规则',
  'docs-heading': '文档与 API',
  'docs-intro': '这个控制台通过 HTTP 暴露了什么，以及自动生成的部署指引。写给人看，也写给被指向这套部署的助手看 —— 两者都不必把每个页面翻一遍才知道有哪些能力。',
  'docs-base-heading': '基础地址',
  'docs-base-note': '安装器会把这些地址写进每台设备。列在这里，便于配置或核对客户端，不用重新注册。',
  'docs-base-claude': 'Claude 网关',
  'docs-base-codex': 'Codex 网关',
  'docs-api-method-heading': '方法',
  'docs-api-path-heading': '路径',
  'docs-api-purpose-heading': '作用',
  'docs-api-group-data': '运行时网关 · 每设备令牌',
  'docs-api-group-data-note': '设备令牌放在 x-api-key 或 Authorization: Bearer 里。控制台会剥掉它，在服务端换上服务商凭证；上游凭证不会到达设备。',
  'docs-api-messages': 'Claude 补全，含流式。计量；若该 profile 装了对话 Hook，还会被采集。',
  'docs-api-count-tokens': '在真正发送前计算一次请求的 token 数。',
  'docs-api-models': '当前所挂 Claude 账号可用的模型列表。',
  'docs-api-codex-models': '当前所选 Codex 账号可用的模型列表。',
  'docs-api-codex': 'Codex 单轮请求，供持有 Codex 网关令牌的设备使用。请求会被计量；安装的 Hook 会把提示词与最终回复配成一轮对话。',
  'docs-api-group-control': '设备自助 · 每设备令牌',
  'docs-api-group-control-note': '设备只能读写自己那一行。这里没有任何路径能碰到别的设备，也没有任何路径会返回凭证。',
  'docs-api-status': '本设备：当前账号、允许切换的账号范围、是否已被撤销。',
  'docs-api-account': '在自己的允许范围内把本设备切到另一个账号。请求体：{"account_id": "..."}。',
  'docs-api-hooks': 'Claude Code Hook 投递：一次用户提问或一条最终助手回复。可靠配对要求 Claude Code 2.1.196 及以上。',
  'docs-api-group-console': '控制台读取 · 会话认证',
  'docs-api-group-console-note': '与页面本身同一套认证 —— tailnet 身份，或 open 模式下不认证。这些不是令牌接口，控制面之外访问不到。',
  'docs-api-chart-data': '用量图表背后的 JSON。接受与页面相同的筛选：hours、from、to、machine_id、member_label、account_id、model。',
  'docs-api-onboarding': '下方那份生成的指引的 Markdown 原文。含端点、账号状态、客户端配置版本；不含任何令牌。',
  'docs-api-group-open': '无需认证',
  'docs-api-group-open-note': '任何能路由到监听端口的东西都能访问。',
  'docs-api-health': '存活状态、管理端认证模式、客户端配置版本。不含账号或设备数据。',
  'docs-no-admin-api-heading': '管理操作没有 API',
  'docs-no-admin-api': '新增或删除账号、完成授权、签发注册码、撤销设备、在面板上给设备切账号、给机器分组 —— 全部是总览页上的 HTML 表单，由会话 Cookie 加 CSRF 令牌保护。没有 JSON 等价接口，也没有可持有的管理令牌。要自动化这个控制台的助手可以通读上面这些端点，但无法通过它们做管理。',
  'docs-no-conversation-api': '对话归档同样只有页面：界面上有搜索、筛选和绝对时间窗，但背后没有查询接口。',
  'metrics-filter-window-hint': '下方设定了明确起止时间时，此项不生效。',
  'metrics-filter-from': '起（UTC）',
  'metrics-filter-to': '止（UTC）',
  'metrics-window-invalid': '这个时间窗读不出来，或者结束早于开始。已改用上面的预设区间。',
  'metrics-window-clamped': '所选区间超过按小时绘图能覆盖的 30 天，起点已后移。',
  'metrics-all-machines': '全部机器',
  'metrics-all-members': '全部使用者',
  'metrics-all-accounts': '全部账号',
  'metrics-all-models': '全部模型',
  'metrics-unattributed-machine': '未归属（没有机器句柄）',
  'metrics-hours-24': '最近 24 小时',
  'metrics-hours-168': '最近 7 天',
  'metrics-hours-720': '最近 30 天',
  'metrics-apply-filters': '应用筛选',
  'metrics-reset-filters': '重置筛选',
  'metrics-unavailable': '请求指标暂时不可用。',
  'metrics-incomplete': '部分请求元数据未能保存，图表可能不完整。',
  'metrics-error': '指标页面无法载入数据。',
  'metrics-total-requests': '全部请求',
  'metrics-consumption-requests': '消耗请求',
  'metrics-known-total': '已知 Token 总量',
  'metrics-known-total-lower-bound': '所选时间范围的下界',
  'metrics-known-total-exact': '完整上报类别的精确总和',
  'metrics-request-outcomes': '成功 / 错误',
  'metrics-request-volume': '请求健康',
  'metrics-request-volume-description': '每小时全部请求、成功请求与错误请求的数量。',
  'metrics-latency': '延迟',
  'metrics-latency-description': '每小时平均首字节时间与请求总耗时，单位为毫秒。',
  'metrics-no-data': '所选时间范围内没有匹配的请求数据。',
  'metrics-series-total': '全部请求',
  'metrics-series-success': '成功请求',
  'metrics-series-error': '错误请求',
  'metrics-series-ttfb': '平均首字节时间（毫秒）',
  'metrics-series-duration': '平均总耗时（毫秒）',
  'metrics-series-input-tokens': '输入 token',
  'metrics-series-cache-creation-input-tokens': '缓存创建输入 token',
  'metrics-series-cache-read-input-tokens': '缓存读取输入 token',
  'metrics-series-output-tokens': '输出 token',
  'metrics-token-input': '输入 token 总量',
  'metrics-token-cache-creation': '缓存创建输入 token 总量',
  'metrics-token-cache-read': '缓存读取输入 token 总量',
  'metrics-token-output': '输出 token 总量',
  'metrics-token-known-count': '已知值条数',
  'metrics-token-coverage-complete': 'Token 总量来自完整的用量记录，可视为精确值。',
  'metrics-token-coverage-complete-with-unknown': '用量记录完整，但 — 类别未由服务商报告。',
  'metrics-token-coverage-lower-bound': 'Token 总量是下界；部分或不可用的用量不会被当作零。',
  'metrics-token-coverage-unavailable': '所选范围的 token 用量不可用；— 表示未知，不是零。',
  'metrics-token-coverage-overflow': '至少一类 token 总量过大，无法精确显示；每请求原始计数仍保留。',
  'metrics-token-coverage-overflow-lower-bound': '至少一类总量过大，无法精确显示；同时部分或不可用记录使可见总和仍只是下界。',
  'metrics-token-complete-count': '完整',
  'metrics-token-partial-count': '部分',
  'metrics-token-unavailable-count': '不可用',
  'metrics-token-trend': '每小时 Token 构成',
  'metrics-token-trend-description': '在真实时间轴上堆叠四类已知 Token；未知值保留为空档。',
  'metrics-token-no-data': '所选范围没有可用的 token 用量。',
  'metrics-total-input-tokens': '输入 token',
  'metrics-total-cache-creation-input-tokens': '缓存创建输入 token',
  'metrics-total-cache-read-input-tokens': '缓存读取输入 token',
  'metrics-total-output-tokens': '输出 token',
  'metrics-usage-coverage': '用量覆盖情况',
  'metrics-usage-complete': '完整',
  'metrics-usage-complete-with-unknown': '完整 / 部分类别未知',
  'metrics-usage-partial': '部分 / 下界',
  'metrics-usage-unavailable': '不可用',
  'metrics-usage-not-applicable': '不适用',
  'metrics-usage-overflow': '总量过大，无法精确显示',
  'metrics-hourly-table': '每小时明细',
  'metrics-hour': '小时（UTC）',
  'metrics-request-count': '请求数',
  'metrics-success-count': '成功数',
  'metrics-error-count': '错误数',
  'metrics-request-bytes': '请求字节数',
  'metrics-response-bytes': '响应字节数',
  'metrics-avg-ttfb': '平均首字节时间（毫秒）',
  'metrics-avg-duration': '平均总耗时（毫秒）',
  'tab-overview': '总览',
  'tab-metrics': '用量与指标',
  'tab-conversations': '对话',
  'metrics-conversations-link': '查看对话',
  'metrics-account-breakdown-heading': '按账号查看用量',
  'metrics-account-breakdown-description': '按已知 Token 总量排列用量最高的账号。',
  'metrics-model-breakdown-heading': '按模型查看用量',
  'metrics-model-breakdown-description': '按已知 Token 总量排列用量最高的模型。',
  'metrics-breakdown-no-data': '当前没有可用的 Token 分布数据。',
  'metrics-device-comparison-heading': '设备用量洞察',
  'metrics-device-comparison-description': '比较最活跃设备的已知 Token 总量与每小时趋势；未知值保留为空档，绝不补零。',
  'metrics-device-comparison-scope': '此比较沿用成员、账号、模型和时间筛选；有意忽略单设备机器选择器。',
  'metrics-device-input-comparison-heading': '每小时按设备的输入侧已知 token',
  'metrics-device-input-comparison-description': '每条线是下界：input、缓存创建 input、缓存读取 input 三类中已知部分之和；整小时一无所知时才留出空档。',
  'metrics-device-output-comparison-heading': '每小时按设备的输出 token',
  'metrics-device-output-comparison-description': '每条线是 output_tokens；未知输出留空，不当作零。',
  'metrics-device-ranking-heading': '按设备的已知 Token',
  'metrics-device-ranking-description': '所选范围内的输入侧已知 Token 与输出 Token。',
  'metrics-device-trend-heading': '每小时设备趋势',
  'metrics-device-trend-description': '在输入侧已知 Token 与输出 Token 之间切换。',
  'metrics-device-toggle-input': '输入侧',
  'metrics-device-toggle-output': '输出',
  'metrics-static-fallback-toggle': '显示静态图表备用视图',
  'metrics-device-comparison-known-sum': '设备趋势线',
  'metrics-device-comparison-known-points': '已知点',
  'metrics-device-comparison-unknown-points': '未知点',
  'metrics-device-comparison-coverage': '覆盖情况',
  'metrics-device-comparison-device': '设备',
  'metrics-device-comparison-complete': '完整',
  'metrics-device-comparison-partial': '部分 / 下界',
  'metrics-device-comparison-unavailable': '不可用',
  'metrics-device-comparison-no-data': '没有可用的跨设备 token 比较数据。',
  'metrics-device-comparison-truncated': '最多显示八台设备；其余设备已省略。',
  'metrics-device-comparison-devices-truncated': '最多显示八台设备；其余设备已省略。',
  'metrics-device-comparison-hours-truncated': '每小时比较有界；部分小时已省略。',
  'metrics-device-comparison-unavailable-devices': '部分设备无法用于比较。',
  'metrics-device-comparison-table-caption': '四类原始 token 值与覆盖情况备用表',
  'metrics-device-comparison-table-toggle': '显示原始比较表',
  'metrics-device-comparison-table-truncated': '原始表只显示最新 200 行；更早的行已省略。',
  'metrics-hourly-table-caption': '每小时请求与 token 明细',
  'metrics-hourly-table-toggle': '显示每小时明细',
  'metrics-hourly-table-truncated': '每小时表只显示最新 200 行；更早的行已省略。',
  'metrics-scroll-table-hint': '可横向滑动查看全部列。',
  'metrics-methodology-toggle': '统计范围、隐私与归因说明',
  'conversations-dashboard-link': '查看对话',
  'conversations-label': 'API 片段诊断',
  'conversations-heading': 'API 片段诊断',
  'conversations-intro': '这里保留按请求捕获的 Claude API 片段用于诊断；它们可能是包装、提醒或工具循环中间态，不是用户回合，也不会被猜测拼成对话。',
  'conversation-subnav-sessions': '对话',
  'conversation-subnav-turns': 'API 片段诊断',
  'conversation-sessions-label': '可靠的 Hook 对话',
  'conversation-sessions-heading': '对话',
  'conversation-sessions-intro': '每一轮把 Claude Code UserPromptSubmit 提交的原始文字与同一 prompt 的最终 Stop 回复配对；工具循环 API 请求不会再伪装成用户轮次。session/prompt 标识只保存设备绑定的 HMAC。',
  'conversation-session-heading': '对话',
  'conversation-session-open': '打开对话',
  'conversation-session-open-turn': '打开本轮',
  'conversation-session-turn-count': '轮次数',
  'conversation-session-first-at': '首次提问',
  'conversation-session-last-at': '最近活动',
  'conversation-session-latest-preview': '轮次预览',
  'conversation-session-total-matches': '个匹配对话',
  'conversation-session-no-results': '没有符合当前筛选条件的可靠对话。',
  'conversation-session-pagination-hint': '对话按最近活动时间从新到旧排列。',
  'conversation-session-filter-hint': '筛选只匹配 Hook 支持的可靠用户轮次；API 片段请在诊断页单独搜索。',
  'conversation-session-search': '搜索对话',
  'conversation-session-filter-invalid': '一个或多个对话筛选值无效或过长。请清除筛选条件后重试。',
  'conversation-session-search-query-too-short': '搜索词对当前对话归档太短。大库中至少输入连续 3 个中文字符或更多可检索文字；请去掉单独特殊标点，并拆开查询。',
  'conversation-session-search-requires-indexed-terms': '对话搜索需要可建立索引的词。大库中请输入至少连续 3 个中文字符，去掉特殊标点，或拆开查询。',
  'conversation-session-search-error': '对话搜索无法完成。',
  'conversation-session-read-error': '对话无法载入。',
  'conversation-session-not-found': '找不到这个对话。',
  'conversation-session-back': '返回对话列表',
  'conversation-session-detail-intro': '以下轮次按同一 Claude Code session 的提问顺序排列；每个面板把 UserPromptSubmit 与同一 prompt 的 Stop 终态配对。原始标识不入库，设备上报也不等于真人身份认证。',
  'conversation-session-turn': '轮',
  'conversation-session-incomplete-turn': '这个 API 轮次结束时，尚未捕获到完整的助手回复。',
  'conversation-session-truncated-turn': '助手正文达到有界上限，当前捕获内容并不完整。',
  'conversation-session-empty-assistant': '未捕获助手正文。这个轮次可能包含工具活动，或者回复正文当时不可用。',
  'conversation-session-timeline-clipped': '时间线会缩短过长的助手正文；请打开对应单轮查看完整的已捕获文本。',
  'conversation-session-truncated': '此对话超过时间线的有界预算；仅显示最早的连续前缀（最多 200 轮、8 MiB 已存文本），完整正文可逐轮打开查看。',
  'conversation-session-empty': '这个对话中没有可显示的可靠轮次。',
  'conversation-captured-turns-heading': '从 API 流量捕获的轮次',
  'conversation-captured-turns-notice': '这些行捕获自网关代理的 API 流量，其中也包含正在进行的对话。Codex 不发送 Claude Code Hook，因此 Codex 对话只会出现在这里。',
  'conversation-captured-turns-filtered': '本页的筛选条件会一并带过去，那边会执行同样的搜索。',
  'conversation-captured-turns-link': '打开已捕获的轮次',
  'conversation-round-privacy-heading': '可靠对话隐私告知',
  'conversation-round-privacy-notice': '启用 Hook 的 Claude Code profile 会把客户端提交的原始提问与最终显示的助手回复永久发送到本控制台，并向所有控制台成员公开。Hook 不会拒绝或终止 Claude，但同步命令 Hook 失败时可能产生有界延迟。数据由设备上报，网关不认证真人身份；Codex 流量不在范围内。',
  'conversation-round-empty-heading': '还没有可靠的用户轮次',
  'conversation-round-empty-copy': '安装 Claude Code 对话采集更新后，UserPromptSubmit 与 Stop 才会组成可靠对话。现有 API 片段只保留在诊断页，绝不会被猜测归组。',
  'conversation-round-install-hooks': '安装对话采集更新',
  'conversation-user-message': '用户提交的消息',
  'conversation-final-response': '最终回复',
  'conversation-hook-prompt-disclaimer': '直接取自 Claude Code UserPromptSubmit，是客户端提交的原始文字；但设备上报不等于真人身份认证。',
  'conversation-prompt-source-hook': '来源：Claude Code UserPromptSubmit Hook',
  'conversation-round-prompt-at': '提问时间',
  'conversation-round-pending': '已收到提问，正在等待最终 Stop Hook。',
  'conversation-round-failed': 'Claude Code 报告本轮失败。',
  'conversation-round-unavailable': '提问已保留，但 session 结束前没有收到最终回复 Hook。',
  'conversation-round-response-pending': '正在等待最终回复。',
  'conversation-round-empty-response': '本轮没有上报最终助手文字。',
  'conversation-round-prompt-truncated': '提问超过存储上限；仅保留完整 UTF-8 前缀。',
  'conversation-round-response-truncated': '最终回复超过存储上限；仅保留完整 UTF-8 前缀。',
  'conversation-round-not-found': '找不到这条可靠对话轮次。',
  'conversation-round-read-error': '对话轮次无法载入。',
  'conversation-round-label': '可靠用户轮次',
  'conversation-failure-rate-limit': '受到速率限制',
  'conversation-failure-overloaded': '服务商负载过高',
  'conversation-failure-authentication-failed': '认证失败',
  'conversation-failure-oauth-org-not-allowed': '当前组织不允许使用',
  'conversation-failure-billing-error': '计费状态错误',
  'conversation-failure-invalid-request': '请求无效',
  'conversation-failure-model-not-found': '找不到模型',
  'conversation-failure-server-error': '服务商服务器错误',
  'conversation-failure-max-output-tokens': '已达到最大输出长度',
  'conversation-failure-session-end': 'Session 在最终回复前结束',
  'conversation-failure-unavailable': '回复不可用',
  'conversation-failure-unknown': '未知失败',
  'conversation-standalone-heading': '未归组的已捕获轮次',
  'conversation-standalone-notice': '这些旧轮次或无法关联的 API 轮次没有格式校验通过的会话标识，系统绝不会按时间猜测归组。',
  'conversation-standalone-link': '查看未归组轮次和全部已捕获 API 轮次',
  'conversation-privacy-heading': 'API 片段隐私告知',
  'conversation-privacy-notice': '此诊断归档会永久保存有界的 Claude API 请求/响应片段。它们可能包含客户端包装、提醒或工具中间态，不是经过验证的人类对话；所有控制台成员都可读取。Codex 流量不在范围内。',
  'conversation-open-warning': 'Open 模式：tailnet 中任何能访问本控制台的人都可以读取所有对话与 API 片段；没有身份识别，也没有阅读审计。成员标签不代表操作人身份。',
  'conversation-search': '搜索已捕获 API 轮次',
  'conversation-search-submit': '搜索',
  'conversation-search-clear': '清除',
  'conversation-next-page': '下一页',
  'conversation-filters-heading': '筛选条件',
  'conversation-filter-hint': '输入文字可搜索成员建议；留空表示全部成员。',
  'conversation-filter-period-label': '时间范围',
  'conversation-filter-member-label': '成员',
  'conversation-filter-device-label': '设备',
  'conversation-filter-account-label': '账号',
  'conversation-filter-model-label': '模型',
  'conversation-filter-state-label': '回复状态',
  'conversation-filter-limit-label': '每页行数',
  'conversation-period-all': '全部时间',
  'conversation-period-24': '最近 24 小时',
  'conversation-period-168': '最近 7 天',
  'conversation-period-720': '最近 30 天',
  'conversation-all-members': '全部成员',
  'conversation-all-devices': '全部设备',
  'conversation-all-accounts': '全部账号',
  'conversation-all-models': '全部模型',
  'conversation-all-states': '全部回复状态',
  'conversation-total-matches': '条匹配 API 片段',
  'conversation-pagination-hint': 'API 片段按最新时间优先排列。',
  'conversation-facets-truncated': '部分筛选值未列出；当前选中的值仍然可用。',
  'conversation-filter-query': '查询',
  'conversation-filter-period': '时间',
  'conversation-filter-member': '成员',
  'conversation-filter-device': '设备',
  'conversation-filter-account': '账号',
  'conversation-filter-model': '模型',
  'conversation-filter-state': '状态',
  'conversation-device': '设备',
  'conversation-open': '打开 API 片段',
  'conversation-no-results': '没有符合此搜索条件的 API 片段。',
  'conversation-search-error': 'API 轮次搜索无法完成。',
  'conversation-search-query-too-short': '搜索词对当前 API 轮次归档太短。大库中至少输入连续 3 个中文字符或更多可检索文字；请去掉单独特殊标点，并拆开查询。',
  'conversation-search-requires-indexed-terms': 'API 轮次搜索需要可建立索引的词。大库中请输入至少连续 3 个中文字符，去掉特殊标点，或拆开查询。',
  'conversation-filter-invalid': '一个或多个 API 轮次筛选值无效或过长。请清除筛选条件后重试。',
  'conversation-read-error': '已捕获 API 轮次无法载入。',
  'conversation-not-found': '找不到这条已捕获 API 轮次。',
  'conversation-detail-heading': 'API 片段',
  'conversation-back': '返回 API 片段诊断',
  'conversation-unknown-id': 'API 片段',
  'conversation-captured-at': '捕获时间',
  'conversation-member-label': '成员标签',
  'conversation-account': '账号',
  'conversation-model': '模型',
  'conversation-prompt': '已捕获的 API 用户文本',
  'conversation-prompt-disclaimer': '文本取自 API 最后一条 user 消息，可能包含 Claude Code 或其他客户端包装，不保证就是用户原话。',
  'conversation-prompt-source-captured': '来源：捕获的 API 用户文本',
  'conversation-prompt-source-wrapper': '来源：已去除可识别的客户端包装',
  'conversation-prompt-source-fallback': '来源：捕获原文（未识别包装，采用安全备用显示）',
  'conversation-prompt-source-empty': '来源：不可用',
  'conversation-prompt-suffix-omitted': '当前显示已省略有界尾部；被省略的文本不会显示。',
  'conversation-response': '回复',
  'conversation-empty-prompt': '未捕获 API 用户文本',
  'conversation-empty-response': '未捕获回复正文',
  'conversation-queue-dropped': '有 API 轮次采集任务被有界队列丢弃。',
  'conversation-round-dropped': '有可靠对话轮次未能写入持久化存储。',
  'conversation-response-complete': '回复完整',
  'conversation-response-pending': '等待回复',
  'conversation-response-failed': '本轮失败',
  'conversation-response-incomplete': '回复不完整',
  'conversation-response-truncated': '回复已截断',
  'conversation-response-unavailable': '回复不可用',
  'conversation-hook-upgrade-heading': '为现有 Claude profile 启用可靠对话',
  'conversation-hook-upgrade-copy': '这个不含 Token 的更新器会保留现有设置并安装同步 Claude Code 命令 Hook。它只在发送事件时读取 profile 已有的 mode-600 设备 Token；不会登录、轮换、打印或替换任何凭证。',
  'conversation-hook-upgrade-privacy': '安装后，本控制台会永久保存 Claude 用户提交的提示词与最终可见助手回复，并向所有控制台成员公开。Hook 不会拒绝或终止 Claude，但同步命令 Hook 失败时可能产生有界延迟。',
  'conversation-hook-version-note': '可靠配对要求 Claude Code 2.1.196 或更高版本；旧版本没有形成可靠轮次所需的 prompt ID。',
  'conversation-hook-download': '下载 Hook 更新器',
  'conversation-hook-copy': '复制更新器源码',
  'conversation-hook-run-heading': '在本机对每个已安装 profile 各运行一次',
  'conversation-hook-restart-note': '更新完成后重启 Claude Code。Hook 失败不会拒绝或终止 Claude，但同步命令 Hook 失败时可能增加有界延迟；其他投递失败会静默退出。',
  'conversation-hook-installer-privacy': '此 profile 会在控制台永久保存 Claude 用户提交的提示词与最终可见助手回复，所有控制台成员均可读取。Hook 不会拒绝或终止 Claude，也不会修改设备 Token，但同步命令 Hook 失败时可能产生有界延迟。',
  'choose-codex-platform': '选择这台设备的操作系统',
  'codex-profile-ready': '此安装器会新增一个隔离的 Codex profile，不会修改默认的 ~/.codex 账号。',
  'one-platform-only': '请只在刚登记的这台设备上选择一种安装器使用，不要把这些脚本复用到其他机器。',
  'view-script': '查看脚本',
  'one-time-token': '此单文件脚本包含仅属于当前设备的 token，只显示一次；运行时不需要访问内网控制台。请限制为仅自己可读，并在安装成功后删除。',
  'download-installer': '下载安装脚本',
  'copy-installer': '复制安装脚本',
  'run-instructions': '运行方法',
  'back-dashboard': '返回控制台',
  'claude-copy-now': '立即复制或下载此配置',
  'claude-one-time-token': '此设备 token 只显示一次，之后无法从控制台恢复。启动器只会将它注入 Claude Code 的显式网关模式，并由 Claude Code 从子进程环境中清除，因此不要求本机安装沙箱软件。丢失时请重新登记，并在使用后删除下载的安装器。',
  'download-unix-setup': '下载 macOS/Linux 配置',
  'copy-unix-setup': '复制 macOS/Linux 配置',
  'download-windows-setup': '下载 PowerShell 配置',
  'copy-windows-setup': '复制 PowerShell 配置',
  'closing-hides-token': '关闭或刷新本页后，凭据将永久隐藏。',
  'do-not-codex-login': '安装后不要运行 codex login。代理会写入订阅凭据并自动更新。',
  'enroll-heading': '登记设备',
  'create-device-credential': '创建设备凭据',
  'device-scope-note': '生成的凭据仅属于此设备，可单独撤销而不影响其他人。',
  // Read by name from the copy button below, not through a data-i18n attribute.
  'copied': '已复制',
  'revoke': '撤销',
  'enroll-device': '登记设备',
  'delete-account': '删除账号',
  'delete-account-heading': '确定删除这个账号？',
  'tab-relay': '第三方模型',
  'relay-heading': '第三方模型',
  'relay-intro': '其他厂商的模型，用你已有的设备通过本网关调用。只有这里允许的模型能用；每一轮都记在共用的平台 key 上，并在下方统计。',
  'relay-platform': '平台',
  'relay-not-configured': '还没有配置平台，请在本页底部填写平台设置。',
  'relay-plaintext': '这个平台走明文 HTTP：平台 key 和每一条提示词在本服务器与平台之间都以明文经过公网。请不要发送敏感内容。',
  'relay-balance': '平台 key 已用',
  'relay-catalog-error': '价目表刷新失败',
  'relay-allowed-heading': '已允许的模型',
  'relay-none-allowed': '还没有允许任何模型，请在下方目录里选择。',
  'relay-input': '输入',
  'relay-output': '输出',
  'relay-cached': '缓存命中输入',
  'relay-per-million': '每百万 token',
  'relay-per-call': '每次',
  'relay-placeholder': '占位价',
  'relay-unsupported': '不支持',
  'relay-claude-hint': '已接入网关的设备直接用；会话中也可以 /model 切换。',
  'relay-codex-hint': '已接入网关的 Codex 设备直接用。',
  'relay-python-hint': '任意设备令牌都可以（安装脚本写下的 .token 文件）。地址以 /relay/v1 结尾，/chat/completions、/responses、/messages 都可用。',
  'relay-allow': '允许',
  'relay-disallow': '停用',
  'relay-allowed-badge': '已允许',
  'relay-spend-heading': '经网关的花费',
  'relay-spend-window': '近 30 天，按记录的 token 数估算；每一轮按实际承接它的源的单价计，缓存命中单独计价，高峰时段按高峰价。',
  'relay-spend-total': '合计',
  'relay-spend-none': '还没有第三方模型的调用。',
  'relay-model': '模型',
  'relay-device': '设备',
  'relay-requests': '请求数',
  'relay-cost': '估算花费',
  'relay-vendor': '厂商',
  'relay-endpoints': '接口',
  'relay-catalog-heading': '平台全部模型',
  'relay-catalog-hint': '美元 / 百万 token，取自平台价目表，按该模型可用的最便宜分组折算。「占位价」是平台给未定价模型的默认值，实际扣费可能不同。标了「高峰时段」的模型在高峰时段按所示倍数计费，表中是平峰价。',
  'relay-all-vendors': '全部厂商',
  'relay-filter': '筛选',
  'relay-catalog-empty': '没有可显示的模型。',
  'relay-catalog-updated': '价目表读取于',
  'relay-settings': '平台设置',
  'relay-platform-name': '平台名称',
  'relay-platform-url': '平台地址',
  'relay-platform-key': '平台 API key（已保存时留空则沿用）',
  'relay-save': '保存',
  'relay-balance-left': '剩余',
  'relay-peak': '高峰时段',
  'relay-peak-now': '现在是高峰价',
  'relay-spend-by-device': '按设备',
  'relay-window-15m': '15 分钟',
  'relay-window-1h': '1 小时',
  'relay-window-24h': '24 小时',
  'relay-sources-heading': '各源速度与花费',
  'relay-sources-hint': '全部来自实际经过本网关的请求，不主动探测；没人用的源就没有数字。首字节 = 等到响应开始的时间，整轮 = 到响应结束，输出速度取流式请求的中位数。花费按记录的 token × 各源单价估算；余额是平台 key 自己的读数。',
  'relay-sources-other': '不在任何链里的源',
  'relay-sources-read': '数据读取于',
  'relay-sources-unread': '还没读到数据。',
  'relay-src-source': '源',
  'relay-src-errors': '失败率',
  'relay-src-ttfb': '首字节 p50 / p90',
  'relay-src-duration': '整轮 p50 / p90',
  'relay-src-speed': '输出 tok/s',
  'relay-src-rate': '估算花费',
  'relay-src-balance': '余额',
  'relay-src-first': '当前首选',
  'relay-src-standby': '备用',
  'relay-src-cooling': '失败后暂歇',
  'relay-src-balance-low': '低于余额线',
  'relay-src-disabled': '已关闭',
  'relay-src-unconfigured': '未配置',
  'relay-src-unchained': '不在链里',
  'relay-src-stream-broken': '中途断流',
  'relay-src-unpriced': '未设单价',
  'relay-src-free': '不计费',
  'relay-src-window-total': '合计',
  'relay-src-list-price': '（平台目录价）',
  'relay-src-kind-platform': '平台',
  'relay-src-runs-out': '预计还能用',
  'relay-src-estimated': '估',
  'relay-src-line': '停用线',
  'relay-src-has-key': '已存 key',
  'relay-src-no-key': '无 key',
  'relay-src-up': '上移',
  'relay-src-down': '下移',
  'relay-src-switch-off': '关闭',
  'relay-src-switch-on': '开启',
  'relay-src-remove': '移除',
  'relay-src-edit': '修改',
  'relay-src-add': '添加一个源',
  'relay-src-name': '源名称',
  'relay-src-kind': '走哪里',
  'relay-src-kind-endpoint': '自己的地址和 key',
  'relay-src-kind-platform-long': '本页配置的平台',
  'relay-src-upstream': '该源上的模型名',
  'relay-src-url': '地址（仅「自己的地址」需要）',
  'relay-src-key': 'API key（仅「自己的地址」需要；不需要就留空）',
  'relay-src-key-keep': 'API key（留空则沿用已保存的）',
  'relay-src-price-in': '输入单价，美元 / 百万 token',
  'relay-src-price-out': '输出单价，美元 / 百万 token',
  'relay-src-price-cached': '缓存命中输入单价，美元 / 百万 token',
  'relay-src-wait': '等首字节多少秒后改试下一个源',
  'relay-src-min-balance': '平台 key 余额低于多少美元就不再用它（仅平台源）',
  'relay-src-price-hint': '单价只用于本页的估算。三项都留空：平台源按平台目录价，其他源不估价；不花钱的源填 0。',
  'relay-chains-heading': '多源链：同一个模型接多个源',
  'relay-chains-hint': '一条链给模型一个统一的名字和一组有先后的源。每一轮都先发给排在最前、已开启、已配置且余额在停用线以上的源；它在给出响应前失败，就暂歇一段时间，这一轮改发下一个源。被换到后面的源的会话 30 分钟内留在那个源上。链的名字优先于上面的允许列表。',
  'relay-chain-also': '别名',
  'relay-chain-served': '依次走',
  'relay-chain-price': '按实际承接的源计价，见上方各源表格。',
  'relay-chain-empty': '还没有源：加上源之前这条链不起作用。',
  'relay-chain-rename': '名称',
  'relay-chain-model': '客户端使用的模型名',
  'relay-chain-aliases': '同一模型的其他名字（空格分隔）',
  'relay-chain-delete': '删除这条链',
  'relay-chain-new': '新建一条链',
  'relay-chain-create': '创建',
  'delete-account-credential': '账号中保存的凭据会随账号一起销毁。要恢复只能请账号所有者重新授权。',
  'delete-account-external': '这个账号指向服务器上的 Codex 凭据目录。删除不会动该目录和它的刷新定时器；如不再需要，请在主机上自行清理。',
  'delete-account-revoked': '将被吊销的设备',
  'delete-account-revoked-hint': '这些设备当前的流量走这个账号。想保留某台设备，请先把它切到其他账号，再回来删除。',
  'delete-account-rebound': '不受影响的设备',
  'delete-account-rebound-hint': '临时切换到此账号的设备将切回可用的原账号，其他设备保持当前账号。删除的账号会从可选列表移除。',
  'delete-account-failover': '会从这些备用链中移除',
  'delete-account-failover-off': '（链变空，将自动关闭）',
  'delete-account-none': '无',
  'delete-account-confirm-label': '输入账号别名以确认',
  'delete-account-confirm': '永久删除',
  'cancel': '取消',
  'existing-codex-agent': '现有 Codex 代理',
  'codex-api-key-account': 'OpenAI API key · 按 token 计费',
  'codex-api-guard-enable': '只允许 luna 模型',
  'codex-api-guard-help': '按 token 计费：开启后，名字里不含 luna 的模型一律拒绝，包括免费号额度用完切过来的请求。',
  'codex-api-guard-active': '仅允许 luna 模型',
  'codex-api-key-optional': 'OpenAI API key（可选；填了就不走 ChatGPT 授权，按 token 计费）',
  'status-healthy': '健康',
  'status-unhealthy': '异常',
  'status-expired': '已过期',
  'status-invalid': '无效',
  'status-unavailable': '不可用',
  'status-stored': '已保存',
  'status-login-required': '需要登录',
  'status-pending': '等待中',
  'credential-health-heading': '凭据健康度',
  'credential-health-intro': '来自安全公开元数据的实时凭据状态。',
  'credential-critical-label': '个严重问题',
  'credential-warning-label': '个警告',
  'credential-all-clear-badge': '一切正常',
  'credential-all-clear': '没有活跃的凭据警报。',
  'credential-no-accounts': '尚未登记提供商账号。',
  'credential-alert-more': '更多凭据警报见下方账号表。',
  'credential-severity-critical': '严重',
  'credential-severity-warning': '警告',
  'credential-severity-neutral': '处理中',
  'credential-severity-ok': '正常',
  'credential-alert-current-invalid': '当前 Codex 凭据元数据无效。',
  'credential-alert-current-unavailable': '当前 Codex 凭据无法读取。',
  'credential-alert-access-expired': '凭据已过期。',
  'credential-alert-access-expires-24h': '凭据将在 24 小时内过期。',
  'credential-alert-access-expires-3d': '凭据将在 3 天内过期。',
  'credential-alert-access-expires-7d': '凭据将在 7 天内过期。',
  'credential-alert-credential-unavailable': '凭据当前不可用。',
  'credential-alert-health-missing': '刷新健康快照缺失。',
  'credential-alert-health-invalid': '刷新健康快照无效。',
  'credential-alert-health-unavailable': '刷新健康快照暂时无法读取。',
  'credential-alert-health-stale': '刷新健康快照已过时。',
  'credential-alert-refresh-failed': '最近一次凭据刷新失败。',
  'credential-alert-refresh-quarantined': '凭据刷新已进入隔离状态。',
  'credential-alert-refresh-stuck': '凭据刷新周期运行时间过长。',
  'credential-alert-refreshing': '凭据刷新正在进行中。',
  'credential-alert-persist': '凭据刷新持久化失败。',
  'credential-alert-persist-failed': '凭据刷新持久化失败。',
  'credential-alert-publish': '凭据发布失败。',
  'credential-alert-publish-failed': '凭据发布失败。',
  'credential-alert-read-failed': '凭据状态读取失败。',
  'credential-alert-unreadable': '凭据状态不可读。',
  'credential-alert-unhandled': '凭据刷新发生未处理故障。',
  'credential-alert-operation-blocked': '凭据刷新操作被阻止。',
  'credential-alert-configuration-invalid': '凭据刷新配置无效。',
  'credential-alert-quarantine': '凭据刷新已隔离。',
  'credential-alert-provider-rejected': '提供商拒绝了凭据刷新。',
  'credential-alert-timeout': '凭据刷新超时。',
  'credential-alert-pre-mint-rejected': '凭据刷新在签发前被拒绝。',
  'credential-alert-account-unhealthy': '账号当前不健康。',
  'credential-alert-login-required': '需要完成账号登录。',
  'credential-alert-pending': '账号仍在等待授权。',
  'expires-unknown': '不可用',
  'expires-in': '将在',
  'expires-ago': '已过期',
  'last-successful-check': '最近成功凭据检查',
  'last-rotation': '最近轮换',
  'credential-history': '凭证历史',
  'accounts-table-caption': '账号及安全健康元数据'
};

const LANGUAGE_STORAGE_KEY = 'credential_console_language';
const LANGUAGE_UPDATED_STORAGE_KEY = 'credential_console_language_updated_at';
const LANGUAGE_COOKIE = 'credential_console_language';

function languageCookie() {
  try {
    for (const entry of document.cookie.split(';')) {
      const index = entry.indexOf('=');
      if (index < 1 || entry.slice(0, index).trim() !== LANGUAGE_COOKIE) continue;
      const value = decodeURIComponent(entry.slice(index + 1).trim());
      const parts = value.split('.');
      if (parts.length > 2 || (parts[0] !== 'zh' && parts[0] !== 'en')) return null;
      if (parts[1] !== undefined && !/^[0-9]{1,16}$/.test(parts[1])) return null;
      const updatedAt = Number(parts[1] ?? 0);
      return {
        language: parts[0],
        updatedAt: Number.isSafeInteger(updatedAt) && updatedAt >= 0 ? updatedAt : 0,
      };
    }
  } catch {
    // Cookies can be unavailable in sandboxed or hardened browser contexts.
  }
  return null;
}

function localLanguage() {
  try {
    const language = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (language !== 'zh' && language !== 'en') return null;
    const updatedAt = Number(localStorage.getItem(LANGUAGE_UPDATED_STORAGE_KEY) ?? 0);
    return {
      language,
      updatedAt: Number.isSafeInteger(updatedAt) && updatedAt >= 0 ? updatedAt : 0,
    };
  } catch {
    return null;
  }
}

function storedLanguage() {
  const local = localLanguage();
  const cookie = languageCookie();
  if (local && cookie) {
    // Timestamped writes resolve partial/silently ignored browser storage. A
    // tie keeps the legacy localStorage preference for backward compatibility.
    return cookie.updatedAt > local.updatedAt ? cookie.language : local.language;
  }
  if (local) return local.language;
  if (cookie) return cookie.language;
  return String(navigator.language ?? '').toLowerCase().startsWith('zh') ? 'zh' : 'en';
}

function persistLanguage(language) {
  const updatedAt = Date.now();
  try {
    localStorage.setItem(LANGUAGE_STORAGE_KEY, language);
    localStorage.setItem(LANGUAGE_UPDATED_STORAGE_KEY, String(updatedAt));
  } catch {
    // Cookie fallback still applies.
  }
  try {
    document.cookie = LANGUAGE_COOKIE + '=' + encodeURIComponent(language + '.' + updatedAt)
      + '; Path=/; Max-Age=31536000; SameSite=Strict';
  } catch {
    // A language preference is optional; never break the rest of the UI.
  }
}

function currentLanguage() {
  return document.documentElement.lang === 'zh-CN' ? 'zh' : 'en';
}

// Translate one subtree. Needed as a unit because results are re-rendered in
// place: freshly inserted nodes carry data-i18n and would otherwise stay English
// on a Chinese page.
function translateSubtree(root, selected) {
  root.querySelectorAll('[data-i18n]').forEach((element) => {
    if (!element.dataset.i18nEn) element.dataset.i18nEn = element.textContent;
    element.textContent = selected === 'zh'
      ? (translations[element.dataset.i18n] ?? element.dataset.i18nEn)
      : element.dataset.i18nEn;
  });
  root.querySelectorAll('[data-placeholder-en]').forEach((element) => {
    element.placeholder = selected === 'zh'
      ? (element.dataset.placeholderZh ?? element.dataset.placeholderEn)
      : element.dataset.placeholderEn;
  });
  root.querySelectorAll('[data-title-en]').forEach((element) => {
    element.title = selected === 'zh'
      ? (element.dataset.titleZh ?? element.dataset.titleEn)
      : element.dataset.titleEn;
  });
}
function applyLanguage(language) {
  const selected = language === 'zh' ? 'zh' : 'en';
  document.documentElement.lang = selected === 'zh' ? 'zh-CN' : 'en';
  translateSubtree(document, selected);
  translateElementsIn(document, selected);
  renderTimeZoneSelect();
  renderTimesIn(document);
  document.querySelectorAll('[data-language]').forEach((button) => {
    button.classList.toggle('active', button.dataset.language === selected);
    button.setAttribute('aria-pressed', button.dataset.language === selected ? 'true' : 'false');
  });
  persistLanguage(selected);
  document.documentElement.removeAttribute('data-language-pending');
  window.dispatchEvent(new CustomEvent('credential-console-language', { detail: { language: selected } }));
}

/**
 * Element-level translation that is not a plain data-i18n text swap.
 *
 * Split out because navigation re-renders a page inside the live document: a
 * pass scoped to the whole document at load time leaves anything arriving later
 * in English, which is how account status labels reverted after a tab switch.
 */
function translateElementsIn(root, selected) {
  root.querySelectorAll('[data-account-option], [data-account-label]').forEach((element) => {
    const alias = element.dataset.accountAlias ?? '';
    const status = element.dataset.accountStatus ?? '';
    const key = 'status-' + status.replaceAll('_', '-');
    const englishStatus = status.replaceAll('_', ' ');
    element.textContent = alias + ' · '
      + (selected === 'zh' ? (translations[key] ?? englishStatus) : englishStatus);
  });

  root.querySelectorAll('[data-metric-point-title]').forEach((element) => {
    if (!element.dataset.metricPointTitleEn) element.dataset.metricPointTitleEn = element.textContent;
    const key = element.dataset.metricSeriesKey ?? '';
    const english = element.dataset.metricPointTitleEn.split(' · ')[0];
    // The tail is "2026-08-17 10:00Z · 4": the hour in UTC, then the value.
    let tail = element.dataset.metricPointTail ?? '';
    const split = tail.indexOf(' · ');
    const at = split > 0 ? Date.parse(tail.slice(0, split).replace(' ', 'T')) : NaN;
    if (Number.isFinite(at)) tail = formatInstant(at) + tail.slice(split);
    element.textContent = (selected === 'zh' ? (translations[key] ?? english) : english) + ' · ' + tail;
  });

  root.querySelectorAll('[data-account-switch-status][data-account-switch-result]').forEach((node) => {
    renderAccountSwitchStatus(node, node.dataset.accountSwitchResult, node.dataset.accountAlias ?? '');
  });
}

// Time zone. The server writes every moment in UTC and attaches the instant
// (<time datetime>, or data-time-at where a <time> cannot go, inside an SVG).
// Only the browser knows where its reader is, so the text is rewritten here in
// the zone picked in the header — the browser's own unless the reader chose.
const TIME_ZONE_STORAGE_KEY = 'credential_console_time_zone';
const COMMON_TIME_ZONES = [
  ['UTC', 'UTC', 'UTC'],
  ['Asia/Shanghai', 'Beijing', '北京'],
  ['Asia/Singapore', 'Singapore', '新加坡'],
  ['Asia/Tokyo', 'Tokyo', '东京'],
  ['Europe/London', 'London', '伦敦'],
  ['America/New_York', 'New York', '纽约'],
  ['America/Chicago', 'Chicago', '芝加哥'],
  ['America/Los_Angeles', 'Los Angeles', '洛杉矶'],
];
const UNTIL_PHRASES = {
  resets: { en: ['resets in {d}', 'reset due {d} ago'], zh: ['{d}后重置', '已于{d}前重置'] },
  returns: { en: ['returns in {d}', 'return due {d} ago'], zh: ['{d}后切回', '应于{d}前切回'] },
  until: { en: ['lifts in {d}', 'lifted {d} ago'], zh: ['{d}后解除', '已于{d}前解除'] },
  expires: { en: ['expires in {d}', 'expired {d} ago'], zh: ['{d}后过期', '已过期{d}'] },
};
const zoneFormatters = new Map();

function zoneFormatter(zone) {
  let formatter = zoneFormatters.get(zone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
    zoneFormatters.set(zone, formatter);
  }
  return formatter;
}

function validTimeZone(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return false;
  try {
    zoneFormatter(zone);
    return true;
  } catch {
    return false;
  }
}

function browserTimeZone() {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (validTimeZone(zone)) return zone;
  } catch {
    // Fall through to UTC.
  }
  return 'UTC';
}

function storedTimeZone() {
  try {
    const zone = localStorage.getItem(TIME_ZONE_STORAGE_KEY);
    if (zone && zone !== 'auto' && validTimeZone(zone)) return zone;
  } catch {
    // Storage can be unavailable; follow the browser.
  }
  return 'auto';
}

let timeZoneChoice = storedTimeZone();

function activeTimeZone() {
  return timeZoneChoice === 'auto' ? browserTimeZone() : timeZoneChoice;
}

function zoneParts(zone, ms) {
  const parts = {};
  for (const part of zoneFormatter(zone).formatToParts(new Date(ms))) parts[part.type] = part.value;
  // Some engines still write midnight as hour 24 under h23.
  if (parts.hour === '24') parts.hour = '00';
  return parts;
}

function zoneOffsetMinutes(zone, ms) {
  const p = zoneParts(zone, ms);
  const wall = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day),
    Number(p.hour), Number(p.minute), Number(p.second));
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / 60000);
}

/** "UTC+8", "UTC-5", "UTC+5:30" — for the instant, so daylight saving is right. */
function zoneLabelAt(ms, zone = activeTimeZone()) {
  const minutes = zoneOffsetMinutes(zone, ms);
  if (!minutes) return 'UTC';
  const abs = Math.abs(minutes);
  const rest = abs % 60;
  return 'UTC' + (minutes > 0 ? '+' : '-') + Math.floor(abs / 60)
    + (rest ? ':' + String(rest).padStart(2, '0') : '');
}

/** "11-11 14:40 UTC+8"; the year only when it is not the current one. */
function formatInstant(ms, { date = false, seconds = false, bare = false } = {}) {
  const zone = activeTimeZone();
  const p = zoneParts(zone, ms);
  const day = date || p.year !== zoneParts(zone, Date.now()).year
    ? p.year + '-' + p.month + '-' + p.day
    : p.month + '-' + p.day;
  if (date) return day;
  return day + ' ' + p.hour + ':' + p.minute + (seconds ? ':' + p.second : '')
    + (bare ? '' : ' ' + zoneLabelAt(ms, zone));
}

function fullInstant(ms) {
  const zone = activeTimeZone();
  const p = zoneParts(zone, ms);
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second
    + ' ' + zoneLabelAt(ms, zone) + ' (' + zone + ')';
}

function durationText(ms, language) {
  const totalMinutes = Math.floor(Math.abs(ms) / 60_000);
  const zh = language === 'zh';
  if (totalMinutes < 1) return zh ? '不到 1 分钟' : 'under a minute';
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const [dayUnit, hourUnit, minuteUnit] = zh ? ['天', '小时', '分钟'] : ['d', 'h', 'm'];
  const pieces = days
    ? [days + dayUnit, hours ? hours + hourUnit : '']
    : hours
      ? [hours + hourUnit, minutes ? minutes + minuteUnit : '']
      : [minutes + minuteUnit];
  return pieces.filter(Boolean).join(zh ? '' : ' ');
}

function renderUntil(element, language, now) {
  const at = Date.parse(element.dataset.untilAt ?? '');
  if (!Number.isFinite(at)) return;
  const phrases = (UNTIL_PHRASES[element.dataset.until] ?? UNTIL_PHRASES.resets)[language];
  const left = at - now;
  const target = element.querySelector('.until-left');
  if (target) target.textContent = phrases[left > 0 ? 0 : 1].replace('{d}', durationText(left, language));
  element.classList.toggle('passed', left <= 0);
  element.closest('.relative-expiry')?.classList.toggle('expired', left <= 0);
}

function renderUntilIn(root) {
  const language = currentLanguage();
  const now = Date.now();
  root.querySelectorAll('[data-until-at]').forEach((element) => renderUntil(element, language, now));
}

function renderTimesIn(root) {
  try {
    root.querySelectorAll('time[datetime]').forEach((element) => {
      const ms = Date.parse(element.getAttribute('datetime') ?? '');
      if (!Number.isFinite(ms)) return;
      element.textContent = formatInstant(ms, {
        date: element.hasAttribute('data-time-date'),
        seconds: element.hasAttribute('data-time-seconds'),
        bare: element.hasAttribute('data-time-bare'),
      });
      if (element instanceof HTMLElement) element.title = fullInstant(ms);
    });
    // Hour labels written in UTC where a <time> per row would cost too much:
    // the first column of a raw hourly table, and the ends of an SVG chart axis.
    const hourCells = 'table[data-utc-hours] > tbody > tr > td:first-child, svg text.metrics-axis';
    root.querySelectorAll(hourCells).forEach((element) => {
      if (!element.dataset.utcHour) {
        const text = element.textContent.trim();
        if (!/^\d{4}-\d\d-\d\d \d\d:\d\dZ?$/.test(text)) return;
        element.dataset.utcHour = text;
      }
      const ms = Date.parse(element.dataset.utcHour.replace(' ', 'T').replace(/Z?$/, 'Z'));
      if (Number.isFinite(ms)) element.textContent = formatInstant(ms, { bare: element.tagName === 'TD' });
    });
    const zone = zoneLabelAt(Date.now());
    root.querySelectorAll('[data-time-zone-name]').forEach((element) => {
      element.textContent = zone;
    });
    // "Hour (UTC)" over those columns names the zone they are now in.
    root.querySelectorAll('table[data-utc-hours] > thead th:first-child').forEach((element) => {
      element.textContent = element.textContent.replace(/UTC[^)）]*/, zone);
    });
    renderUntilIn(root);
  } catch {
    // A zone the engine cannot format leaves the server's UTC text in place.
  }
}

function zoneOptionLabel(zone, language, now) {
  const common = COMMON_TIME_ZONES.find(([candidate]) => candidate === zone);
  const offset = zoneLabelAt(now, zone);
  if (!common) return offset + ' · ' + zone.replaceAll('_', ' ');
  const name = language === 'zh' ? common[2] : common[1];
  return name === offset ? name : name + ' · ' + offset;
}

/**
 * The picker sits beside the language switch. It is built here rather than by
 * the server because it only means anything once this script runs: without it
 * the page keeps the server's UTC text and should not offer a dead control.
 * Its styles come with it for the same reason, and because every byte of the
 * shared stylesheet is paid again on each page — the 30-day metrics page has
 * a size budget it sits right under.
 */
const TIME_ZONE_PICKER_STYLES = `
.time-zone-switch { position: relative; display: inline-flex; align-items: center; gap: 7px; min-height: 38px; margin: 0; padding: 0 10px; border: 1px solid var(--line); border-radius: 11px; background: white; color: var(--muted); font-size: 13px; }
.time-zone-switch:focus-within { outline: 2px solid var(--focus); outline-offset: 2px; }
.time-zone-switch b { color: var(--ink); white-space: nowrap; }
.time-zone-switch select { position: absolute; inset: 0; width: 100%; height: 100%; min-height: 0; margin: 0; opacity: 0; cursor: pointer; }
@media (max-width: 800px) { .time-zone-switch { min-height: 52px; } }`;

function timeZoneSelect() {
  let select = document.querySelector('[data-time-zone-select]');
  const anchor = document.querySelector('.topbar-actions .language-switch');
  if (select || !anchor) return select;
  const style = document.createElement('style');
  style.textContent = TIME_ZONE_PICKER_STYLES;
  document.head.append(style);
  const picker = document.createElement('label');
  picker.className = 'time-zone-switch';
  picker.innerHTML = '<svg width="15" height="15" viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.5">'
    + '<circle cx="8" cy="8" r="6.5"/><path d="M8 4.5V8l2.5 1.6"/></svg>'
    + '<b data-time-zone-current aria-hidden="true"></b><span aria-hidden="true">▾</span><select data-time-zone-select></select>';
  anchor.before(picker);
  select = picker.querySelector('select');
  return select;
}

function renderTimeZoneSelect() {
  try {
    const select = timeZoneSelect();
    if (!select) return;
    const language = currentLanguage();
    const zh = language === 'zh';
    const now = Date.now();
    select.textContent = '';
    delete select.dataset.timeZoneFilled;
    select.add(new Option((zh ? '跟随浏览器' : 'Browser time') + ' · ' + zoneLabelAt(now, browserTimeZone()), 'auto'));
    const common = document.createElement('optgroup');
    common.label = zh ? '常用' : 'Common';
    for (const [zone] of COMMON_TIME_ZONES) {
      if (validTimeZone(zone)) common.append(new Option(zoneOptionLabel(zone, language, now), zone));
    }
    const all = document.createElement('optgroup');
    all.label = zh ? '全部时区' : 'All time zones';
    all.setAttribute('data-time-zone-all', '');
    if (timeZoneChoice !== 'auto' && !COMMON_TIME_ZONES.some(([zone]) => zone === timeZoneChoice)) {
      all.append(new Option(zoneOptionLabel(timeZoneChoice, language, now), timeZoneChoice));
    }
    select.append(common, all);
    select.value = timeZoneChoice;
    select.setAttribute('aria-label', zh ? '时区' : 'Time zone');
    showTimeZoneChoice(select);
    // About four hundred zones: build them once the page is idle, or the
    // moment the reader reaches for the menu, whichever comes first.
    if (typeof window.requestIdleCallback === 'function') window.requestIdleCallback(() => fillAllTimeZones(select));
    else setTimeout(() => fillAllTimeZones(select), 400);
  } catch {
    // Without Intl time zones the page keeps its UTC text and no picker.
  }
}

// The select itself is transparent over this label: a native select is as wide
// as its longest option, and some of the four hundred zone names are long.
function showTimeZoneChoice(select) {
  const current = select.closest('.time-zone-switch')?.querySelector('[data-time-zone-current]');
  if (current) current.textContent = select.selectedOptions[0]?.text ?? activeTimeZone();
  select.title = (currentLanguage() === 'zh' ? '时区：' : 'Time zone: ') + activeTimeZone();
}

function fillAllTimeZones(select) {
  if (!select.isConnected || select.dataset.timeZoneFilled) return;
  select.dataset.timeZoneFilled = '1';
  let zones = [];
  try {
    zones = Intl.supportedValuesOf('timeZone');
  } catch {
    return;
  }
  const group = select.querySelector('[data-time-zone-all]');
  if (!group) return;
  const language = currentLanguage();
  const now = Date.now();
  const listed = new Set(COMMON_TIME_ZONES.map(([zone]) => zone));
  const entries = zones
    .filter((zone) => !listed.has(zone) && validTimeZone(zone))
    .map((zone) => ({ zone, offset: zoneOffsetMinutes(zone, now) }))
    .sort((a, b) => a.offset - b.offset || a.zone.localeCompare(b.zone));
  group.textContent = '';
  for (const { zone } of entries) group.append(new Option(zoneOptionLabel(zone, language, now), zone));
  if (timeZoneChoice !== 'auto' && !listed.has(timeZoneChoice) && !zones.includes(timeZoneChoice)) {
    group.prepend(new Option(zoneOptionLabel(timeZoneChoice, language, now), timeZoneChoice));
  }
  select.value = timeZoneChoice;
}

function applyTimeZone(choice, { persist = true } = {}) {
  timeZoneChoice = choice !== 'auto' && validTimeZone(choice) ? choice : 'auto';
  if (persist) {
    try {
      if (timeZoneChoice === 'auto') localStorage.removeItem(TIME_ZONE_STORAGE_KEY);
      else localStorage.setItem(TIME_ZONE_STORAGE_KEY, timeZoneChoice);
    } catch {
      // The choice still holds for this page.
    }
  }
  const select = document.querySelector('[data-time-zone-select]');
  if (select) {
    select.value = timeZoneChoice;
    showTimeZoneChoice(select);
  }
  translateElementsIn(document, currentLanguage());
  renderTimesIn(document);
  window.dispatchEvent(new CustomEvent('credential-console-time-zone', {
    detail: { timeZone: activeTimeZone() },
  }));
}

// For the metrics bundle, which draws its own axis labels and tooltips.
window.credentialConsoleTime = Object.freeze({
  format: (ms, options) => formatInstant(ms, options),
  zoneLabel: (ms) => zoneLabelAt(ms),
});
// For the chart bundle's own labels: the same words as the rest of the page.
window.credentialConsoleText = Object.freeze({
  text: (key, english) => translatedText(key, english),
  language: () => currentLanguage(),
});

document.addEventListener('change', (event) => {
  const select = event.target.closest?.('[data-time-zone-select]');
  if (select) applyTimeZone(select.value);
});
['pointerdown', 'focusin', 'keydown'].forEach((type) => {
  document.addEventListener(type, (event) => {
    const select = event.target.closest?.('[data-time-zone-select]');
    if (select) fillAllTimeZones(select);
  });
});
// Another tab changed the zone.
window.addEventListener('storage', (event) => {
  if (event.key === TIME_ZONE_STORAGE_KEY) applyTimeZone(storedTimeZone(), { persist: false });
});
// Countdowns move without a reload; a tab coming back catches up at once.
setInterval(() => renderUntilIn(document), 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') renderUntilIn(document);
});

applyLanguage(storedLanguage());

// Overview machine list: live keyword filter. The dropdowns above it narrow by a
// single account / group / member and reload the page; this hides non-matching
// machine cards as you type, matching against the flattened `data-search` string
// (machine handle, device / codex names, member labels, account aliases). Bound
// once on `document` so it survives the in-place re-render of boosted navigation.
function applyMachineSearch(input) {
  const query = input.value.trim().toLowerCase();
  let anyVisible = false;
  document.querySelectorAll('article.machine[data-search]').forEach((article) => {
    const match = !query || (article.dataset.search || '').includes(query);
    article.hidden = !match;
    if (match) anyVisible = true;
  });
  // While searching, fold away a group section (unattributed / retired) whose
  // machines all filtered out, so the page does not keep empty headers around.
  document.querySelectorAll('.machine-group').forEach((group) => {
    const hasVisible = Array.from(group.querySelectorAll('article.machine')).some((card) => !card.hidden);
    group.hidden = Boolean(query) && !hasVisible;
  });
  const empty = document.querySelector('[data-machine-search-empty]');
  if (empty) empty.hidden = !(query && !anyVisible);
}
document.addEventListener('input', (event) => {
  const input = event.target.closest?.('[data-machine-search]');
  if (input) applyMachineSearch(input);
});
// Reorder a failover chain by dragging its chips, with a mouse or a finger.
// Pointer events rather than HTML drag and drop, which does nothing on touch.
// Dropping saves at once through the same form the arrow buttons use; without
// scripting the arrows still work on their own.
let chainDrag = null;
function chainOrder(chain) {
  return [...chain.querySelectorAll('[data-chain-item]')].map((chip) => chip.dataset.chainItem);
}
document.addEventListener('pointerdown', (event) => {
  const chip = event.target.closest?.('[data-chain-item]');
  if (!chip || event.button !== 0 || event.target.closest('button')) return;
  const chain = chip.closest('[data-chain]');
  if (!chain || chain.querySelectorAll('[data-chain-item]').length < 2) return;
  chainDrag = {
    chip,
    chain,
    pointerId: event.pointerId,
    x: event.clientX,
    y: event.clientY,
    moved: false,
    before: chainOrder(chain).join(','),
  };
  chip.setPointerCapture?.(event.pointerId);
});
document.addEventListener('pointermove', (event) => {
  const drag = chainDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  if (!drag.moved && Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 5) return;
  drag.moved = true;
  drag.chip.classList.add('is-dragging');
  drag.chain.classList.add('is-sorting');
  event.preventDefault();
  const under = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-chain-item]');
  if (!under || under === drag.chip || under.closest('[data-chain]') !== drag.chain) return;
  const rect = under.getBoundingClientRect();
  const sameLine = event.clientY >= rect.top && event.clientY <= rect.bottom;
  const after = sameLine ? event.clientX > rect.left + rect.width / 2 : event.clientY > rect.bottom;
  under[after ? 'after' : 'before'](drag.chip);
  drag.chain.querySelectorAll('[data-chain-item] .chain-index').forEach((badge, index) => {
    badge.textContent = String(index + 1);
  });
});
function endChainDrag(event) {
  const drag = chainDrag;
  if (!drag || event.pointerId !== drag.pointerId) return;
  chainDrag = null;
  drag.chip.classList.remove('is-dragging');
  drag.chain.classList.remove('is-sorting');
  const order = chainOrder(drag.chain).join(',');
  if (!drag.moved || order === drag.before || event.type === 'pointercancel') {
    if (order !== drag.before) location.reload();
    return;
  }
  const form = drag.chain.closest('form');
  for (const [name, value] of [['op', 'order'], ['order', order]]) {
    const input = document.createElement('input');
    input.type = 'hidden';
    input.name = name;
    input.value = value;
    form.append(input);
  }
  drag.chain.classList.add('is-saving');
  form.submit();
}
document.addEventListener('pointerup', endChainDrag);
document.addEventListener('pointercancel', endChainDrag);

// An off switch with no backups behind it explains itself instead of submitting:
// a bubble under it, and the cursor in the box that fixes it.
let failoverHintTimer = null;
function hideFailoverHints() {
  clearTimeout(failoverHintTimer);
  document.querySelectorAll('[data-failover-hint]').forEach((hint) => { hint.hidden = true; });
}
document.addEventListener('click', (event) => {
  const toggle = event.target.closest?.('[data-failover-needs-backup]');
  if (!toggle) {
    if (!event.target.closest?.('[data-failover-hint]')) hideFailoverHints();
    return;
  }
  event.preventDefault();
  hideFailoverHints();
  const row = toggle.closest('[data-failover-row]');
  const hint = row?.querySelector('[data-failover-hint]');
  if (hint) hint.hidden = false;
  row?.querySelector('input[name="add"]')?.focus();
  failoverHintTimer = setTimeout(hideFailoverHints, 5000);
});
document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') hideFailoverHints();
});

// Filters one provider's failover rows by account name or email.
document.addEventListener('input', (event) => {
  const input = event.target.closest?.('[data-failover-search]');
  if (!input) return;
  const query = input.value.trim().toLowerCase();
  input.closest('[data-failover-group]')?.querySelectorAll('[data-failover-row]').forEach((row) => {
    row.hidden = Boolean(query) && !(row.dataset.search || '').includes(query);
  });
});

function sessionStateGet(key) {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function sessionStateSet(key, value) {
  try {
    sessionStorage.setItem(key, value);
  } catch {
    // State restoration is progressive enhancement only.
  }
}

function sessionStateRemove(key) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    // State restoration is progressive enhancement only.
  }
}

// Recomputed per access: navigation changes the page without reloading, and a
// key captured at load time anchored every scroll position, draft and details
// state to whichever page happened to be opened first.
function pageStateKeyFor() {
  const url = new URL(location.href);
  url.searchParams.delete('draft_completed');
  return url.pathname + url.search;
}
const conversationFilterMedia = window.matchMedia?.('(max-width: 800px)');
const metricsFilterMedia = window.matchMedia?.('(max-width: 640px)');

function detailsStateKey(details) {
  return 'credential_console_details:' + pageStateKeyFor() + ':' + details.dataset.persistDetails;
}

function forcedDesktopFilter(details) {
  return (details.classList.contains('conversation-filter-details')
      && conversationFilterMedia && !conversationFilterMedia.matches)
    || (details.classList.contains('metrics-filter-details')
      && metricsFilterMedia && !metricsFilterMedia.matches);
}

function mobileFilterDefault(details) {
  return (details.classList.contains('conversation-filter-details')
      && conversationFilterMedia?.matches)
    || (details.classList.contains('metrics-filter-details')
      && metricsFilterMedia?.matches);
}

function restoreDetails(details) {
  const stored = sessionStateGet(detailsStateKey(details));
  if (forcedDesktopFilter(details)) details.open = true;
  else if (stored === 'open' || stored === 'closed') details.open = stored === 'open';
  else if (mobileFilterDefault(details)) details.open = false;
}

document.querySelectorAll('details[data-persist-details]').forEach((details) => {
  restoreDetails(details);
  details.addEventListener('toggle', () => {
    // Desktop filter rails are forced open by layout. Do not let that
    // temporary presentation overwrite the member's mobile preference.
    if (!forcedDesktopFilter(details)) {
      sessionStateSet(detailsStateKey(details), details.open ? 'open' : 'closed');
    }
  });
});

function syncResponsiveDetails(selector) {
  document.querySelectorAll(selector).forEach(restoreDetails);
}
conversationFilterMedia?.addEventListener?.('change', () => {
  syncResponsiveDetails('.conversation-filter-details[data-persist-details]');
});
metricsFilterMedia?.addEventListener?.('change', () => {
  syncResponsiveDetails('.metrics-filter-details[data-persist-details]');
});

const SAFE_DRAFT_FIELDS = new Set([
  'account_id',
  'alias',
  'device_name',
  'email_label',
  'member_label',
]);
const SAFE_DRAFT_KEYS = new Set([
  'claude-self-service',
  'codex-self-service',
  'register-claude-account',
  'register-codex-account',
]);

const completedDraft = document.documentElement.dataset.completedDraft ?? '';
if (SAFE_DRAFT_KEYS.has(completedDraft)) {
  sessionStateRemove('credential_console_draft:/:' + completedDraft);
  try {
    const canonical = new URL(location.href);
    if (canonical.searchParams.get('draft_completed') === completedDraft) {
      canonical.searchParams.delete('draft_completed');
      history.replaceState(history.state, '', canonical.pathname + canonical.search + canonical.hash);
    }
  } catch {
    // The draft is already cleared; URL cleanup is cosmetic.
  }
}

function formDraftKey(form) {
  return 'credential_console_draft:' + location.pathname + ':' + form.dataset.persistDraft;
}

function formDraftFields(form) {
  return [...form.querySelectorAll('[data-draft-field][name]')]
    .filter((field) => SAFE_DRAFT_FIELDS.has(field.name));
}

function saveFormDraft(form) {
  const values = {};
  formDraftFields(form).forEach((field) => {
    values[field.name] = String(field.value ?? '').slice(0, 256);
  });
  sessionStateSet(formDraftKey(form), JSON.stringify(values));
}

function restoreFormDraft(form) {
  const stored = sessionStateGet(formDraftKey(form));
  if (!stored || stored.length > 4096) return;
  let values;
  try {
    values = JSON.parse(stored);
  } catch {
    return;
  }
  if (!values || typeof values !== 'object' || Array.isArray(values)) return;
  formDraftFields(form).forEach((field) => {
    if (typeof values[field.name] !== 'string') return;
    const value = values[field.name].slice(0, 256);
    if (field instanceof HTMLSelectElement
      && ![...field.options].some((option) => option.value === value)) return;
    field.value = value;
  });
}

function bindFormDrafts(root) {
  root.querySelectorAll('form[data-persist-draft]').forEach((form) => {
    restoreFormDraft(form);
    // Idempotent: hydrate runs again on every navigation, and a form that
    // survived one would otherwise accumulate a listener per visit.
    if (form.dataset.draftBound === 'true') return;
    form.dataset.draftBound = 'true';
    form.addEventListener('input', () => saveFormDraft(form));
    form.addEventListener('change', () => saveFormDraft(form));
  });
}

bindFormDrafts(document);

const scrollStateKeyFor = () => 'credential_console_scroll:' + pageStateKeyFor();
const skipScrollStateKeyFor = () => 'credential_console_skip_scroll:' + pageStateKeyFor();
const skipScrollRestore = sessionStateGet(skipScrollStateKeyFor()) === 'true';
if (skipScrollRestore) {
  sessionStateRemove(skipScrollStateKeyFor());
  sessionStateSet(scrollStateKeyFor(), '0');
}
const navigationType = performance.getEntriesByType?.('navigation')?.[0]?.type;
if (!skipScrollRestore && navigationType !== 'back_forward') {
  const savedScroll = Number(sessionStateGet(scrollStateKeyFor()));
  if (Number.isFinite(savedScroll) && savedScroll > 0) {
    requestAnimationFrame(() => requestAnimationFrame(() => window.scrollTo({ top: savedScroll })));
  }
}
window.addEventListener('pagehide', () => {
  sessionStateSet(scrollStateKeyFor(), String(Math.max(0, Math.round(window.scrollY))));
});

document.addEventListener('submit', (event) => {
  const form = event.target.closest?.('form[data-reset-scroll]');
  if (!form) return;
  try {
    const destination = new URL(form.action, location.href);
    if (String(form.method).toLowerCase() === 'get') {
      destination.search = new URLSearchParams(new FormData(form)).toString();
    }
    sessionStateSet(
      'credential_console_skip_scroll:' + destination.pathname + destination.search,
      'true',
    );
  } catch {
    // Navigation remains functional without scroll-state enhancement.
  }
});

async function copyText(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return;
    } catch {
      // HTTP-only private overlays are not always a secure browser context.
      // Fall through to a user-gesture copy that does not need Clipboard API.
    }
  }
  const fallback = document.createElement('textarea');
  fallback.value = text;
  fallback.setAttribute('readonly', '');
  fallback.style.position = 'fixed';
  fallback.style.opacity = '0';
  fallback.style.pointerEvents = 'none';
  document.body.appendChild(fallback);
  let copied = false;
  try {
    fallback.focus();
    fallback.select();
    copied = document.execCommand('copy');
  } finally {
    fallback.remove();
  }
  if (!copied) throw new Error('copy failed');
}

function translatedText(key, english) {
  return currentLanguage() === 'zh' ? (translations[key] ?? english) : english;
}

function safeAccountStatus(value) {
  const status = String(value ?? 'unavailable');
  return /^[a-z][a-z0-9_]{0,31}$/.test(status) ? status : 'unavailable';
}

function accountStatusText(status) {
  const key = 'status-' + status.replaceAll('_', '-');
  return translatedText(key, status.replaceAll('_', ' '));
}

function renderAccountSwitchStatus(node, state, alias = '') {
  if (!node) return;
  node.dataset.accountSwitchResult = state;
  node.dataset.accountAlias = alias;
  node.className = 'tiny account-switch-status';
  if (state === 'saved') {
    node.classList.add('success');
    node.textContent = translatedText('account-switch-saved', 'Switched to') + ' ' + alias;
  } else if (state === 'restricted') {
    node.classList.add('error');
    node.textContent = translatedText(
      'account-switch-restricted',
      'This machine is not on that private account\'s list. Tick it under that account → Account settings → Who may use this account, then switch again.',
    );
  } else if (state === 'failed') {
    node.classList.add('error');
    node.textContent = translatedText(
      'account-switch-failed',
      'Switch failed without refreshing this page. Try again or reload.',
    );
  } else {
    node.textContent = translatedText('account-switch-working', 'Switching…');
  }
}

function updateAllowedAccounts(form, accounts) {
  const target = form.closest('[data-device-row]')?.querySelector('[data-allowed-account-list]');
  if (!target || !Array.isArray(accounts)) return;
  const fragment = document.createDocumentFragment();
  accounts.forEach((account, index) => {
    if (index > 0) fragment.append(document.createTextNode(', '));
    const span = document.createElement('span');
    const status = safeAccountStatus(account?.status);
    span.dataset.accountLabel = '';
    span.dataset.accountAlias = String(account?.alias ?? account?.id ?? '');
    span.dataset.accountStatus = status;
    span.textContent = span.dataset.accountAlias + ' · ' + accountStatusText(status);
    fragment.append(span);
  });
  if (!accounts.length) fragment.append(document.createTextNode('—'));
  target.replaceChildren(fragment);
}

function updateAccountOptions(form, accounts) {
  if (!Array.isArray(accounts)) return;
  const byId = new Map(accounts.map((account) => [String(account?.id ?? ''), account]));
  form.querySelectorAll('[data-account-option]').forEach((option) => {
    const account = byId.get(option.value);
    if (!account) return;
    option.dataset.accountAlias = String(account.alias ?? account.id ?? '');
    option.dataset.accountStatus = safeAccountStatus(account.status);
    option.textContent = option.dataset.accountAlias + ' · ' + accountStatusText(option.dataset.accountStatus);
  });
}

function updateAccountCounts(counts) {
  if (!Array.isArray(counts)) return;
  counts.forEach((entry) => {
    const id = String(entry?.id ?? '');
    const count = Number(entry?.active_devices);
    if (!id || !Number.isSafeInteger(count) || count < 0) return;
    document.querySelectorAll('[data-account-row]').forEach((row) => {
      if (row.dataset.accountRow !== id) return;
      const target = row.querySelector('[data-account-device-count]');
      if (target) target.textContent = String(count);
    });
  });
}

document.addEventListener('submit', async (event) => {
  const form = event.target.closest?.('form[data-account-switch]');
  if (!form || typeof fetch !== 'function' || typeof FormData !== 'function') return;
  event.preventDefault();
  if (form.dataset.submitting === 'true') return;
  const row = form.closest('[data-device-row]');
  const select = form.elements.selected_account_id;
  const button = form.querySelector('button[type="submit"]');
  const statusNode = form.querySelector('[data-account-switch-status]');
  const committedAccountId = row?.dataset.selectedAccountId ?? '';
  form.dataset.submitting = 'true';
  form.setAttribute('aria-busy', 'true');
  renderAccountSwitchStatus(statusNode, 'working');
  try {
    const submittedForm = new FormData(form);
    if (button) button.disabled = true;
    if (select) select.disabled = true;
    const body = new URLSearchParams();
    for (const [key, value] of submittedForm) body.append(key, String(value));
    const response = await fetch(form.action, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
        'X-Credential-Console-Async': 'account-switch',
      },
      body,
    });
    const contentType = response.headers.get('content-type') ?? '';
    const result = contentType.includes('application/json') ? await response.json() : null;
    if (result?.error === 'account_restricted') throw new Error('account_restricted');
    if (!response.ok || result?.ok !== true || !result.account) throw new Error('account switch failed');
    const accountId = String(result.selected_account_id ?? '');
    const alias = String(result.account.alias ?? '');
    const accountStatus = safeAccountStatus(result.account.status);
    if (!accountId || !alias || accountId !== String(result.account.id ?? '')) {
      throw new Error('account switch response invalid');
    }
    if (row) row.dataset.selectedAccountId = accountId;
    if (select) select.value = accountId;
    const cell = row?.querySelector('[data-selected-account-cell]');
    if (cell) {
      cell.dataset.accountStatus = accountStatus;
      const aliasNode = cell.querySelector('[data-selected-account-alias]');
      if (aliasNode) aliasNode.textContent = alias;
      const statusTarget = cell.querySelector('[data-selected-account-status]');
      if (statusTarget) {
        const badge = document.createElement('span');
        badge.className = 'badge ' + accountStatus;
        badge.dataset.i18n = 'status-' + accountStatus.replaceAll('_', '-');
        badge.textContent = accountStatus.replaceAll('_', ' ');
        statusTarget.replaceChildren(badge);
      }
    }
    updateAllowedAccounts(form, result.allowed_accounts);
    updateAccountOptions(form, result.account_options);
    updateAccountCounts(result.account_device_counts);
    applyLanguage(currentLanguage());
    renderAccountSwitchStatus(statusNode, 'saved', alias);
  } catch (error) {
    if (select && committedAccountId) select.value = committedAccountId;
    renderAccountSwitchStatus(statusNode, error?.message === 'account_restricted' ? 'restricted' : 'failed');
  } finally {
    form.dataset.submitting = 'false';
    form.removeAttribute('aria-busy');
    if (button) button.disabled = false;
    if (select) select.disabled = false;
  }
});

// Guest keys: the third-party model dropdown. Its ticks are plain form
// fields; this only mirrors them as chips in the closed box, and closes the
// panel on a click elsewhere or Escape, as a select would.
function syncGuestMulti(details) {
  const chips = details.querySelector('[data-guest-multi-chips]');
  if (!chips) return;
  const names = [...details.querySelectorAll('input[type="checkbox"]:checked')].map((input) => input.value);
  chips.replaceChildren(...names.map((name) => {
    const chip = document.createElement('span');
    chip.className = 'guest-chip';
    chip.textContent = name;
    return chip;
  }));
  const placeholder = details.querySelector('.guest-multi-placeholder');
  if (placeholder) placeholder.hidden = names.length > 0;
}
document.addEventListener('change', (event) => {
  const details = event.target.closest?.('[data-guest-multi]');
  if (details) syncGuestMulti(details);
});
document.addEventListener('click', (event) => {
  for (const details of document.querySelectorAll('[data-guest-multi][open]')) {
    if (!details.contains(event.target)) details.open = false;
  }
}, true);
document.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape') return;
  for (const details of document.querySelectorAll('[data-guest-multi][open]')) details.open = false;
});

document.addEventListener('click', async (event) => {
  const languageButton = event.target.closest('[data-language]');
  if (languageButton) {
    applyLanguage(languageButton.dataset.language);
    return;
  }
  const button = event.target.closest('[data-copy-target]');
  if (button) {
    const target = document.getElementById(button.dataset.copyTarget);
    if (!target) return;
    await copyText(target.textContent);
    const previous = button.textContent;
    button.textContent = currentLanguage() === 'zh' ? translations.copied : 'Copied';
    setTimeout(() => { button.textContent = previous; }, 1600);
    return;
  }
  const download = event.target.closest('[data-download-target]');
  if (download) {
    const target = document.getElementById(download.dataset.downloadTarget);
    if (!target) return;
    const blob = new Blob([target.textContent], { type: 'text/plain;charset=utf-8' });
    const href = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = href;
    anchor.download = download.dataset.downloadName;
    anchor.click();
    URL.revokeObjectURL(href);
  }
});

// ---------------------------------------------------------------------------
// Boosted navigation
//
// Tabs, sub-nav and detail links were full document loads. Over a ~207 ms round
// trip that means re-downloading and re-parsing the shell, the styles and the
// script to change the part of the page that actually differs.
//
// A click now fetches only the page region and swaps it into the existing
// document. Progressive enhancement throughout: anything unexpected falls back
// to the navigation the browser would have done anyway.
// ---------------------------------------------------------------------------

function navigationSupported() {
  return typeof window.fetch === 'function'
    && typeof window.AbortController === 'function'
    && typeof history.pushState === 'function';
}

/** Scripts the shell loads lazily, e.g. the metrics bundle on /metrics only. */
function ensureScripts(descriptors) {
  const present = new Set(
    Array.from(document.querySelectorAll('script[src]')).map((s) => s.src),
  );
  return Promise.all(descriptors
    .filter((d) => d && d.src && !present.has(new URL(d.src, location.href).href))
    .map((d) => new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = d.src;
      if (d.integrity) script.integrity = d.integrity;
      if (d.crossorigin) script.crossOrigin = d.crossorigin;
      script.defer = true;
      // Never block navigation on an asset that fails to load.
      script.onload = resolve;
      script.onerror = resolve;
      document.head.appendChild(script);
    })));
}

/**
 * Re-run everything the document sets up once, against freshly inserted markup.
 *
 * Navigation swaps a page in without reloading, so anything bound at load time
 * simply stops existing for the new content. Picking initialisers by hand is
 * what silently broke form drafts, collapsed-filter memory and account status
 * translation after a tab switch; this is the single place to add to.
 */
function hydrate(root, activeTab) {
  const language = currentLanguage();
  translateSubtree(root, language);
  translateElementsIn(root, language);
  renderTimesIn(root);
  stampTableCardLabels(root);
  bindFormDrafts(root);
  root.querySelectorAll('details[data-persist-details]').forEach(restoreDetails);
  if (activeTab) markActiveTab(activeTab);
}

let navigationRequest = null;

async function navigateTo(url, { push = true, samePage: samePageOverride = null } = {}) {
  const region = document.querySelector('[data-page-content]');
  if (!region) return false;

  // Explicit when the caller knows: on popstate `location` has already moved to
  // the destination, so inferring from it always says "same page" and the
  // focus, scroll and announcement branches never run for Back/Forward.
  const samePage = samePageOverride ?? (new URL(url, location.href).pathname === location.pathname);

  navigationRequest?.abort();
  const controller = new AbortController();
  navigationRequest = controller;

  document.documentElement.setAttribute('data-navigating', '');
  try {
    const response = await fetch(url, {
      headers: { 'X-Fragment': 'page' },
      credentials: 'same-origin',
      signal: controller.signal,
      redirect: 'follow',
    });
    // A redirect to a different page (login, error) is a real navigation.
    if (!response.ok || new URL(response.url).pathname !== new URL(url, location.href).pathname) {
      return false;
    }
    const html = await response.text();
    const title = decodeURIComponent(response.headers.get('X-Page-Title') ?? '');

    region.innerHTML = html;
    if (title) document.title = title;
    if (push) history.pushState({ boosted: true }, '', url);

    // The shell stays, so anything the shell set up for the old page has to be
    // re-applied to the new one.
    hydrate(region, response.headers.get('X-Active-Tab') || '');

    let scripts = [];
    try {
      scripts = JSON.parse(decodeURIComponent(response.headers.get('X-Page-Scripts') ?? '[]'));
    } catch {
      scripts = [];
    }
    await ensureScripts(scripts);
    // Tell page-specific scripts (the metrics dashboard) to bind to the new DOM.
    window.dispatchEvent(new CustomEvent('credential-console-navigated', {
      detail: { url: String(url) },
    }));

    // Only a real change of page starts at the top. Re-running a filter on the
    // page you are already reading is not a new page, and throwing the reader
    // back to the top is exactly what made the old full reload unpleasant.
    if (!samePage) {
      window.scrollTo({ top: 0 });
      const heading = document.querySelector('[data-page-content] h1');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    }
    return true;
  } catch (error) {
    return Boolean(error && error.name === 'AbortError');
  } finally {
    // Only the newest navigation clears the indicator: a superseded one used to
    // switch it off while its replacement was still in flight, so the page sat
    // looking idle on stale content.
    if (navigationRequest === controller) {
      navigationRequest = null;
      document.documentElement.removeAttribute('data-navigating');
    }
  }
}

function markActiveTab(activeTab) {
  // The server names the section; the client does not infer it. /conversations
  // and /conversation-turns are siblings, so no path rule relates them, and an
  // exact-match guess silently removed a highlight that was already correct.
  // Each link carries its own section name: a separate table of them here
  // missed the Administration tab when it was added, and navigating to it left
  // the old tab highlighted.
  const nav = document.querySelector('.page-tabs');
  if (!nav) return;
  const current = activeTab
    ? [...nav.querySelectorAll('a[data-tab]')].find((link) => link.dataset.tab === activeTab)
    : null;
  // The bar lives outside the swapped region, so a page the server renders
  // without one — an enrolment landing page, say — would otherwise inherit the
  // bar from wherever the reader came from and disagree with its own reload.
  nav.hidden = !current;
  if (!current) return;
  nav.querySelectorAll('a').forEach((link) => {
    if (link === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
}

function boostableLink(event) {
  if (event.defaultPrevented) return null;
  // Let the browser handle anything the user asked to open differently.
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null;
  const link = event.target.closest?.('a[href]');
  if (!link) return null;
  if (link.target && link.target !== '_self') return null;
  if (link.hasAttribute('download') || link.dataset.noBoost !== undefined) return null;
  let url;
  try {
    url = new URL(link.getAttribute('href'), location.href);
  } catch {
    return null;
  }
  if (url.origin !== location.origin) return null;
  // A same-page anchor is the browser's job.
  if (url.pathname === location.pathname && url.hash) return null;
  return url;
}

if (navigationSupported()) {
  document.addEventListener('click', (event) => {
    const url = boostableLink(event);
    if (!url) return;
    event.preventDefault();
    navigateTo(url.href).then((handled) => {
      if (!handled) location.assign(url.href);
    });
  });

  // A GET form is a navigation with a query string, so it goes through the same
  // path as a link. This is what makes /metrics filtering cost one fragment
  // instead of a document, its script and its chart payload in series.
  document.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    const form = event.target.closest?.('form');
    if (!form || String(form.method).toLowerCase() !== 'get') return;
    if (form.dataset.noBoost !== undefined) return;
    let action;
    try {
      action = new URL(form.action, location.href);
    } catch {
      return;
    }
    if (action.origin !== location.origin) return;
    if (!document.querySelector('[data-page-content]')) return;

    const submitter = event.submitter;
    const params = new URLSearchParams(new FormData(form));
    if (submitter && submitter.name) params.set(submitter.name, submitter.value ?? '');
    action.search = params.toString();

    event.preventDefault();
    navigateTo(action.href).then((handled) => {
      if (!handled) location.assign(action.href);
    });
  });

  window.addEventListener('popstate', (event) => {
    if (!event.state?.boosted && !document.querySelector('[data-page-content]')) return;
    navigateTo(location.href, { push: false, samePage: false }).then((handled) => {
      if (!handled) location.reload();
    });
  });

  // So the first Back after a boosted navigation returns here rather than
  // leaving the console.
  history.replaceState({ boosted: true }, '', location.href);
}

// ---------------------------------------------------------------------------
// In-place conversation results
//
// Filtering and paging used to be full navigations. Over the ~207 ms round trip
// to a remote console that meant re-sending and re-parsing the entire document
// for a list that is a few KB. The same request now asks for just the results
// region and swaps it in.
//
// Strictly progressive enhancement: without scripting, or if anything here
// fails, the form performs its normal POST and the server returns a full page
// from the identical code path.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Card labels for wide tables on narrow screens
//
// Below 720px the account and metrics tables render as cards, one labelled row
// per cell. The label is copied from the header cell rather than written into
// the markup, so it is whatever the header currently says — which means it
// follows the language switch instead of being frozen in English at render
// time. Setting display:block on table elements also drops their implicit
// semantics, so the roles are restored explicitly.
// ---------------------------------------------------------------------------

const CARD_TABLE_SELECTOR = '.table-wrap table, .metrics-table';

function stampTableCardLabels(root) {
  root.querySelectorAll?.(CARD_TABLE_SELECTOR).forEach((table) => {
    const headers = Array.from(table.querySelectorAll('thead th'))
      .map((cell) => cell.textContent.trim());
    if (!headers.length) return;

    table.setAttribute('role', 'table');
    table.querySelectorAll('thead, tbody').forEach((group) => group.setAttribute('role', 'rowgroup'));
    table.querySelectorAll('tr').forEach((row) => row.setAttribute('role', 'row'));
    table.querySelectorAll('thead th').forEach((cell) => cell.setAttribute('role', 'columnheader'));

    table.querySelectorAll('tbody tr').forEach((row) => {
      Array.from(row.children).forEach((cell, index) => {
        cell.setAttribute('role', 'cell');
        // A colspan cell (the empty-state row) spans every column, so no single
        // header describes it.
        const spans = Number(cell.getAttribute('colspan') ?? 1) > 1;
        const label = headers[index];
        if (spans || !label) {
          cell.removeAttribute('data-label');
          return;
        }
        cell.dataset.label = label;
      });
    });
  });
}

stampTableCardLabels(document);
// Re-stamp after a language switch so the labels are translated too.
window.addEventListener('credential-console-language', () => stampTableCardLabels(document));

const CONVERSATION_RESULT_ACTIONS = new Set(['/conversations', '/conversation-turns']);

function conversationFragmentSupported() {
  return typeof window.fetch === 'function'
    && typeof window.FormData === 'function'
    && typeof window.URLSearchParams === 'function'
    && typeof window.AbortController === 'function';
}

// A live region that survives every swap, so announcements are content changes
// inside a node the screen reader is already watching.
function conversationAnnouncer() {
  let node = document.getElementById('conversation-live-status');
  if (node) return node;
  node = document.createElement('p');
  node.id = 'conversation-live-status';
  node.className = 'visually-hidden';
  node.setAttribute('role', 'status');
  node.setAttribute('aria-live', 'polite');
  document.body.appendChild(node);
  return node;
}

function announceConversationResults(region) {
  const summary = region.querySelector('.conversation-result-summary strong');
  // Direct child only: every row also carries a `.empty tiny` placeholder for a
  // missing response, and `.conversation-list .empty` matched those first — so a
  // successful search announced "Not captured" instead of its result count.
  const empty = region.querySelector('.conversation-list > .empty');
  const raw = (empty ?? summary)?.textContent?.trim().replace(/\s+/g, ' ');
  if (!raw) return;
  // The count alone. Reading the whole summary bar dragged in the rows-per-page
  // options and the dashboard link, which is noise in a screen reader.
  const text = empty ? raw : `${raw} matches`;
  const node = conversationAnnouncer();
  // Re-setting identical text is not a change; nudge it so a repeat search
  // with the same result count is still announced.
  node.textContent = node.textContent === text ? text + ' ' : text;
}

let conversationRequest = null;

async function swapConversationResults(form, submitter) {
  const region = document.querySelector('.conversation-results');
  if (!region) return false;

  const action = new URL(form.action, location.href);
  if (!CONVERSATION_RESULT_ACTIONS.has(action.pathname)) return false;

  const body = new URLSearchParams(new FormData(form));
  // A submit button can carry the cursor for the next page; FormData omits it.
  if (submitter && submitter.name) body.set(submitter.name, submitter.value ?? '');

  // Only the newest filter matters; abandon whatever is still in flight.
  conversationRequest?.abort();
  const controller = new AbortController();
  conversationRequest = controller;

  region.setAttribute('aria-busy', 'true');
  region.classList.add('is-loading');
  try {
    const response = await fetch(action.pathname, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        'X-Fragment': 'conversation-results',
      },
      body: body.toString(),
      credentials: 'same-origin',
      signal: controller.signal,
    });
    if (!response.ok) return false;
    const html = await response.text();

    const holder = document.createElement('div');
    holder.innerHTML = html;
    const replacement = holder.querySelector('.conversation-results');
    if (!replacement) return false;

    translateSubtree(replacement, currentLanguage());
    renderTimesIn(replacement);

    // Remember whether focus was inside the region we are about to remove.
    const paging = Boolean(submitter && submitter.closest('.conversation-pagination'));
    const hadFocus = region.contains(document.activeElement);

    // Put the applied filter in the address bar so it survives a refresh, is
    // reachable with Back, and can be shared. Replace rather than push: typing
    // into a search box should not bury the previous page under history
    // entries, one per keystroke.
    try {
      // A tab click may have landed while this filter was in flight. Writing the
      // filter URL then would replace that page's history entry and leave the
      // address bar describing a page the user is no longer on.
      if (location.pathname !== action.pathname) throw new Error('navigated away');
      const filtered = new URL(action.pathname, location.href);
      for (const [key, value] of body.entries()) {
        if (value !== '') filtered.searchParams.set(key, value);
      }
      const target = filtered.pathname + filtered.search;
      // Paging is a discrete decision and belongs in history, so Back returns to
      // the previous page of results. Filter edits replace, because otherwise a
      // search box would push one entry per keystroke.
      if (paging) history.pushState({ boosted: true }, '', target);
      else history.replaceState({ boosted: true }, '', target);
    } catch {
      // The address bar is a convenience; never fail the update over it.
    }

    region.replaceWith(replacement);

    // A live region only announces changes that happen *inside* it. Replacing
    // the region wholesale inserts a node with its content already present,
    // which screen readers treat as initial content and stay silent about — so
    // the announcement goes through a region that is never replaced.
    announceConversationResults(replacement);

    if (paging) {
      // The control that was clicked has just been removed from the document,
      // so focus would otherwise fall back to <body> and a keyboard user would
      // restart the tab order from the top of the page on every page turn.
      const next = replacement.querySelector('.conversation-pagination button')
        ?? replacement.querySelector('[id$="results-heading"]');
      if (next) {
        if (!next.hasAttribute('tabindex') && next.tagName !== 'BUTTON') {
          next.setAttribute('tabindex', '-1');
        }
        next.focus({ preventScroll: true });
      }
      replacement.scrollIntoView({ block: 'start', behavior: 'smooth' });
    } else if (hadFocus) {
      const heading = replacement.querySelector('[id$="results-heading"]');
      if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus({ preventScroll: true });
      }
    }
    return true;
  } catch (error) {
    // An aborted request was superseded on purpose; do not fall back to a
    // navigation that would undo the newer one.
    return error && error.name === 'AbortError';
  } finally {
    if (conversationRequest === controller) conversationRequest = null;
    region.removeAttribute('aria-busy');
    region.classList.remove('is-loading');
  }
}

// A discrete choice is a decision already made: applying it needs no second
// click. Free text is different — it is still being typed — so it settles
// briefly first. Either way an in-flight request is superseded, not queued.
let conversationFilterTimer = null;

function conversationFilterForm(node) {
  const form = node.form ?? node.closest?.('form');
  if (!form) return null;
  let action;
  try {
    action = new URL(form.action, location.href);
  } catch {
    return null;
  }
  return CONVERSATION_RESULT_ACTIONS.has(action.pathname) ? form : null;
}

function applyConversationFilter(form) {
  swapConversationResults(form, null).then((handled) => {
    if (!handled) form.submit();
  });
}

/**
 * The dashboard's provider-scoped machine filter.
 *
 * Deliberately its own handler rather than reusing the `[data-autoapply]` one
 * below: that path is built around the conversation results fragment and is on
 * the hot path for the page carrying almost all the traffic. A plain boosted
 * navigation is all this needs, and it keeps the two independent.
 */
document.addEventListener('change', (event) => {
  const select = event.target;
  if (!select?.matches?.('.machine-filter select[name="account"], .machine-filter select[name="member"], .machine-filter select[name="group"]')) return;
  const form = select.closest('form');
  if (!form) return;
  const url = new URL(form.getAttribute('action') || location.pathname, location.href);
  // An empty value means "all", and an empty query parameter reads better than
  // `?account=` in the address bar and in a shared link.
  // Every control submits together, including the hidden provider that keeps a
  // Codex or another provider section selected. Omitting it resets the page to
  // its default Claude section as soon as any visible filter changes.
  for (const name of ['provider', 'account', 'member', 'group']) {
    const value = form.elements[name]?.value ?? '';
    if (value) url.searchParams.set(name, value);
    else url.searchParams.delete(name);
  }
  navigateTo(url.href).then((handled) => {
    if (!handled) form.submit();
  }).catch(() => form.submit());
});

if (conversationFragmentSupported()) {
  document.addEventListener('change', (event) => {
    const node = event.target;
    if (!node?.matches?.('[data-autoapply]')) return;
    const form = conversationFilterForm(node);
    if (!form || !document.querySelector('.conversation-results')) return;
    clearTimeout(conversationFilterTimer);
    applyConversationFilter(form);
  });

  document.addEventListener('input', (event) => {
    const node = event.target;
    if (!node?.closest?.('.conversation-filters')) return;
    if (!node.matches('input[name="q"], input[name="member_label"]')) return;
    const form = conversationFilterForm(node);
    if (!form || !document.querySelector('.conversation-results')) return;
    clearTimeout(conversationFilterTimer);
    conversationFilterTimer = setTimeout(() => applyConversationFilter(form), 400);
  });
}

if (conversationFragmentSupported()) {
  document.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    const form = event.target.closest?.('form');
    if (!form) return;
    let action;
    try {
      action = new URL(form.action, location.href);
    } catch {
      return;
    }
    if (String(form.method).toLowerCase() !== 'post') return;
    if (!CONVERSATION_RESULT_ACTIONS.has(action.pathname)) return;
    if (!document.querySelector('.conversation-results')) return;

    event.preventDefault();
    swapConversationResults(form, event.submitter).then((handled) => {
      // Anything unexpected: let the browser do what it would have done.
      if (!handled) form.submit();
    });
  });
}

// A confirmation the operator has to read, for the one action on this console
// that cannot be undone. The text is composed server-side and names the account
// and the numbers, because a dialog that always says the same thing is one
// people learn to click through.
//
// Not the last line of defence and not treated as one: the route re-reads the
// account's quota from upstream and refuses on its own terms, so a submission
// that arrives without this dialog having run is still judged on the facts.
document.addEventListener('submit', (event) => {
  const form = event.target instanceof HTMLFormElement ? event.target : null;
  const message = form?.dataset?.confirm;
  if (!message) return;
  if (!window.confirm(message)) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);


// The explainer video on the Administration tab: opening it plays the copy in
// the page's language (the click is the gesture a browser wants before it
// plays anything); closing it, or switching language, stops whatever was
// playing. Both copies are in the page and CSS shows one.
function explainerVideos(details) {
  return [...details.querySelectorAll('video[data-video-lang]')];
}
document.addEventListener('toggle', (event) => {
  const details = event.target instanceof HTMLDetailsElement && event.target.matches('[data-explainer]')
    ? event.target
    : null;
  if (!details) return;
  const videos = explainerVideos(details);
  if (!details.open) {
    videos.forEach((video) => video.pause());
    return;
  }
  const language = currentLanguage();
  const video = videos.find((entry) => entry.dataset.videoLang === language) ?? videos[0];
  video?.play?.()?.catch?.(() => {});
}, true);
window.addEventListener('credential-console-language', () => {
  document.querySelectorAll('[data-explainer] video').forEach((video) => video.pause());
});
