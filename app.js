/* ================================================================
   日省 (Daily Reflect) — app.js
   Storage / AI / Ebbinghaus / Routing / UI
   ================================================================ */

// =========================== STORAGE ===========================

const STORAGE_KEY = 'rixing_data';

function loadData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultData();
    const data = JSON.parse(raw);
    // Ensure all keys exist (migration-safe)
    const def = defaultData();
    for (const k of Object.keys(def)) {
      if (!(k in data)) data[k] = def[k];
    }
    return data;
  } catch (e) {
    return defaultData();
  }
}

function defaultData() {
  return {
    reflections: [],
    tags: ['沟通', '情绪管理', '时间管理', '技术决策', '拖延', '人际关系', '自我成长'],
    settings: {
      apiKey: '',
      tone: 'critical'
    }
  };
}

function saveData(data) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
}

function getData() { return loadData(); }

// =========================== HELPERS ===========================

function uid() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

function fmtDate(iso) {
  const d = new Date(iso);
  const m = d.getMonth() + 1;
  const day = d.getDate();
  const week = ['日','一','二','三','四','五','六'][d.getDay()];
  return `${d.getFullYear()}/${m}/${day} 周${week}`;
}

function fmtDateShort(iso) {
  const d = new Date(iso);
  return `${d.getMonth()+1}/${d.getDate()}`;
}

function todayStr() {
  return new Date().toISOString().split('T')[0];
}

function daysBetween(d1, d2) {
  const a = new Date(d1);
  const b = new Date(d2);
  return Math.floor((b - a) / (1000 * 60 * 60 * 24));
}

// =========================== REFLECTIONS CRUD ===========================

function getReflections() {
  const data = getData();
  return data.reflections.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function getReflection(id) {
  const data = getData();
  return data.reflections.find(r => r.id === id);
}

function saveReflection(reflection) {
  const data = getData();
  const idx = data.reflections.findIndex(r => r.id === reflection.id);
  if (idx >= 0) {
    data.reflections[idx] = reflection;
  } else {
    data.reflections.push(reflection);
  }
  saveData(data);
}

function deleteReflection(id) {
  const data = getData();
  data.reflections = data.reflections.filter(r => r.id !== id);
  saveData(data);
}

// =========================== TAGS CRUD ===========================

function getTags() {
  const data = getData();
  return data.tags;
}

function saveTag(tag) {
  const data = getData();
  if (!data.tags.includes(tag)) {
    data.tags.push(tag);
    saveData(data);
  }
}

function deleteTag(tag) {
  const data = getData();
  data.tags = data.tags.filter(t => t !== tag);
  // Remove from all reflections
  data.reflections.forEach(r => {
    r.tags = r.tags.filter(t => t !== tag);
  });
  saveData(data);
}

function renameTag(oldName, newName) {
  const data = getData();
  const idx = data.tags.indexOf(oldName);
  if (idx >= 0) data.tags[idx] = newName;
  data.reflections.forEach(r => {
    const ti = r.tags.indexOf(oldName);
    if (ti >= 0) r.tags[ti] = newName;
  });
  saveData(data);
}

// =========================== SETTINGS ===========================

function getSettings() {
  return getData().settings;
}

function saveSettings(settings) {
  const data = getData();
  data.settings = { ...data.settings, ...settings };
  saveData(data);
}

// =========================== EBBINGHAUS REVIEW ===========================

const EBBINGHAUS_INTERVALS = [1, 2, 4, 7, 15, 30];

function getEbbinghausSchedule(createdDateStr) {
  const created = new Date(createdDateStr);
  return EBBINGHAUS_INTERVALS.map(day => {
    const d = new Date(created);
    d.setDate(d.getDate() + day);
    return { day, date: d.toISOString().split('T')[0] };
  });
}

function getDueReviews() {
  const reflections = getReflections();
  const today = todayStr();
  const due = [];

  for (const r of reflections) {
    if (r.isBlankDay) continue;
    const schedule = getEbbinghausSchedule(r.createdAt.split('T')[0]);
    const reviewed = r.ebbinghausReviews || {};

    for (const s of schedule) {
      if (s.date <= today && !reviewed[s.day]) {
        due.push({
          reflection: r,
          intervalDay: s.day,
          reviewDate: s.date,
          overdue: daysBetween(s.date, today)
        });
        break; // Only include once, the earliest unreviewed interval
      }
    }
  }

  // Sort by overdue descending
  due.sort((a, b) => b.overdue - a.overdue);
  return due;
}

function markReviewed(reflectionId, intervalDay) {
  const data = getData();
  const r = data.reflections.find(r => r.id === reflectionId);
  if (!r) return;
  if (!r.ebbinghausReviews) r.ebbinghausReviews = {};
  r.ebbinghausReviews[intervalDay] = true;
  saveData(data);
}

// =========================== AI (DeepSeek API) ===========================

async function callDeepSeek(messages, temperature = 0.7) {
  const settings = getSettings();
  if (!settings.apiKey) {
    throw new Error('请先在设置中配置 DeepSeek API Key');
  }

  const resp = await fetch('https://api.deepseek.com/chat/completions', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${settings.apiKey}`
    },
    body: JSON.stringify({
      model: 'deepseek-chat',
      messages,
      temperature,
      max_tokens: 2000
    })
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({}));
    throw new Error(err.error?.message || `API 错误: ${resp.status}`);
  }

  const data = await resp.json();
  return data.choices[0].message.content.trim();
}

async function evaluateReflection(content) {
  const settings = getSettings();
  const toneMap = {
    critical: '你是一个严厉的导师。请直接指出对方逻辑上的漏洞和思维盲区，不留情面，语言尖锐但有建设性。',
    neutral: '你是一个客观理性的分析师。请结构化地分析以下反思，指出问题模式，并给出改进思路。',
    supportive: '你是一个教练。请先肯定对方的反思意识，温和地指出可以改进的地方，引导对方自己找到更好的方案。'
  };
  const toneInst = toneMap[settings.tone] || toneMap.critical;

  const prompt = `${toneInst}

请对以下反思内容进行评价，格式如下：

【核心问题】
一句话概括最本质的问题

【金句提取】
从反思中提取一句最有价值的话（必须是原文中出现的句子）

【逻辑分析】
客观分析反思者的思考过程，指出遗漏的视角、自我欺骗或归因错误

【改进方案】
2-3条具体可执行的改进建议

【推荐标签】
建议2-3个标签，从以下列表选择或新建：${getTags().join('、')}

反思内容：
${content}`;

  const result = await callDeepSeek([{ role: 'user', content: prompt }], 0.7);
  return parseAIResult(result);
}

function parseAIResult(text) {
  const sections = {};
  const keys = ['核心问题', '金句提取', '逻辑分析', '改进方案', '推荐标签'];
  let currentKey = null;

  for (const line of text.split('\n')) {
    const match = line.match(/^【(.+?)】/);
    if (match && keys.includes(match[1])) {
      currentKey = match[1];
      sections[currentKey] = '';
    } else if (currentKey) {
      sections[currentKey] += line + '\n';
    }
  }

  return {
    coreIssue: (sections['核心问题'] || '').trim(),
    goldenQuote: (sections['金句提取'] || '').trim(),
    analysis: (sections['逻辑分析'] || '').trim(),
    improvement: (sections['改进方案'] || '').trim(),
    suggestedTags: (sections['推荐标签'] || '')
      .replace(/[、，,]/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 0 && t.length < 12)
      .slice(0, 3)
  };
}

async function generateWeeklySummary() {
  const settings = getSettings();
  const reflections = getReflections();
  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 7);
  const weekReflections = reflections.filter(r =>
    new Date(r.createdAt) >= weekAgo && !r.isBlankDay
  );

  if (weekReflections.length === 0) {
    return '本周还没有反思记录。';
  }

  const contentList = weekReflections.map(r =>
    `[${fmtDate(r.createdAt)}]\n${r.content}\nAI评价：${r.aiEvaluation?.analysis || '无'}\n`
  ).join('\n---\n');

  const prompt = `你是一个客观理性的第三方观察者。以下是用户本周的所有反思记录和AI评价，请做一个深度周总结：

1. 【高频问题模式】——本周反复出现的问题是什么？有什么规律？
2. 【进步趋势】——相比反思中体现的改进意识，是否有进步迹象？
3. 【下周期建议】——接下来一周最应该聚焦改进的1-2个方向
4. 【一句话总结】——送给用户的一句话

本周反思记录：
${contentList}`;

  const result = await callDeepSeek([{ role: 'user', content: prompt }], 0.7);
  return result;
}

async function generateMonthlySummary() {
  const settings = getSettings();
  const reflections = getReflections();
  const monthAgo = new Date();
  monthAgo.setDate(monthAgo.getDate() - 30);
  const monthReflections = reflections.filter(r =>
    new Date(r.createdAt) >= monthAgo && !r.isBlankDay
  );

  if (monthReflections.length === 0) {
    return '本月还没有反思记录。';
  }

  const contentList = monthReflections.map(r =>
    `[${fmtDate(r.createdAt)}]\n${r.content}\n核心问题：${r.aiEvaluation?.coreIssue || '无'}\n`
  ).join('\n---\n');

  const prompt = `你是一个客观理性的第三方观察者。以下是用户本月所有反思记录，请做深度月度总结：

1. 【问题模式总结】——分类归纳本月出现的问题类型和频率
2. 【思维盲区】——反思者自己可能没有意识到的深层模式
3. 【进步证据】——有进步的迹象和仍然停滞的领域
4. 【下月行动计划】——具体的、可量化的改进计划
5. 【一句话送给用户】

反思记录：
${contentList}`;

  const result = await callDeepSeek([{ role: 'user', content: prompt }], 0.7);
  return result;
}

async function semanticSearch(query) {
  const reflections = getReflections();
  if (reflections.length === 0) return [];

  // First do local keyword matching as fallback
  const keywordResults = keywordSearch(query, reflections);

  const settings = getSettings();
  if (!settings.apiKey) {
    return keywordResults.slice(0, 10);
  }

  try {
    const contentList = reflections.map((r, i) =>
      `[ID:${i}] 日期:${fmtDate(r.createdAt)} 标签:${r.tags.join(',')}\n内容:${r.content.slice(0, 300)}`
    ).join('\n---\n');

    const prompt = `以下是一个反思列表。请根据用户的搜索词，找出最相关的反思条目，返回ID列表（按相关度从高到低排列，最多10个）。

搜索词：${query}

反思列表：
${contentList}

请只返回ID数字列表，用逗号分隔，如：3,7,1,5。不要返回其他内容。`;

    const result = await callDeepSeek([{ role: 'user', content: prompt }], 0.3);
    const ids = result.match(/\d+/g);
    if (ids) {
      return ids.map(i => reflections[parseInt(i)]).filter(Boolean);
    }
  } catch (e) {
    console.warn('Semantic search failed, using keyword search:', e);
  }

  return keywordResults.slice(0, 10);
}

function keywordSearch(query, reflections) {
  const q = query.toLowerCase();
  return reflections.filter(r => {
    if (r.isBlankDay && q.includes('无事')) return true;
    return r.content.toLowerCase().includes(q) ||
      (r.aiEvaluation?.goldenQuote || '').toLowerCase().includes(q) ||
      (r.aiEvaluation?.coreIssue || '').toLowerCase().includes(q) ||
      r.tags.some(t => t.toLowerCase().includes(q));
  });
}

// =========================== ROUTING ===========================

let currentView = 'home';
let currentDetailId = null;

function navigate(view, params) {
  currentView = view;
  if (view === 'detail') {
    currentDetailId = params;
  }

  // Update nav
  document.querySelectorAll('.nav-btn').forEach(btn => {
    const btnView = btn.dataset.view;
    btn.classList.toggle('active', btnView === view || (view === 'detail' && btnView === 'history'));
  });

  // Update views
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  const viewEl = document.getElementById('view-' + view);
  if (viewEl) viewEl.classList.add('active');

  // Render
  switch (view) {
    case 'home': renderHome(); break;
    case 'write': renderWrite(); break;
    case 'detail': renderDetail(currentDetailId); break;
    case 'history': renderHistory(); break;
    case 'tags': renderTags(); break;
    case 'summary': renderSummary(); break;
    case 'settings': renderSettings(); break;
  }

  // Scroll to top
  document.getElementById('main-content').scrollTop = 0;
}

// =========================== RENDER: HOME ===========================

function renderHome() {
  document.getElementById('home-date').textContent = fmtDate(new Date().toISOString());

  // Golden quote - pick a random one from history
  const reflections = getReflections().filter(r => !r.isBlankDay && r.aiEvaluation?.goldenQuote);
  if (reflections.length > 0) {
    const random = reflections[Math.floor(Math.random() * reflections.length)];
    document.getElementById('hero-quote-text').textContent = `"${random.aiEvaluation.goldenQuote}"`;
    document.getElementById('hero-quote-meta').textContent = `${fmtDateShort(random.createdAt)} · ${random.tags.slice(0, 2).join(' · ')}`;
    document.getElementById('hero-quote-card').onclick = () => navigate('detail', random.id);
  } else {
    document.getElementById('hero-quote-text').textContent = '写下你的第一条反思，AI 将为你提取金句';
    document.getElementById('hero-quote-meta').textContent = '';
    document.getElementById('hero-quote-card').onclick = () => navigate('write');
  }

  // Due reviews
  const dueReviews = getDueReviews();
  const reviewList = document.getElementById('review-list');
  if (dueReviews.length === 0) {
    reviewList.innerHTML = '<div class="empty-state">暂时没有待回顾的反思</div>';
  } else {
    reviewList.innerHTML = dueReviews.slice(0, 5).map(d => {
      const r = d.reflection;
      return `
        <div class="review-card" data-id="${r.id}">
          <div class="review-date">${fmtDate(r.createdAt)} · 第${d.intervalDay}天回顾 · ${d.overdue > 0 ? '逾期' + d.overdue + '天' : '今天'}</div>
          <div class="review-excerpt">${escapeHtml(r.content.slice(0, 120))}</div>
          <span class="review-interval">D+${d.intervalDay}</span>
        </div>`;
    }).join('');

    reviewList.querySelectorAll('.review-card').forEach(card => {
      card.addEventListener('click', () => navigate('detail', card.dataset.id));
    });
  }
}

// =========================== RENDER: WRITE ===========================

function renderWrite() {
  // Tab switching
  document.querySelectorAll('#view-write .tab-btn').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.tab === 'free');
  });
  document.querySelectorAll('#view-write .write-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === 'panel-free');
  });

  // Render tag chips
  renderTagChipsWrite([]);

  // Clear inputs
  document.getElementById('input-free').value = '';
  document.getElementById('input-event').value = '';
  document.getElementById('input-reaction').value = '';
  document.getElementById('input-root').value = '';
  document.getElementById('input-improve').value = '';
  document.getElementById('input-voice-result').value = '';
}

function renderTagChipsWrite(selected) {
  const tags = getTags();
  const container = document.getElementById('tag-chips-write');
  container.innerHTML = tags.map(t =>
    `<span class="tag-chip${selected.includes(t) ? ' selected' : ''}" data-tag="${t}">${t}</span>`
  ).join('');

  container.querySelectorAll('.tag-chip').forEach(chip => {
    chip.addEventListener('click', () => {
      const tag = chip.dataset.tag;
      const idx = selected.indexOf(tag);
      if (idx >= 0) selected.splice(idx, 1);
      else selected.push(tag);
      renderTagChipsWrite(selected);
    });
  });
}

function getWriteContent() {
  const activeTab = document.querySelector('#view-write .tab-btn.active').dataset.tab;
  if (activeTab === 'free') {
    return document.getElementById('input-free').value.trim();
  } else if (activeTab === 'template') {
    const event = document.getElementById('input-event').value.trim();
    const reaction = document.getElementById('input-reaction').value.trim();
    const root = document.getElementById('input-root').value.trim();
    const improve = document.getElementById('input-improve').value.trim();
    return `【事件】${event}\n【我的反应】${reaction}\n【问题根源】${root}\n【改进方案】${improve}`;
  } else {
    return document.getElementById('input-voice-result').value.trim();
  }
}

function getSelectedTags() {
  return Array.from(document.querySelectorAll('#tag-chips-write .tag-chip.selected'))
    .map(c => c.dataset.tag);
}

// =========================== RENDER: DETAIL ===========================

function renderDetail(id) {
  const r = getReflection(id);
  if (!r) { navigate('history'); return; }

  const detail = document.getElementById('detail-content');

  const tagsHtml = r.tags.map(t => `<span class="tag-chip">${t}</span>`).join('');

  const goldenHtml = r.aiEvaluation?.goldenQuote
    ? `<div class="detail-golden">"${escapeHtml(r.aiEvaluation.goldenQuote)}"</div>`
    : '';

  const aiHtml = r.aiEvaluation?.analysis
    ? `
      <div class="detail-ai">
        <div class="detail-ai-header">
          <span class="detail-ai-label">AI 评价</span>
          <button class="detail-ai-regenerate" data-id="${r.id}">重新生成</button>
        </div>
        ${r.aiEvaluation.coreIssue ? `<p style="color:var(--green-light);margin-bottom:8px;font-weight:600;">核心问题：${escapeHtml(r.aiEvaluation.coreIssue)}</p>` : ''}
        <div class="detail-ai-body">${escapeHtml(r.aiEvaluation.analysis)}</div>
        ${r.aiEvaluation.improvement ? `<div class="detail-ai-body" style="margin-top:8px;"><strong>改进方案：</strong><br>${escapeHtml(r.aiEvaluation.improvement)}</div>` : ''}
      </div>`
    : '';

  // Follow-ups timeline
  const followups = r.followUps || [];
  const followupsHtml = followups.length > 0
    ? `
      <div class="followups-section">
        <div class="followups-title">后续进展</div>
        <div class="timeline">
          ${followups.map(f => `
            <div class="timeline-item">
              <div class="timeline-item-date">${fmtDate(f.date)}</div>
              <div class="timeline-item-body">${escapeHtml(f.content)}</div>
            </div>
          `).join('')}
        </div>
      </div>`
    : '';

  detail.innerHTML = `
    <div class="detail-card">
      <div class="detail-header">
        <div class="detail-date">${fmtDate(r.createdAt)} ${r.isBlankDay ? '· 无事之日' : ''}</div>
        <div class="detail-tags">${tagsHtml}</div>
      </div>
      <div class="detail-body">${escapeHtml(r.content)}</div>
      ${goldenHtml}
      ${aiHtml}
      ${followupsHtml}

      <div class="add-followup">
        <textarea id="input-followup" placeholder="记录后续进展..." rows="3"></textarea>
        <button class="btn-followup-save" data-id="${r.id}">追加进展</button>
      </div>
    </div>
    <button class="detail-delete-btn" data-id="${r.id}">删除此反思</button>
  `;

  // Bind events
  const regenBtn = detail.querySelector('.detail-ai-regenerate');
  if (regenBtn) {
    regenBtn.addEventListener('click', () => regenerateEvaluation(r.id));
  }

  const followupBtn = detail.querySelector('.btn-followup-save');
  if (followupBtn) {
    followupBtn.addEventListener('click', () => addFollowUp(r.id));
  }

  const deleteBtn = detail.querySelector('.detail-delete-btn');
  if (deleteBtn) {
    deleteBtn.addEventListener('click', () => {
      if (confirm('确定删除这条反思吗？此操作不可撤销。')) {
        deleteReflection(r.id);
        toast('已删除');
        navigate('history');
      }
    });
  }
}

function addFollowUp(reflectionId) {
  const textarea = document.getElementById('input-followup');
  const content = textarea.value.trim();
  if (!content) return;

  const r = getReflection(reflectionId);
  if (!r) return;

  if (!r.followUps) r.followUps = [];
  r.followUps.push({
    date: new Date().toISOString(),
    content
  });

  saveReflection(r);
  textarea.value = '';
  toast('进展已记录');
  renderDetail(reflectionId);
}

async function regenerateEvaluation(reflectionId) {
  const r = getReflection(reflectionId);
  if (!r) return;

  showLoading('AI 正在重新评价...');
  try {
    const result = await evaluateReflection(r.content);
    r.aiEvaluation = {
      coreIssue: result.coreIssue,
      goldenQuote: result.goldenQuote,
      analysis: result.analysis,
      improvement: result.improvement,
      evaluatedAt: new Date().toISOString()
    };
    saveReflection(r);
    hideLoading();
    toast('评价已更新');
    renderDetail(reflectionId);
  } catch (e) {
    hideLoading();
    toast('生成失败: ' + e.message);
  }
}

// =========================== RENDER: HISTORY ===========================

let currentFilter = 'all';

function renderHistory(filterTag) {
  if (filterTag !== undefined) currentFilter = filterTag;

  const reflections = getReflections();
  const tags = getTags();

  // Filter chips
  const filterChips = document.getElementById('filter-chips');
  filterChips.innerHTML = `
    <span class="filter-chip${currentFilter === 'all' ? ' active' : ''}" data-filter="all">全部</span>
    ${tags.map(t => `
      <span class="filter-chip${currentFilter === t ? ' active' : ''}" data-filter="${t}">${t}</span>
    `).join('')}
  `;

  filterChips.querySelectorAll('.filter-chip').forEach(chip => {
    chip.addEventListener('click', () => renderHistory(chip.dataset.filter));
  });

  // Filter reflections
  let filtered = reflections;
  if (currentFilter !== 'all') {
    filtered = reflections.filter(r => r.tags.includes(currentFilter));
  }

  // Render list
  const list = document.getElementById('reflection-list');
  if (filtered.length === 0) {
    list.innerHTML = '<div class="empty-state">没有找到反思记录</div>';
  } else {
    list.innerHTML = filtered.map(r => {
      const tagsHtml = r.tags.map(t => `<span class="tag-chip">${t}</span>`).join('');
      const goldenHtml = r.aiEvaluation?.goldenQuote
        ? `<div class="reflection-item-golden">"${escapeHtml(r.aiEvaluation.goldenQuote)}"</div>`
        : '';
      const prefix = r.isBlankDay ? '📋 ' : '';
      return `
        <div class="reflection-item" data-id="${r.id}">
          <div class="reflection-item-header">
            <span class="reflection-item-date">${fmtDate(r.createdAt)}</span>
            <div class="reflection-item-tags">${tagsHtml}</div>
          </div>
          <div class="reflection-item-excerpt">${prefix}${escapeHtml(r.content.slice(0, 150))}</div>
          ${goldenHtml}
        </div>`;
    }).join('');

    list.querySelectorAll('.reflection-item').forEach(item => {
      item.addEventListener('click', () => navigate('detail', item.dataset.id));
    });
  }
}

// =========================== RENDER: TAGS ===========================

function renderTags() {
  const tags = getTags();
  const reflections = getReflections();

  const tagList = document.getElementById('tag-list');
  tagList.innerHTML = tags.map(t => {
    const count = reflections.filter(r => r.tags.includes(t)).length;
    return `
      <div class="tag-item" data-tag="${t}">
        <div>
          <span class="tag-item-name">${t}</span>
          <span class="tag-item-count">${count} 条反思</span>
        </div>
        <div class="tag-item-actions">
          <button class="edit-tag-btn" data-tag="${t}">重命名</button>
          <button class="danger delete-tag-btn" data-tag="${t}">删除</button>
        </div>
      </div>`;
  }).join('');

  tagList.querySelectorAll('.edit-tag-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const oldName = btn.dataset.tag;
      const newName = prompt('重命名标签：', oldName);
      if (newName && newName.trim() && newName.trim() !== oldName) {
        renameTag(oldName, newName.trim());
        toast('标签已重命名');
        renderTags();
        renderHistory();
      }
    });
  });

  tagList.querySelectorAll('.delete-tag-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const tag = btn.dataset.tag;
      if (confirm(`删除标签"${tag}"将从所有反思中移除，确定吗？`)) {
        deleteTag(tag);
        toast('标签已删除');
        renderTags();
        renderHistory();
      }
    });
  });
}

// =========================== RENDER: SUMMARY ===========================

function renderSummary() {
  // Summary is generated on demand
}

// =========================== RENDER: SETTINGS ===========================

function renderSettings() {
  const settings = getSettings();
  document.getElementById('setting-apikey').value = settings.apiKey || '';
  document.getElementById('setting-tone').value = settings.tone || 'critical';
}

// =========================== NAVIGATION EVENTS ===========================

document.querySelectorAll('.nav-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    navigate(btn.dataset.view);
  });
});

document.querySelectorAll('.back-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    navigate(btn.dataset.view);
  });
});

// =========================== HOME EVENTS ===========================

document.getElementById('btn-quick-write').addEventListener('click', () => navigate('write'));
document.getElementById('btn-nothing-day').addEventListener('click', async () => {
  const existing = getReflections().find(r => r.createdAt.split('T')[0] === todayStr() && r.isBlankDay);
  if (existing) {
    toast('今天已经记录过了');
    return;
  }

  const reflection = {
    id: uid(),
    createdAt: new Date().toISOString(),
    content: '今天没什么特别的事，平静的一天。',
    tags: [],
    isBlankDay: true,
    followUps: [],
    ebbinghausReviews: {},
    aiEvaluation: null
  };
  saveReflection(reflection);
  toast('已记录：无事之日');
  navigate('home');
});

document.getElementById('btn-weekly-summary').addEventListener('click', async () => {
  showLoading('AI 正在生成周总结...');
  try {
    const summary = await generateWeeklySummary();
    hideLoading();
    const summaryContent = document.getElementById('summary-content');
    summaryContent.innerHTML = `
      <div class="summary-period">${fmtDate(new Date(Date.now() - 7*24*60*60*1000).toISOString())} — ${fmtDate(new Date().toISOString())}</div>
      <div class="summary-body">${escapeHtml(summary)}</div>
    `;
    navigate('summary');
  } catch (e) {
    hideLoading();
    toast('生成失败: ' + e.message);
  }
});

// =========================== WRITE EVENTS ===========================

document.querySelectorAll('#view-write .tab-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const tab = btn.dataset.tab;
    document.querySelectorAll('#view-write .tab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('#view-write .write-panel').forEach(p => p.classList.remove('active'));
    document.getElementById('panel-' + tab).classList.add('active');
  });
});

document.getElementById('btn-add-tag-write').addEventListener('click', () => {
  const newTag = prompt('新建标签：');
  if (newTag && newTag.trim()) {
    saveTag(newTag.trim());
    renderTagChipsWrite(getSelectedTags());
    toast('标签已创建');
  }
});

// Voice recording
let mediaRecorder = null;
let recognition = null;
let isRecording = false;

document.getElementById('btn-voice').addEventListener('click', () => {
  if (isRecording) {
    stopVoice();
    return;
  }
  startVoice();
});

function startVoice() {
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRecognition) {
    toast('当前浏览器不支持语音识别，请使用 Safari 或 Chrome');
    return;
  }

  recognition = new SpeechRecognition();
  recognition.lang = 'zh-CN';
  recognition.interimResults = true;
  recognition.continuous = true;

  const voiceBtn = document.getElementById('btn-voice');
  const voiceText = document.getElementById('voice-text');
  const voiceResult = document.getElementById('input-voice-result');

  voiceBtn.classList.add('recording');
  voiceText.textContent = '正在聆听...点击停止';
  isRecording = true;
  voiceResult.value = '';

  recognition.onresult = (event) => {
    let transcript = '';
    for (let i = event.resultIndex; i < event.results.length; i++) {
      transcript += event.results[i][0].transcript;
    }
    voiceResult.value = transcript;
  };

  recognition.onerror = (event) => {
    console.warn('Speech recognition error:', event.error);
    if (event.error === 'no-speech') return;
    stopVoice();
    toast('语音识别出错: ' + event.error);
  };

  recognition.onend = () => {
    stopVoice();
  };

  recognition.start();
}

function stopVoice() {
  const voiceBtn = document.getElementById('btn-voice');
  const voiceText = document.getElementById('voice-text');
  voiceBtn.classList.remove('recording');
  voiceText.textContent = '点击开始录音';
  isRecording = false;

  if (recognition) {
    recognition.stop();
    recognition = null;
  }
}

// Save reflection
document.getElementById('btn-save-reflection').addEventListener('click', async () => {
  const content = getWriteContent();
  if (!content) {
    toast('请先写点内容');
    return;
  }

  const tags = getSelectedTags();
  const settings = getSettings();

  if (!settings.apiKey) {
    toast('请先在设置中配置 DeepSeek API Key');
    return;
  }

  const btn = document.getElementById('btn-save-reflection');
  btn.disabled = true;
  btn.textContent = 'AI 正在分析...';

  // Save immediately first
  const reflection = {
    id: uid(),
    createdAt: new Date().toISOString(),
    content,
    tags,
    isBlankDay: false,
    followUps: [],
    ebbinghausReviews: {},
    aiEvaluation: null
  };

  try {
    const aiResult = await evaluateReflection(content);
    reflection.aiEvaluation = {
      coreIssue: aiResult.coreIssue,
      goldenQuote: aiResult.goldenQuote,
      analysis: aiResult.analysis,
      improvement: aiResult.improvement,
      evaluatedAt: new Date().toISOString()
    };
    // Add suggested tags
    if (aiResult.suggestedTags) {
      aiResult.suggestedTags.forEach(t => {
        if (!reflection.tags.includes(t)) reflection.tags.push(t);
        saveTag(t);
      });
    }
  } catch (e) {
    toast('AI 评价失败: ' + e.message + '，已保存反思草稿');
  }

  saveReflection(reflection);
  btn.disabled = false;
  btn.textContent = '保存并获取 AI 评价';
  toast('反思已保存');

  // Go to detail
  navigate('detail', reflection.id);
});

// =========================== HISTORY EVENTS ===========================

document.getElementById('search-input').addEventListener('input', debounce(async function() {
  const query = this.value.trim();
  if (!query) {
    renderHistory(currentFilter);
    return;
  }

  const results = await semanticSearch(query);
  const list = document.getElementById('reflection-list');
  if (results.length === 0) {
    list.innerHTML = '<div class="empty-state">没有找到匹配的反思</div>';
  } else {
    list.innerHTML = results.map(r => {
      const tagsHtml = r.tags.map(t => `<span class="tag-chip">${t}</span>`).join('');
      return `
        <div class="reflection-item" data-id="${r.id}">
          <div class="reflection-item-header">
            <span class="reflection-item-date">${fmtDate(r.createdAt)}</span>
            <div class="reflection-item-tags">${tagsHtml}</div>
          </div>
          <div class="reflection-item-excerpt">${escapeHtml(r.content.slice(0, 150))}</div>
          ${r.aiEvaluation?.goldenQuote ? `<div class="reflection-item-golden">"${escapeHtml(r.aiEvaluation.goldenQuote)}"</div>` : ''}
        </div>`;
    }).join('');

    list.querySelectorAll('.reflection-item').forEach(item => {
      item.addEventListener('click', () => navigate('detail', item.dataset.id));
    });
  }
}, 500));

// =========================== TAGS EVENTS ===========================

document.getElementById('btn-create-tag').addEventListener('click', () => {
  const input = document.getElementById('input-new-tag');
  const name = input.value.trim();
  if (!name) return;
  saveTag(name);
  input.value = '';
  toast('标签已创建');
  renderTags();
  renderHistory();
});

// =========================== SETTINGS EVENTS ===========================

document.getElementById('btn-save-settings').addEventListener('click', () => {
  const apiKey = document.getElementById('setting-apikey').value.trim();
  const tone = document.getElementById('setting-tone').value;
  saveSettings({ apiKey, tone });
  toast('设置已保存');
});

document.getElementById('btn-export').addEventListener('click', () => {
  const data = getData();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `rixing-backup-${todayStr()}.json`;
  a.click();
  URL.revokeObjectURL(url);
  toast('数据已导出');
});

document.getElementById('btn-import').addEventListener('click', () => {
  document.getElementById('import-file').click();
});

document.getElementById('import-file').addEventListener('change', (e) => {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (ev) => {
    try {
      const data = JSON.parse(ev.target.result);
      if (data.reflections && data.tags && data.settings) {
        if (confirm(`导入 ${data.reflections.length} 条反思，将覆盖现有数据，确定吗？`)) {
          saveData(data);
          toast('数据已导入');
          navigate('home');
        }
      } else {
        toast('无效的数据格式');
      }
    } catch (err) {
      toast('文件解析失败');
    }
  };
  reader.readAsText(file);
  e.target.value = '';
});

// =========================== TOAST ===========================

function toast(msg) {
  const container = document.getElementById('toast');
  const el = document.createElement('div');
  el.className = 'toast-msg';
  el.textContent = msg;
  container.appendChild(el);
  setTimeout(() => el.remove(), 2200);
}

// =========================== LOADING ===========================

function showLoading(text) {
  document.getElementById('loading-text').textContent = text || 'AI 正在分析...';
  document.getElementById('loading').classList.remove('hidden');
}

function hideLoading() {
  document.getElementById('loading').classList.add('hidden');
}

// =========================== UTILS ===========================

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function debounce(fn, delay) {
  let timer;
  return function(...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

// =========================== INIT ===========================

document.addEventListener('DOMContentLoaded', () => {
  navigate('home');

  // Register service worker
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
});
