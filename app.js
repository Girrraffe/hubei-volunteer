const state = {
  activeLevel: "冲",
  includeTags: new Set(),
  excludeTags: new Set(),
  students: [],
  raw: null,
  data: null,
  selectedCard: null,
  volunteers: [],
};

const $ = (id) => document.getElementById(id);
const STUDENT_STORAGE_KEY = "hubeiVolunteerStudents";
const MAX_VOLUNTEERS = 45;
const MAX_MAJOR_CHOICES = 6;

const DEFAULT_STUDENTS = [
  { name: "张同学", score: 623 },
  { name: "李同学", score: 610 },
  { name: "王同学", score: 590 },
];

const EXPORT_COLUMNS = [
  ["order", "序号"],
  ["risk_level", "冲稳保"],
  ["school_code", "院校代码"],
  ["school_name", "院校名称"],
  ["major_group_code", "专业组代码"],
  ["major_group_name", "专业组名称"],
  ["subject_requirement", "选科要求"],
  ["admission_tags", "招生标签"],
  ["min_score", "去年最低分"],
  ["min_rank", "去年最低位次"],
  ["rank_gap", "位次差"],
  ["plan_count", "计划数"],
  ["major_count", "专业数"],
  ["selected_major_count", "已选专业数"],
  ["selected_major_1", "专业序1"],
  ["selected_major_2", "专业序2"],
  ["selected_major_3", "专业序3"],
  ["selected_major_4", "专业序4"],
  ["selected_major_5", "专业序5"],
  ["selected_major_6", "专业序6"],
  ["risk_warning", "风险提示"],
];

function levelClass(level) {
  return level === "冲" ? "rush" : level === "稳" ? "stable" : "safe";
}

function formatRankGap(value) {
  const n = Number(value);
  if (Number.isNaN(n)) return "-";
  return n >= 0 ? `+${n}位` : `${n}位`;
}

function majorKey(major, index) {
  return [major.source_major_seq, major.major_seq, major.major_name, index].map((part) => String(part ?? "")).join("|");
}

function getVolunteerByKey(key) {
  return state.volunteers.find((item) => item.key === key);
}

function formatMajorChoice(major) {
  const seq = major.source_major_seq || major.major_seq || "-";
  return `${seq}. ${major.major_name || ""}`.trim();
}

function getMajorRiskWarning(major) {
  const name = String(major?.major_name || "");
  if (!name) return "";
  const hasMixedName =
    /类[（(]/.test(name) ||
    /试验班|实验班|大类/.test(name) ||
    /[|｜]/.test(name) ||
    /[（(][^）)]*[、，,][^）)]*[）)]/.test(name);
  if (!hasMixedName) return "";
  const seq = major.source_major_seq || major.major_seq;
  const prefix = seq ? `专业序${seq}` : "该专业序";
  return `${prefix}：同一专业序内可能包含多个方向，热门/优势专业与冷门/弱势专业可能被打包，录取后分流或专业分配存在不确定性。`;
}

function getGroupRiskWarning(card) {
  if (!(card.major_items || []).some(getMajorRiskWarning)) return "";
  return "⚠️ 专业序混合风险 | 本专业组中部分专业序存在多方向打包，具体请在右侧“可报专业序”逐条查看。";
}

function formatSelectedMajorWarnings(majors) {
  return (majors || [])
    .map(getMajorRiskWarning)
    .filter(Boolean)
    .join("；");
}

function escapeHtml(text) {
  return String(text ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function loadStudents() {
  try {
    const saved = JSON.parse(localStorage.getItem(STUDENT_STORAGE_KEY) || "[]");
    state.students = Array.isArray(saved) && saved.length ? saved : [...DEFAULT_STUDENTS];
  } catch {
    state.students = [...DEFAULT_STUDENTS];
  }
  renderStudentList();
}

function saveStudents() {
  localStorage.setItem(STUDENT_STORAGE_KEY, JSON.stringify(state.students));
  renderStudentList();
}

function renderStudentList() {
  $("studentList").innerHTML = state.students
    .map((student) => `<option value="${escapeHtml(student.name)}">${escapeHtml(student.score ?? "")}</option>`)
    .join("");
}

function selectStudentByName(name) {
  const student = state.students.find((item) => item.name === name.trim());
  if (student?.score) $("scoreInput").value = student.score;
}

function saveCurrentStudent() {
  const name = $("studentNameInput").value.trim();
  const score = Number($("scoreInput").value);
  if (!name || !score) return;
  const existing = state.students.find((item) => item.name === name);
  if (existing) existing.score = score;
  else state.students.push({ name, score });
  saveStudents();
}

function deleteCurrentStudent() {
  const name = $("studentNameInput").value.trim();
  state.students = state.students.filter((item) => item.name !== name);
  saveStudents();
  const next = state.students[0] || DEFAULT_STUDENTS[0];
  $("studentNameInput").value = next.name;
  $("scoreInput").value = next.score;
  loadRecommendations();
}

function updateTagControls() {
  document.querySelectorAll(".tag-filter").forEach((row) => {
    const tag = row.dataset.tag;
    row.querySelector('[data-mode="include"]').classList.toggle("include-active", state.includeTags.has(tag));
    row.querySelector('[data-mode="exclude"]').classList.toggle("exclude-active", state.excludeTags.has(tag));
  });
  $("clearTagButton").classList.toggle("active", state.includeTags.size === 0 && state.excludeTags.size === 0);
}

async function loadStaticData() {
  const response = await fetch("data.json");
  state.raw = await response.json();
}

function scoreToRank(score) {
  const rows = state.raw.score_rank;
  const exact = rows.find((row) => Number(row.score) === Number(score));
  if (exact) return exact;
  const sorted = [...rows].sort((a, b) => Number(b.score) - Number(a.score));
  const max = Number(sorted[0].score);
  const min = Number(sorted[sorted.length - 1].score);
  if (score >= max) return sorted[0];
  if (score < min) throw new Error(`分数低于当前表最低分 ${min}`);
  return sorted.find((row) => Number(row.score) <= Number(score));
}

function parseNaturalLanguage(query) {
  const include_keywords = [];
  const any_groups = [];
  const exclude_keywords = [];
  const recognized = [];

  const scoreMatch = query.match(/(\d{3})\s*分/);
  const score = scoreMatch ? Number(scoreMatch[1]) : null;
  if (score) recognized.push(`分数=${score}`);

  if (/工科|理工|工程类/.test(query)) {
    any_groups.push(["计算机", "软件", "人工智能", "数据", "电子", "通信", "信息", "自动化", "机械", "电气", "土木", "测绘", "材料", "能源", "交通", "航空", "工程", "智能", "网络"]);
    recognized.push("专业=工科/理工");
  } else if (/计算机|软件|人工智能|AI|数据|网络安全/.test(query)) {
    any_groups.push(["计算机", "软件", "人工智能", "数据", "网络空间安全", "信息安全", "智能"]);
    recognized.push("专业=计算机相关");
  } else if (/医学|临床|口腔|药学/.test(query)) {
    any_groups.push(["临床", "医学", "口腔", "药学", "基础医学", "预防医学"]);
    recognized.push("专业=医学相关");
  }

  if (query.includes("南方")) {
    any_groups.push(["广东", "福建", "浙江", "江苏", "上海", "湖南", "重庆", "四川", "广州", "深圳", "杭州", "南京", "长沙", "成都"]);
    recognized.push("地区=南方");
  }
  if (/湖北|省内|武汉|宜昌|襄阳|荆州|黄石/.test(query)) {
    any_groups.push(["湖北", "武汉", "宜昌", "襄阳", "荆州", "黄石", "十堰", "孝感", "咸宁", "黄冈"]);
    recognized.push("地区=湖北");
  }

  for (const tier of ["985", "211", "双一流"]) {
    if (query.includes(tier)) {
      include_keywords.push(tier);
      recognized.push(`层次=${tier}`);
    }
  }

  if (query.includes("不要民办") || query.includes("非民办")) {
    exclude_keywords.push("民办");
    recognized.push("排除=民办");
  }
  if (query.includes("不要中外") || query.includes("非中外")) {
    exclude_keywords.push("中外");
    recognized.push("排除=中外");
  }

  return { score, include_keywords, any_groups, exclude_keywords, recognized };
}

function currentFilters(parsed) {
  const filters = {
    include_keywords: [...(parsed.include_keywords || [])],
    any_groups: [...(parsed.any_groups || [])],
    exclude_keywords: [...(parsed.exclude_keywords || [])],
  };

  const major = $("majorInput").value.trim();
  if (major) filters.include_keywords.push(major);

  filters.include_keywords.push(...state.includeTags);
  filters.exclude_keywords.push(...state.excludeTags);
  return filters;
}

function matchFilters(card, filters) {
  const text = [
    card.school_name,
    card.major_group_name,
    card.major_names,
    card.admission_tags,
    card.subject_requirement,
    ...(card.major_items || []).map((item) => item.major_name),
  ].join(" ");

  for (const keyword of filters.include_keywords || []) {
    if (keyword && !text.includes(keyword)) return false;
  }
  for (const group of filters.any_groups || []) {
    const keywords = group.filter(Boolean);
    if (keywords.length && !keywords.some((keyword) => text.includes(keyword))) return false;
  }
  for (const keyword of filters.exclude_keywords || []) {
    if (keyword && text.includes(keyword)) return false;
  }
  return true;
}

function classifyRankGap(rankGap, rushLimit, stableLimit) {
  if (rankGap <= 0) return "冲";
  if (rankGap <= stableLimit) return "稳";
  return "保";
}

function updateThresholdHelp(rank) {
  const studentRank = Number(rank);
  const rush = Number($("rushInput").value || 500);
  const stable = Number($("stableInput").value || 2000);
  if (!studentRank || Number.isNaN(studentRank)) {
    $("thresholdHelp").textContent = "位次数字越小越靠前。位次差 = 院校去年最低位次 - 你的位次。";
    return;
  }
  const rushMin = Math.max(1, studentRank - rush);
  const stableMax = studentRank + stable;
  $("thresholdHelp").innerHTML = `
    位次差 = 院校去年最低位次 - 你的位次。<br>
    你约 ${studentRank.toLocaleString()} 名时：
    <strong>冲</strong>：${rushMin.toLocaleString()}-${studentRank.toLocaleString()}；
    <strong>稳</strong>：${(studentRank + 1).toLocaleString()}-${stableMax.toLocaleString()}；
    <strong>保</strong>：≥ ${(stableMax + 1).toLocaleString()}。
  `;
}

function buildRecommendations() {
  const parsed = parseNaturalLanguage($("nlInput").value.trim());
  const score = parsed.score || Number($("scoreInput").value || 623);
  const rankInfo = scoreToRank(score);
  const studentRank = Number(rankInfo.cum_rank);
  const rush = Number($("rushInput").value || 500);
  const stable = Number($("stableInput").value || 2000);
  const filters = currentFilters(parsed);
  const groups = { 冲: [], 稳: [], 保: [] };

  for (const source of state.raw.cards) {
    if (!source.min_rank || !matchFilters(source, filters)) continue;
    const rankGap = Number(source.min_rank) - studentRank;
    if (rankGap < -rush) continue;
    const riskLevel = classifyRankGap(rankGap, rush, stable);
    const card = { ...source, rank_gap: rankGap, risk_level: riskLevel };
    groups[riskLevel].push(card);
  }
  for (const key of Object.keys(groups)) {
    groups[key].sort((a, b) => Math.abs(a.rank_gap) - Math.abs(b.rank_gap));
  }
  return {
    rank_info: rankInfo,
    parsed_query: parsed,
    counts: { 冲: groups["冲"].length, 稳: groups["稳"].length, 保: groups["保"].length },
    groups,
  };
}

async function loadRecommendations() {
  $("cardList").innerHTML = `<div class="empty">正在读取数据...</div>`;
  $("searchButton").disabled = true;
  $("searchButton").textContent = "查询中...";
  try {
    state.data = buildRecommendations();
    if (state.data.parsed_query?.score) $("scoreInput").value = state.data.parsed_query.score;
    $("rankText").textContent = Number(state.data.rank_info.cum_rank).toLocaleString();
    updateThresholdHelp(Number(state.data.rank_info.cum_rank));
    $("countRush").textContent = state.data.counts["冲"] || 0;
    $("countStable").textContent = state.data.counts["稳"] || 0;
    $("countSafe").textContent = state.data.counts["保"] || 0;
    const total = Object.values(state.data.counts).reduce((sum, n) => sum + Number(n || 0), 0);
    $("totalCount").textContent = `${total} 个专业组`;
    updateParsedText();
    renderCards();
  } catch (error) {
    $("cardList").innerHTML = `<div class="empty">${escapeHtml(error.message)}</div>`;
  } finally {
    $("searchButton").disabled = false;
    $("searchButton").textContent = "查询推荐";
  }
}

function updateParsedText() {
  const q = $("nlInput").value.trim();
  if (!q) {
    $("parsedText").textContent = "识别结果会显示在这里";
    return;
  }
  const parsed = parseNaturalLanguage(q);
  if (parsed.score) $("scoreInput").value = parsed.score;
  $("parsedText").textContent = parsed.recognized.length ? `识别到：${parsed.recognized.join("；")}` : "没有识别到明确条件，可换一种说法";
}

function renderCards() {
  const items = state.data?.groups?.[state.activeLevel] || [];
  const visible = items.slice(0, 120);
  if (!visible.length) {
    $("cardList").innerHTML = `<div class="empty">当前条件下暂无 ${state.activeLevel} 档专业组。</div>`;
    return;
  }

  $("cardList").innerHTML = visible
    .map((item, index) => {
      const cls = levelClass(item.risk_level);
      const riskWarning = getGroupRiskWarning(item);
      const warning = riskWarning ? `<div class="warning">${escapeHtml(riskWarning)}</div>` : "";
      const tags = [item.subject_requirement, item.admission_tags].filter(Boolean).map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`).join("");
      return `
        <article class="school-card" data-index="${index}">
          <div class="card-head">
            <div class="card-meta">
              <span class="school-name">${escapeHtml(item.school_name)}</span>
              <span class="tag">${escapeHtml(item.major_group_code)}</span>
              <span class="tag level-tag ${cls}">${escapeHtml(item.risk_level)}</span>
              ${tags}
            </div>
            <div class="rank-gap ${cls}">${formatRankGap(item.rank_gap)}</div>
          </div>
          <div class="major-line">${escapeHtml(item.major_group_name || "")} · ${escapeHtml(item.major_names || "")}</div>
          <div class="card-meta">
            <span>去年线 ${escapeHtml(item.min_score)} / ${escapeHtml(item.min_rank)}</span>
            <span>计划 ${escapeHtml(item.plan_count ?? "暂无")}</span>
            <span>专业 ${escapeHtml(item.major_count)}</span>
          </div>
          ${warning}
          <div class="card-actions">
            <button class="card-button" data-action="add" data-index="${index}">加入志愿表</button>
          </div>
        </article>
      `;
    })
    .join("");
}

function showDetail(item) {
  state.selectedCard = item;
  const chart = renderTrend(item.history || []);
  const volunteer = getVolunteerByKey(item.key);
  const selectedMajors = volunteer?.selected_majors || [];
  const selectedKeys = new Set(selectedMajors.map((major) => major.choice_key));
  const canPickMajors = Boolean(volunteer);
  const majors = (item.major_items || [])
    .slice(0, 80)
    .map((m, index) => {
      const key = majorKey(m, index);
      const selected = selectedKeys.has(key);
      const disabled = !selected && selectedMajors.length >= MAX_MAJOR_CHOICES;
      const action = selected ? "remove-major" : "add-major";
      const label = selected ? "移除" : "加入";
      const button = canPickMajors
        ? `<button class="major-action ${selected ? "selected" : ""}" data-action="${action}" data-major-index="${index}" ${disabled ? "disabled" : ""}>${label}</button>`
        : "";
      const majorRiskWarning = getMajorRiskWarning(m);
      const majorWarning = majorRiskWarning ? `<div class="major-warning">${escapeHtml(majorRiskWarning)}</div>` : "";
      return `
      <div class="major-item ${selected ? "selected" : ""}">
        <div class="major-item-head">
          <strong>${escapeHtml(m.source_major_seq || m.major_seq || "-")}</strong>
          ${button}
        </div>
        <div>${escapeHtml(m.major_name)}</div>
        <div>计划 ${escapeHtml(m.plan_count ?? "暂无")} · 学科 ${escapeHtml(m.discipline_eval_4th || "暂无")}</div>
        ${majorWarning}
      </div>
    `;
    })
    .join("");

  $("detailBox").innerHTML = `
    <div class="detail-title">${escapeHtml(item.school_name)}</div>
    <div class="detail-subtitle">${escapeHtml(item.major_group_code)} · ${escapeHtml(item.subject_requirement)} · ${escapeHtml(item.admission_tags || "普通")}</div>
    <div class="trend">${chart}</div>
    <div class="panel-title row-title">
      <span>可报专业序</span>
      <small>${canPickMajors ? `${selectedMajors.length} / ${MAX_MAJOR_CHOICES}` : "先加入志愿表"}</small>
    </div>
    <div class="major-list">${majors || '<div class="empty">暂无专业明细</div>'}</div>
  `;
}

function renderTrend(history) {
  if (!history.length) return `<div class="empty">暂无历年趋势数据</div>`;
  const width = 260;
  const height = 110;
  const pad = 20;
  const scores = history.map((h) => Number(h.min_score)).filter(Boolean);
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const span = Math.max(1, max - min);
  const points = history.map((h, i) => {
    const x = pad + (i * (width - pad * 2)) / Math.max(1, history.length - 1);
    const y = height - pad - ((Number(h.min_score) - min) * (height - pad * 2)) / span;
    return { x, y, ...h };
  });
  const polyline = points.map((p) => `${p.x},${p.y}`).join(" ");
  const dots = points.map((p) => `
      <circle cx="${p.x}" cy="${p.y}" r="3.5"></circle>
      <text x="${p.x}" y="${height - 4}" text-anchor="middle">${p.year}</text>
      <text x="${p.x}" y="${p.y - 8}" text-anchor="middle">${p.min_score}</text>
    `).join("");
  return `
    <div class="panel-title">历年投档分数线</div>
    <svg viewBox="0 0 ${width} ${height}" role="img">
      <polyline points="${polyline}" fill="none" stroke="#2563eb" stroke-width="2.5"></polyline>
      <g fill="#2563eb">${dots}</g>
    </svg>
  `;
}

function addVolunteer(item) {
  if (state.volunteers.some((v) => v.key === item.key)) return;
  if (state.volunteers.length >= MAX_VOLUNTEERS) return;
  state.volunteers.push({ ...item, selected_majors: [] });
  renderVolunteers();
  showDetail(getVolunteerByKey(item.key));
}

function toggleMajorChoice(card, majorIndex, shouldAdd) {
  const volunteer = getVolunteerByKey(card.key);
  if (!volunteer) return;
  const major = card.major_items?.[majorIndex];
  if (!major) return;
  const choice_key = majorKey(major, majorIndex);
  const selected = volunteer.selected_majors || [];
  if (shouldAdd) {
    if (selected.length >= MAX_MAJOR_CHOICES || selected.some((item) => item.choice_key === choice_key)) return;
    selected.push({ ...major, choice_key });
  } else {
    volunteer.selected_majors = selected.filter((item) => item.choice_key !== choice_key);
  }
  if (shouldAdd) volunteer.selected_majors = selected;
  renderVolunteers();
  showDetail(volunteer);
}

function renderVolunteers() {
  $("volunteerCount").textContent = `${state.volunteers.length} / ${MAX_VOLUNTEERS}`;
  $("volunteerList").innerHTML = state.volunteers.map((item, index) => `
      <div class="volunteer-item ${levelClass(item.risk_level)}" draggable="true" data-index="${index}">
        <strong>${index + 1}</strong>
        <div>
          <div>${escapeHtml(item.school_name)} ${escapeHtml(item.major_group_code)} <span class="tag level-tag ${levelClass(item.risk_level)}">${escapeHtml(item.risk_level)}</span></div>
          <small>专业序 ${escapeHtml((item.selected_majors || []).length)} / ${MAX_MAJOR_CHOICES}</small>
        </div>
        <button data-remove="${index}" title="移除">×</button>
      </div>
    `).join("");
  updateGradientTip();
}

function updateGradientTip() {
  const counts = { 冲: 0, 稳: 0, 保: 0 };
  for (const item of state.volunteers) counts[item.risk_level] = (counts[item.risk_level] || 0) + 1;
  let tip = `当前：冲 ${counts["冲"]}、稳 ${counts["稳"]}、保 ${counts["保"]}。`;
  if (counts["冲"] > counts["稳"] + counts["保"]) tip += " 冲志愿偏多，建议增加稳/保。";
  else if (state.volunteers.length && counts["保"] === 0) tip += " 暂无保底志愿，建议补充。";
  else tip += " 梯度初步合理。";
  $("gradientTip").textContent = tip;
}

function buildExportRows() {
  return state.volunteers.map((item, index) => {
    const selectedMajors = item.selected_majors || [];
    const majorColumns = {};
    for (let i = 0; i < MAX_MAJOR_CHOICES; i += 1) {
      majorColumns[`selected_major_${i + 1}`] = selectedMajors[i] ? formatMajorChoice(selectedMajors[i]) : "";
    }
    const row = {
      ...item,
      ...majorColumns,
      order: index + 1,
      selected_major_count: selectedMajors.length,
      risk_warning: formatSelectedMajorWarnings(selectedMajors),
    };
    return Object.fromEntries(EXPORT_COLUMNS.map(([key, label]) => [label, row[key] ?? ""]));
  });
}

function exportExcelFallback(rows) {
  const headers = EXPORT_COLUMNS.map(([, label]) => label);
  const table = `
    <table>
      <thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join("")}</tr></thead>
      <tbody>
        ${rows.map((row) => `<tr>${headers.map((header) => `<td>${escapeHtml(row[header])}</td>`).join("")}</tr>`).join("")}
      </tbody>
    </table>
  `;
  const blob = new Blob(["\ufeff" + table], { type: "application/vnd.ms-excel;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "湖北物理类志愿表.xls";
  a.click();
  URL.revokeObjectURL(url);
}

function exportExcel() {
  const rows = buildExportRows();
  if (!rows.length) return;
  exportExcelFallback(rows);
}

function bindEvents() {
  $("searchButton").addEventListener("click", loadRecommendations);
  $("saveStudentButton").addEventListener("click", () => {
    saveCurrentStudent();
    loadRecommendations();
  });
  $("deleteStudentButton").addEventListener("click", deleteCurrentStudent);
  $("studentNameInput").addEventListener("change", (event) => {
    selectStudentByName(event.target.value);
    loadRecommendations();
  });
  $("scoreInput").addEventListener("keydown", (event) => {
    if (event.key === "Enter") loadRecommendations();
  });
  $("scoreInput").addEventListener("change", saveCurrentStudent);
  $("clearTagButton").addEventListener("click", () => {
    state.includeTags.clear();
    state.excludeTags.clear();
    updateTagControls();
    loadRecommendations();
  });
  $("tagChips").addEventListener("click", (event) => {
    const button = event.target.closest("button[data-mode]");
    const row = event.target.closest(".tag-filter");
    if (!button || !row) return;
    const tag = row.dataset.tag;
    const targetSet = button.dataset.mode === "include" ? state.includeTags : state.excludeTags;
    const otherSet = button.dataset.mode === "include" ? state.excludeTags : state.includeTags;
    if (targetSet.has(tag)) targetSet.delete(tag);
    else {
      targetSet.add(tag);
      otherSet.delete(tag);
    }
    updateTagControls();
    loadRecommendations();
  });
  $("groupTabs").addEventListener("click", (event) => {
    const tab = event.target.closest(".group-tab");
    if (!tab) return;
    document.querySelectorAll(".group-tab").forEach((el) => el.classList.remove("active"));
    tab.classList.add("active");
    state.activeLevel = tab.dataset.level;
    renderCards();
  });
  $("cardList").addEventListener("click", (event) => {
    const cardEl = event.target.closest(".school-card");
    if (!cardEl) return;
    const item = state.data.groups[state.activeLevel][Number(cardEl.dataset.index)];
    if (event.target.dataset.action === "add") {
      event.stopPropagation();
      addVolunteer(item);
      return;
    }
    showDetail(item);
  });
  $("detailBox").addEventListener("click", (event) => {
    const button = event.target.closest(".major-action");
    if (!button || !state.selectedCard) return;
    const majorIndex = Number(button.dataset.majorIndex);
    toggleMajorChoice(state.selectedCard, majorIndex, button.dataset.action === "add-major");
  });
  $("volunteerList").addEventListener("click", (event) => {
    const remove = event.target.dataset.remove;
    if (remove !== undefined) {
      const [removed] = state.volunteers.splice(Number(remove), 1);
      renderVolunteers();
      if (state.selectedCard?.key === removed.key) {
        $("detailBox").innerHTML = `<div class="empty">点击中间卡片查看详情</div>`;
        state.selectedCard = null;
      }
      return;
    }
    const item = event.target.closest(".volunteer-item");
    if (!item) return;
    showDetail(state.volunteers[Number(item.dataset.index)]);
  });
  let dragIndex = null;
  $("volunteerList").addEventListener("dragstart", (event) => {
    const item = event.target.closest(".volunteer-item");
    if (!item) return;
    dragIndex = Number(item.dataset.index);
  });
  $("volunteerList").addEventListener("dragover", (event) => event.preventDefault());
  $("volunteerList").addEventListener("drop", (event) => {
    event.preventDefault();
    const item = event.target.closest(".volunteer-item");
    if (!item || dragIndex === null) return;
    const dropIndex = Number(item.dataset.index);
    const [moved] = state.volunteers.splice(dragIndex, 1);
    state.volunteers.splice(dropIndex, 0, moved);
    dragIndex = null;
    renderVolunteers();
  });
  $("exportButton").addEventListener("click", exportExcel);
}

loadStudents();
bindEvents();
loadStaticData().then(loadRecommendations).catch((error) => {
  $("cardList").innerHTML = `<div class="empty">数据加载失败：${escapeHtml(error.message)}</div>`;
});
