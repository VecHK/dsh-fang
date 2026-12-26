window.__ModuleLoader__.load({
  id: '@local/dsh-fang',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useMemo, useState } = React

    let connection = null

    async function callFang(endpoint, payload = {}) {
      if (!connection) throw new Error('Fang 还没有连接到 Host')
      const result = await connection.rpc.call('/fang', endpoint, payload)
      if (!result || result.ok !== true) {
        const error = new Error(result?.error?.message ?? 'Fang 请求失败')
        error.details = result?.error?.details
        error.code = result?.error?.code
        throw error
      }
      return result.value
    }

    const AREA_LABEL = {
      self: '自我定位',
      relationship: '人际关系',
      character: '自我认知 / 习性',
      view: '我的观点',
      situation: '当前情景',
    }
    const AREA_TONE = {
      self: 'blue',
      relationship: 'green',
      character: 'amber',
      view: 'blue',
      situation: 'purple',
    }
    const BELIEF_STATUS = { active: '在用', challenged: '被质疑', retired: '已退场' }
    const HABIT_STATUS = { candidate: '候选', established: '已成立', retired: '已退场' }
    const THREAD_TYPE = { commitment: '承诺', unresolved: '未解决', topic: '话题' }
    const THREAD_STATUS = { open: '未结', done: '已了', dropped: '放下' }
    const NEED_STATUS = { open: '待验证', confirmed: '已确认', rejected: '已否定', superseded: '已被取代' }
    const TRACE_STATUS = { prepared: '已准备', completed: '完成', failed: '失败' }
    const WORLD = [
      ['purpose', '目的'],
      ['question', '问题'],
      ['information', '信息'],
      ['inference', '推论'],
      ['concept', '概念'],
      ['assumption', '假设'],
      ['implication', '后果'],
      ['viewpoint', '视角'],
    ]
    const AUDIT = [
      ['clarity', '清晰'],
      ['accuracy', '准确'],
      ['precision', '精确'],
      ['relevance', '相关'],
      ['depth', '深刻'],
      ['breadth', '宽广'],
      ['logic', '逻辑'],
      ['significance', '重要'],
      ['fairness', '公正'],
      ['unresolved', '未决'],
    ]
    const ACCESS_LABEL = {
      uninitialized: '尚未认主',
      locked: '尚未解锁',
      owner: '主人',
      guest: '访客',
      unavailable: '状态库不可用',
    }

    function timeText(value) {
      if (!value) return '—'
      const date = new Date(value)
      if (Number.isNaN(date.getTime())) return String(value)
      return date.toLocaleString('zh-CN', { hour12: false })
    }

    function short(value, limit = 120) {
      const text = String(value ?? '').replace(/\s+/g, ' ').trim()
      return text.length > limit ? `${text.slice(0, limit - 1)}…` : text
    }

    function Badge(text, tone) {
      return h('span', { className: `fang-badge${tone ? ` fang-badge-${tone}` : ''}` }, text)
    }

    function Btn(props) {
      const { children, onClick, disabled, primary, danger, title } = props
      return h(
        'button',
        {
          type: 'button',
          className: `fang-btn${primary ? ' fang-btn-primary' : ''}${danger ? ' fang-btn-danger' : ''}`,
          onClick,
          disabled: Boolean(disabled),
          title,
        },
        children,
      )
    }

    function Pre(props) {
      const text = typeof props.value === 'string' ? props.value : JSON.stringify(props.value, null, 2)
      return h('pre', { className: 'fang-pre' }, text)
    }

    function Card(props) {
      return h(
        'section',
        { className: 'fang-card' },
        props.title
          ? h('div', { className: 'fang-card-head' }, h('h3', null, props.title), props.right ?? null)
          : null,
        props.children,
      )
    }

    function Stat(props) {
      return h(
        'div',
        { className: 'fang-stat' },
        h('div', { className: 'fang-stat-value' }, props.value),
        h('div', { className: 'fang-stat-label' }, props.label),
        props.detail ? h('div', { className: 'fang-stat-detail' }, props.detail) : null,
      )
    }

    const CSS = [
      '.fang-page{box-sizing:border-box;height:100%;overflow:auto;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);padding:24px 28px 56px;font-size:13px;line-height:1.55;}',
      '.fang-inner{max-width:1120px;margin:0 auto;}',
      '.fang-head{display:flex;align-items:flex-end;justify-content:space-between;gap:16px;flex-wrap:wrap;margin-bottom:14px;}',
      '.fang-title{margin:0;font-size:22px;font-weight:650;letter-spacing:-0.01em;}',
      '.fang-sub{color:var(--dsw-alias-label-secondary);font-size:12px;}',
      '.fang-tabs{display:flex;gap:2px;border-bottom:1px solid var(--dsw-alias-border-l1);margin-bottom:16px;flex-wrap:wrap;}',
      '.fang-tab{appearance:none;border:0;border-bottom:2px solid transparent;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;padding:8px 12px;cursor:pointer;}',
      '.fang-tab[aria-selected="true"]{color:var(--dsw-alias-label-primary);border-bottom-color:var(--dsw-alias-brand-primary);font-weight:600;}',
      '.fang-card{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:16px;margin:0 0 14px;min-width:0;}',
      '.fang-card-head{display:flex;justify-content:space-between;align-items:baseline;gap:12px;margin-bottom:8px;}',
      '.fang-card h3{margin:0;font-size:14px;font-weight:650;}',
      '.fang-muted{color:var(--dsw-alias-label-secondary);}',
      '.fang-small{font-size:12px;}',
      '.fang-mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;}',
      '.fang-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;}',
      '.fang-grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;align-items:start;}',
      '.fang-stat{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:12px 14px;}',
      '.fang-stat-value{font-size:21px;font-weight:650;line-height:1.1;}',
      '.fang-stat-label{font-weight:600;margin-top:5px;}',
      '.fang-stat-detail{color:var(--dsw-alias-label-secondary);font-size:11px;margin-top:3px;}',
      '.fang-badge{display:inline-flex;align-items:center;white-space:nowrap;padding:1px 7px;border-radius:999px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);font-size:11px;line-height:1.7;}',
      '.fang-badge-blue{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);}',
      '.fang-badge-green{border-color:var(--dsw-alias-state-success-primary);color:var(--dsw-alias-state-success-primary);}',
      '.fang-badge-amber{border-color:var(--dsw-alias-state-warn-primary);color:var(--dsw-alias-state-warn-primary);}',
      '.fang-badge-red{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}',
      '.fang-badge-purple{border-color:var(--dsw-alias-label-secondary);color:var(--dsw-alias-label-secondary);}',
      '.fang-btn{appearance:none;border:1px solid var(--dsw-alias-border-l2);border-radius:8px;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:5px 10px;cursor:pointer;}',
      '.fang-btn:hover:not(:disabled){border-color:var(--dsw-alias-brand-primary);}',
      '.fang-btn:disabled{opacity:.45;cursor:default;}',
      '.fang-btn-primary{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);font-weight:600;}',
      '.fang-btn-danger{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary);}',
      '.fang-row{padding:10px 0;border-top:1px solid var(--dsw-alias-border-l1);}',
      '.fang-row:first-of-type{border-top:0;}',
      '.fang-row-line{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px;}',
      '.fang-row-text{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;}',
      '.fang-meta{color:var(--dsw-alias-label-secondary);font-size:11px;margin-top:4px;}',
      '.fang-chip-row{display:flex;gap:6px;flex-wrap:wrap;margin:4px 0 12px;}',
      '.fang-chip{appearance:none;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:999px;padding:3px 10px;font:inherit;font-size:12px;cursor:pointer;}',
      '.fang-chip[aria-pressed="true"]{border-color:var(--dsw-alias-brand-primary);color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2);font-weight:600;}',
      '.fang-form{display:flex;gap:7px;align-items:center;flex-wrap:wrap;}',
      '.fang-input,.fang-select,.fang-textarea{box-sizing:border-box;border:1px solid var(--dsw-alias-border-l2);background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);border-radius:7px;font:inherit;padding:5px 8px;min-width:0;}',
      '.fang-input{width:130px;}',
      '.fang-textarea{width:100%;min-height:120px;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;resize:vertical;}',
      '.fang-pre{max-height:300px;overflow:auto;white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0 0;padding:10px;border-radius:8px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-base);font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:11px;line-height:1.45;}',
      '.fang-pre-tall{max-height:560px;}',
      '.fang-error{color:var(--dsw-alias-state-error-primary);}',
      '.fang-warn{color:var(--dsw-alias-state-warn-primary);}',
      '.fang-ok{color:var(--dsw-alias-state-success-primary);}',
      '.fang-list{margin:4px 0 0;padding-left:18px;}',
      '.fang-detail-head{cursor:pointer;list-style-position:outside;}',
      '.fang-detail{margin:8px 0 0;}',
      '.fang-detail summary{cursor:pointer;}',
      '.fang-kv{display:grid;grid-template-columns:80px minmax(0,1fr);gap:3px 10px;margin:4px 0 0;}',
      '.fang-kv dt{color:var(--dsw-alias-label-secondary);}',
      '.fang-kv dd{margin:0;white-space:pre-wrap;overflow-wrap:anywhere;}',
      '.fang-two-col{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:0 18px;}',
      '/* The composer card is width:100% inside the shared side clearance, capped by the card max width. Use the same inherited conversation-width variables instead of a local number. */',
      '.fang-identity{box-sizing:border-box;align-self:center;width:calc(100% - var(--dsh-composer-side-clearance, 16px) - var(--dsh-composer-side-clearance, 16px));max-width:var(--dsh-composer-card-max-width, 912px);display:flex;align-items:center;gap:8px;flex-wrap:wrap;padding:6px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:9px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:12px;margin:0 auto;}',
      '.fang-identity .fang-input{width:112px;}',
      '.fang-identity .fang-error{width:100%;}',
      '.fang-actions{display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin:8px 0;}',
      '.fang-rule{border:0;border-top:1px solid var(--dsw-alias-border-l1);margin:16px 0 10px;}',
      '.fang-empty{color:var(--dsw-alias-label-secondary);font-style:italic;padding:4px 0;}',
      '@media (max-width:700px){.fang-page{padding:16px 12px 40px;}.fang-input{width:96px;}}',
    ].join('\n')

    function Header(props) {
      const snap = props.snap
      return h(
        'header',
        { className: 'fang-head' },
        h(
          'div',
          null,
          h('h1', { className: 'fang-title' }, 'Fang'),
          h(
            'div',
            { className: 'fang-sub' },
            snap?.state
              ? `revision ${snap.state.revision} · ${timeText(snap.state.updatedAt)} · 目标函数 ${snap.health.goalVersion}`
              : '尚未读到状态',
          ),
        ),
        h(
          'div',
          { className: 'fang-actions' },
          h('span', { className: 'fang-sub' }, '读取自本机 Fang 状态库'),
        ),
      )
    }

    function OverviewTab(props) {
      const { snap, refresh } = props
      const state = snap.state
      const counts = snap.counts
      const health = snap.health
      if (!state) {
        return h(Card, { title: '状态库不可用' }, h('p', { className: 'fang-error' }, health.error ?? '未知错误'))
      }
      const owner = state.owner
      const recentAudit = [...state.audit].slice(-10).reverse()
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'fang-grid2' },
          h(
            Card,
            { title: '认主' },
            owner
              ? h(
                  'div',
                  null,
                  h('p', { className: 'fang-row-text' }, h('strong', null, owner.name)),
                  h(
                    'div',
                    { className: 'fang-meta' },
                    `称呼：${owner.callName} · 认主于 ${timeText(owner.boundAt)}`,
                  ),
                  h(
                    'div',
                    { className: 'fang-meta' },
                    health.hasCredential ? '本机口令已设置' : '本机没有口令校验值（需要重置后重新认主）',
                  ),
                )
              : h(
                  'div',
                  null,
                  h('p', { className: 'fang-row-text' }, '尚未认主'),
                  h('p', { className: 'fang-muted fang-small' }, '在任意 Fang 会话的输入框上方完成认主。'),
                ),
          ),
          h(
            Card,
            { title: '目标函数（固定，只读）' },
            h('p', { className: 'fang-row-text' }, snap.goalText),
            h(
              'p',
              { className: 'fang-muted fang-small' },
              '最高项是「帮助主人成为更好的人」；安全与心理舒适是代价，不是一票否决。',
            ),
          ),
        ),
        h(
          'div',
          { className: 'fang-grid' },
          Stat({
            value: counts?.beliefs.total ?? 0,
            label: '信念',
            detail: `在用 ${counts?.beliefs.active ?? 0} · 被质疑 ${counts?.beliefs.challenged ?? 0} · 退场 ${counts?.beliefs.retired ?? 0}`,
          }),
          Stat({ value: counts?.needs ?? 0, label: '需要假设', detail: '主人的“真正需要”只是假设' }),
          Stat({
            value: counts?.habits.total ?? 0,
            label: '习性',
            detail: `候选 ${counts?.habits.candidate ?? 0} · 已成立 ${counts?.habits.established ?? 0}`,
          }),
          Stat({ value: counts?.threads.open ?? 0, label: '未结项', detail: `共 ${counts?.threads.total ?? 0}` }),
          Stat({ value: counts?.traces ?? 0, label: '回合轨迹', detail: `保留最近 200 条` }),
        ),
        h(
          'div',
          { className: 'fang-grid2' },
          h(
            Card,
            { title: '状态库' },
            h(
              'dl',
              { className: 'fang-kv' },
              h('dt', null, '健康'),
              h('dd', { className: health.loaded ? 'fang-ok' : 'fang-error' }, health.loaded ? '已加载' : health.error),
              h('dt', null, 'schema'),
              h('dd', null, state.schemaVersion),
              h('dt', null, '安装 ID'),
              h('dd', { className: 'fang-mono' }, state.installId),
              h('dt', null, '最近改写'),
              h('dd', null, timeText(state.updatedAt)),
            ),
          ),
          h(
            Card,
            { title: '最近操作' },
            recentAudit.length === 0
              ? h('div', { className: 'fang-empty' }, '还没有操作记录。')
              : h(
                  'div',
                  null,
                  recentAudit.map((entry, index) =>
                    h(
                      'div',
                      { className: 'fang-row', key: `${entry.at}-${index}` },
                      h(
                        'div',
                        { className: 'fang-row-line' },
                        Badge(entry.kind, 'purple'),
                        h('span', { className: 'fang-meta' }, timeText(entry.at)),
                      ),
                      h('div', { className: 'fang-row-text' }, entry.summary),
                    ),
                  ),
                ),
          ),
        ),
        h(
          'div',
          { className: 'fang-actions' },
          Btn({ children: '刷新', onClick: refresh }),
          health.hasUndo ? h('span', { className: 'fang-warn fang-small' }, '有一份导入前的备份可撤销。') : null,
        ),
      )
    }

    function EvidenceList(props) {
      const evidence = props.evidence ?? []
      if (evidence.length === 0) return h('div', { className: 'fang-meta' }, '还没有证据引用')
      return h(
        'div',
        { className: 'fang-meta' },
        evidence.map((item, index) =>
          h(
            'div',
            { key: index },
            `· ${item.quote ? `“${short(item.quote, 200)}”` : '（无引用原文）'} — ${short(item.sessionId, 10)} / 第 ${item.turnId} 轮`,
          ),
        ),
      )
    }

    function DataTab(props) {
      const state = props.snap.state
      const [area, setArea] = useState('all')
      const [scope, setScope] = useState('live')
      const [reconciling, setReconciling] = useState(false)
      const [reconNotice, setReconNotice] = useState(null)
      async function reconcile() {
        if (!window.confirm('让当前模型读取现有状态与会话，按新类别整理信念和需要假设？整理前会保存备份。')) return
        setReconciling(true)
        setReconNotice(null)
        try {
          const result = await callFang('reconcileState')
          setReconNotice(`整理完成：改分类或文字 ${result.changes.beliefsChanged} 条，退场 ${result.changes.beliefsRetired} 条，需要假设 ${result.changes.needsResolved} 条。${result.review ?? ''}`)
          props.refresh?.()
        } catch (error) {
          setReconNotice(`整理失败：${error.message}`)
        } finally {
          setReconciling(false)
        }
      }
      if (!state) return h(Card, { title: '没有可显示的数据' }, h('p', { className: 'fang-muted' }, '状态库当前不可用。'))
      const beliefs = state.beliefs
        .filter((belief) => area === 'all' || belief.area === area)
        .filter((belief) => (scope === 'live' ? belief.status !== 'retired' : true))
        .slice()
        .reverse()
      const areas = ['all', 'self', 'relationship', 'character', 'view', 'situation']
      const needs = [...state.needs].reverse().slice(0, 12)
      const habits = state.habits
      const threads = [...state.threads].reverse()
      return h(
        'div',
        null,
        h(
          Card,
          { title: '整理状态（LLM）' },
          h(
            'p',
            { className: 'fang-meta' },
            '让当前模型按新的类别定义重新归类现有信念，并检查需要假设是否已有结论。程序只校验并应用模型提交的方案。',
          ),
          h(
            'div',
            { className: 'fang-actions' },
            Btn({ children: reconciling ? '正在整理…' : '整理现有状态', primary: true, disabled: reconciling, onClick: reconcile }),
          ),
          reconNotice ? h('p', { className: 'fang-meta' }, reconNotice) : null,
        ),
        h(
          Card,
          { title: `信念（${beliefs.length}）` },
          h(
            'div',
            { className: 'fang-chip-row' },
            areas.map((key) =>
              h(
                'button',
                {
                  key,
                  className: 'fang-chip',
                  type: 'button',
                  'aria-pressed': area === key,
                  onClick: () => setArea(key),
                },
                key === 'all' ? '全部' : AREA_LABEL[key],
              ),
            ),
            h(
              'select',
              {
                className: 'fang-select',
                'aria-label': '信念范围',
                value: scope,
                onChange: (event) => setScope(event.target.value),
              },
              h('option', { value: 'live' }, '当前在用 + 被质疑'),
              h('option', { value: 'all' }, '包括已退场'),
            ),
          ),
          beliefs.length === 0
            ? h('div', { className: 'fang-empty' }, '这里还没有信念。')
            : beliefs.map((belief) =>
                h(
                  'div',
                  { className: 'fang-row', key: belief.id },
                  h(
                    'div',
                    { className: 'fang-row-line' },
                    Badge(AREA_LABEL[belief.area], AREA_TONE[belief.area]),
                    Badge(BELIEF_STATUS[belief.status], belief.status === 'active' ? 'green' : belief.status === 'challenged' ? 'amber' : null),
                    h('span', { className: 'fang-meta' }, `把握 ${belief.confidence} · 惯性 ${belief.inertia} · ${timeText(belief.updatedAt)}`),
                  ),
                  h('p', { className: 'fang-row-text' }, belief.text),
                  h('details', { className: 'fang-detail' }, h('summary', { className: 'fang-meta' }, 'id 与证据'), h('div', { className: 'fang-mono fang-meta' }, belief.id), EvidenceList({ evidence: belief.evidence })),
                ),
              ),
        ),
        h(
          'div',
          { className: 'fang-grid2' },
          h(
            Card,
            { title: '主人对世界的看法（最近一次分析）' },
            state.worldview
              ? h(
                  'dl',
                  { className: 'fang-kv' },
                  WORLD.flatMap(([key, label]) => [
                    h('dt', { key: `${key}-k` }, label),
                    h('dd', { key: `${key}-v` }, state.worldview[key] || '—'),
                  ]),
                )
              : h('div', { className: 'fang-empty' }, '还没有世界观快照。'),
          ),
          h(
            Card,
            { title: '主人真正需要什么（假设）' },
            needs.length === 0
              ? h('div', { className: 'fang-empty' }, '还没有假设。')
              : needs.map((need) =>
                  h(
                    'div',
                    { className: 'fang-row', key: need.id },
                    h(
                      'div',
                      { className: 'fang-row-line' },
                      Badge(`把握 ${need.confidence}`, need.confidence >= 70 ? 'green' : 'amber'),
                      Badge(NEED_STATUS[need.status] ?? need.status, need.status === 'open' ? 'amber' : null),
                      h('span', { className: 'fang-meta' }, timeText(need.updatedAt)),
                    ),
                    h('p', { className: 'fang-row-text' }, need.text),
                    need.alternative ? h('div', { className: 'fang-meta' }, `另一种解释：${need.alternative}`) : null,
                    need.test ? h('div', { className: 'fang-meta' }, `怎样验证：${need.test}`) : null,
                    need.evidence?.length ? h('div', { className: 'fang-meta' }, `依据：${short(need.evidence.join('；'), 500)}`) : null,
                    need.resolution ? h('div', { className: 'fang-meta' }, `结论：${need.resolution}${need.resolvedAt ? ` · ${timeText(need.resolvedAt)}` : ''}`) : null,
                  ),
                ),
          ),
        ),
        h(
          'div',
          { className: 'fang-grid2' },
          h(
            Card,
            { title: `习性与性格（${habits.length}）` },
            h('p', { className: 'fang-meta' }, '习性从零开始，只由 Fang 回看自己的选择后写入。'),
            habits.length === 0
              ? h('div', { className: 'fang-empty' }, '还没有长出自己的习性。')
              : habits
                  .slice()
                  .reverse()
                  .map((habit) =>
                    h(
                      'div',
                      { className: 'fang-row', key: habit.id },
                      h(
                        'div',
                        { className: 'fang-row-line' },
                        Badge(HABIT_STATUS[habit.status], habit.status === 'established' ? 'green' : habit.status === 'candidate' ? 'amber' : null),
                        h('span', { className: 'fang-meta' }, `把握 ${habit.confidence} · ${habit.examples.length} 个例子`),
                      ),
                      h('p', { className: 'fang-row-text' }, habit.text),
                      h('div', { className: 'fang-meta' }, `首次 ${timeText(habit.firstSeen)} · 最近 ${timeText(habit.lastSeen)}`),
                    ),
                  ),
          ),
          h(
            Card,
            { title: `未结项（${state.threads.filter((thread) => thread.status === 'open').length} 未结）` },
            threads.length === 0
              ? h('div', { className: 'fang-empty' }, '没有未结项。')
              : threads.slice(0, 20).map((thread) =>
                  h(
                    'div',
                    { className: 'fang-row', key: thread.id },
                    h(
                      'div',
                      { className: 'fang-row-line' },
                      Badge(THREAD_TYPE[thread.type] ?? thread.type, 'blue'),
                      Badge(THREAD_STATUS[thread.status] ?? thread.status, thread.status === 'open' ? 'amber' : null),
                    ),
                    h('p', { className: 'fang-row-text' }, thread.text),
                  ),
                ),
          ),
        ),
      )
    }

    function TraceDetail(props) {
      const trace = props.trace
      const read = trace.read ?? null
      const analyze = trace.analyze ?? null
      const take = trace.take ?? null
      const audit = trace.audit ?? null
      const say = trace.say ?? null
      const commit = trace.commit ?? null
      return h(
        'div',
        null,
        trace.error ? h('p', { className: 'fang-error' }, trace.error) : null,
        h('h4', { className: 'fang-small' }, 'read · 读'),
        h(Pre, { value: read ?? { note: '没有记录' } }),
        h('h4', { className: 'fang-small' }, 'analyze · 析'),
        h(Pre, { value: analyze ?? { note: '没有记录' } }),
        h('h4', { className: 'fang-small' }, 'take · 取'),
        h(Pre, { value: take ?? { note: '没有记录' } }),
        h('h4', { className: 'fang-small' }, 'audit · 审'),
        audit
          ? h(
              'dl',
              { className: 'fang-kv' },
              AUDIT.flatMap(([key, label]) => [
                h('dt', { key: `${key}-k` }, label),
                h('dd', { key: `${key}-v` }, audit[key] || '—'),
              ]),
            )
          : h('div', { className: 'fang-empty' }, '没有记录'),
        h('h4', { className: 'fang-small' }, 'say · 说'),
        h(Pre, { value: say ?? { note: '还没有回复' } }),
        h('h4', { className: 'fang-small' }, 'commit · 记'),
        h(Pre, { value: commit ?? { note: '还没有记录' } }),
        h('details', { className: 'fang-detail' }, h('summary', { className: 'fang-small fang-muted' }, '原始 trace JSON'), h(Pre, { value: trace })),
      )
    }

    function TracesTab(props) {
      const state = props.snap.state
      const [selected, setSelected] = useState(null)
      const grouped = useMemo(() => {
        if (!state) return []
        const map = new Map()
        for (const trace of state.traces) {
          const item = map.get(trace.sessionId) ?? { sessionId: trace.sessionId, traces: [], lastAt: 0 }
          item.traces.push(trace)
          item.lastAt = Math.max(item.lastAt, new Date(trace.at).getTime() || 0)
          map.set(trace.sessionId, item)
        }
        return [...map.values()].sort((a, b) => b.lastAt - a.lastAt)
      }, [state])
      if (!state) return h(Card, { title: '没有可显示的轨迹' }, h('p', { className: 'fang-muted' }, '状态库当前不可用。'))
      if (grouped.length === 0) return h(Card, { title: '回合轨迹' }, h('div', { className: 'fang-empty' }, '还没有完成过一轮内心评估。'))
      const current = grouped.find((group) => group.sessionId === selected) ?? grouped[0]
      const traces = [...current.traces].reverse()
      return h(
        'div',
        null,
        h(
          Card,
          { title: '回合轨迹' },
          h('p', { className: 'fang-meta' }, '轨迹保存的是结构化摘要，不是模型的完整内部原文。失败回合会显示错误。'),
          h(
            'div',
            { className: 'fang-form' },
            h('span', { className: 'fang-muted' }, '会话'),
            h(
              'select',
              {
                className: 'fang-select',
                value: current.sessionId,
                onChange: (event) => setSelected(event.target.value),
              },
              grouped.map((group) =>
                h(
                  'option',
                  { key: group.sessionId, value: group.sessionId },
                  `${short(group.sessionId, 12)} · ${group.traces.length} 条`,
                ),
              ),
            ),
          ),
        ),
        traces.map((trace) =>
          h(
            'details',
            { className: 'fang-card fang-detail', key: trace.id },
            h(
              'summary',
              null,
              h(
                'div',
                { className: 'fang-row-line' },
                Badge(TRACE_STATUS[trace.status] ?? trace.status, trace.status === 'completed' ? 'green' : trace.status === 'failed' ? 'red' : 'amber'),
                h('strong', null, `第 ${trace.turnId} 轮`),
                h('span', { className: 'fang-meta' }, timeText(trace.at)),
              ),
              h(
                'div',
                { className: 'fang-muted fang-small' },
                short(trace.take?.intent || trace.error || trace.say?.text || '（无摘要）', 180),
              ),
            ),
            h(TraceDetail, { trace }),
          ),
        ),
      )
    }

    function errorLines(error) {
      const lines = [error?.message ?? String(error)]
      const details = error?.details?.errors
      if (Array.isArray(details)) {
        for (const item of details.slice(0, 12)) lines.push(`${item.path}: ${item.message}`)
      }
      return lines
    }

    function downloadText(filename, text) {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' })
      const url = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = filename
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    }

    function IoTab(props) {
      const { snap, refresh } = props
      const [text, setText] = useState('')
      const [preview, setPreview] = useState(null)
      const [error, setError] = useState(null)
      const [notice, setNotice] = useState('')
      const [busy, setBusy] = useState(false)
      const state = snap.state

      async function run(task) {
        setBusy(true)
        setError(null)
        setNotice('')
        try {
          await task()
        } catch (caught) {
          setError(caught)
        } finally {
          setBusy(false)
        }
      }

      function doExport() {
        return run(async () => {
          const result = await callFang('export')
          downloadText(result.filename, JSON.stringify(result.snapshot, null, 2))
          setNotice(`已导出 ${result.filename}`)
        })
      }

      function doPreview() {
        return run(async () => {
          setPreview(null)
          const result = await callFang('previewImport', { text })
          setPreview(result)
          setNotice('校验通过。确认下面的预览后再替换。')
        })
      }

      function doApply() {
        if (!preview) return
        return run(async () => {
          await callFang('applyImport', { token: preview.token })
          setPreview(null)
          setText('')
          setNotice('已替换当前 Fang 数据；所有会话需要重新解锁。')
          refresh()
        })
      }

      function doUndo() {
        if (!window.confirm('撤销上次导入，回到导入前的 Fang 状态？')) return
        return run(async () => {
          await callFang('undoImport')
          setPreview(null)
          setNotice('已撤销上次导入。')
          refresh()
        })
      }

      function doReset() {
        if (!window.confirm('清空本机 Fang 数据并回到未认主状态？这会删除信念、关系账本、习性、认主口令和经历索引。')) return
        return run(async () => {
          await callFang('reset', { confirm: true })
          setPreview(null)
          setText('')
          setNotice('已恢复初始状态。')
          refresh()
        })
      }

      const lines = error ? errorLines(error) : []
      const summary = preview
        ? `信念 ${preview.counts.beliefs.total}（在用 ${preview.counts.beliefs.active}） · 需要假设 ${preview.counts.needs} · 习性 ${preview.counts.habits.total} · 未结项 ${preview.counts.threads.open} · 轨迹 ${preview.counts.traces} · 审计 ${preview.counts.audit}`
        : ''
      return h(
        'div',
        null,
        h(
          Card,
          { title: '导出快照' },
          h('p', null, '导出一个可读的 JSON 快照：主人显示字段、信念、世界观、需要假设、习性、未结项、轨迹和审计。'),
          h('p', { className: 'fang-meta' }, '不包含认主口令校验值、会话解锁状态、进行中的回合、DSH 会话日志、经历索引或模型凭据。'),
          h('div', { className: 'fang-actions' }, Btn({ children: '导出快照', primary: true, disabled: busy || !state, onClick: doExport })),
        ),
        h(
          Card,
          { title: '导入快照（替换状态账本）' },
          h('p', null, '选择或粘贴一个 fang-snapshot JSON。导入会替换全部状态账本，不做合并；不会修改经历索引。'),
          h(
            'div',
            { className: 'fang-actions' },
            h('input', {
              type: 'file',
              accept: '.json,application/json',
              disabled: busy,
              onChange: (event) => {
                const file = event.target.files?.[0]
                if (!file) return
                file.text().then((value) => {
                  setText(value)
                  setPreview(null)
                  setNotice('')
                  setError(null)
                })
                event.target.value = ''
              },
            }),
          ),
          h('textarea', {
            className: 'fang-textarea',
            value: text,
            placeholder: '在这里粘贴 fang-snapshot JSON，或上面选择一个文件…',
            spellCheck: false,
            onChange: (event) => {
              setText(event.target.value)
              setPreview(null)
              setNotice('')
            },
          }),
          h(
            'div',
            { className: 'fang-actions' },
            Btn({ children: '校验并预览', disabled: busy || !text, onClick: doPreview }),
          ),
          notice ? h('p', { className: 'fang-ok', role: 'status' }, notice) : null,
          error
            ? h(
                'div',
                { className: 'fang-error', role: 'alert' },
                lines.map((line, index) => h('div', { key: index }, line)),
              )
            : null,
          preview
            ? h(
                'div',
                { className: 'fang-card', style: { marginTop: '10px' } },
                h('h3', null, '预览：将用这个快照替换全部状态账本'),
                h('p', { className: 'fang-row-text' }, summary),
                h(
                  'div',
                  { className: 'fang-meta' },
                  `来源安装 ${preview.source.installId} · 导出于 ${timeText(preview.exportedAt)} · 基准版本 ${preview.baseRevision}`,
                ),
                ...(preview.warnings ?? []).map((warning, index) =>
                  h('div', { className: 'fang-warn', key: `w${index}` }, warning),
                ),
                h(
                  'div',
                  { className: 'fang-actions' },
                  Btn({ children: '确认替换当前数据', danger: true, disabled: busy, onClick: doApply }),
                  Btn({ children: '取消预览', disabled: busy, onClick: () => setPreview(null) }),
                ),
              )
            : null,
        ),
        h(
          Card,
          { title: '撤销与重置' },
          h('p', { className: 'fang-meta' }, '成功导入前会自动保存一份上一版；只能撤销最近一次导入。'),
          h(
            'div',
            { className: 'fang-actions' },
            Btn({
              children: '撤销上次导入',
              disabled: busy || !snap.health.hasUndo,
              onClick: doUndo,
            }),
            Btn({ children: '恢复初始状态…', danger: true, disabled: busy || !state, onClick: doReset }),
          ),
        ),
      )
    }

    const MEMORY_MODE_LABEL = { ptc: 'PTC 查询', fallback: '兜底检索', empty: '空索引', date: '按日期' }

    function MemoryTab() {
      const [data, setData] = useState(null)
      const [loadError, setLoadError] = useState(null)
      useEffect(() => {
        let cancelled = false
        async function load() {
          try {
            const value = await callFang('memorySnapshot')
            if (!cancelled) {
              setData(value)
              setLoadError(null)
            }
          } catch (error) {
            if (!cancelled) setLoadError(error)
          }
        }
        load()
        const timer = setInterval(load, 2000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [])

      if (loadError) {
        return h(Card, { title: '经历索引' }, h('p', { className: 'fang-error' }, `读取记忆索引失败：${loadError.message}`))
      }
      if (!data) return h('p', { className: 'fang-empty' }, '正在读取记忆索引…')
      if (!data.available) {
        return h(Card, { title: '经历索引不可用' }, h('p', { className: 'fang-error' }, data.error ?? '未知错误'))
      }
      const stats = data.stats ?? { total: 0, details: 0, recalls: 0 }
      const episodes = data.episodes ?? []
      const recalls = data.recalls ?? []
      return h(
        'div',
        null,
        data.error ? h('p', { className: 'fang-warn' }, `最近一次记忆操作失败：${data.error}`) : null,
        h(
          'div',
          { className: 'fang-grid' },
          Stat({ value: stats.total, label: '索引条数', detail: '每个完成的 owner 回合一条' }),
          Stat({ value: stats.details, label: '详情条数', detail: '重要回合才写入' }),
          Stat({ value: stats.recalls, label: '召回记录', detail: '保留最近 200 次' }),
        ),
        h(
          Card,
          { title: '经历索引' },
          h(
            'p',
            { className: 'fang-meta' },
            '索引只存时间、分类、线索和会话指针；只有重要回合才存原文摘录。普通条目命中时会从 DSH 会话日志取回原文。',
          ),
          episodes.length === 0
            ? h('p', { className: 'fang-empty' }, '还没有经历索引。下一次完成的 owner 回合会出现第一条索引。')
            : episodes.map((episode) => h(MemoryEpisodeRow, { key: episode.id, episode })),
        ),
        h(
          Card,
          { title: '最近检索' },
          recalls.length === 0
            ? h('p', { className: 'fang-empty' }, '还没有召回记录。')
            : recalls.map((recall) => h(MemoryRecallRow, { key: recall.id, recall })),
        ),
      )
    }

    function MemoryEpisodeRow(props) {
      const episode = props.episode
      const detail = episode.detail
      return h(
        'div',
        { className: 'fang-row' },
        h(
          'div',
          { className: 'fang-row-line' },
          h('span', { className: 'fang-mono fang-muted' }, timeText(episode.occurredAt)),
          Badge(episode.kindLabel ?? episode.kind, episode.importance >= 4 ? 'amber' : null),
          ...(episode.topicLabels ?? episode.topics ?? []).map((label) => Badge(label)),
          Badge(`重要 ${episode.importance}`, episode.importance >= 4 ? 'amber' : null),
          episode.hasDetail ? Badge('有详情', 'green') : Badge('仅索引'),
        ),
        h('div', { className: 'fang-row-line' }, h('span', null, '线索：'), h('span', { className: 'fang-muted' }, (episode.cues ?? []).join('、') || '（无）')),
        episode.importanceReason ? h('div', { className: 'fang-meta' }, `重要度说明：${episode.importanceReason}`) : null,
        h('div', { className: 'fang-meta fang-mono' }, `会话 ${String(episode.sessionId).slice(0, 12)}… · 回合 ${episode.turnId} · ${episode.id}`),
        detail
          ? h(
              'details',
              { className: 'fang-detail' },
              h('summary', null, '查看重要详情（原文摘录）'),
              h('div', { className: 'fang-kv' },
                h('dt', null, '主人当时说'),
                h('dd', null, detail.userText || '（空）'),
                h('dt', null, 'Fang 当时说'),
                h('dd', null, detail.assistantText || '（空）'),
              ),
            )
          : null,
      )
    }

    function MemoryRecallRow(props) {
      const recall = props.recall
      const attempts = recall.attempts ?? []
      return h(
        'div',
        { className: 'fang-row' },
        h(
          'div',
          { className: 'fang-row-line' },
          h('span', { className: 'fang-mono fang-muted' }, timeText(recall.at)),
          Badge(MEMORY_MODE_LABEL[recall.mode] ?? recall.mode, recall.mode === 'fallback' ? 'amber' : recall.mode === 'ptc' || recall.mode === 'date' ? 'blue' : null),
          h('span', { className: 'fang-muted' }, `命中 ${recall.hitIds?.length ?? 0} 条`),
          h('span', { className: 'fang-muted' }, `${recall.durationMs} ms`),
        ),
        h('div', { className: 'fang-row-text' }, short(recall.question, 180)),
        recall.error ? h('div', { className: 'fang-warn fang-small' }, recall.error) : null,
        attempts.length > 0
          ? h('div', { className: 'fang-meta' }, attempts.map((attempt) => `${attempt.name}${attempt.count === undefined ? '' : `→${attempt.count}`}`).join(' · '))
          : null,
        recall.program
          ? h(
              'details',
              { className: 'fang-detail' },
              h('summary', null, '查看查询函数 / 尝试记录'),
              h(Pre, { value: recall.program }),
              attempts.length > 0 ? h(Pre, { value: attempts }) : null,
            )
          : null,
      )
    }

    function FangPage() {
      const [snap, setSnap] = useState(null)
      const [loadError, setLoadError] = useState(null)
      const [tab, setTab] = useState('overview')
      const [generation, setGeneration] = useState(0)
      const refresh = () => setGeneration((value) => value + 1)
      useEffect(() => {
        let cancelled = false
        async function load() {
          try {
            const value = await callFang('snapshot')
            if (!cancelled) {
              setSnap(value)
              setLoadError(null)
            }
          } catch (error) {
            if (!cancelled) setLoadError(error)
          }
        }
        load()
        const timer = setInterval(load, 2000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [generation])
      const tabs = [
        ['overview', '总览'],
        ['data', '数据'],
        ['traces', '轨迹'],
        ['memory', '记忆'],
        ['io', '导入导出'],
      ]
      const ready = snap !== null
      return h(
        'div',
        { className: 'fang-page' },
        h('style', null, CSS),
        h(
          'div',
          { className: 'fang-inner' },
          h(Header, { snap }),
          loadError
            ? h('p', { className: 'fang-error' }, `读取状态失败：${loadError.message}. ${String(loadError.details ? JSON.stringify(loadError.details) : '')}`)
            : null,
          h(
            'div',
            { className: 'fang-tabs', role: 'tablist' },
            tabs.map(([key, label]) =>
              h(
                'button',
                {
                  key,
                  role: 'tab',
                  className: 'fang-tab',
                  'aria-selected': tab === key,
                  onClick: () => setTab(key),
                },
                label,
              ),
            ),
          ),
          !ready
            ? h('div', { className: 'fang-empty' }, loadError ? '读不到状态。' : '正在读取 Fang 状态…')
            : tab === 'overview'
              ? h(OverviewTab, { snap, refresh })
              : tab === 'data'
                ? h(DataTab, { snap, refresh })
                : tab === 'traces'
                  ? h(TracesTab, { snap })
                  : tab === 'memory'
                    ? h(MemoryTab, null)
                    : h(IoTab, { snap, refresh }),
        ),
      )
    }

    function IdentityBar(props) {
      const sessionId = props.sessionId ?? props.session?.sessionId
      const [info, setInfo] = useState(null)
      const [open, setOpen] = useState(false)
      const [name, setName] = useState('')
      const [callName, setCallName] = useState('')
      const [passphrase, setPassphrase] = useState('')
      const [passphrase2, setPassphrase2] = useState('')
      const [error, setError] = useState(null)
      const [busy, setBusy] = useState(false)
      const [tick, setTick] = useState(0)
      const refresh = () => setTick((value) => value + 1)

      useEffect(() => {
        let cancelled = false
        async function load() {
          if (!sessionId) return
          try {
            const value = await callFang('session', { sessionId })
            if (!cancelled) setInfo(value)
          } catch {
            // The Host may still be starting. Retry on the next interval.
          }
        }
        load()
        const timer = setInterval(load, 2000)
        return () => {
          cancelled = true
          clearInterval(timer)
        }
      }, [sessionId, tick])

      if (!info?.isFang) return null
      const access = info.access

      async function act(task) {
        setBusy(true)
        setError(null)
        try {
          await task()
          refresh()
        } catch (caught) {
          setError(caught)
        } finally {
          setBusy(false)
        }
      }

      function init() {
        if (passphrase !== passphrase2) {
          setError(new Error('两次输入的口令不一样'))
          return
        }
        return act(async () => {
          await callFang('initOwner', { sessionId, name, callName, passphrase })
          setOpen(false)
          setPassphrase('')
          setPassphrase2('')
        })
      }
      function unlock() {
        return act(async () => {
          await callFang('unlock', { sessionId, passphrase })
          setPassphrase('')
          setOpen(false)
        })
      }
      function guest() {
        return act(async () => {
          await callFang('guest', { sessionId })
          setPassphrase('')
          setOpen(false)
        })
      }
      function lock() {
        return act(async () => callFang('lock', { sessionId }))
      }

      const errorBlock = error
        ? h('div', { className: 'fang-error', role: 'alert' }, errorLines(error).join('；'))
        : null

      if (access === 'owner') {
        return h(
          'div',
          { className: 'fang-identity' },
          h('style', null, CSS),
          h('span', null, h('strong', null, 'Fang · 主人')),
          h('span', { className: 'fang-muted' }, info.callName ? `称呼：${info.callName}` : ''),
          h('span', { className: 'fang-actions', style: { margin: 0 } }, Btn({ children: '锁定', disabled: busy, onClick: lock })),
        )
      }
      if (access === 'guest') {
        return h(
          'div',
          { className: 'fang-identity' },
          h('style', null, CSS),
          h('span', null, h('strong', null, 'Fang · 访客')),
          h('span', { className: 'fang-muted' }, '不读取主人账本'),
          h('span', { className: 'fang-actions', style: { margin: 0 } },
            Btn({ children: '我是主人，解锁', disabled: busy, onClick: () => setOpen(true) }),
          ),
          errorBlock,
        )
      }
      if (access === 'unavailable') {
        return h(
          'div',
          { className: 'fang-identity' },
          h('style', null, CSS),
          h('span', { className: 'fang-error' }, `Fang 状态库不可用：${info.error ?? ''}`),
        )
      }

      const isInit = access === 'uninitialized'
      return h(
        'div',
        { className: 'fang-identity' },
        h('style', null, CSS),
        h('span', null, h('strong', null, 'Fang'), h('span', { className: 'fang-muted' }, ` · ${ACCESS_LABEL[access] ?? access}`)),
        h('span', { className: 'fang-muted' }, isInit ? '· 先认主；以后靠口令或访客身份进入' : '· 口令解锁，或以访客继续'),
        h('span', { className: 'fang-actions', style: { margin: 0 } },
          !open
            ? Btn({ children: isInit ? '认主…' : '解锁…', primary: true, disabled: busy, onClick: () => setOpen(true) })
            : isInit
              ? Btn({ children: '取消', disabled: busy, onClick: () => { setOpen(false); setError(null) } })
              : Btn({ children: '取消', disabled: busy, onClick: () => { setOpen(false); setError(null) } }),
          !isInit && !open ? Btn({ children: '以访客继续', disabled: busy, onClick: guest }) : null,
        ),
        open && isInit
          ? h(
              'div',
              { className: 'fang-form', style: { width: '100%' } },
              h('input', { className: 'fang-input', value: name, placeholder: '主人名称', 'aria-label': '主人名称', onChange: (e) => setName(e.target.value) }),
              h('input', { className: 'fang-input', value: callName, placeholder: '怎么称呼你（可选）', 'aria-label': '怎么称呼你', onChange: (e) => setCallName(e.target.value) }),
              h('input', { className: 'fang-input', type: 'password', value: passphrase, placeholder: '认主口令（至少 4 位）', 'aria-label': '认主口令', onChange: (e) => setPassphrase(e.target.value) }),
              h('input', { className: 'fang-input', type: 'password', value: passphrase2, placeholder: '再输一次口令', 'aria-label': '再输一次口令', onChange: (e) => setPassphrase2(e.target.value) }),
              Btn({ children: '完成认主', primary: true, disabled: busy || !name.trim() || !passphrase, onClick: init }),
            )
          : null,
        open && !isInit
          ? h(
              'div',
              { className: 'fang-form', style: { width: '100%' } },
              h('input', { className: 'fang-input', type: 'password', value: passphrase, placeholder: '主人认主口令', 'aria-label': '主人认主口令', onChange: (e) => setPassphrase(e.target.value) }),
              Btn({ children: '解锁', primary: true, disabled: busy || !passphrase, onClick: unlock }),
              Btn({ children: '以访客继续', disabled: busy, onClick: guest }),
            )
          : null,
        errorBlock,
      )
    }

    function FangIcon(props) {
      const size = props.size ?? 18
      return h(
        'svg',
        { width: size, height: size, viewBox: '0 0 24 24', 'aria-hidden': true, style: { display: 'block' } },
        h('path', { d: 'M5.5 19V5.5h11.5v4h-9v3.6h6.8v4H8v1.9z', fill: 'currentColor' }),
        h('circle', { cx: 18.4, cy: 18.9, r: 2.1, fill: 'currentColor', opacity: 0.65 }),
      )
    }

    return {
      inject: ['slots', 'connection'],
      apply(ctx) {
        connection = ctx.connection
        ctx.slots.inject('sidebar.panellist', () =>
          ctx.slots.register(
            { name: 'sidebar.panellist', id: 'fang', order: 20, label: 'Fang' },
            FangIcon,
          ),
        )
        ctx.slots.inject('main', () =>
          ctx.slots.register({ name: 'main', key: 'fang' }, FangPage),
        )
        ctx.slots.inject('conversation.input.dock', () =>
          ctx.slots.register(
            { name: 'conversation.input.dock', id: 'fang-identity', order: 5 },
            IdentityBar,
          ),
        )
      },
    }
  },
})
