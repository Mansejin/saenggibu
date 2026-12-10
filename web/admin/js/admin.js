(() => {
  "use strict";

  const TOKEN_KEY = "sgb_admin_token";
  const DRAFTS_KEY = "sgb_generated_drafts";
  const configuredBase = (document.body.dataset.apiBase || "").replace(/\/$/, "");
  const API_BASE = configuredBase || window.location.origin;
  const ASSETS_BASE = (document.body.dataset.assetsBase || "").replace(/\/$/, "");

  const FILE_RULES = {
    samplesFile: {
      exts: [".json", ".tsv", ".csv", ".xlsx", ".docx"],
      label: "xlsx, docx, tsv, csv, json",
    },
    studentsFile: {
      exts: [".tsv", ".csv", ".txt", ".xlsx"],
      label: "tsv, csv, xlsx",
    },
    aiStudentFile: {
      exts: [".txt", ".tsv", ".csv", ".docx", ".xlsx", ".pdf", ".hwp"],
      label: "txt, tsv, csv, docx, xlsx 등",
    },
  };

  function fileExtension(name) {
    const dot = name.lastIndexOf(".");
    return dot >= 0 ? name.slice(dot).toLowerCase() : "";
  }

  function validateFiles(files, inputId) {
    const rule = FILE_RULES[inputId];
    if (!rule) return { ok: true, valid: [...files], rejected: [] };

    const valid = [];
    const rejected = [];
    for (const file of files) {
      const ext = fileExtension(file.name);
      if (rule.exts.includes(ext)) valid.push(file);
      else rejected.push(file);
    }
    return { ok: rejected.length === 0, valid, rejected, rule };
  }

  function formatRejectedNames(files) {
    return files.map((f) => f.name).join(", ");
  }

  function isLocalAdminHost() {
    const host = window.location.hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
  }

  function initDevOnlyUi() {
    const show = isLocalAdminHost();
    document.querySelectorAll(".admin-dev-only").forEach((el) => {
      el.hidden = !show;
    });
  }

  function assetUrl(path) {
    const clean = path.replace(/^\//, "");
    return ASSETS_BASE ? `${ASSETS_BASE}/${clean}` : clean;
  }

  function filePickerEmptyLabel(inputId) {
    if (inputId === "samplesFile") return "xlsx, docx, tsv";
    if (inputId === "studentsFile") return "tsv, csv, xlsx";
    const rule = FILE_RULES[inputId];
    return rule ? `${rule.label} · 파일 선택` : "선택된 파일 없음";
  }

  function setupFilePickers() {
    document.querySelectorAll("[data-file-trigger]").forEach((btn) => {
      const inputId = btn.getAttribute("data-file-trigger");
      const input = document.getElementById(inputId);
      const nameEl = document.getElementById(`${inputId}Name`);
      if (!input) return;

      btn.addEventListener("click", () => input.click());

      input.addEventListener("change", () => {
        const files = input.files ? [...input.files] : [];
        if (inputId === "samplesFile" && files.length) {
          document.getElementById("importSamplesForm")?.requestSubmit();
        }
        if (!nameEl) return;

        if (!files.length) {
          nameEl.textContent = filePickerEmptyLabel(inputId);
          nameEl.classList.remove("has-file", "is-invalid");
          return;
        }

        const check = validateFiles(files, inputId);
        if (check.rejected.length) {
          nameEl.textContent = `지원 안 함: ${formatRejectedNames(check.rejected)}`;
          nameEl.classList.add("is-invalid");
          nameEl.classList.remove("has-file");
          showToast(`지원하지 않는 형식입니다. (${check.rule.label})`);
          input.value = "";
          return;
        }

        nameEl.classList.remove("is-invalid");
        nameEl.classList.add("has-file");
        if (files.length === 1) {
          nameEl.textContent = files[0].name;
        } else {
          nameEl.textContent = `${files.length}개 파일 선택됨`;
        }
      });
    });

    document.querySelectorAll(".admin-sample-links a[href^='samples/']").forEach((link) => {
      const href = link.getAttribute("href");
      if (href) link.setAttribute("href", assetUrl(href));
    });
  }

  const gate = document.getElementById("adminGate");
  const app = document.getElementById("adminApp");
  const loginForm = document.getElementById("loginForm");
  const loginError = document.getElementById("loginError");
  const logoutBtn = document.getElementById("logoutBtn");
  const toast = document.getElementById("toast");

  let currentStudentId = null;
  let currentStudentData = null;
  let lastTabBeforeDetail = "review";
  // 검토 화면 이전·다음 이동 순서 (목록에 보이는 순서)
  const detailOrder = { review: [], students: [] };
  let detailSnapshot = "";
  let selectedSampleIds = new Set();
  let selectedStudentIds = new Set();
  let selectedReviewIds = new Set();
  let inspectReportCache = new Map();
  let currentInspectReport = null;
  const INSPECT_STATUS_LABEL = {
    fail: "확인 필요",
    warn: "주의",
    ok: "통과",
    pending: "미검사",
  };

  const NEIS_BYTE_LIMITS = {
    행발: { hardMax: 900, warnMax: 850 },
    세특: { hardMax: 1500, warnMax: 1400 },
    창체: { hardMax: 1500, warnMax: 1400 },
  };

  const NEIS_MATH_SYMBOLS = /[\+\-\*\/=<>∞∑∏∫√∂∆πθΩαβγδεζηλμνξοπρστυφχψω·]/g;
  const NEIS_OTHER_SYMBOLS = /[‘’“”]/g;
  const NEIS_GENERAL_SPECIAL = /[\{\}\[\]\/?.,;:|\)*~`!^\-_+<>@\#$%&\\\=\(\'\"]/g;
  const NEIS_HANGUL = /[ㄱ-ㅎ|ㅏ-ㅣ|가-힣]/g;

  function neisCounterNormalize(text) {
    let content = String(text ?? "");
    if (content === "\n" && content.startsWith("\n")) {
      content = content.slice(1);
    }
    if (content !== "\n" && content.endsWith("\n")) {
      content = content.slice(0, -1);
    }
    return content;
  }

  function neisCounterByteLen(text) {
    const content = neisCounterNormalize(text);
    const english = content
      .replace(NEIS_HANGUL, "")
      .replace(/[0-9]/g, "")
      .replace(NEIS_MATH_SYMBOLS, "")
      .replace(NEIS_GENERAL_SPECIAL, "")
      .replace(/\s/g, "")
      .replace(NEIS_OTHER_SYMBOLS, "");

    const korean = content
      .replace(/[a-zA-Z]/g, "")
      .replace(/[0-9]/g, "")
      .replace(NEIS_MATH_SYMBOLS, "")
      .replace(NEIS_GENERAL_SPECIAL, "")
      .replace(/\s/g, "")
      .replace(NEIS_OTHER_SYMBOLS, "");

    const number = content
      .replace(/[a-zA-Z]/g, "")
      .replace(NEIS_HANGUL, "")
      .replace(NEIS_MATH_SYMBOLS, "")
      .replace(NEIS_GENERAL_SPECIAL, "")
      .replace(/\s/g, "")
      .replace(NEIS_OTHER_SYMBOLS, "");

    const onebyteSpecial = content
      .replace(/[a-zA-Z]/g, "")
      .replace(NEIS_HANGUL, "")
      .replace(/[0-9]/g, "")
      .replace(/[\n\t\r\s]/g, "");

    const threebyteSpecial = content
      .replace(/[a-zA-Z]/g, "")
      .replace(NEIS_HANGUL, "")
      .replace(/[0-9]/g, "")
      .replace(NEIS_MATH_SYMBOLS, "")
      .replace(NEIS_GENERAL_SPECIAL, "")
      .replace(/[\n\t\r\s]/g, "")
      .replace(NEIS_OTHER_SYMBOLS, "");

    const space = content
      .replace(/[a-zA-Z]/g, "")
      .replace(NEIS_HANGUL, "")
      .replace(/[0-9]/g, "")
      .replace(NEIS_MATH_SYMBOLS, "")
      .replace(NEIS_GENERAL_SPECIAL, "")
      .replace(NEIS_OTHER_SYMBOLS, "")
      .replace(/[^\s]/g, "")
      .replace(/[\n\r]/g, "");

    const line = content
      .replace(/[a-zA-Z]/g, "")
      .replace(NEIS_HANGUL, "")
      .replace(NEIS_GENERAL_SPECIAL, "")
      .replace(/[0-9]/g, "")
      .replace(NEIS_MATH_SYMBOLS, "")
      .replace(/[^\n]/g, "")
      .replace(NEIS_OTHER_SYMBOLS, "");

    return (
      english.length +
      korean.length * 3 +
      number.length +
      onebyteSpecial.length +
      threebyteSpecial.length * 3 +
      space.length +
      line.length * 2
    );
  }

  function neisCounterStats(text) {
    const content = neisCounterNormalize(text);
    return {
      withoutSpaces: content.replace(/(\r\n\t|\n|\r\t)/g, "").replace(/ /g, "").length,
      withSpaces: content.length,
      bytes: neisCounterByteLen(text),
    };
  }

  function fieldByteLimits(sectionKey) {
    if (sectionKey === "행발") return NEIS_BYTE_LIMITS.행발;
    if (sectionKey.startsWith("세특:")) return NEIS_BYTE_LIMITS.세특;
    if (sectionKey.startsWith("창체:")) return NEIS_BYTE_LIMITS.창체;
    return NEIS_BYTE_LIMITS.창체;
  }

  function measureFieldVolume(text, sectionKey) {
    void sectionKey;
    return neisCounterStats(text).bytes;
  }

  function formatFieldVolume(stats) {
    return `공백 제외 ${stats.withoutSpaces}자, 공백 포함 ${stats.withSpaces}자, ${stats.bytes}바이트`;
  }

  function inspectBadgeHtml(studentId, report = null) {
    const cached = report || inspectReportCache.get(studentId);
    if (!cached) {
      return `<span class="admin-inspect-badge pending">${INSPECT_STATUS_LABEL.pending}</span>`;
    }
    if (cached.status === "fail") {
      return `<span class="admin-inspect-badge fail">${INSPECT_STATUS_LABEL.fail} ${cached.error_count}</span>`;
    }
    if (cached.status === "warn") {
      return `<span class="admin-inspect-badge warn">${INSPECT_STATUS_LABEL.warn} ${cached.warning_count}</span>`;
    }
    return `<span class="admin-inspect-badge ok">${INSPECT_STATUS_LABEL.ok}</span>`;
  }

  function inspectIssueClass(severity) {
    if (severity === "error") return "issue-error";
    if (severity === "warning") return "issue-warning";
    return "issue-info";
  }

  function inspectChecklistIcon(status) {
    if (status === "pass") return "✓";
    if (status === "warn") return "!";
    if (status === "fail") return "✕";
    if (status === "skip") return "—";
    return "…";
  }

  function renderInspectChecklistHtml(checklist) {
    if (!checklist?.length) return "";
    const items = checklist
      .map((item) => {
        const title = item.issue_count > 0 ? `${item.label}: ${item.message}` : item.label;
        return `<li class="admin-inspect-pill status-${item.status}" title="${escapeAttr(title)}">
          <span class="admin-inspect-check-icon" aria-hidden="true">${inspectChecklistIcon(item.status)}</span>
          <span>${escapeHtml(item.label)}</span>
        </li>`;
      })
      .join("");
    return `<ul class="admin-inspect-pills" aria-label="검사 항목">${items}</ul>`;
  }

  const INSPECT_BUSY_LABELS = [
    "NEIS 용량(바이트)",
    "금지 표현",
    "과장·비교·단정",
    "실명 노출",
    "문장 반복",
  ];
  let inspectBusyTimer = null;

  function renderBusyInspectChecklist(activeIndex = -1) {
    const el = document.getElementById("busyChecklist");
    if (!el) return;
    el.hidden = false;
    el.innerHTML = INSPECT_BUSY_LABELS.map((label, index) => {
      let status = "pending";
      if (index < activeIndex) status = "pass";
      else if (index === activeIndex) status = "active";
      return `<li class="admin-busy-check-item status-${status}">
        <span class="admin-inspect-check-icon" aria-hidden="true">${inspectChecklistIcon(status === "pass" ? "pass" : status === "active" ? "pending" : "pending")}</span>
        <span>${escapeHtml(label)}</span>
      </li>`;
    }).join("");
  }

  function startInspectBusyAnimation() {
    if (inspectBusyTimer) clearInterval(inspectBusyTimer);
    let step = 0;
    renderBusyInspectChecklist(0);
    inspectBusyTimer = setInterval(() => {
      step = (step + 1) % (INSPECT_BUSY_LABELS.length + 1);
      renderBusyInspectChecklist(step >= INSPECT_BUSY_LABELS.length ? INSPECT_BUSY_LABELS.length : step);
    }, 520);
  }

  function stopInspectBusyAnimation() {
    if (inspectBusyTimer) {
      clearInterval(inspectBusyTimer);
      inspectBusyTimer = null;
    }
    const el = document.getElementById("busyChecklist");
    if (el) {
      el.hidden = true;
      el.innerHTML = "";
    }
  }

  function formatInspectSummaryToast(summary) {
    const parts = [];
    if (summary.total) {
      parts.push(`검사 ${summary.total}명`);
      parts.push(`통과 ${summary.ok}`);
      parts.push(`주의 ${summary.warn}`);
      parts.push(`${INSPECT_STATUS_LABEL.fail} ${summary.fail}`);
    } else {
      parts.push("새로 검사한 작성본 없음");
    }
    if (summary.skipped_ok) parts.push(`이미 통과 ${summary.skipped_ok}명 건너뜀`);
    if (summary.skipped_empty) parts.push(`작성본 없음 ${summary.skipped_empty}명`);
    return `검사 완료 · ${parts.join(" · ")}`;
  }

  function renderInspectSummary(report, containerId = "detailIssues") {
    const box = document.getElementById(containerId);
    if (!box) return;
    if (!report) {
      box.hidden = true;
      box.innerHTML = "";
      return;
    }
    box.hidden = false;
    const checklistHtml = renderInspectChecklistHtml(report.checklist);
    const issuesHtml = report.issues?.length
      ? `<ul class="admin-inspect-issues">${report.issues
          .map((issue) => {
            const detail = issue.detail ? ` <span class="admin-muted">(${escapeHtml(issue.detail)})</span>` : "";
            return `<li class="${inspectIssueClass(issue.severity)} inspect-issue-jump" role="button" tabindex="0" data-section="${escapeAttr(issue.section)}" data-offset="${issue.offset ?? ""}" data-detail="${escapeAttr(issue.detail || "")}">
          <span class="issue-section">${escapeHtml(issue.section)}</span>${escapeHtml(issue.message)}${detail}
        </li>`;
          })
          .join("")}</ul>`
      : `<p class="admin-muted admin-inspect-ok-note">세부 검토 사항이 없습니다. 위 항목을 모두 통과했습니다.</p>`;
    box.innerHTML = `
      <div class="admin-inspect-summary-bar">
        <h3>검사 결과 ${inspectBadgeHtml(report.student_id, report)}</h3>
        ${checklistHtml}
      </div>
      ${issuesHtml}`;
    box.querySelectorAll(".inspect-issue-jump").forEach((item) => {
      item.addEventListener("click", () => {
        const section = item.dataset.section;
        const issue = {
          offset: item.dataset.offset ? Number(item.dataset.offset) : null,
          detail: item.dataset.detail || "",
        };
        focusInspectField(section, issue);
      });
    });
  }

  function renderFieldIssues(report) {
    const bySection = new Map();
    for (const issue of report?.issues || []) {
      if (!bySection.has(issue.section)) bySection.set(issue.section, []);
      bySection.get(issue.section).push(issue);
    }
    document.querySelectorAll(".inspect-field-issues").forEach((list) => {
      const section = list.dataset.for;
      const issues = bySection.get(section) || [];
      if (!issues.length) {
        list.innerHTML = "";
        return;
      }
      list.innerHTML = issues
        .map(
          (issue) =>
            `<li class="${inspectIssueClass(issue.severity)} inspect-issue-clickable" role="button" tabindex="0" data-section="${escapeAttr(section)}" data-offset="${issue.offset ?? ""}" data-detail="${escapeAttr(issue.detail || "")}">${escapeHtml(issue.message)}</li>`
        )
        .join("");
      list.querySelectorAll(".inspect-issue-clickable").forEach((item) => {
        item.addEventListener("click", () => {
          const issue = {
            offset: item.dataset.offset ? Number(item.dataset.offset) : null,
            detail: item.dataset.detail || "",
          };
          focusInspectField(section, issue);
        });
      });
    });
  }

  function updateDetailCharCounts(report = currentInspectReport) {
    document.querySelectorAll("#detailEditor .detail-field").forEach((textarea) => {
      const section = textarea.dataset.key;
      if (!section) return;
      const counter = document.querySelector(`.inspect-char-count[data-for="${CSS.escape(section)}"]`);
      if (!counter) return;
      const stats = neisCounterStats(textarea.value);
      counter.textContent = formatFieldVolume(stats);
      counter.classList.remove("is-warn", "is-error");
      const sectionIssues = (report?.issues || []).filter((issue) => issue.section === section);
      if (sectionIssues.some((issue) => issue.severity === "error")) {
        counter.classList.add("is-error");
      } else if (sectionIssues.some((issue) => issue.severity === "warning")) {
        counter.classList.add("is-warn");
      } else {
        const limits = fieldByteLimits(section);
        if (stats.bytes > limits.hardMax) counter.classList.add("is-error");
        else if (stats.bytes > limits.warnMax) counter.classList.add("is-warn");
      }
    });
  }

  function bindDetailEditorInspectEvents() {
    document.querySelectorAll("#detailEditor .detail-field").forEach((textarea) => {
      textarea.addEventListener("input", () => updateDetailCharCounts());
    });
  }

  async function inspectStudents(ids = null) {
    const data = await api("/api/students");
    let students = mergeStudentsWithDrafts(data.students || []);
    if (ids?.length) {
      const idSet = new Set(ids);
      students = students.filter((student) => idSet.has(student.id));
    }
    const candidates = students.filter((student) => Object.keys(student.generated || {}).length);
    const skipOkIds = candidates
      .filter((student) => inspectReportCache.get(student.id)?.status === "ok")
      .map((student) => student.id);
    const items = candidates.map((student) => ({
      id: student.id,
      name: student.name || "",
      label: studentLabel(student),
      generated: student.generated || {},
    }));
    const body = { items, skip_ok_ids: skipOkIds };
    if (ids?.length) body.ids = ids;
    const result = await api("/api/inspect/batch", { method: "POST", body });
    for (const report of result.reports || []) {
      if (report.student_id) inspectReportCache.set(report.student_id, report);
    }
    return result;
  }

  async function inspectCurrentStudent({ generated = null } = {}) {
    if (!currentStudentId) return null;
    const body = {};
    const editorGenerated = generated ?? collectGeneratedFromEditor();
    if (Object.keys(editorGenerated || {}).length) {
      body.generated = editorGenerated;
    }
    const report = await api(`/api/students/${currentStudentId}/inspect`, {
      method: "POST",
      body,
    });
    inspectReportCache.set(currentStudentId, report);
    currentInspectReport = report;
    return report;
  }

  async function runInspectBatch(ids = null) {
    const stop = startBusy("생기부 검사", "작성본을 기재요령 기준으로 점검합니다.", "항목별로 순차 검사합니다.", {
      showModel: false,
      showInspectChecklist: true,
    });
    startInspectBusyAnimation();
    try {
      const data = await inspectStudents(ids);
      const { summary } = data;
      showToast(formatInspectSummaryToast(summary || {}));
      await loadReviewList();
      if (currentStudentId && inspectReportCache.has(currentStudentId)) {
        currentInspectReport = inspectReportCache.get(currentStudentId);
        renderInspectSummary(currentInspectReport);
        renderFieldIssues(currentInspectReport);
        updateDetailCharCounts(currentInspectReport);
      }
      return data;
    } catch (error) {
      showToast(error.message || "검사 실패");
      return null;
    } finally {
      stopInspectBusyAnimation();
      stop();
    }
  }

  function sectionSubjectFromKey(key) {
    const colon = key.indexOf(":");
    return colon >= 0 ? key.slice(colon + 1) : key;
  }

  function focusInspectField(sectionKey, issue = null) {
    const field = document.querySelector(`#detailEditor .inspect-field[data-field-key="${CSS.escape(sectionKey)}"]`);
    const textarea = field?.querySelector(".detail-field");
    if (!field || !textarea) return;
    document.querySelectorAll("#detailEditor .inspect-field").forEach((el) => el.classList.remove("inspect-field-active"));
    field.classList.add("inspect-field-active", "inspect-field-highlight");
    field.scrollIntoView({ behavior: "smooth", block: "center" });
    textarea.focus();
    if (issue?.offset != null && issue.detail) {
      const start = Number(issue.offset);
      const len = String(issue.detail).length || 8;
      try {
        textarea.setSelectionRange(start, start + len);
      } catch {
        /* ignore */
      }
    }
    window.setTimeout(() => field.classList.remove("inspect-field-highlight"), 1400);
  }

  let busyTimer = null;
  let busyStartedAt = 0;
  let systemInfo = {
    gemini_model: "",
    gemini_model_pro: "",
  };
  let privacySettings = { store_generated: false, encrypt_data: true, mask_pii: true };
  let usageLine = "";
  const writingTipsCache = new Map();
  let curriculumTimer = null;

  const busyOverlay = document.getElementById("busyOverlay");
  const busyTitle = document.getElementById("busyTitle");
  const busyMessage = document.getElementById("busyMessage");
  const busyModel = document.getElementById("busyModel");
  const busyHint = document.getElementById("busyHint");
  const busyElapsed = document.getElementById("busyElapsed");

  function formatUserError(error) {
    const raw = String(error?.message || error || "").trim();
    if (!raw) return "요청 처리 중 오류가 발생했습니다.";

    const lowered = raw.toLowerCase();
    if (lowered.includes("high demand") || lowered.includes("과부하")) {
      return "AI 모델이 일시적으로 과부하 상태입니다. 1~2분 후 다시 시도해 주세요.";
    }
    if (lowered.includes("분당") || lowered.includes("per minute") || lowered.includes("too many requests")) {
      return "요청이 너무 빠릅니다 (분당 호출 제한). 1~2분 후 다시 시도해 주세요.";
    }
    if (lowered.includes("resource_exhausted") || lowered.includes("resource has been exhausted")) {
      return "AI 모델 일시 제한입니다. 잠시 후 다시 시도해 주세요.";
    }
    if (lowered.includes("quota") && (lowered.includes("월간") || lowered.includes("monthly"))) {
      return "AI 사용 한도에 도달했을 수 있습니다. BAZE 사용량을 확인해 주세요.";
    }
    if (lowered.includes("이번 달 무료 작성 한도")) {
      return raw;
    }
    if (lowered.includes("503") || lowered.includes("unavailable")) {
      return "AI 서비스를 일시적으로 사용할 수 없습니다. 잠시 후 다시 시도해 주세요.";
    }
    if (lowered.includes("429") || lowered.includes("too many requests")) {
      return "요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.";
    }
    if (lowered.includes("timeout") || lowered.includes("timed out") || lowered.includes("초과")) {
      return "AI 응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.";
    }
    if (lowered.includes("연결할 수 없습니다") || lowered.includes("failed to fetch")) {
      return raw;
    }
    if (raw.length > 120 || raw.includes("{") || raw.includes("error")) {
      console.warn("[sgb] API error:", raw);
      return "작성 중 오류가 발생했습니다. 잠시 후 다시 시도해 주세요.";
    }
    return raw;
  }

  let toastTimer = null;

  function showToast(message) {
    if (!toast) return;
    const text = formatUserError(message);
    if (toastTimer) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
    toast.textContent = text;
    toast.classList.add("show");
    toastTimer = setTimeout(() => {
      toast.classList.remove("show");
      toastTimer = setTimeout(() => {
        toast.textContent = "";
        toastTimer = null;
      }, 400);
    }, 4500);
  }

  function applyGeminiModels(data) {
    if (typeof data === "string") {
      if (data && data !== "—") systemInfo.gemini_model = data;
    } else if (data && typeof data === "object") {
      if (data.gemini_model_pro) systemInfo.gemini_model_pro = data.gemini_model_pro;
      if (data.gemini_model) systemInfo.gemini_model = data.gemini_model;
    }
    systemInfo.gemini_model = systemInfo.gemini_model || systemInfo.gemini_model_pro;
    refreshBusyModelDisplay();
  }

  function modelLineText() {
    const pro = systemInfo.gemini_model_pro || systemInfo.gemini_model;
    if (pro) return `작성 · ${pro}`;
    return "사용 모델 · 확인 중…";
  }

  function refreshBusyModelDisplay() {
    if (!busyModel || busyModel.hidden) return;
    busyModel.textContent = modelLineText();
  }

  async function ensureModelInfo() {
    if (systemInfo.gemini_model_pro) {
      return systemInfo.gemini_model_pro;
    }
    await loadSystemInfo().catch(() => null);
    return systemInfo.gemini_model_pro;
  }

  function setBusy(active, title = "AI 처리 중", message = "잠시만 기다려 주세요", hint = "", options = {}) {
    const { showModel = true, showInspectChecklist = false } = options;
    if (active) {
      document.body.classList.add("admin-is-busy");
      if (busyOverlay) busyOverlay.hidden = false;
      if (busyTitle) busyTitle.textContent = title;
      if (busyMessage) busyMessage.textContent = message;
      if (busyHint) busyHint.textContent = hint;
      if (busyModel) {
        busyModel.hidden = !showModel;
        refreshBusyModelDisplay();
        if (showModel && !systemInfo.gemini_model_pro) {
          ensureModelInfo();
        }
      }
      const busyChecklist = document.getElementById("busyChecklist");
      if (busyChecklist && !showInspectChecklist) {
        busyChecklist.hidden = true;
        busyChecklist.innerHTML = "";
      }
      if (busyElapsed) busyElapsed.textContent = "0초 경과";
      return;
    }
    if (busyTimer) {
      clearInterval(busyTimer);
      busyTimer = null;
    }
    stopInspectBusyAnimation();
    document.body.classList.remove("admin-is-busy");
    if (busyOverlay) busyOverlay.hidden = true;
  }

  function startBusy(title, message, hint = "응답을 기다리는 중입니다. 창을 닫지 마세요.", options = {}) {
    const { showModel = true } = options;
    busyStartedAt = Date.now();
    setBusy(true, title, message, hint, options);
    if (busyTimer) clearInterval(busyTimer);
    busyTimer = setInterval(() => {
      const sec = Math.floor((Date.now() - busyStartedAt) / 1000);
      if (busyElapsed) busyElapsed.textContent = `${sec}초 경과`;
    }, 1000);
    return () => setBusy(false);
  }

  async function withBusy(title, message, hint, fn, options = {}) {
    const stop = startBusy(title, message, hint, options);
    try {
      return await fn();
    } finally {
      stop();
    }
  }

  function buildRunDraftsPayload() {
    if (privacySettings.store_generated) return [];
    const drafts = loadDrafts();
    return Object.entries(drafts).map(([studentId, draft]) => ({
      student_id: studentId,
      generated: draft?.generated || {},
    }));
  }

  function buildRunPayload({ studentId = null, limit = null } = {}) {
    const section = getSelectedWriteSection();
    const payload = {};
    if (studentId) payload.student_id = studentId;
    if (limit) payload.limit = limit;
    const drafts = buildRunDraftsPayload();
    if (drafts.length) payload.drafts = drafts;
    if (!studentId && flowScope) {
      const [grade, classNum] = flowScope.split("-").map(Number);
      payload.grade = grade;
      payload.class_num = classNum;
    }
    const direction = document.getElementById("classDirection")?.value.trim();
    if (direction) payload.direction = direction;
    const targetField = document.getElementById("classTargetField");
    if (targetField && !targetField.hidden && section !== "전체") {
      payload.target_bytes = Number(document.getElementById("classTarget")?.value) || null;
    }
    if (section === "전체") {
      payload.all_targets = true;
      return payload;
    }
    payload.all_targets = false;
    payload.sections = [section];
    return payload;
  }

  function parseJobMessage(message = "") {
    return { phase: "write", detail: message };
  }

  function formatJobProgress(job) {
    const parts = [];
    if (job.total) parts.push(`${job.processed || 0}/${job.total}`);
    if (job.current_section) parts.push(job.current_section);
    const label = job.current_label || "";
    const { detail } = parseJobMessage(job.message || "");
    const message = detail;
    if (message && message !== "완료" && message !== "작성을 시작합니다.") {
      if (label && message.includes(label)) {
        parts.push(message);
      } else {
        if (label) parts.push(label);
        parts.push(message);
      }
    } else if (label) {
      parts.push(label);
    } else if (message) {
      parts.push(message);
    }
    return parts.join(" · ") || "작성 중...";
  }

  function updateBusyFromJob(job) {
    const message = formatJobProgress(job);
    if (busyMessage) busyMessage.textContent = message;
    if (job.gemini_model_pro || job.gemini_model) {
      applyGeminiModels(job);
    }
    const { phase: _phase } = parseJobMessage(job.message || "");
    refreshBusyModelDisplay();
    if (busyTitle) {
      busyTitle.textContent = "AI 작성 중";
    }
    if (busyHint) {
      busyHint.textContent = "응답을 기다리는 중입니다. 창을 닫지 마세요.";
    }
  }

  async function pollRunJob(jobId) {
    const intervalMs = 1200;
    while (true) {
      const job = await api(`/api/jobs/${jobId}`);
      updateBusyFromJob(job);
      if (job.status === "done" || job.status === "error") return job;
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }

  async function withAsyncRun(title, message, hint, payload) {
    await ensureModelInfo();
    const stop = startBusy(title || "AI 작성 중", message, hint, { showModel: true });
    try {
      const started = await api("/api/run/async", { method: "POST", body: payload });
      if (started.gemini_model_pro || started.gemini_model) {
        applyGeminiModels(started);
      }
      const job = await pollRunJob(started.job_id);
      if (job.status === "error") {
        throw new Error(job.message || "작성 중 오류가 발생했습니다.");
      }
      const result = job.result || {};
      persistRunResponse(result);
      const errors = job.errors?.length ? job.errors : result.errors || [];
      if (errors.length) {
        const first = formatUserError(errors[0]?.error || errors[0]?.message || "");
        const suffix = errors.length > 1 ? ` 외 ${errors.length - 1}건` : "";
        return { ...result, message: job.message, partialErrors: `${first}${suffix}` };
      }
      return { ...result, message: job.message };
    } finally {
      stop();
    }
  }

  async function loadSystemInfo(preloaded) {
    try {
      const data = preloaded || (await api("/api/auth/me"));
      applyGeminiModels(data);
      if (data.privacy) {
        privacySettings = {
          store_generated: Boolean(data.privacy.store_generated),
          encrypt_data: Boolean(data.privacy.encrypt_data),
          mask_pii: data.privacy.mask_pii !== false,
        };
      }
      updatePrivacyHint();
      return data;
    } catch {
      return null;
    }
  }

  function loadDrafts() {
    try {
      return JSON.parse(sessionStorage.getItem(DRAFTS_KEY) || "{}");
    } catch {
      return {};
    }
  }

  function saveDrafts(drafts) {
    sessionStorage.setItem(DRAFTS_KEY, JSON.stringify(drafts));
  }

  function getDraft(studentId) {
    return loadDrafts()[studentId] || null;
  }

  function setDraft(studentId, generated, status) {
    const drafts = loadDrafts();
    if (!generated || !Object.keys(generated).length) {
      delete drafts[studentId];
    } else {
      drafts[studentId] = { generated, status: status || "done" };
    }
    saveDrafts(drafts);
  }

  function removeDrafts(studentIds) {
    const drafts = loadDrafts();
    let changed = false;
    for (const id of studentIds) {
      if (drafts[id]) {
        delete drafts[id];
        changed = true;
      }
    }
    if (changed) saveDrafts(drafts);
  }

  function clearAllDrafts() {
    sessionStorage.removeItem(DRAFTS_KEY);
  }

  async function uploadBrowserDrafts() {
    if (!privacySettings.store_generated) return 0;
    const drafts = loadDrafts();
    const ids = Object.keys(drafts);
    if (!ids.length) return 0;
    let moved = 0;
    for (const id of ids) {
      const draft = drafts[id];
      try {
        if (draft?.generated && Object.keys(draft.generated).length) {
          await api(`/api/students/${encodeURIComponent(id)}`, {
            method: "PATCH",
            body: { generated: draft.generated, status: draft.status || "done" },
          });
          moved += 1;
        }
        delete drafts[id];
      } catch (error) {
        if (error?.status === 404 || /찾을 수 없습니다/.test(error?.message || "")) delete drafts[id];
      }
    }
    if (Object.keys(drafts).length) saveDrafts(drafts);
    else clearAllDrafts();
    return moved;
  }

  function mergeStudentWithDraft(student) {
    if (privacySettings.store_generated) return student;
    const draft = getDraft(student.id);
    if (!draft?.generated || !Object.keys(draft.generated).length) return student;
    return {
      ...student,
      generated: draft.generated,
      status: draft.status || student.status,
    };
  }

  function mergeStudentsWithDrafts(students) {
    return students.map(mergeStudentWithDraft);
  }

  function persistRunResponse(data) {
    if (privacySettings.store_generated || !data) return;
    if (data.mode === "single" && data.student) {
      setDraft(data.student.id, data.student.generated, data.student.status);
      return;
    }
    if (data.mode === "batch" && Array.isArray(data.results)) {
      for (const item of data.results) {
        if (item.generated) setDraft(item.id, item.generated, item.status);
      }
    }
  }

  function updatePrivacyHint() {
    const note = document.getElementById("storageNote");
    if (!note) return;
    if (!privacySettings.store_generated) {
      note.hidden = false;
      const parts = ["작성본은 이 브라우저에만 보관됩니다. 탭을 닫기 전에 엑셀로 백업하세요."];
      if (privacySettings.encrypt_data) parts.push("학생 메모는 서버에 암호화 저장됩니다.");
      note.textContent = parts.join(" ");
    } else {
      note.hidden = true;
      note.textContent = "";
    }
  }

  function renderWritingTips(el, data) {
    if (!el || !data) return;
    const section = data.section;
    const items = section?.checklist || data.common?.checklist || [];
    if (!items.length) return;
    const title = section?.title || "작성 체크리스트";
    el.innerHTML = `<details>
      <summary>${escapeHtml(title)} 체크리스트</summary>
      <ul>${items.map((item) => `<li>${escapeHtml(item)}</li>`).join("")}</ul>
    </details>`;
  }

  async function loadWritingTipsPanel(section, el) {
    if (!el) return;
    if (writingTipsCache.has(section)) {
      renderWritingTips(el, writingTipsCache.get(section));
      return;
    }
    try {
      const data = await api(`/api/guides/writing?section=${encodeURIComponent(section)}`);
      writingTipsCache.set(section, data);
      renderWritingTips(el, data);
    } catch {
      /* optional UI */
    }
  }

  async function initWritingTips() {
    const panels = document.querySelectorAll(".admin-writing-tips[data-tips-section]");
    await Promise.all(
      [...panels].map((el) => loadWritingTipsPanel(el.dataset.tipsSection, el))
    );
  }

  function scheduleCurriculumLookup() {
    if (curriculumTimer) clearTimeout(curriculumTimer);
    curriculumTimer = setTimeout(() => {
      refreshCurriculumStandards().catch(() => {});
    }, 450);
  }

  async function refreshCurriculumStandards() {
    const box = document.getElementById("curriculumStandards");
    const list = document.getElementById("curriculumStandardsList");
    const subject = document.getElementById("simpleSubject")?.value.trim();
    if (!box || !list || !subject) {
      if (box) box.hidden = true;
      return;
    }
    const params = new URLSearchParams({
      subject,
      career: document.getElementById("simpleSetukCareer")?.value.trim() || "",
      assessment_type: document.getElementById("simpleSetukAssessment")?.value.trim() || "",
      topic: document.getElementById("simpleSetukTopic")?.value.trim() || "",
      content: document.getElementById("simpleSetukContent")?.value.trim() || "",
      limit: "4",
    });
    const data = await api(`/api/curriculum/standards?${params}`);
    if (!data.resolved || !data.standards?.length) {
      box.hidden = true;
      list.innerHTML = "";
      return;
    }
    list.innerHTML = data.standards
      .map(
        (item) =>
          `<li><span class="std-code">${escapeHtml(item.code)}</span>${escapeHtml(item.text)}${
            item.unit ? ` <span class="admin-muted">(${escapeHtml(item.unit)})</span>` : ""
          }</li>`
      )
      .join("");
    box.hidden = false;
  }

  function bindCurriculumInputs() {
    for (const id of [
      "simpleSubject",
      "simpleSetukCareer",
      "simpleSetukAssessment",
      "simpleSetukTopic",
      "simpleSetukContent",
    ]) {
      document.getElementById(id)?.addEventListener("input", scheduleCurriculumLookup);
    }
  }

  function showUploadLog(elementId, lines) {
    const el = document.getElementById(elementId);
    if (!el) return;
    if (!lines.length) {
      el.hidden = true;
      el.textContent = "";
      return;
    }
    el.hidden = false;
    el.textContent = lines.join("\n");
  }

  function getToken() {
    return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function setToken(token) {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
      sessionStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
      sessionStorage.removeItem(TOKEN_KEY);
    }
  }

  function isEditableTarget(target) {
    if (!target) return false;
    const tag = target.tagName?.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || target.isContentEditable;
  }

  async function api(path, options = {}, allowRetry = true) {
    const headers = { ...(options.headers || {}) };
    const token = getToken();
    if (token) headers.Authorization = `Bearer ${token}`;

    const isForm = options.body instanceof FormData;
    if (!isForm && options.body && typeof options.body === "object") {
      headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(options.body);
    }

    let response;
    try {
      response = await fetch(`${API_BASE}${path}`, { ...options, headers, credentials: "include" });
    } catch {
      const hint = configuredBase
        ? `API 서버(${configuredBase})에 연결할 수 없습니다. 잠시 후 다시 시도하세요.`
        : "API 서버에 연결할 수 없습니다.";
      throw new Error(hint);
    }
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = { detail: text };
    }

    if (!response.ok) {
      if (response.status === 401 && token && allowRetry) {
        setToken("");
        return api(path, options, false);
      }
      const message = data?.detail || data?.message || `요청 실패 (${response.status})`;
      const rawMessage = typeof message === "string" ? message : JSON.stringify(message);
      const error = new Error(options.rawError ? rawMessage : formatUserError(rawMessage));
      error.status = response.status;
      throw error;
    }
    return data;
  }

  function showGate() {
    document.documentElement.classList.remove("auth-pending");
    gate.hidden = false;
    app.hidden = true;
    const gauge = document.getElementById("creditGauge");
    if (gauge) gauge.hidden = true;
    const footer = document.getElementById("adminFooter");
    if (footer) footer.hidden = true;
  }

  function showApp() {
    document.documentElement.classList.remove("auth-pending");
    gate.hidden = true;
    app.hidden = false;
    const footer = document.getElementById("adminFooter");
    if (footer) footer.hidden = false;
  }

  // 주소(#화면)에 지금 보는 화면을 남겨 새로고침·뒤로 가기에 쓴다.
  const initialHash = location.hash;
  const ROUTE_TABS = ["write", "review", "students", "assess", "style", "inspect"];
  let routeReady = false;
  let routing = false;
  let currentTab = "write";

  function currentRouteHash() {
    if (currentTab === "detail" && currentStudentId) return `#detail/${encodeURIComponent(currentStudentId)}`;
    if (currentTab === "write") {
      return `#write/${sessionStorage.getItem("sgb_write_mode") === "class" ? "class" : "single"}`;
    }
    return `#${currentTab}`;
  }

  function syncHash(replace = false) {
    if (!routeReady || routing) return;
    const hash = currentRouteHash();
    if (location.hash === hash) return;
    history[replace ? "replaceState" : "pushState"](null, "", hash);
  }

  async function applyRoute(hash) {
    const [tab, arg] = String(hash || "").replace(/^#/, "").split("/");
    routing = true;
    try {
      if (tab === "detail" && arg) {
        await showStudent(decodeURIComponent(arg), "review");
      } else if (!tab) {
        // 처음 들어오면 작업 순서에 맞춰: 학생이 없으면 입력, 있으면 작성
        if (flowStudents.length) {
          setWriteMode("class");
          switchTab("write");
        } else {
          switchTab("assess");
        }
      } else if (tab === "write" || !ROUTE_TABS.includes(tab)) {
        if (arg === "class" || arg === "single") setWriteMode(arg);
        switchTab("write");
      } else {
        switchTab(tab);
        if (tab === "style") loadSamples();
      }
    } catch {
      switchTab("review");
    } finally {
      routing = false;
      routeReady = true;
    }
    syncHash(true);
  }

  window.addEventListener("popstate", () => {
    if (!routeReady) return;
    if (!document.getElementById("panelDetail")?.hidden && !confirmLeaveDetail()) {
      history.pushState(null, "", currentRouteHash());
      return;
    }
    applyRoute(location.hash);
  });

  function switchTab(name) {
    if (name === "students") name = "assess";
    currentTab = name;
    updateNavActive();
    document.querySelectorAll(".admin-panel").forEach((panel) => {
      const key = panel.id.replace(/^panel/, "").toLowerCase();
      panel.hidden = key !== name;
    });
    if (name === "assess") assessOpen();
    syncHash();
  }

  function statusPill(status) {
    const labels = {
      pending: "대기",
      done: "완료",
      partial: "일부 완료",
      error: "오류",
      in_progress: "작성 중",
    };
    return `<span class="status-pill status-${status}">${labels[status] || status}</span>`;
  }

  const WRITE_SECTION_LABELS = {
    행발: "행동특성 및 종합의견",
    세특: "세부능력 및 특기사항",
    자율: "자율활동",
    동아리: "동아리활동",
    봉사: "봉사활동",
    진로: "진로활동",
    창체: "창의적 체험활동",
    전체: "등록된 전체 항목",
  };

  const MEMO_TARGET_OPTIONS = ["행발", "세특", "자율", "동아리", "진로"];
  const UI_WRITE_SECTIONS = ["전체", "행발", "세특", "자율", "동아리", "진로"];
  let memoEditStudentId = null;
  let memoEditStudentData = null;
  let samplesCache = [];
  let samplesPage = 1;
  let samplesPageSize = 10;

  function buildTargetSegmentMarkup(options, inputClass, selectedSet) {
    return options
      .map(
        (target) => `
        <label class="admin-write-seg">
          <input type="checkbox" class="${inputClass}" value="${target}" ${
            selectedSet.has(target) ? "checked" : ""
          }>
          <span class="admin-write-seg-label">${target}</span>
        </label>`
      )
      .join("");
  }

  function getSelectedWriteTargets() {
    return [...document.querySelectorAll(".write-target:checked")].map((el) => el.value);
  }

  function updateStudentMemoPanels() {
    const selected = new Set(getSelectedWriteTargets());
    let firstVisible = null;
    document.querySelectorAll(".admin-memo-panel").forEach((panel) => {
      const target = panel.dataset.target;
      const visible = selected.has(target);
      panel.hidden = !visible;
      if (visible && !firstVisible) firstVisible = panel;
    });
    if (firstVisible && !document.querySelector(".admin-memo-panel:not([hidden])[open]")) {
      firstVisible.open = true;
    }
  }

  const META_DROPDOWNS = [
    {
      dropdownId: "simpleClassDropdown",
      pickId: "simpleClassPick",
      triggerId: "simpleClassTrigger",
      triggerWrapId: "simpleClassTriggerWrap",
      triggerTextId: "simpleClassTriggerText",
      hiddenId: "simpleClass",
      max: 15,
      suffix: "반",
      placeholder: "반 선택",
    },
    {
      dropdownId: "simpleNumberDropdown",
      pickId: "simpleNumberPick",
      triggerId: "simpleNumberTrigger",
      triggerWrapId: "simpleNumberTriggerWrap",
      triggerTextId: "simpleNumberTriggerText",
      hiddenId: "simpleNumber",
      max: 30,
      suffix: "번",
      placeholder: "번호 선택",
    },
  ];

  function getMetaDropdownConfig(pickId) {
    return META_DROPDOWNS.find((item) => item.pickId === pickId);
  }

  function formatMetaDisplay(value, suffix) {
    return `${value}${suffix}`;
  }

  function closeMetaDropdown(config) {
    const pick = document.getElementById(config.pickId);
    const trigger = document.getElementById(config.triggerId);
    if (pick) pick.hidden = true;
    if (trigger) trigger.setAttribute("aria-expanded", "false");
  }

  function closeAllMetaDropdowns(exceptPickId = "") {
    META_DROPDOWNS.forEach((config) => {
      if (config.pickId !== exceptPickId) closeMetaDropdown(config);
    });
  }

  function buildMetaDropdown(config) {
    const pick = document.getElementById(config.pickId);
    if (!pick || pick.dataset.ready) return;
    pick.dataset.ready = "1";
    pick.innerHTML = "";
    for (let i = 1; i <= config.max; i += 1) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "admin-meta-btn";
      btn.dataset.value = String(i);
      btn.setAttribute("role", "option");
      btn.textContent = String(i);
      if (i === 1) btn.classList.add("active");
      pick.appendChild(btn);
    }
    const customBtn = document.createElement("button");
    customBtn.type = "button";
    customBtn.className = "admin-meta-btn admin-meta-btn-custom";
    customBtn.dataset.custom = "1";
    customBtn.setAttribute("role", "option");
    customBtn.textContent = "직접 입력";
    pick.appendChild(customBtn);
  }

  function setMetaDropdownValue(pickId, value, { showPlaceholder = false } = {}) {
    const config = getMetaDropdownConfig(pickId);
    if (!config) return;
    const hidden = document.getElementById(config.hiddenId);
    const triggerText = document.getElementById(config.triggerTextId);
    const pick = document.getElementById(config.pickId);
    const val = String(value);
    if (hidden) hidden.value = val;
    if (triggerText) {
      triggerText.textContent = showPlaceholder ? config.placeholder : formatMetaDisplay(val, config.suffix);
    }
    if (!pick) return;
    let matchedPreset = false;
    pick.querySelectorAll(".admin-meta-btn:not(.admin-meta-btn-custom)").forEach((btn) => {
      const active = btn.dataset.value === val;
      btn.classList.toggle("active", active);
      if (active) matchedPreset = true;
    });
    pick.querySelector(".admin-meta-btn-custom")?.classList.toggle("active", !matchedPreset);
    exitMetaCustomMode(config, { keepValue: true });
  }

  function enterMetaCustomMode(config) {
    const wrap = document.getElementById(config.triggerWrapId);
    const trigger = document.getElementById(config.triggerId);
    const hidden = document.getElementById(config.hiddenId);
    if (!wrap || !trigger || wrap.dataset.customMode === "1") return;
    closeMetaDropdown(config);
    wrap.dataset.customMode = "1";
    trigger.hidden = true;
    const input = document.createElement("input");
    input.type = "number";
    input.min = "1";
    input.className = "admin-meta-trigger-input";
    input.inputMode = "numeric";
    input.value = hidden?.value || "";
    input.setAttribute("aria-label", config.placeholder);
    wrap.appendChild(input);
    input.focus();
    input.select();

    const applyCustom = () => {
      const raw = input.value.trim();
      const previous = hidden?.value || "1";
      if (!raw) {
        setMetaDropdownValue(config.pickId, previous);
        return;
      }
      const num = Number(raw);
      if (!Number.isFinite(num) || num < 1) {
        setMetaDropdownValue(config.pickId, previous);
        return;
      }
      setMetaDropdownValue(config.pickId, String(Math.floor(num)));
    };

    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        applyCustom();
      }
      if (event.key === "Escape") {
        event.preventDefault();
        setMetaDropdownValue(config.pickId, hidden?.value || "1");
      }
    });
    input.addEventListener("blur", applyCustom, { once: true });
  }

  function exitMetaCustomMode(config, { keepValue = false } = {}) {
    const wrap = document.getElementById(config.triggerWrapId);
    const trigger = document.getElementById(config.triggerId);
    if (!wrap || wrap.dataset.customMode !== "1") return;
    wrap.querySelector(".admin-meta-trigger-input")?.remove();
    if (trigger) trigger.hidden = false;
    wrap.dataset.customMode = "0";
    if (!keepValue) {
      const hidden = document.getElementById(config.hiddenId);
      const triggerText = document.getElementById(config.triggerTextId);
      const val = hidden?.value || "1";
      if (triggerText) triggerText.textContent = formatMetaDisplay(val, config.suffix);
    }
  }

  function wireMetaDropdown(config) {
    const pick = document.getElementById(config.pickId);
    const trigger = document.getElementById(config.triggerId);
    if (!pick || !trigger || pick.dataset.wired) return;
    pick.dataset.wired = "1";

    trigger.addEventListener("click", () => {
      const wrap = document.getElementById(config.triggerWrapId);
      if (wrap?.dataset.customMode === "1") return;
      const willOpen = pick.hidden;
      closeAllMetaDropdowns(config.pickId);
      pick.hidden = !willOpen;
      trigger.setAttribute("aria-expanded", willOpen ? "true" : "false");
    });

    pick.addEventListener("click", (event) => {
      const customBtn = event.target.closest(".admin-meta-btn-custom");
      if (customBtn) {
        enterMetaCustomMode(config);
        return;
      }
      const btn = event.target.closest(".admin-meta-btn");
      if (!btn) return;
      setMetaDropdownValue(config.pickId, btn.dataset.value);
      closeMetaDropdown(config);
    });
  }

  function initStudentFormControls() {
    META_DROPDOWNS.forEach((config) => {
      buildMetaDropdown(config);
      wireMetaDropdown(config);
      setMetaDropdownValue(config.pickId, 1, { showPlaceholder: true });
    });

    if (!document.body.dataset.metaDropdownBound) {
      document.body.dataset.metaDropdownBound = "1";
      document.addEventListener("click", (event) => {
        if (event.target.closest(".admin-meta-dropdown")) return;
        closeAllMetaDropdowns();
      });
      document.addEventListener("keydown", (event) => {
        if (event.key === "Escape") closeAllMetaDropdowns();
      });
    }
  }

  function setStudentGrade(grade) {
    const value = String(grade);
    const hidden = document.getElementById("simpleGrade");
    if (hidden) hidden.value = value;
    document.querySelectorAll(".admin-grade-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.grade === value);
    });
  }

  function resetStudentFormDefaults() {
    setStudentGrade(2);
    setMetaDropdownValue("simpleClassPick", 1, { showPlaceholder: true });
    setMetaDropdownValue("simpleNumberPick", 1, { showPlaceholder: true });
    document.querySelectorAll(".write-target").forEach((box) => {
      box.checked = box.value === "행발";
    });
    updateStudentMemoPanels();
  }

  function formatWriteTargets(student) {
    const raw = student.notes?.write_targets;
    if (Array.isArray(raw) && raw.length) {
      return raw.join(", ");
    }
    const inferred = [];
    if (student.notes?.행발 || student.notes?.행발_notes) inferred.push("행발");
    if (student.subjects && Object.keys(student.subjects).length) inferred.push("세특");
    const changche = student.changche || {};
    for (const key of ["자율", "동아리", "봉사", "진로"]) {
      if (changche[key]) inferred.push(key);
    }
    return inferred.length ? inferred.join(", ") : "-";
  }

  // 서버 write_sections.pending_sections_for_student와 같은 기준으로 아직 안 쓴 항목을 구한다.
  function pendingItems(student) {
    const raw = student.notes?.write_targets;
    const targets = Array.isArray(raw) && raw.length ? raw : formatWriteTargets(student).split(", ");
    const generated = student.generated || {};
    const hasText = (value) => Boolean(String(value || "").trim());
    const pending = [];
    for (const target of targets) {
      if (target === "행발") {
        const notes = student.notes?.행발 || student.notes?.행발_notes;
        if (hasText(notes) && !hasText(generated.행발)) pending.push("행발");
      } else if (target === "세특") {
        const setuk = generated.세특 || {};
        for (const subject of Object.keys(student.subjects || {})) {
          if (!hasText(setuk[subject])) pending.push(`세특(${subject})`);
        }
      } else if (["자율", "동아리", "봉사", "진로"].includes(target)) {
        const changche = generated.창체 || {};
        if (hasText(student.changche?.[target]) && !hasText(changche[target])) pending.push(target);
      }
    }
    return pending;
  }

  function getMemoEditTargets() {
    return [...document.querySelectorAll(".memo-edit-target:checked")].map((el) => el.value);
  }

  function updateMemoEditPanels() {
    const selected = new Set(getMemoEditTargets());
    document.querySelectorAll(".memo-edit-panel").forEach((panel) => {
      panel.hidden = !selected.has(panel.dataset.target);
    });
  }

  function buildMemoEditSubjectBlock(subject, info = {}) {
    const safeSubject = escapeAttr(subject || "");
    return `
      <div class="admin-field memo-edit-subject" data-subject="${safeSubject}">
        <div class="admin-field-head">
          <label>세특 · ${escapeHtml(subject || "과목")}</label>
          <button type="button" class="admin-btn danger admin-btn-sm memo-remove-subject">삭제</button>
        </div>
        <input class="memo-subject-name" value="${escapeHtml(subject || "")}" placeholder="과목명">
        <input class="memo-subject-career" value="${escapeHtml(info.career || "")}" placeholder="진로">
        <input class="memo-subject-assessment" value="${escapeHtml(info.assessment_type || "")}" placeholder="수행평가 형식">
        <input class="memo-subject-topic" value="${escapeHtml(info.topic || "")}" placeholder="주제">
        <textarea class="admin-textarea memo-subject-content" rows="4" placeholder="활동 내용" aria-label="활동 내용">${escapeHtml(info.content || info.notes || (info.activities || [])[0] || "")}</textarea>
      </div>`;
  }

  function buildMemoEditForm(student) {
    const targetsEl = document.getElementById("memoEditTargets");
    const fieldsEl = document.getElementById("memoEditFields");
    if (!targetsEl || !fieldsEl) return;

    const selected = new Set(
      Array.isArray(student.notes?.write_targets) && student.notes.write_targets.length
        ? student.notes.write_targets
        : formatWriteTargets(student).split(", ").filter((item) => item !== "-")
    );

    targetsEl.innerHTML = buildTargetSegmentMarkup(MEMO_TARGET_OPTIONS, "memo-edit-target", selected);

    const subjects = student.subjects || {};
    const subjectBlocks = Object.keys(subjects).length
      ? Object.entries(subjects).map(([subject, info]) => buildMemoEditSubjectBlock(subject, info)).join("")
      : buildMemoEditSubjectBlock("", {});

    fieldsEl.innerHTML = `
      <details class="admin-memo-panel memo-edit-panel" data-target="행발" ${selected.has("행발") ? "open" : ""}>
        <summary>행발 메모</summary>
        <textarea id="memoEditHaengbal" class="admin-textarea" rows="4">${escapeHtml(
          student.notes?.행발 || student.notes?.행발_notes || ""
        )}</textarea>
      </details>
      <details class="admin-memo-panel memo-edit-panel" data-target="세특" ${selected.has("세특") ? "open" : ""}>
        <summary>세특 메모</summary>
        <div id="memoEditSubjects">${subjectBlocks}</div>
        <button type="button" id="memoAddSubjectBtn" class="admin-btn secondary admin-btn-sm" style="margin-top:8px">과목 추가</button>
      </details>
      ${["자율", "동아리", "진로"]
        .map(
          (key) => `
        <details class="admin-memo-panel memo-edit-panel" data-target="${key}" ${selected.has(key) ? "open" : ""}>
          <summary>${WRITE_SECTION_LABELS[key] || key} 메모</summary>
          <textarea class="admin-textarea memo-edit-changche" data-key="${key}" rows="3" aria-label="${WRITE_SECTION_LABELS[key] || key} 메모">${escapeHtml(
            (student.changche || {})[key] || ""
          )}</textarea>
        </details>`
        )
        .join("")}`;

    updateMemoEditPanels();
    targetsEl.querySelectorAll(".memo-edit-target").forEach((box) => {
      box.addEventListener("change", (event) => {
        const selectedTargets = getMemoEditTargets();
        if (!selectedTargets.length) {
          event.target.checked = true;
          showToast("최소 한 항목은 선택해야 합니다.");
          return;
        }
        updateMemoEditPanels();
      });
    });
    document.getElementById("memoAddSubjectBtn")?.addEventListener("click", () => {
      document.getElementById("memoEditSubjects")?.insertAdjacentHTML("beforeend", buildMemoEditSubjectBlock("", {}));
    });
    fieldsEl.querySelectorAll(".memo-remove-subject").forEach((btn) => {
      btn.addEventListener("click", () => btn.closest(".memo-edit-subject")?.remove());
    });
  }

  function collectMemoEditPayload() {
    const writeTargets = getMemoEditTargets();
    const notes = {
      ...(memoEditStudentData?.notes || {}),
      행발: document.getElementById("memoEditHaengbal")?.value.trim() || "",
      write_targets: writeTargets,
    };
    delete notes.행발_notes;

    const subjects = {};
    document.querySelectorAll(".memo-edit-subject").forEach((block) => {
      const subject = block.querySelector(".memo-subject-name")?.value.trim() || "";
      const content = block.querySelector(".memo-subject-content")?.value.trim() || "";
      if (!subject) return;
      subjects[subject] = {
        career: block.querySelector(".memo-subject-career")?.value.trim() || "",
        assessment_type: block.querySelector(".memo-subject-assessment")?.value.trim() || "",
        topic: block.querySelector(".memo-subject-topic")?.value.trim() || "",
        content,
        activities: content ? [content] : [],
        notes: content,
      };
    });

    const changche = { ...(memoEditStudentData?.changche || {}) };
    document.querySelectorAll(".memo-edit-changche").forEach((el) => {
      changche[el.dataset.key] = el.value.trim();
    });

    return { notes, subjects, changche };
  }

  async function openMemoEditModal(studentId) {
    const modal = document.getElementById("memoEditModal");
    if (!modal) return;
    const student = await api(`/api/students/${studentId}`);
    memoEditStudentId = studentId;
    memoEditStudentData = student;
    document.getElementById("memoEditTitle").textContent = "입력 메모 수정";
    document.getElementById("memoEditSubtitle").textContent = studentLabel(student);
    buildMemoEditForm(student);
    modal.hidden = false;
    document.body.classList.add("admin-guide-open");
  }

  function closeMemoEditModal() {
    const modal = document.getElementById("memoEditModal");
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove("admin-guide-open");
    memoEditStudentId = null;
    memoEditStudentData = null;
  }

  async function saveMemoEdit() {
    if (!memoEditStudentId) return;
    const payload = collectMemoEditPayload();
    if (!payload.notes.write_targets.length) {
      showToast("작성 항목을 하나 이상 선택하세요.");
      return;
    }
    const updated = await api(`/api/students/${memoEditStudentId}`, {
      method: "PATCH",
      body: payload,
    });
    const savedId = memoEditStudentId;
    memoEditStudentData = updated;
    showToast("메모 저장됨");
    closeMemoEditModal();
    await loadStudents();
    if (currentStudentId === savedId) {
      currentStudentData = mergeStudentWithDraft(updated);
    }
  }

  function openPrivacyModal() {
    const modal = document.getElementById("privacyModal");
    if (!modal) return;
    modal.hidden = false;
    document.body.classList.add("admin-guide-open");
    document.getElementById("privacyCloseBtn")?.focus();
  }

  function closePrivacyModal() {
    const modal = document.getElementById("privacyModal");
    if (!modal) return;
    modal.hidden = true;
    document.body.classList.remove("admin-guide-open");
    document.getElementById("privacyBtn")?.focus();
  }

  function getSelectedWriteSection() {
    const checked = document.querySelector('input[name="writeSection"]:checked');
    if (!checked) {
      throw new Error("작성할 영역을 선택하세요.");
    }
    return checked.value;
  }

  function updateWriteSectionUi() {
    const section = document.querySelector('input[name="writeSection"]:checked')?.value || "전체";
    const btn = document.getElementById("runBatchBtn");
    if (btn) {
      btn.textContent = section === "전체" ? "작성 시작" : `${section} 작성 시작`;
    }
    if (UI_WRITE_SECTIONS.includes(section)) {
      sessionStorage.setItem("sgb_write_section", section);
    }
  }

  function restoreWriteSectionChoice() {
    const saved = sessionStorage.getItem("sgb_write_section");
    if (!saved || !UI_WRITE_SECTIONS.includes(saved)) return;
    const input = document.querySelector(`input[name="writeSection"][value="${saved}"]`);
    if (input) input.checked = true;
    updateWriteSectionUi();
  }

  function studentLabel(s) {
    return `${s.grade}-${s.class_num} ${s.number}번 ${s.name}`;
  }

  function formatUsage(usage) {
    if (!usage) return "";
    return `이번 달 ${usage.generations_used ?? 0}건 작성`;
  }

  async function loadModelSetting() {
    const select = document.getElementById("modelSelect");
    if (!select) return;
    try {
      const data = await api("/api/settings/model");
      select.innerHTML = (data.choices || [])
        .map((c) => `<option value="${escapeAttr(c.id)}">${escapeHtml(c.label)}</option>`)
        .join("");
      if (!(data.choices || []).some((c) => c.id === data.model)) {
        select.insertAdjacentHTML("afterbegin", `<option value="${escapeAttr(data.model)}">${escapeHtml(data.model)}</option>`);
      }
      select.value = data.model;
      select.dataset.current = data.model;
      document.getElementById("creditGauge").hidden = false;
    } catch {
      /* 모델 설정을 못 불러오면 선택만 비워 둔다 */
    }
  }

  document.getElementById("modelSelect")?.addEventListener("change", async (event) => {
    const select = event.target;
    const previous = select.dataset.current || "";
    select.disabled = true;
    try {
      const data = await api("/api/settings/model", { method: "PUT", body: { model: select.value } });
      select.dataset.current = data.model;
      const label = select.options[select.selectedIndex]?.textContent || data.model;
      showToast(`작성 모델: ${label}`);
    } catch (error) {
      select.value = previous;
      showToast(error.message || "모델을 바꾸지 못했습니다.");
    } finally {
      select.disabled = false;
    }
  });

  function renderCreditGauge(credits) {
    const el = document.getElementById("creditGauge");
    if (!el) return;
    if (!credits || !(credits.quota > 0)) {
      el.querySelector(".admin-credit-bar").hidden = true;
      return;
    }
    el.querySelector(".admin-credit-bar").hidden = false;
    const remaining = Math.max(0, credits.remaining);
    const percent = Math.min(100, Math.round((remaining / credits.quota) * 100));
    el.hidden = false;
    el.dataset.level = percent < 10 ? "low" : percent < 30 ? "mid" : "ok";
    el.querySelector(".admin-credit-percent").textContent = `${percent}%`;
    el.querySelector(".admin-credit-fill").style.width = `${percent}%`;
    el.querySelector(".admin-credit-bar").setAttribute("aria-valuenow", String(percent));
    const fmt = (n) => Math.floor(n).toLocaleString("ko-KR");
    el.querySelector(".admin-credit-amount").textContent = `${fmt(remaining)} / ${fmt(credits.quota)}`;
    const renew = credits.renewal_date ? new Date(credits.renewal_date) : null;
    el.querySelector(".admin-credit-renew").textContent =
      renew && !Number.isNaN(renew.getTime()) ? `${renew.getMonth() + 1}월 ${renew.getDate()}일 충전` : "";
  }

  async function loadUsage() {
    try {
      const usage = await api("/api/usage");
      const text = document.getElementById("usageText");
      const line = formatUsage(usage);
      usageLine = line || "";
      if (text) text.textContent = line || text.textContent;
      renderCreditGauge(usage?.credits);
      updatePrivacyHint();
      return usage;
    } catch {
      return null;
    }
  }

  // 학생 목록과 검토 목록이 동시에 부르면 한 번만 요청한다.
  let studentsInflight = null;
  function fetchStudents() {
    if (!studentsInflight) {
      studentsInflight = api("/api/students").finally(() => {
        studentsInflight = null;
      });
    }
    return studentsInflight;
  }

  async function loadStudents() {
    if (currentTab === "assess" && typeof assessOpen === "function") assessOpen();
    const tbody = document.getElementById("studentsTableBody");
    const toolbar = document.getElementById("studentsBulkActions");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5">불러오는 중…</td></tr>`;
    if (toolbar) toolbar.hidden = true;
    try {
      const data = await fetchStudents();
      const students = mergeStudentsWithDrafts(data.students);
      if (!students.length) {
        setFlowStudents([]);
        renderClassPendingSummary([]);
        tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">등록된 학생이 없습니다.</td></tr>`;
        selectedStudentIds.clear();
        updateStudentSelectionUi(0);
        return;
      }
      detailOrder.students = [];
      setFlowStudents(students);
      renderClassPendingSummary(students);
      tbody.innerHTML = students
      .map((s) => {
        const checked = selectedStudentIds.has(s.id) ? "checked" : "";
        const pending = s.status === "partial" ? pendingItems(s) : [];
        // 남은 항목이 없으면 예전에 저장된 상태값이 어긋난 것 → 완료로 본다.
        const status = s.status === "partial" && !pending.length ? "done" : s.status;
        if (status === "done") detailOrder.students.push(s.id);
        const targets =
          status === "partial"
            ? `${escapeHtml(formatWriteTargets(s))}<br><span class="admin-muted">남은 항목: ${escapeHtml(pending.join(", "))}</span>`
            : escapeHtml(formatWriteTargets(s));
        const actions =
          status === "done"
            ? `<button class="admin-btn secondary admin-btn-sm" data-action="review" data-id="${s.id}">검토</button>`
            : `<button class="admin-btn secondary admin-btn-sm" data-action="run-one" data-id="${s.id}">${
                status === "partial" ? "남은 항목 작성" : "작성"
              }</button>`;
        return `<tr>
          <td class="sample-select-cell">
            <label class="admin-check admin-check-row" title="선택">
              <input class="student-select admin-check-input" type="checkbox" data-id="${s.id}" ${checked}>
              <span class="admin-check-box" aria-hidden="true"></span>
            </label>
          </td>
          <td>${studentLabel(s)}</td>
          <td>${statusPill(status)}</td>
          <td>${targets}</td>
          <td class="admin-row-actions">
            <button class="admin-btn secondary admin-btn-sm" type="button" data-action="edit-memo" data-id="${s.id}">메모</button>
            ${actions}
            <button class="admin-btn danger admin-btn-sm" type="button" data-action="delete-student" data-id="${s.id}" data-label="${escapeAttr(studentLabel(s))}">삭제</button>
          </td>
        </tr>`;
      })
      .join("");
      updateStudentSelectionUi(students.length);
    } catch (error) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">학생 목록을 불러오지 못했습니다. ${escapeHtml(
        error.message || "오류"
      )}</td></tr>`;
    }
  }

  function updateStudentSelectionUi(totalCount = null) {
    const toolbar = document.getElementById("studentsBulkActions");
    const countBadge = document.getElementById("studentsCountBadge");
    const countEl = document.getElementById("studentsSelectedCount");
    const deleteSelectedBtn = document.getElementById("deleteSelectedStudentsBtn");
    const selectAll = document.getElementById("studentsSelectAll");
    const boxes = [...document.querySelectorAll(".student-select")];
    const checkedCount = boxes.filter((box) => box.checked).length;
    const total = totalCount ?? boxes.length;

    if (countBadge) countBadge.textContent = `${total}명`;
    if (countEl) countEl.textContent = checkedCount ? `${checkedCount}명 선택됨` : "";
    if (deleteSelectedBtn) deleteSelectedBtn.disabled = checkedCount === 0;
    if (selectAll && boxes.length) {
      selectAll.checked = checkedCount > 0 && checkedCount === boxes.length;
      selectAll.indeterminate = checkedCount > 0 && checkedCount < boxes.length;
    }
    if (toolbar) toolbar.hidden = total === 0;
  }

  function getSelectedStudentIds() {
    return [...document.querySelectorAll(".student-select:checked")].map((box) => box.dataset.id);
  }

  async function deleteStudentsByIds(ids, confirmMessage) {
    if (!ids.length) {
      showToast("삭제할 학생을 선택하세요.");
      return;
    }
    if (!confirm(confirmMessage)) return;

    const stop = startBusy("학생 삭제", "선택한 학생을 정리하고 있습니다.", "잠시만 기다려 주세요.", { showModel: false });
    try {
      if (ids.length === 1) {
        await api(`/api/students/${ids[0]}`, { method: "DELETE" });
      } else {
        await api("/api/students/bulk-delete", { method: "POST", body: { ids } });
      }
      ids.forEach((id) => {
        selectedStudentIds.delete(id);
        selectedReviewIds.delete(id);
      });
      removeDrafts(ids);
      showToast(`${ids.length}명 삭제됨`);
      await Promise.all([loadStudents(), loadReviewList()]);
    } catch (error) {
      showToast(error.message || "삭제 실패");
    } finally {
      stop();
    }
  }

  async function loadReviewList() {
    const tbody = document.getElementById("reviewTableBody");
    const toolbar = document.getElementById("reviewBulkActions");
    if (!tbody) return;
    tbody.innerHTML = `<tr><td colspan="5">불러오는 중…</td></tr>`;
    if (toolbar) toolbar.hidden = true;
    try {
      const data = await fetchStudents();
      const reviewable = mergeStudentsWithDrafts(data.students).filter((s) => isReviewable(s) && inFlowScope(s));
      if (!reviewable.length) {
        const scopeLabel = flowScopeLabel();
        tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">${
          scopeLabel ? `${scopeLabel}은 ` : ""
        }아직 작성된 생기부가 없습니다. 2 작성 단계에서 작성하세요.</td></tr>`;
        selectedReviewIds.clear();
        detailOrder.review = [];
        updateReviewSelectionUi(0);
        return;
      }
      detailOrder.review = reviewable.map((s) => s.id);
      tbody.innerHTML = reviewable
      .map((s) => {
        const checked = selectedReviewIds.has(s.id) ? "checked" : "";
        return `<tr>
          <td class="sample-select-cell">
            <label class="admin-check admin-check-row" title="선택">
              <input class="review-select admin-check-input" type="checkbox" data-id="${s.id}" ${checked}>
              <span class="admin-check-box" aria-hidden="true"></span>
            </label>
          </td>
          <td>${studentLabel(s)}</td>
          <td>${statusPill(s.status)}</td>
          <td>${inspectBadgeHtml(s.id)}</td>
          <td class="admin-row-actions">
            <button class="admin-btn secondary admin-btn-sm" data-action="review" data-id="${s.id}">열기</button>
            <button class="admin-btn danger admin-btn-sm" type="button" data-action="reset-generated" data-id="${s.id}" data-label="${escapeAttr(studentLabel(s))}">삭제</button>
          </td>
        </tr>`;
      })
      .join("");
      updateReviewSelectionUi(reviewable.length);
    } catch (error) {
      tbody.innerHTML = `<tr><td colspan="5" class="admin-muted">검토 목록을 불러오지 못했습니다. ${escapeHtml(
        error.message || "오류"
      )}</td></tr>`;
    }
  }

  function updateReviewSelectionUi(totalCount = null) {
    const toolbar = document.getElementById("reviewBulkActions");
    const countBadge = document.getElementById("reviewCountBadge");
    const countEl = document.getElementById("reviewSelectedCount");
    const resetSelectedBtn = document.getElementById("resetSelectedReviewBtn");
    const checkedCount = selectedReviewIds.size;
    const total = totalCount ?? document.querySelectorAll(".review-select").length;

    if (countBadge) countBadge.textContent = `${total}명`;
    if (countEl) countEl.textContent = checkedCount ? `${checkedCount}명 선택됨` : "";
    if (resetSelectedBtn) resetSelectedBtn.disabled = checkedCount === 0;
    if (toolbar) toolbar.hidden = total === 0;
  }

  function getSelectedReviewIds() {
    return [...selectedReviewIds];
  }

  async function resetGeneratedByIds(ids, confirmMessage) {
    if (!ids.length) {
      showToast("초기화할 학생을 선택하세요.");
      return;
    }
    if (!confirm(confirmMessage)) return;

    const stop = startBusy("작성본 삭제", "선택한 작성 결과를 지우고 있습니다.", "잠시만 기다려 주세요.", { showModel: false });
    try {
      if (ids.length === 1) {
        await api(`/api/students/${ids[0]}/reset`, { method: "POST" });
      } else {
        await api("/api/students/bulk-reset-generated", { method: "POST", body: { ids } });
      }
      ids.forEach((id) => selectedReviewIds.delete(id));
      removeDrafts(ids);
      showToast(`${ids.length}명 작성본 삭제됨`);
      await Promise.all([loadStudents(), loadReviewList()]);
    } catch (error) {
      showToast(error.message || "삭제 실패");
    } finally {
      stop();
    }
  }

  let pendingImportStudentFile = null;

  async function downloadRegistryFile(path, fallbackName) {
    const token = getToken();
    const response = await fetch(`${API_BASE}${path}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: "include",
    });
    if (!response.ok) {
      const text = await response.text();
      let detail = "다운로드 실패";
      try {
        detail = JSON.parse(text).detail || detail;
      } catch {
        detail = text || detail;
      }
      throw new Error(detail);
    }
    const blob = await response.blob();
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename=\"?([^\";]+)/i);
    const filename = match?.[1] || `${fallbackName}_${stamp}`;
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  async function downloadStudentsRegistryTsv() {
    await downloadRegistryFile("/api/students/export/registry.tsv", "students.tsv");
  }

  async function downloadStudentsRegistryXlsx() {
    await downloadRegistryFile("/api/students/export/registry.xlsx", "students.xlsx");
  }

  function closeImportStudentsModal() {
    const modal = document.getElementById("importStudentsModal");
    if (modal) modal.hidden = true;
    document.body.classList.remove("admin-guide-open");
    pendingImportStudentFile = null;
  }

  function openImportStudentsModal(preview, file) {
    pendingImportStudentFile = file;
    const modal = document.getElementById("importStudentsModal");
    const summary = document.getElementById("importStudentsSummary");
    const duplicatesBox = document.getElementById("importStudentsDuplicates");
    if (!modal || !summary) return;

    const errorText = (preview.errors || []).length
      ? ` · 오류 ${preview.errors.length}행`
      : "";
    summary.textContent = preview.sheet_book
      ? `학생 ${preview.total}명 · 새 학생 ${preview.new_count}명 · 기존 ${preview.duplicate_count}명은 파일 내용으로 바뀝니다${errorText}`
      : `총 ${preview.total}행 · 신규 ${preview.new_count}명 · 중복 ${preview.duplicate_count}명${errorText}`;
    const modeBox = modal.querySelector(".admin-import-mode");
    if (modeBox) modeBox.hidden = Boolean(preview.sheet_book);

    if (duplicatesBox) {
      const duplicates = preview.duplicates || [];
      if (duplicates.length) {
        duplicatesBox.hidden = false;
        duplicatesBox.innerHTML = duplicates
          .slice(0, 12)
          .map(
            (item) =>
              `${item.grade}-${item.class_num} ${item.number}번 ${escapeHtml(item.name)}`
          )
          .join("<br>");
        if (duplicates.length > 12) {
          duplicatesBox.innerHTML += `<br>외 ${duplicates.length - 12}명`;
        }
      } else {
        duplicatesBox.hidden = true;
        duplicatesBox.textContent = "";
      }
    }

    const defaultMode = preview.duplicate_count > 0 ? "skip" : "add";
    document
      .querySelectorAll('input[name="importStudentsMode"]')
      .forEach((input) => {
        input.checked = input.value === defaultMode;
      });

    modal.hidden = false;
    document.body.classList.add("admin-guide-open");
    document.getElementById("importStudentsConfirmBtn")?.focus();
  }

  async function confirmImportStudents() {
    if (!pendingImportStudentFile) {
      closeImportStudentsModal();
      return;
    }
    const mode =
      document.querySelector('input[name="importStudentsMode"]:checked')?.value || "skip";
    const form = new FormData();
    form.append("file", pendingImportStudentFile);
    closeImportStudentsModal();
    try {
      const data = await api(`/api/students/import?mode=${encodeURIComponent(mode)}`, {
        method: "POST",
        body: form,
      });
      const errors = data.errors || [];
      const parts = [];
      if (data.imported) parts.push(`신규 ${data.imported}명`);
      if (data.updated) parts.push(`갱신 ${data.updated}명`);
      if (data.skipped) parts.push(`건너뜀 ${data.skipped}명`);
      if (errors.length) {
        showUploadLog("studentsUploadLog", errors);
        showToast(`${parts.join(" · ") || "완료"} · 오류 ${errors.length}행`);
      } else {
        showUploadLog("studentsUploadLog", []);
        showToast(parts.join(" · ") || "가져오기 완료");
      }
      await loadStudents();
      const input = document.getElementById("studentsFile");
      const formEl = document.getElementById("importStudentsForm");
      if (formEl) formEl.reset();
      if (input) input.value = "";
      const nameEl = document.getElementById("studentsFileName");
      if (nameEl) {
        nameEl.textContent = filePickerEmptyLabel("studentsFile");
        nameEl.classList.remove("has-file");
      }
    } catch (error) {
      showToast(error.message);
    }
  }

  async function downloadStudentsExcel() {
    const token = getToken();
    let response;
    try {
      if (privacySettings.store_generated) {
        response = await fetch(`${API_BASE}/api/students/export/xlsx`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
          credentials: "include",
        });
      } else {
        const data = await api("/api/students");
        const students = mergeStudentsWithDrafts(data.students)
          .filter((s) => Object.keys(s.generated || {}).length)
          .map((s) => ({
            id: s.id,
            name: s.name,
            grade: s.grade,
            class_num: s.class_num,
            number: s.number,
            status: s.status,
            generated: s.generated,
          }));
        if (!students.length) {
          throw new Error("보낼 작성본이 없습니다. 작성하기에서 먼저 작성하세요.");
        }
        response = await fetch(`${API_BASE}/api/students/export/xlsx`, {
          method: "POST",
          headers: {
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            "Content-Type": "application/json",
          },
          credentials: "include",
          body: JSON.stringify({ students }),
        });
      }
    } catch (error) {
      if (error instanceof Error && error.message) throw error;
      throw new Error("API 서버에 연결할 수 없습니다.");
    }
    if (!response.ok) {
      const text = await response.text();
      let detail = "다운로드 실패";
      try {
        detail = JSON.parse(text).detail || detail;
      } catch {
        detail = text || detail;
      }
      throw new Error(detail);
    }
    const blob = await response.blob();
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `saenggibu_${stamp}.xlsx`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  function sampleDisplayLabel(s) {
    const label = String(s.label || "").trim();
    if (label && label !== "미명시") return label;
    const src = String(s.source_file || "");
    const file = src.split(/[/\\]/).pop();
    if (file) return `미명시 (${file})`;
    return `미명시 (${s.id})`;
  }

  function updateSampleSelectionUi(totalCount = null) {
    const toolbar = document.getElementById("samplesBulkActions");
    const countBadge = document.getElementById("samplesCountBadge");
    const countEl = document.getElementById("samplesSelectedCount");
    const deleteSelectedBtn = document.getElementById("deleteSelectedSamplesBtn");
    const selectAll = document.getElementById("samplesSelectAll");
    const checkedCount = selectedSampleIds.size;
    const total = totalCount ?? samplesCache.length;

    if (countBadge) countBadge.textContent = `${total}건`;
    if (toolbar) toolbar.hidden = total === 0;
    const analyzeBtn = document.getElementById("analyzeBtn");
    if (analyzeBtn) analyzeBtn.disabled = total === 0;
    if (countEl) {
      countEl.textContent = checkedCount ? `${checkedCount}건 선택됨` : "";
    }
    if (deleteSelectedBtn) {
      deleteSelectedBtn.disabled = checkedCount === 0;
    }
    if (selectAll && total) {
      selectAll.checked = checkedCount > 0 && checkedCount === total;
      selectAll.indeterminate = checkedCount > 0 && checkedCount < total;
    }
    if (toolbar) {
      toolbar.hidden = total === 0;
    }
  }

  function getSelectedSampleIds() {
    return [...selectedSampleIds];
  }

  function renderSamplesPageNav(totalPages) {
    const nav = document.getElementById("samplesPageNav");
    if (!nav) return;
    if (totalPages <= 1) {
      nav.innerHTML = "";
      return;
    }

    const items = [];
    const addPage = (page) => {
      items.push(
        `<button type="button" class="admin-page-btn${page === samplesPage ? " active" : ""}" data-page="${page}">${page}</button>`
      );
    };

    if (totalPages <= 7) {
      for (let page = 1; page <= totalPages; page += 1) addPage(page);
    } else {
      addPage(1);
      if (samplesPage > 3) items.push('<span class="admin-page-ellipsis">…</span>');
      const start = Math.max(2, samplesPage - 1);
      const end = Math.min(totalPages - 1, samplesPage + 1);
      for (let page = start; page <= end; page += 1) addPage(page);
      if (samplesPage < totalPages - 2) items.push('<span class="admin-page-ellipsis">…</span>');
      addPage(totalPages);
    }

    const prevDisabled = samplesPage <= 1 ? " disabled" : "";
    const nextDisabled = samplesPage >= totalPages ? " disabled" : "";
    nav.innerHTML = `
      <button type="button" class="admin-page-btn" data-page="${samplesPage - 1}"${prevDisabled} aria-label="이전 페이지">‹</button>
      ${items.join("")}
      <button type="button" class="admin-page-btn" data-page="${samplesPage + 1}"${nextDisabled} aria-label="다음 페이지">›</button>`;
  }

  function renderSamplesTable() {
    const list = document.getElementById("samplesList");
    const pagination = document.getElementById("samplesPagination");
    if (!list) return;

    const total = samplesCache.length;
    if (!total) {
      list.innerHTML = `<p class="admin-muted">아직 올린 샘플이 없습니다.</p>`;
      if (pagination) pagination.hidden = true;
      updateSampleSelectionUi(0);
      return;
    }

    const totalPages = Math.max(1, Math.ceil(total / samplesPageSize));
    if (samplesPage > totalPages) samplesPage = totalPages;
    const start = (samplesPage - 1) * samplesPageSize;
    const pageItems = samplesCache.slice(start, start + samplesPageSize);

    list.innerHTML = `
      <table class="admin-table admin-sample-table">
        <thead><tr>
          <th class="sample-select-cell" aria-label="선택"></th>
          <th>이름</th>
          <th>ID</th>
          <th></th>
        </tr></thead>
        <tbody>${pageItems
          .map((s) => {
            const label = sampleDisplayLabel(s);
            const checked = selectedSampleIds.has(s.id) ? "checked" : "";
            return `<tr>
              <td class="sample-select-cell">
                <label class="admin-check admin-check-row" title="선택">
                  <input class="sample-select admin-check-input" type="checkbox" data-id="${s.id}" ${checked}>
                  <span class="admin-check-box" aria-hidden="true"></span>
                </label>
              </td>
              <td>${label}</td>
              <td class="admin-muted">${s.id}</td>
              <td><button class="admin-btn danger admin-btn-sm" type="button" data-action="delete-sample" data-id="${s.id}" data-label="${label.replace(/"/g, "&quot;")}">삭제</button></td>
            </tr>`;
          })
          .join("")}</tbody>
      </table>`;

    if (pagination) pagination.hidden = false;
    renderSamplesPageNav(totalPages);
    updateSampleSelectionUi(total);
  }

  async function deleteSamplesByIds(ids, confirmMessage) {
    if (!ids.length) {
      showToast("삭제할 샘플을 선택하세요.");
      return;
    }
    if (!confirm(confirmMessage)) return;

    const stop = startBusy("샘플 삭제", "선택한 항목을 정리하고 있습니다.", "잠시만 기다려 주세요.", { showModel: false });
    try {
      if (ids.length === 1) {
        await api(`/api/samples/${ids[0]}`, { method: "DELETE" });
      } else {
        await api("/api/samples/bulk-delete", { method: "POST", body: { ids } });
      }
      ids.forEach((id) => selectedSampleIds.delete(id));
      showToast(`${ids.length}건 삭제됨`);
      await loadSamples();
    } catch (error) {
      showToast(error.message || "삭제 실패");
    } finally {
      stop();
    }
  }

  async function loadSamples() {
    const list = document.getElementById("samplesList");
    const toolbar = document.getElementById("samplesBulkActions");
    if (!list) return;
    list.textContent = "불러오는 중…";
    if (toolbar) toolbar.hidden = true;
    try {
      const data = await api("/api/samples");
      samplesCache = data.samples || [];
      if (!samplesCache.length) {
        selectedSampleIds.clear();
        renderSamplesTable();
        return;
      }
      samplesPage = 1;
      renderSamplesTable();
    } catch (error) {
      samplesCache = [];
      list.innerHTML = `<p class="admin-muted">샘플 목록을 불러오지 못했습니다.<br>${escapeHtml(
        error.message || "오류"
      )}</p>
        <button type="button" class="admin-btn secondary admin-btn-sm" data-action="retry-samples">다시 시도</button>`;
      list.querySelector("[data-action='retry-samples']")?.addEventListener("click", () => loadSamples());
      const pagination = document.getElementById("samplesPagination");
      if (pagination) pagination.hidden = true;
    }
  }

  document.getElementById("samplesList")?.addEventListener("change", (event) => {
    const box = event.target.closest(".sample-select");
    if (!box) return;
    if (box.checked) selectedSampleIds.add(box.dataset.id);
    else selectedSampleIds.delete(box.dataset.id);
    updateSampleSelectionUi();
  });

  document.getElementById("samplesSelectAll")?.addEventListener("change", (event) => {
    const checked = event.target.checked;
    if (checked) {
      samplesCache.forEach((sample) => selectedSampleIds.add(sample.id));
    } else {
      samplesCache.forEach((sample) => selectedSampleIds.delete(sample.id));
    }
    renderSamplesTable();
  });

  document.getElementById("samplesPageSize")?.addEventListener("change", (event) => {
    samplesPageSize = Number(event.target.value) || 10;
    samplesPage = 1;
    renderSamplesTable();
  });

  document.getElementById("samplesPageNav")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    const page = Number(btn.dataset.page);
    if (!page || page === samplesPage) return;
    samplesPage = page;
    renderSamplesTable();
  });

  document.getElementById("deleteSelectedSamplesBtn")?.addEventListener("click", async () => {
    const ids = getSelectedSampleIds();
    await deleteSamplesByIds(ids, `선택한 ${ids.length}건의 샘플을 삭제할까요?`);
  });

  document.getElementById("deleteAllSamplesBtn")?.addEventListener("click", async () => {
    const data = await api("/api/samples");
    const count = data.count || 0;
    if (!count) {
      showToast("삭제할 샘플이 없습니다.");
      return;
    }
    if (!confirm(`올린 샘플 ${count}건을 전부 삭제할까요?\n이 작업은 되돌릴 수 없습니다.`)) return;

    const stop = startBusy("샘플 전체 삭제", "모든 샘플을 정리하고 있습니다.", "되돌릴 수 없습니다. 잠시만 기다려 주세요.", {
      showModel: false,
    });
    try {
      const result = await api("/api/samples", { method: "DELETE" });
      selectedSampleIds.clear();
      showToast(`${result.count || count}건 전체 삭제됨`);
      await loadSamples();
    } catch (error) {
      showToast(error.message || "전체 삭제 실패");
    } finally {
      stop();
    }
  });

  document.getElementById("adminApp")?.addEventListener("click", async (event) => {
    const btn = event.target.closest("button[data-action='delete-sample']");
    if (!btn) return;
    const id = btn.dataset.id;
    const label = btn.dataset.label || id;
    await deleteSamplesByIds([id], `「${label}」\n이 샘플을 삭제할까요?`);
  });

  async function loadStyleGuide() {
    const editor = document.getElementById("styleGuideEditor");
    if (!editor) return;
    try {
      const data = await api("/api/patterns");
      editor.value = data.style_guide || "";
    } catch {
      editor.placeholder = "샘플을 분석하면 여기에 채워집니다.";
    }
  }

  function buildDetailEditor(generated) {
    const editor = document.getElementById("detailEditor");
    if (!editor) return;
    const parts = [];

    if (generated.행발) {
      parts.push(`
        <div class="admin-field inspect-field" data-field-key="행발">
          <div class="admin-field-head">
            <label>행동특성 및 종합의견</label>
            <span class="inspect-char-count" data-for="행발">공백 제외 0자, 공백 포함 0자, 0바이트</span>
          </div>
          <textarea class="admin-textarea detail-field" data-key="행발" rows="10" aria-label="행동특성 및 종합의견">${escapeHtml(generated.행발)}</textarea>
          <ul class="inspect-field-issues" data-for="행발"></ul>
        </div>`);
    }

    const setuk = generated.세특 || {};
    for (const [subject, text] of Object.entries(setuk)) {
      const key = `세특:${subject}`;
      parts.push(`
        <div class="admin-field inspect-field" data-field-key="${escapeAttr(key)}">
          <div class="admin-field-head">
            <label>세특 · ${escapeHtml(subject)}</label>
            <span class="inspect-char-count" data-for="${escapeAttr(key)}">공백 제외 0자, 공백 포함 0자, 0바이트</span>
          </div>
          <textarea class="admin-textarea detail-field" data-key="${escapeAttr(key)}" rows="10" aria-label="${escapeAttr(key)}">${escapeHtml(text)}</textarea>
          <ul class="inspect-field-issues" data-for="${escapeAttr(key)}"></ul>
        </div>`);
    }

    const changche = generated.창체 || {};
    for (const [keyName, text] of Object.entries(changche)) {
      const key = `창체:${keyName}`;
      parts.push(`
        <div class="admin-field inspect-field" data-field-key="${escapeAttr(key)}">
          <div class="admin-field-head">
            <label>창체 · ${escapeHtml(keyName)}</label>
            <span class="inspect-char-count" data-for="${escapeAttr(key)}">공백 제외 0자, 공백 포함 0자, 0바이트</span>
          </div>
          <textarea class="admin-textarea detail-field" data-key="${escapeAttr(key)}" rows="10" aria-label="${escapeAttr(key)}">${escapeHtml(text)}</textarea>
          <ul class="inspect-field-issues" data-for="${escapeAttr(key)}"></ul>
        </div>`);
    }

    if (!parts.length) {
      editor.innerHTML = `<p class="admin-muted">아직 생성된 본문이 없습니다.</p>`;
      return;
    }
    editor.innerHTML = parts.join("");
    editor.dataset.fieldActionsBound = "0";
    bindDetailEditorInspectEvents();
    updateDetailCharCounts(currentInspectReport);
    renderFieldIssues(currentInspectReport);
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function escapeAttr(text) {
    return String(text).replace(/"/g, "&quot;");
  }

  function collectGeneratedFromEditor() {
    const generated = {};
    document.querySelectorAll("#detailEditor .detail-field").forEach((el) => {
      const key = el.dataset.key;
      const value = el.value;
      if (key === "행발") {
        generated.행발 = value;
        return;
      }
      if (key.startsWith("세특:")) {
        generated.세특 = generated.세특 || {};
        generated.세특[sectionSubjectFromKey(key)] = value;
        return;
      }
      if (key.startsWith("창체:")) {
        generated.창체 = generated.창체 || {};
        generated.창체[sectionSubjectFromKey(key)] = value;
      }
    });
    return generated;
  }

  function allDetailText() {
    return [...document.querySelectorAll("#detailEditor .detail-field")]
      .map((el) => {
        const label = el.closest(".admin-field")?.querySelector("label")?.textContent || "";
        return `【${label}】\n${el.value}`;
      })
      .join("\n\n");
  }

  function updateDetailPager() {
    const order = detailOrder[lastTabBeforeDetail] || [];
    const index = order.indexOf(currentStudentId);
    const listName = lastTabBeforeDetail === "students" ? "학생 목록" : "검토 목록";
    document.getElementById("backToReview").textContent = `← ${listName}`;
    document.querySelectorAll("[data-detail-back]").forEach((btn) => {
      btn.textContent = `← ${listName}`;
    });
    document.querySelectorAll(".admin-detail-position").forEach((el) => {
      el.textContent = index >= 0 ? `${index + 1} / ${order.length}` : "";
    });
    document.querySelectorAll("[data-detail-nav]").forEach((btn) => {
      const step = Number(btn.dataset.detailNav);
      const next = index + step;
      btn.disabled = index < 0 || next < 0 || next >= order.length;
    });
  }

  function confirmLeaveDetail() {
    if (!currentStudentId || allDetailText() === detailSnapshot) return true;
    return window.confirm("저장하지 않은 수정이 있습니다. 저장하지 않고 이동할까요?");
  }

  async function moveDetail(step) {
    const order = detailOrder[lastTabBeforeDetail] || [];
    const next = order[order.indexOf(currentStudentId) + step];
    if (!next || !confirmLeaveDetail()) return;
    await showStudent(next, lastTabBeforeDetail);
  }

  function leaveDetail() {
    if (!confirmLeaveDetail()) return;
    switchTab(lastTabBeforeDetail);
  }

  async function showStudent(id, fromTab = "review") {
    currentStudentId = id;
    lastTabBeforeDetail = fromTab;
    const student = mergeStudentWithDraft(await api(`/api/students/${id}`));
    currentStudentData = student;
    switchTab("detail");
    document.getElementById("detailTitle").textContent = studentLabel(student);
    const privacyNote = privacySettings.store_generated
      ? ""
      : ' <span class="admin-muted">· 작성본은 이 브라우저에만 저장됩니다</span>';
    buildDetailEditor(student.generated || {});
    detailSnapshot = allDetailText();
    updateDetailPager();
    window.scrollTo({ top: 0 });
    const detailTips = document.getElementById("detailWritingTips");
    if (detailTips) {
      detailTips.hidden = false;
      await loadWritingTipsPanel("common", detailTips);
    }
    try {
      currentInspectReport = await inspectCurrentStudent();
      document.getElementById("detailMeta").innerHTML = `상태: ${statusPill(student.status)}${privacyNote} ${inspectBadgeHtml(
        id,
        currentInspectReport
      )}`;
      renderInspectSummary(currentInspectReport);
      renderFieldIssues(currentInspectReport);
      updateDetailCharCounts(currentInspectReport);
    } catch {
      currentInspectReport = null;
      document.getElementById("detailMeta").innerHTML = `상태: ${statusPill(student.status)}${privacyNote}`;
      renderInspectSummary(null);
    }
  }

  loginForm?.addEventListener("submit", async (event) => {
    event.preventDefault();
    loginError.textContent = "";
    const password = document.getElementById("adminPassword").value;
    const submitBtn = loginForm.querySelector('button[type="submit"]');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const data = await api("/api/auth/login", { method: "POST", body: { password }, rawError: true });
      if (!data?.token) {
        throw new Error("로그인 응답이 올바르지 않습니다. API 서버를 재빌드해 주세요.");
      }
      setToken(data.token);
      const me = await api("/api/auth/me", { rawError: true });
      showApp();
      await refreshAll(me);
    } catch (error) {
      setToken("");
      showGate();
      if (error?.status === 401) {
        loginError.textContent = "비밀번호가 올바르지 않습니다.";
      } else if (error?.status === 503) {
        loginError.textContent = error.message || "서버 설정이 완료되지 않았습니다.";
      } else {
        loginError.textContent = error.message || "로그인에 실패했습니다.";
      }
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  });

  logoutBtn?.addEventListener("click", async () => {
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* ignore */
    }
    setToken("");
    showGate();
  });

  document.querySelectorAll(".admin-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.dataset.tab;
      if (tab === "detail") return;
      if (!document.getElementById("panelDetail")?.hidden && !confirmLeaveDetail()) return;
      if (tab === "write" && btn.dataset.mode) setWriteMode(btn.dataset.mode);
      switchTab(tab);
      if (tab === "style") loadSamples();
      if (tab === "inspect" || tab === "write") loadVolumeLimits().catch(() => {});
    });
  });

  document.getElementById("studentsTableBody")?.addEventListener("click", async (event) => {
    const target = event.target.closest("button[data-action]");
    if (!target) return;
    const id = target.dataset.id;
    if (target.dataset.action === "review") {
      await showStudent(id, "students");
      return;
    }
    if (target.dataset.action === "edit-memo") {
      try {
        await openMemoEditModal(id);
      } catch (error) {
        showToast(error.message);
      }
      return;
    }
    if (target.dataset.action === "run-one") {
      const studentName = target.closest("tr")?.children[1]?.textContent?.trim() || "학생";
      // 행의 작성 버튼은 일괄 작성 영역 선택과 관계없이 이 학생의 남은 항목을 모두 쓴다.
      const payload = { student_id: id, all_targets: true };
      const drafts = buildRunDraftsPayload();
      if (drafts.length) payload.drafts = drafts;
      try {
        const data = await withAsyncRun(
          "작성",
          `${studentName} · 남은 항목`,
          "진행 상황을 표시합니다. 창을 닫지 마세요.",
          payload
        );
        showToast(data.partialErrors ? `작성 실패: ${data.partialErrors}` : "작성 완료");
        await Promise.all([loadStudents(), loadReviewList(), loadUsage()]);
      } catch (error) {
        showToast(error.message);
      }
      return;
    }
    if (target.dataset.action === "delete-student") {
      const label = target.dataset.label || id;
      await deleteStudentsByIds([id], `「${label}」\n이 학생을 삭제할까요?\n메모·작성 결과가 모두 지워집니다.`);
    }
  });

  document.getElementById("studentsTableBody")?.addEventListener("change", (event) => {
    const box = event.target.closest(".student-select");
    if (!box) return;
    if (box.checked) selectedStudentIds.add(box.dataset.id);
    else selectedStudentIds.delete(box.dataset.id);
    updateStudentSelectionUi();
  });

  document.getElementById("studentsSelectAll")?.addEventListener("change", (event) => {
    const checked = event.target.checked;
    document.querySelectorAll(".student-select").forEach((box) => {
      box.checked = checked;
      if (checked) selectedStudentIds.add(box.dataset.id);
      else selectedStudentIds.delete(box.dataset.id);
    });
    updateStudentSelectionUi();
  });

  document.getElementById("deleteSelectedStudentsBtn")?.addEventListener("click", async () => {
    const ids = getSelectedStudentIds();
    await deleteStudentsByIds(ids, `선택한 ${ids.length}명의 학생을 삭제할까요?\n메모·작성 결과가 모두 지워집니다.`);
  });

  document.getElementById("deleteAllStudentsBtn")?.addEventListener("click", async () => {
    const data = await api("/api/students");
    const count = data.count || 0;
    if (!count) {
      showToast("삭제할 학생이 없습니다.");
      return;
    }
    if (!confirm(`등록된 학생 ${count}명을 전부 삭제할까요?\n이 작업은 되돌릴 수 없습니다.`)) return;

    const stop = startBusy("학생 전체 초기화", "모든 학생 데이터를 지우고 있습니다.", "되돌릴 수 없습니다. 잠시만 기다려 주세요.", {
      showModel: false,
    });
    try {
      const result = await api("/api/students", { method: "DELETE" });
      selectedStudentIds.clear();
      selectedReviewIds.clear();
      clearAllDrafts();
      showToast(`${result.count || count}명 전체 삭제됨`);
      await Promise.all([loadStudents(), loadReviewList()]);
    } catch (error) {
      showToast(error.message || "전체 삭제 실패");
    } finally {
      stop();
    }
  });

  document.getElementById("reviewTableBody")?.addEventListener("click", async (event) => {
    const target = event.target.closest("button[data-action]");
    if (!target) return;
    const id = target.dataset.id;
    if (target.dataset.action === "review") {
      await showStudent(id, "review");
      return;
    }
    if (target.dataset.action === "reset-generated") {
      const label = target.dataset.label || id;
      await resetGeneratedByIds([id], `「${label}」\n작성된 생기부만 삭제할까요?\n학생 메모는 유지됩니다.`);
    }
  });

  document.getElementById("reviewTableBody")?.addEventListener("change", (event) => {
    const box = event.target.closest(".review-select");
    if (!box) return;
    if (box.checked) selectedReviewIds.add(box.dataset.id);
    else selectedReviewIds.delete(box.dataset.id);
    updateReviewSelectionUi();
  });

  document.getElementById("resetSelectedReviewBtn")?.addEventListener("click", async () => {
    const ids = getSelectedReviewIds();
    await resetGeneratedByIds(ids, `선택한 ${ids.length}명의 작성본을 삭제할까요?\n학생 메모는 유지됩니다.`);
  });

  document.getElementById("inspectAllReviewBtn")?.addEventListener("click", async () => {
    const ids = getSelectedReviewIds();
    await runInspectBatch(ids.length ? ids : null);
  });

  document.getElementById("resetAllReviewBtn")?.addEventListener("click", async () => {
    const data = await api("/api/students");
    const count = mergeStudentsWithDrafts(data.students).filter((s) => Object.keys(s.generated || {}).length).length;
    if (!count) {
      showToast("삭제할 작성본이 없습니다.");
      return;
    }
    if (!confirm(`작성된 생기부 ${count}건을 전부 삭제할까요?\n학생 메모는 유지됩니다.`)) return;

    const stop = startBusy("작성본 전체 초기화", "모든 작성 결과를 지우고 있습니다.", "잠시만 기다려 주세요.", {
      showModel: false,
    });
    try {
      const result = await api("/api/students/generated/all", { method: "DELETE" });
      selectedReviewIds.clear();
      clearAllDrafts();
      showToast(`${result.count || count}건 작성본 삭제됨`);
      await Promise.all([loadStudents(), loadReviewList()]);
    } catch (error) {
      showToast(error.message || "전체 초기화 실패");
    } finally {
      stop();
    }
  });

  document.getElementById("exportReviewExcelBtn")?.addEventListener("click", async () => {
    try {
      await downloadStudentsExcel();
      showToast("엑셀 파일을 저장했습니다.");
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("backToReview")?.addEventListener("click", leaveDetail);
  document.querySelectorAll("[data-detail-back]").forEach((btn) => btn.addEventListener("click", leaveDetail));
  document.querySelectorAll("[data-detail-nav]").forEach((btn) =>
    btn.addEventListener("click", () => moveDetail(Number(btn.dataset.detailNav)))
  );
  document.addEventListener("keydown", (event) => {
    if (document.getElementById("panelDetail")?.hidden) return;
    if (!event.altKey || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    event.preventDefault();
    moveDetail(event.key === "ArrowLeft" ? -1 : 1);
  });

  document.getElementById("saveDetailBtn")?.addEventListener("click", async () => {
    if (!currentStudentId) return;
    try {
      const generated = collectGeneratedFromEditor();
      const updated = await api(`/api/students/${currentStudentId}`, {
        method: "PATCH",
        body: { generated },
      });
      if (!privacySettings.store_generated) {
        setDraft(currentStudentId, generated, updated.status);
        currentStudentData = mergeStudentWithDraft(updated);
      } else {
        currentStudentData = updated;
      }
      detailSnapshot = allDetailText();
      showToast(privacySettings.store_generated ? "저장됨" : "이 브라우저에 저장됨");
      try {
        currentInspectReport = await inspectCurrentStudent();
        const privacyNote = privacySettings.store_generated
          ? ""
          : ' <span class="admin-muted">· 작성본은 이 브라우저에만 저장됩니다</span>';
        document.getElementById("detailMeta").innerHTML = `상태: ${statusPill(currentStudentData.status)}${privacyNote} ${inspectBadgeHtml(
          currentStudentId,
          currentInspectReport
        )}`;
        renderInspectSummary(currentInspectReport);
        renderFieldIssues(currentInspectReport);
        updateDetailCharCounts(currentInspectReport);
        await loadReviewList();
      } catch {
        /* inspect optional after save */
      }
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("inspectDetailBtn")?.addEventListener("click", async () => {
    if (!currentStudentId) return;
    const stop = startBusy("생기부 검사", "수정한 본문을 점검합니다.", "항목별로 순차 검사합니다.", {
      showModel: false,
      showInspectChecklist: true,
    });
    startInspectBusyAnimation();
    try {
      currentInspectReport = await inspectCurrentStudent();
      document.getElementById("detailMeta").innerHTML = `상태: ${statusPill(currentStudentData?.status || "pending")} ${inspectBadgeHtml(
        currentStudentId,
        currentInspectReport
      )}`;
      renderInspectSummary(currentInspectReport);
      renderFieldIssues(currentInspectReport);
      updateDetailCharCounts(currentInspectReport);
      await loadReviewList();
      showToast("검사 완료");
    } catch (error) {
      showToast(error.message || "검사 실패");
    } finally {
      stopInspectBusyAnimation();
      stop();
    }
  });

  document.getElementById("copyDetailBtn")?.addEventListener("click", async () => {
    const text = allDetailText();
    if (!text) {
      showToast("복사할 내용이 없습니다.");
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      showToast("클립보드에 복사됨");
    } catch {
      showToast("복사에 실패했습니다.");
    }
  });

  document.getElementById("editMemoFromDetailBtn")?.addEventListener("click", async () => {
    if (!currentStudentId) return;
    try {
      await openMemoEditModal(currentStudentId);
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("memoEditCancelBtn")?.addEventListener("click", closeMemoEditModal);
  document.getElementById("memoEditModal")?.addEventListener("click", (event) => {
    if (event.target.id === "memoEditModal") closeMemoEditModal();
  });
  document.getElementById("memoEditSaveBtn")?.addEventListener("click", async () => {
    try {
      await saveMemoEdit();
    } catch (error) {
      showToast(error.message);
    }
  });
  document.getElementById("styleGuideEditor")?.addEventListener("input", (event) => {
    const btn = document.getElementById("saveStyleBtn");
    if (btn) btn.disabled = !event.target.value.trim();
  });
  document.getElementById("saveStyleBtn")?.addEventListener("click", async () => {
    const style_guide = document.getElementById("styleGuideEditor").value;
    try {
      await api("/api/patterns/style-guide", { method: "PUT", body: { style_guide } });
      document.getElementById("saveStyleBtn").disabled = true;
      showToast("저장됨");
    } catch (error) {
      showToast(error.message);
    }
  });

  function collectSetukSubjectPayload() {
    const subject = document.getElementById("simpleSubject")?.value.trim() || "";
    const career = document.getElementById("simpleSetukCareer")?.value.trim() || "";
    const assessmentType = document.getElementById("simpleSetukAssessment")?.value.trim() || "";
    const topic = document.getElementById("simpleSetukTopic")?.value.trim() || "";
    const content = document.getElementById("simpleSetukContent")?.value.trim() || "";
    if (!subject) return { error: "세특을 선택했다면 과목명을 입력하세요." };
    if (content && content.length < 20) {
      showToast("활동 내용은 20자 이상 권장합니다. 짧아도 등록은 가능합니다.");
    }
    return {
      subjects: {
        [subject]: {
          career,
          assessment_type: assessmentType,
          topic,
          content,
          activities: content ? [content] : [],
          notes: content,
        },
      },
    };
  }

  document.getElementById("simpleStudentForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const writeTargets = getSelectedWriteTargets();
    if (!writeTargets.length) {
      showToast("작성할 항목을 하나 이상 선택하세요.");
      return;
    }

    const subjects = {};
    if (writeTargets.includes("세특")) {
      const setuk = collectSetukSubjectPayload();
      if (setuk.error) {
        showToast(setuk.error);
        return;
      }
      Object.assign(subjects, setuk.subjects);
    }

    const changche = {};
    if (writeTargets.includes("자율")) {
      changche.자율 = document.getElementById("simpleJayul").value.trim();
    }
    if (writeTargets.includes("동아리")) {
      changche.동아리 = document.getElementById("simpleDongari").value.trim();
    }
    if (writeTargets.includes("진로")) {
      changche.진로 = document.getElementById("simpleJillo").value.trim();
    }

    try {
      await api("/api/students", {
        method: "POST",
        body: {
          name: document.getElementById("simpleName").value.trim(),
          grade: Number(document.getElementById("simpleGrade").value),
          class_num: Number(document.getElementById("simpleClass").value),
          number: Number(document.getElementById("simpleNumber").value),
          haengbal_notes: writeTargets.includes("행발")
            ? document.getElementById("simpleHaengbal").value.trim()
            : "",
          subjects,
          changche,
          write_targets: writeTargets,
        },
      });
      showToast("학생 추가됨");
      event.target.reset();
      resetStudentFormDefaults();
      await loadStudents();
    } catch (error) {
      showToast(error.message);
    }
  });

  async function aiParse(save) {
    const fileInput = document.getElementById("aiStudentFile");
    const text = document.getElementById("aiStudentInput").value.trim();
    const previewEl = document.getElementById("aiParsePreview");

    if (fileInput?.files?.length) {
      const file = fileInput.files[0];
      const form = new FormData();
      form.append("file", file);
      const path = save ? "/api/students/parse-file?save=true" : "/api/students/parse-file";
      const data = await api(path, { method: "POST", body: form });
      if (save) return data;
      previewEl.hidden = false;
      previewEl.textContent = JSON.stringify(data.preview, null, 2);
      return data.preview;
    }

    if (!text) throw new Error("메모를 입력하거나 파일을 선택하세요.");
    const path = save ? "/api/students/parse-save" : "/api/students/parse";
    const data = await api(path, { method: "POST", body: { text } });
    if (save) return data;
    previewEl.hidden = false;
    previewEl.textContent = JSON.stringify(data.preview, null, 2);
    return data.preview;
  }

  document.getElementById("aiParsePreviewBtn")?.addEventListener("click", async () => {
    try {
      await withBusy(
        "AI 학생 정보 정리",
        "메모·파일을 읽고 구조화하고 있습니다.",
        "완료될 때까지 창을 닫지 마세요.",
        () => aiParse(false)
      );
      showToast("미리보기 완료");
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("aiParseSaveBtn")?.addEventListener("click", async () => {
    try {
      await withBusy(
        "AI 학생 등록",
        "학생 정보를 저장하고 있습니다.",
        "완료될 때까지 창을 닫지 마세요.",
        () => aiParse(true)
      );
      showToast("학생 추가됨");
      document.getElementById("aiStudentInput").value = "";
      const fileInput = document.getElementById("aiStudentFile");
      if (fileInput) fileInput.value = "";
      const nameEl = document.getElementById("aiStudentFileName");
      if (nameEl) {
        nameEl.textContent = "선택된 파일 없음";
        nameEl.classList.remove("has-file");
      }
      document.getElementById("aiParsePreview").hidden = true;
      await loadStudents();
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("exportStudentsTsvBtn")?.addEventListener("click", async () => {
    try {
      await downloadStudentsRegistryTsv();
      showToast("학생 목록 TSV를 받았습니다.");
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("exportStudentsRegistryXlsxBtn")?.addEventListener("click", async () => {
    try {
      await downloadStudentsRegistryXlsx();
      showToast("학생 목록 엑셀을 받았습니다.");
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("importStudentsForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("studentsFile");
    const file = input?.files?.[0];
    if (!file) {
      showToast("파일을 선택하세요.");
      return;
    }
    const check = validateFiles([file], "studentsFile");
    if (!check.ok) {
      showToast(`지원하지 않는 형식: ${formatRejectedNames(check.rejected)}`);
      return;
    }
    const form = new FormData();
    form.append("file", file);
    try {
      const preview = await api("/api/students/import/preview", { method: "POST", body: form });
      if ((preview.errors || []).length && !preview.valid_count) {
        showUploadLog("studentsUploadLog", preview.errors);
        showToast("가져올 수 있는 행이 없습니다.");
        return;
      }
      openImportStudentsModal(preview, file);
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("importStudentsConfirmBtn")?.addEventListener("click", confirmImportStudents);
  document.getElementById("importStudentsCancelBtn")?.addEventListener("click", closeImportStudentsModal);
  document.getElementById("importStudentsCloseBtn")?.addEventListener("click", closeImportStudentsModal);
  document.getElementById("importStudentsModal")?.addEventListener("click", (event) => {
    if (event.target.id === "importStudentsModal") closeImportStudentsModal();
  });

  document.getElementById("importSamplesForm")?.addEventListener("submit", async (event) => {
    event.preventDefault();
    const input = document.getElementById("samplesFile");
    const files = [...(input.files || [])];
    if (!files.length) {
      showToast("파일을 선택하세요.");
      return;
    }
    const check = validateFiles(files, "samplesFile");
    if (!check.ok) {
      showToast(`지원하지 않는 형식: ${formatRejectedNames(check.rejected)}`);
      return;
    }
    showToast(`${files.length}개 파일 업로드 중…`);
    let imported = 0;
    const errors = [];
    for (const file of files) {
      const form = new FormData();
      form.append("file", file);
      try {
        const data = await api("/api/samples/import", { method: "POST", body: form });
        imported += data.imported || 0;
      } catch (error) {
        errors.push(`${file.name}: ${error.message}`);
      }
    }
    if (errors.length) {
      showUploadLog("samplesUploadLog", errors);
      showToast(`샘플 ${imported}건 · 실패 ${errors.length}건`);
    } else {
      showUploadLog("samplesUploadLog", []);
      showToast(`샘플 ${imported}건 등록됨`);
    }
    await loadSamples();
    event.target.reset();
    const nameEl = document.getElementById("samplesFileName");
    if (nameEl) {
      nameEl.textContent = filePickerEmptyLabel("samplesFile");
      nameEl.classList.remove("has-file");
    }
  });

  document.getElementById("analyzeBtn")?.addEventListener("click", async () => {
    try {
      await withBusy(
        "문체·분량 분석",
        "샘플 문체·분량을 분석하고 있습니다.",
        "샘플 수에 따라 1~3분 걸릴 수 있습니다.",
        () => api("/api/analyze?use_gemini=true", { method: "POST" })
      );
      showToast("분석 완료");
      await loadStyleGuide();
      document.getElementById("styleGuideCard")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("runBatchBtn")?.addEventListener("click", async () => {
    let section;
    try {
      section = getSelectedWriteSection();
    } catch (error) {
      showToast(error.message);
      return;
    }
    const sectionLabel = WRITE_SECTION_LABELS[section] || section;
    const runTitle = section === "전체" ? "일괄 작성" : `${sectionLabel} 일괄 작성`;
    const done = document.getElementById("classDone");
    if (done) done.hidden = true;
    try {
      const data = await withAsyncRun(
        runTitle,
        section === "전체" ? "학생별 작성 항목 중 미작성 전부" : `${sectionLabel} 미작성 전원`,
        "창을 닫지 마세요.",
        buildRunPayload()
      );
      const errCount = (data.errors || []).length;
      const msg = data.partialErrors
        ? `일부 실패: ${data.partialErrors}`
        : `${section === "전체" ? "일괄" : section} 작성 완료${data.processed ? ` · ${data.processed}명` : ""}${
            errCount ? ` · 오류 ${errCount}건` : ""
          }`;
      await Promise.all([loadStudents(), loadReviewList(), loadUsage()]);
      if (done && (data.partialErrors || errCount)) {
        // 실패가 섞이면 이 화면에 남겨 내용을 보여 준다.
        done.dataset.state = "warn";
        document.getElementById("classDoneText").textContent = msg;
        done.hidden = false;
        document.getElementById("classDoneReviewBtn")?.focus();
      } else {
        showToast(msg);
        switchTab("review");
        window.scrollTo({ top: 0 });
      }
    } catch (error) {
      showToast(error.message);
    }
  });

  document.getElementById("classDoneReviewBtn")?.addEventListener("click", () => {
    document.getElementById("classDone").hidden = true;
    switchTab("review");
    window.scrollTo({ top: 0 });
  });

  // ── 작업 흐름: 입력 → 작성 → 검토 ───────────────────────
  let flowStudents = [];
  let flowScope = sessionStorage.getItem("sgb_flow_scope") || ""; // "" = 전체, "2-3" = 2학년 3반

  function inFlowScope(student) {
    return !flowScope || `${student.grade}-${student.class_num}` === flowScope;
  }

  function flowScopeLabel() {
    if (!flowScope) return "";
    const [grade, classNum] = flowScope.split("-");
    return `${grade}학년 ${classNum}반`;
  }

  function isReviewable(student) {
    return student.status === "done" || student.status === "partial" || Object.keys(student.generated || {}).length > 0;
  }

  function currentFlowStep() {
    if (currentTab === "students" || currentTab === "assess") return 1;
    if (currentTab === "write") return sessionStorage.getItem("sgb_write_mode") === "class" ? 2 : 0;
    if (currentTab === "review" || currentTab === "detail") return 3;
    return 0;
  }

  function updateNavActive() {
    const mode = sessionStorage.getItem("sgb_write_mode") === "class" ? "class" : "single";
    document.querySelectorAll(".admin-tab").forEach((btn) => {
      const tabName = btn.dataset.tab;
      if (tabName === "detail") btn.hidden = currentTab !== "detail";
      let on = tabName === currentTab;
      if (on && tabName === "write") on = btn.dataset.mode === mode;
      if (currentTab === "detail" && tabName === "review") on = true;
      btn.classList.toggle("active", on);
      if (on) btn.setAttribute("aria-current", "page");
      else btn.removeAttribute("aria-current");
    });
    renderFlowBar();
  }

  function renderFlowBar() {
    const bar = document.getElementById("flowBar");
    if (!bar) return;
    const step = currentFlowStep();
    bar.hidden = !step;
    if (!step) return;

    const classes = [...new Set(flowStudents.map((s) => `${s.grade}-${s.class_num}`))].sort((a, b) => {
      const [ag, ac] = a.split("-").map(Number);
      const [bg, bc] = b.split("-").map(Number);
      return ag - bg || ac - bc;
    });
    if (flowScope && !classes.includes(flowScope)) classes.push(flowScope);
    const chip = (value, label) =>
      `<button type="button" class="flow-chip${value === flowScope ? " active" : ""}" data-scope="${value}" aria-pressed="${
        value === flowScope
      }">${label}</button>`;
    const scopeEl = document.getElementById("flowScope");
    scopeEl.innerHTML = classes.length
      ? chip("", "전체") + classes.map((key) => chip(key, `${key.replace("-", "학년 ")}반`)).join("")
      : "";
    scopeEl.hidden = !classes.length;

    const scoped = flowStudents.filter(inFlowScope);
    const waiting = scoped.filter((s) => s.status !== "done" && pendingItems(s).length).length;
    const reviewable = scoped.filter(isReviewable).length;
    document.getElementById("flowCount1").textContent = `${scoped.length}명`;
    document.getElementById("flowCount2").textContent = `대기 ${waiting}명`;
    document.getElementById("flowCount3").textContent = `${reviewable}명`;
    bar.querySelectorAll(".flow-step").forEach((btn) => {
      const on = Number(btn.dataset.flow) === step;
      btn.classList.toggle("active", on);
      if (on) btn.setAttribute("aria-current", "step");
      else btn.removeAttribute("aria-current");
    });
  }

  function setFlowStudents(students) {
    flowStudents = students || [];
    renderFlowBar();
  }

  function setFlowScope(scope, { refresh = true } = {}) {
    flowScope = scope || "";
    sessionStorage.setItem("sgb_flow_scope", flowScope);
    renderFlowBar();
    if (!refresh) return;
    renderClassPendingSummary(flowStudents);
    loadReviewList();
    if (currentTab === "assess" && flowScope) {
      const [grade, classNum] = flowScope.split("-").map(Number);
      if (grade !== assess.grade || classNum !== assess.classNum) assessSwitchClass(grade, classNum);
    }
  }

  function goFlowStep(step) {
    if (!document.getElementById("panelDetail")?.hidden && !confirmLeaveDetail()) return;
    if (step === 1) switchTab("assess");
    else if (step === 2) {
      setWriteMode("class");
      switchTab("write");
      loadVolumeLimits().catch(() => {});
    } else switchTab("review");
    window.scrollTo({ top: 0 });
  }

  document.getElementById("flowScope")?.addEventListener("click", (event) => {
    const btn = event.target.closest("[data-scope]");
    if (btn) setFlowScope(btn.dataset.scope);
  });
  document.querySelectorAll(".flow-step").forEach((btn) => {
    btn.addEventListener("click", () => goFlowStep(Number(btn.dataset.flow)));
  });

  // ── 수행평가 입력 (사상가 SNS 만들기) ─────────────────────
  const ASSESS_VIEWS = {
    memo: {
      cols: ["number", "name", "career", "assessment_type", "topic", "content"],
      head: [
        ["번호", "assess-col-num"],
        ["이름", "assess-col-name"],
        ["진로", "assess-col-mid"],
        ["수행평가 형식", "assess-col-mid"],
        ["주제", "assess-col-wide"],
        ["활동 내용", ""],
      ],
    },
    haengbal: {
      noSubject: true,
      cols: ["number", "name", "haengbal"],
      head: [
        ["번호", "assess-col-num"],
        ["이름", "assess-col-name"],
        ["행발 메모", ""],
      ],
    },
    changche: {
      noSubject: true,
      cols: ["number", "name", "jayul", "dongari", "jinro"],
      head: [
        ["번호", "assess-col-num"],
        ["이름", "assess-col-name"],
        ["자율", ""],
        ["동아리", ""],
        ["진로", ""],
      ],
    },
    sns: {
      cols: ["number", "name", "thinker", "evaluation", "follow", "follow_thinker", "reason", "content"],
      head: [
        ["번호", "assess-col-num"],
        ["이름", "assess-col-name"],
        ["사상가", "assess-col-thinker"],
        ["교사 평가", ""],
        ["구분", "assess-col-follow"],
        ["대상 사상가", "assess-col-thinker"],
        ["이유", ""],
        ["그 외 수업 활동", ""],
      ],
    },
  };
  const ASSESS_LABELS = {
    number: "번호",
    name: "이름",
    career: "진로",
    assessment_type: "수행평가 형식",
    topic: "주제",
    content: "활동 내용",
    thinker: "사상가",
    evaluation: "교사 평가",
    follow_thinker: "팔로우·언팔로우할 사상가",
    reason: "이유",
    haengbal: "행발 메모",
    jayul: "자율 메모",
    dongari: "동아리 메모",
    jinro: "진로 메모",
  };
  const ASSESS_LONG = new Set(["evaluation", "reason", "content", "topic", "haengbal", "jayul", "dongari", "jinro"]);
  const DEFAULT_SUBJECT = "윤리와사상";
  const ASSESS_CLASS_COUNT = 12;
  const ASSESS_SAVE_DELAY = 900;
  const assess = {
    students: [],
    grade: 2,
    classNum: 0,
    dirty: false,
    loaded: false,
    view: ["memo", "sns", "haengbal", "changche"].includes(sessionStorage.getItem("sgb_assess_view"))
      ? sessionStorage.getItem("sgb_assess_view")
      : "memo",
  };

  function assessCols() {
    return ASSESS_VIEWS[assess.view].cols;
  }

  function assessSubject() {
    return document.getElementById("assessSubject")?.value.trim() || "";
  }

  function assessSns(student, subject) {
    return (student.subjects?.[subject] || {}).thinker_sns || {};
  }

  function assessHasData(sns) {
    return Boolean(sns && (sns.thinker || sns.evaluation || sns.follow_thinker || sns.reason));
  }

  function assessFilled(student, subject) {
    const info = student.subjects?.[subject] || {};
    if (assess.view === "sns") return assessHasData(info.thinker_sns);
    if (assess.view === "haengbal") return Boolean(student.notes?.행발 || student.notes?.행발_notes);
    if (assess.view === "changche") {
      return Boolean(student.changche?.자율 || student.changche?.동아리 || student.changche?.진로);
    }
    return Boolean(info.content || info.notes || info.topic);
  }

  function assessStatus(text) {
    const status = document.getElementById("assessStatus");
    if (status) status.textContent = text;
  }

  // 입력하면 잠시 뒤 서버에 저장한다 (화면은 다시 그리지 않는다).
  function assessSetDirty(dirty) {
    assess.dirty = dirty;
    clearTimeout(assess.timer);
    if (!dirty) return;
    assess.rev = (assess.rev || 0) + 1;
    assessStatus("입력 중…");
    assess.timer = setTimeout(() => assessSave({ silent: true }), ASSESS_SAVE_DELAY);
  }

  function assessRowHtml(row = {}) {
    const text = (key) => escapeHtml(row[key] ?? "");
    const cells = assessCols().map((col) => {
      if (col === "follow") {
        const follow = row.follow === "언팔로우" ? "언팔로우" : "팔로우";
        return `<td><button type="button" class="assess-follow" data-col="follow" data-value="${follow}" aria-label="팔로우 또는 언팔로우">${follow}</button></td>`;
      }
      const label = col === "content" && assess.view === "sns" ? "그 외 수업 활동" : ASSESS_LABELS[col];
      if (ASSESS_LONG.has(col)) {
        return `<td><textarea class="assess-cell" data-col="${col}" rows="1" aria-label="${label}">${text(col)}</textarea></td>`;
      }
      const extra =
        col === "number"
          ? ' inputmode="numeric"'
          : col === "thinker" || col === "follow_thinker"
            ? ' list="assessThinkers"'
            : "";
      return `<td><input class="assess-cell${col === "number" ? " assess-num" : ""}" data-col="${col}"${extra} aria-label="${label}" value="${text(col)}"></td>`;
    });
    cells.push(
      row.student_id
        ? `<td class="assess-del-cell"><button type="button" class="assess-del" aria-label="${escapeHtml(row.name || "")} 학생 삭제" title="학생 삭제">×</button></td>`
        : `<td class="assess-del-cell"></td>`
    );
    return `<tr data-student-id="${escapeHtml(row.student_id || "")}">${cells.join("")}</tr>`;
  }

  function assessGrow(el) {
    if (el.tagName !== "TEXTAREA") return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }

  function assessAddRows(count, startNumber = 0) {
    const tbody = document.getElementById("assessRows");
    const html = [];
    for (let i = 0; i < count; i += 1) html.push(assessRowHtml(startNumber ? { number: startNumber + i } : {}));
    tbody.insertAdjacentHTML("beforeend", html.join(""));
  }

  function assessLastNumber() {
    let last = 0;
    document.querySelectorAll('#assessRows [data-col="number"]').forEach((el) => {
      last = Math.max(last, Number(el.value) || 0);
    });
    return last;
  }

  function assessRenderPick() {
    const subject = assessSubject();
    // 반 고르기
    const classes = new Map();
    for (const s of assess.students) {
      if (s.grade !== assess.grade) continue;
      const item = classes.get(s.class_num) || { total: 0, filled: 0 };
      item.total += 1;
      if (assessFilled(s, subject)) item.filled += 1;
      classes.set(s.class_num, item);
    }
    const lastClass = Math.max(ASSESS_CLASS_COUNT, assess.classNum, ...classes.keys());
    const pick = document.getElementById("assessClassPick");
    pick.innerHTML = Array.from({ length: lastClass }, (_, i) => i + 1)
      .map((num) => {
        const item = classes.get(num);
        const on = num === assess.classNum;
        const count = item ? ` <span>${item.filled}/${item.total}</span>` : "";
        return `<button type="button" class="assess-class${on ? " active" : ""}${item ? "" : " is-empty"}" data-class="${num}" aria-pressed="${on}" aria-label="${num}반">${num}${count}</button>`;
      })
      .join("");
    document.querySelectorAll("#assessGradePick .admin-grade-btn").forEach((btn) => {
      btn.classList.toggle("active", Number(btn.dataset.grade) === assess.grade);
    });
    const current = classes.get(assess.classNum) || { total: 0, filled: 0 };
    document.getElementById("assessSummary").textContent = assess.classNum
      ? `${assess.grade}학년 ${assess.classNum}반 · 입력 ${current.filled}/${current.total}명`
      : "반을 고르세요.";
  }

  function assessRender() {
    const subject = assessSubject();
    const tbody = document.getElementById("assessRows");
    if (!tbody) return;
    const inClass = assess.students
      .filter((s) => s.grade === assess.grade && s.class_num === assess.classNum)
      .sort((a, b) => a.number - b.number);
    const rows = inClass.map((s) => {
      const info = s.subjects?.[subject] || {};
      return {
        student_id: s.id,
        number: s.number,
        name: s.name,
        ...assessSns(s, subject),
        career: info.career || "",
        assessment_type: info.assessment_type || "",
        topic: info.topic || "",
        content: info.content || info.notes || "",
        haengbal: s.notes?.행발 || s.notes?.행발_notes || "",
        jayul: s.changche?.자율 || "",
        dongari: s.changche?.동아리 || "",
        jinro: s.changche?.진로 || "",
      };
    });
    const noSubject = Boolean(ASSESS_VIEWS[assess.view].noSubject);
    document.getElementById("assessSubjectField").hidden = noSubject;
    const runBtn = document.getElementById("assessRunBtn");
    runBtn.dataset.section = { memo: "세특", sns: "세특", haengbal: "행발", changche: "전체" }[assess.view];
    runBtn.textContent = { memo: "이 반 세특 작성", sns: "이 반 세특 작성", haengbal: "이 반 행발 작성", changche: "이 반 작성" }[
      assess.view
    ];
    document.getElementById("assessHead").innerHTML = `<tr>${ASSESS_VIEWS[assess.view].head
      .map(([label, cls]) => `<th${cls ? ` class="${cls}"` : ""}>${label}</th>`)
      .join("")}<th class="assess-col-del"><span class="sr-only">삭제</span></th></tr>`;
    document.querySelector(".assess-grid").dataset.view = assess.view;
    document.querySelectorAll("#assessViewTabs [data-view]").forEach((btn) => {
      const on = btn.dataset.view === assess.view;
      btn.classList.toggle("active", on);
      btn.setAttribute("aria-selected", String(on));
    });
    tbody.innerHTML = rows.map(assessRowHtml).join("");
    const last = rows.length ? rows[rows.length - 1].number : 0;
    assessAddRows(Math.max(3, 30 - last), last + 1);
    requestAnimationFrame(() => tbody.querySelectorAll("textarea").forEach(assessGrow));

    assessRenderPick();

    const thinkers = new Set();
    for (const s of assess.students) {
      for (const info of Object.values(s.subjects || {})) {
        const sns = info?.thinker_sns;
        if (sns?.thinker) thinkers.add(sns.thinker);
        if (sns?.follow_thinker) thinkers.add(sns.follow_thinker);
      }
    }
    document.getElementById("assessThinkers").innerHTML = [...thinkers]
      .sort()
      .map((name) => `<option value="${escapeHtml(name)}"></option>`)
      .join("");

    document.getElementById("assessGridWrap").hidden = !assess.classNum;
    assessSetDirty(false);
  }

  function assessCollect() {
    const rows = [];
    document.querySelectorAll("#assessRows tr").forEach((tr) => {
      const row = { student_id: tr.dataset.studentId || "" };
      tr.querySelectorAll("[data-col]").forEach((el) => {
        row[el.dataset.col] = el.dataset.col === "follow" ? el.dataset.value : el.value.trim();
      });
      const hasData = Object.entries(row).some(
        ([key, value]) => value && !["student_id", "number", "name", "follow"].includes(key)
      );
      if (!row.student_id && !row.name && !hasData) return;
      rows.push(row);
    });
    return rows;
  }

  async function assessSave(opts = {}) {
    clearTimeout(assess.timer);
    if (assess.saving) await assess.saving;
    if (!assess.dirty) return true;
    assess.saving = assessSaveNow(opts).finally(() => {
      assess.saving = null;
    });
    return assess.saving;
  }

  function assessAdoptSaved() {
    const ids = new Map(
      assess.students
        .filter((s) => s.grade === assess.grade && s.class_num === assess.classNum)
        .map((s) => [String(s.number), s])
    );
    const alive = new Set(assess.students.map((s) => s.id));
    document.querySelectorAll("#assessRows tr").forEach((tr) => {
      // 행을 모두 비워 지워진 학생
      if (tr.dataset.studentId && !alive.has(tr.dataset.studentId)) {
        tr.dataset.studentId = "";
        tr.querySelector(".assess-del-cell").innerHTML = "";
      }
      if (tr.dataset.studentId) return;
      const saved = ids.get(tr.querySelector('[data-col="number"]').value.trim());
      if (!saved) return;
      tr.dataset.studentId = saved.id;
      tr.querySelector(".assess-del-cell").innerHTML =
        `<button type="button" class="assess-del" aria-label="${escapeHtml(saved.name)} 학생 삭제" title="학생 삭제">×</button>`;
    });
  }

  async function assessSaveNow(opts) {
    const rev = assess.rev;
    const subject = ASSESS_VIEWS[assess.view].noSubject ? "" : assessSubject();
    if (!subject && !ASSESS_VIEWS[assess.view].noSubject) {
      showToast("과목명을 입력하세요.");
      document.getElementById("assessSubject")?.focus();
      return false;
    }
    assessStatus("저장 중…");
    try {
      const result = await api("/api/assessments/thinker-sns", {
        method: "PUT",
        body: { subject, grade: assess.grade, class_num: assess.classNum, rows: assessCollect() },
      });
      if (subject) localStorage.setItem("sgb_assess_subject", subject);
      assess.students = result.students || [];
      setFlowStudents(mergeStudentsWithDrafts(assess.students));
      const log = document.getElementById("assessErrors");
      if (result.errors?.length) {
        log.textContent = result.errors.join("\n");
        log.hidden = false;
        assessAdoptSaved();
        assessRenderPick();
        assessStatus(`${result.errors.length}행은 저장되지 않았습니다`);
        if (!opts.silent) showToast(`${result.errors.length}행은 저장되지 않았습니다`);
        return false;
      }
      log.hidden = true;
      renderClassPendingSummary(mergeStudentsWithDrafts(assess.students));
      if (opts.silent) {
        assessAdoptSaved();
        assessRenderPick();
        if (assess.rev === rev) {
          assess.dirty = false;
          assessStatus("저장됨");
        } else {
          assess.timer = setTimeout(() => assessSave({ silent: true }), ASSESS_SAVE_DELAY);
        }
        return true;
      }
      assess.dirty = false;
      assessRender();
      assessStatus("저장됨");
      return true;
    } catch (error) {
      assessStatus("저장하지 못했습니다");
      showToast(error.message);
      return false;
    }
  }

  async function assessSwitchClass(grade, classNum) {
    if (assess.dirty && !(await assessSave())) return;
    assess.grade = grade;
    assess.classNum = classNum;
    sessionStorage.setItem("sgb_assess_class", `${grade}-${classNum}`);
    assessRender();
    if (classNum && flowScope && flowScope !== `${grade}-${classNum}`) setFlowScope(`${grade}-${classNum}`);
  }

  async function assessOpen() {
    if (assess.dirty) return;
    try {
      const data = await fetchStudents();
      assess.students = data.students || [];
    } catch (error) {
      showToast(error.message);
      return;
    }
    const subjectInput = document.getElementById("assessSubject");
    const subjectNames = new Set([DEFAULT_SUBJECT]);
    for (const s of assess.students) Object.keys(s.subjects || {}).forEach((name) => subjectNames.add(name));
    document.getElementById("assessSubjects").innerHTML = [...subjectNames]
      .map((name) => `<option value="${escapeHtml(name)}"></option>`)
      .join("");
    if (!subjectInput.value) subjectInput.value = localStorage.getItem("sgb_assess_subject") || DEFAULT_SUBJECT;
    if (!assess.loaded) {
      const [grade, classNum] = (flowScope || sessionStorage.getItem("sgb_assess_class") || "").split("-").map(Number);
      if (grade && classNum) {
        assess.grade = grade;
        assess.classNum = classNum;
      } else if (assess.students.length) {
        const first = [...assess.students].sort((a, b) => a.grade - b.grade || a.class_num - b.class_num)[0];
        assess.grade = first.grade;
        assess.classNum = first.class_num;
      }
      assess.loaded = true;
    }
    assessRender();
  }

  function assessPaste(event) {
    const text = event.clipboardData?.getData("text") || "";
    if (!/[\t\n]/.test(text.trim())) return;
    const cell = event.target.closest("[data-col]");
    if (!cell) return;
    event.preventDefault();
    const lines = text.replace(/\r/g, "").replace(/\n+$/, "").split("\n");
    const cols = assessCols();
    const startCol = cols.indexOf(cell.dataset.col);
    const tbody = document.getElementById("assessRows");
    let tr = cell.closest("tr");
    for (const line of lines) {
      if (!tr) {
        assessAddRows(1);
        tr = tbody.lastElementChild;
      }
      line.split("\t").forEach((value, offset) => {
        const col = cols[startCol + offset];
        const el = col && tr.querySelector(`[data-col="${col}"]`);
        if (!el) return;
        const clean = value.trim();
        if (col === "follow") {
          const next = /언팔/.test(clean) ? "언팔로우" : "팔로우";
          el.dataset.value = next;
          el.textContent = next;
        } else {
          el.value = clean;
          assessGrow(el);
        }
      });
      tr = tr.nextElementSibling;
    }
    assessSetDirty(true);
  }

  (function bindAssess() {
    const tbody = document.getElementById("assessRows");
    if (!tbody) return;
    tbody.addEventListener("input", (event) => {
      assessGrow(event.target);
      assessSetDirty(true);
    });
    tbody.addEventListener("paste", assessPaste);
    tbody.addEventListener("click", (event) => {
      const btn = event.target.closest(".assess-follow");
      if (!btn) return;
      const next = btn.dataset.value === "팔로우" ? "언팔로우" : "팔로우";
      btn.dataset.value = next;
      btn.textContent = next;
      assessSetDirty(true);
    });
    tbody.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      const cell = event.target.closest("[data-col]");
      if (!cell) return;
      // 위·아래 화살표는 같은 열의 위·아래 칸으로 (여러 줄 칸은 첫 줄·끝 줄에서만)
      if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.shiftKey && !event.altKey) {
        const up = event.key === "ArrowUp";
        if (cell.tagName === "TEXTAREA") {
          const outside = up ? cell.value.slice(0, cell.selectionStart) : cell.value.slice(cell.selectionEnd);
          if (outside.includes("\n")) return;
        }
        const row = cell.closest("tr");
        const target = (up ? row.previousElementSibling : row.nextElementSibling)?.querySelector(
          `[data-col="${cell.dataset.col}"]`
        );
        if (!target) return;
        event.preventDefault();
        target.focus();
        if (target.select && target.tagName !== "BUTTON") target.select();
        return;
      }
      // Enter는 같은 열의 아래 칸으로 (긴 글 칸은 Shift+Enter로 줄바꿈)
      if (event.key !== "Enter" || event.shiftKey) return;
      if (cell.tagName === "BUTTON") return;
      event.preventDefault();
      let next = cell.closest("tr").nextElementSibling;
      if (!next) {
        assessAddRows(1, assessLastNumber() + 1);
        next = tbody.lastElementChild;
      }
      next.querySelector(`[data-col="${cell.dataset.col}"]`)?.focus();
    });
    document.getElementById("assessViewTabs").addEventListener("click", async (event) => {
      const btn = event.target.closest("[data-view]");
      if (!btn || btn.dataset.view === assess.view) return;
      if (assess.dirty && !(await assessSave())) return;
      assess.view = btn.dataset.view;
      sessionStorage.setItem("sgb_assess_view", assess.view);
      assessRender();
    });
    document.getElementById("assessRows").addEventListener("click", async (event) => {
      const btn = event.target.closest(".assess-del");
      if (!btn) return;
      const tr = btn.closest("tr");
      const id = tr.dataset.studentId;
      const label = `${tr.querySelector('[data-col="number"]').value}번 ${tr.querySelector('[data-col="name"]').value}`;
      if (assess.dirty && !(await assessSave())) return;
      await deleteStudentsByIds([id], `「${label}」\n이 학생을 삭제할까요?\n메모·작성 결과가 모두 지워집니다.`);
    });
    document.getElementById("assessAddRowBtn").addEventListener("click", () => assessAddRows(5, assessLastNumber() + 1));
    document.getElementById("assessRunBtn").addEventListener("click", async () => {
      if (assess.dirty && !(await assessSave())) return;
      if (assess.classNum) setFlowScope(`${assess.grade}-${assess.classNum}`, { refresh: false });
      loadReviewList();
      const section = document.getElementById("assessRunBtn").dataset.section || "세특";
      const input = document.querySelector(`input[name="writeSection"][value="${section}"]`);
      if (input) {
        input.checked = true;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
      setWriteMode("class");
      switchTab("write");
      window.scrollTo({ top: 0 });
    });
    document.getElementById("assessClassPick").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-class]");
      if (btn) assessSwitchClass(assess.grade, Number(btn.dataset.class));
    });
    document.getElementById("assessGradePick").addEventListener("click", (event) => {
      const btn = event.target.closest("[data-grade]");
      if (!btn) return;
      const grade = Number(btn.dataset.grade);
      const first = assess.students
        .filter((s) => s.grade === grade)
        .map((s) => s.class_num)
        .sort((a, b) => a - b)[0];
      assessSwitchClass(grade, first || 0);
    });
    document.getElementById("assessSubject").addEventListener("change", () => {
      // 입력 중이면 적은 내용을 그대로 두고 새 과목명으로 저장한다.
      if (!assess.dirty) assessRender();
    });
    document.addEventListener("keydown", (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s" && currentTab === "assess") {
        event.preventDefault();
        assessSave({ silent: true });
      }
    });
    window.addEventListener("beforeunload", (event) => {
      if (assess.dirty) event.preventDefault();
    });
  })();

  async function refreshAll(me) {
    await loadSystemInfo(me).catch(() => null);
    const movedDrafts = await uploadBrowserDrafts().catch(() => 0);
    if (movedDrafts) showToast(`이 브라우저의 작성본 ${movedDrafts}명을 서버에 옮겼습니다`);
    const results = await Promise.allSettled([
      loadStudents(),
      loadSamples(),
      loadReviewList(),
      loadStyleGuide(),
      loadUsage(),
      loadModelSetting(),
      initWritePanels(),
    ]);
    const failed = results.filter((result) => result.status === "rejected");
    if (failed.length) {
      const reason = failed[0].reason;
      const message = reason?.message || "";
      if (message && message !== "Internal Server Error") {
        showToast(message);
      } else if (failed.length) {
        showToast(`일부 데이터를 불러오지 못했습니다 (${failed.length}건)`);
      }
    }
    await initWritingTips();
    if (routeReady) switchTab("write");
    else await applyRoute(initialHash);
  }

  document.querySelector(".admin-grade-pick")?.addEventListener("click", (event) => {
    const btn = event.target.closest(".admin-grade-btn");
    if (!btn) return;
    setStudentGrade(btn.dataset.grade);
  });

  document.getElementById("privacyBtn")?.addEventListener("click", openPrivacyModal);
  document.getElementById("privacyCloseBtn")?.addEventListener("click", closePrivacyModal);
  document.getElementById("privacyModal")?.addEventListener("click", (event) => {
    if (event.target.id === "privacyModal") closePrivacyModal();
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Backspace" && !isEditableTarget(event.target)) {
      event.preventDefault();
    }
    if (event.key === "Escape") {
      if (!document.getElementById("privacyModal")?.hidden) closePrivacyModal();
      if (!document.getElementById("importStudentsModal")?.hidden) closeImportStudentsModal();
    }
  });

  document.getElementById("studentWriteTargets")?.addEventListener("change", (event) => {
    if (event.target.classList.contains("write-target")) {
      const selected = getSelectedWriteTargets();
      if (!selected.length) {
        event.target.checked = true;
        showToast("최소 한 항목은 선택해야 합니다.");
        return;
      }
      updateStudentMemoPanels();
    }
  });

  // ───── 작성 화면 (개별 / 일괄) ─────
  // chips·growth는 처음부터 보이고, more·moreGrowth는 "더 보기"를 눌러야 보인다.
  const TRAIT_GROUPS = [
    {
      name: "학교생활",
      chips: ["성실함", "책임감 있음", "규칙을 잘 지킴", "맡은 역할에 충실함"],
      growth: ["지각이 잦음"],
      more: ["학급 일에 적극적임", "솔선수범함", "시간 약속을 잘 지킴", "주변 정리를 잘함", "학급 회의에 적극 참여함", "1인 1역을 꾸준히 수행함", "공공 물품을 아껴 씀", "학교 행사에 적극 참여함"],
      moreGrowth: ["준비물 챙기기 연습 중", "규칙 준수 노력 중", "결석이 잦음"],
    },
    {
      name: "교우관계",
      chips: ["배려심 있음", "친구를 잘 도움", "협력을 잘함", "갈등을 잘 중재함"],
      growth: ["교우관계 개선 필요"],
      more: ["친구들에게 신망이 두터움", "소외된 친구를 챙김", "경청을 잘함", "다른 의견을 존중함", "분위기를 밝게 만듦", "모둠 활동을 이끎", "친구의 고민을 잘 들어줌", "두루 원만하게 지냄"],
      moreGrowth: ["또래와 어울리기 연습 중", "의견 조율 연습 중", "소극적인 편임"],
    },
    {
      name: "인성",
      chips: ["예의 바름", "정직함", "공감 능력이 높음", "봉사 정신이 있음"],
      growth: ["감정 조절 연습 중"],
      more: ["겸손함", "감사할 줄 앎", "약속을 잘 지킴", "인내심이 있음", "어른을 공경함", "생명을 존중함", "잘못을 솔직히 인정함", "공정하게 행동함"],
      moreGrowth: ["말투 개선 노력 중", "충동 조절 연습 중", "타인 배려 연습 중"],
    },
    {
      name: "교과학습",
      chips: ["수업 태도 우수", "질문이 많음", "탐구심이 강함", "꾸준히 복습함"],
      growth: ["집중력 향상 필요"],
      more: ["필기를 꼼꼼히 함", "발표에 적극적임", "자기주도 학습 능력이 있음", "논리적으로 설명함", "과제를 성실히 제출함", "배운 내용을 생활에 적용함", "독서를 즐김", "어려운 문제도 끝까지 해결함"],
      moreGrowth: ["과제 제출 노력 중", "수업 참여 확대 필요", "기초 학력 보완 중"],
    },
    {
      name: "개별특성",
      chips: ["리더십 있음", "창의적임", "꼼꼼함", "긍정적임"],
      growth: ["자신감 향상 필요"],
      more: ["도전 정신이 있음", "호기심이 많음", "끈기가 있음", "계획적임", "유머 감각이 있음", "예술적 감각이 뛰어남", "운동을 즐김", "진로 목표가 뚜렷함"],
      moreGrowth: ["자기 표현 연습 중", "계획 실천 노력 중", "새로운 일에 망설임"],
    },
  ];
  const SETUK_GROUPS = [
    {
      name: "탐구",
      chips: ["주제를 스스로 정함", "자료를 폭넓게 조사함", "가설을 세우고 검증함", "심화 탐구로 확장함"],
      more: ["통계 자료를 분석함", "논문·전문 서적을 참고함", "실험을 설계함", "원인을 다각도로 분석함", "교과 개념을 실생활에 적용함", "타 교과와 연계함", "후속 탐구 계획을 세움", "탐구의 한계를 성찰함"],
    },
    {
      name: "발표·토론",
      chips: ["발표를 논리적으로 구성함", "근거를 들어 주장함", "질문에 명확히 답함", "반론을 수용함"],
      more: ["시각 자료를 효과적으로 활용함", "토론을 이끎", "핵심을 요약해 전달함", "예시로 청중의 이해를 도움", "다른 의견을 정리해 대안을 제시함", "모둠 발표를 조율함"],
    },
    {
      name: "산출물",
      chips: ["보고서", "포스터", "카드뉴스", "소논문"],
      more: ["영상", "발표 자료", "모형", "설문 조사", "독서 감상문", "프로그램 구현", "실험 보고서", "에세이"],
    },
    {
      name: "수업 태도",
      chips: ["수업에 적극 참여함", "질문이 많음", "필기를 꼼꼼히 함", "모둠 활동에 협력함"],
      growth: ["개념 이해 보완 중"],
      more: ["과제를 성실히 수행함", "친구에게 개념을 설명해 줌", "오답을 분석함", "피드백을 반영해 개선함", "꾸준히 복습함", "어려운 문제도 끝까지 해결함"],
      moreGrowth: ["수업 참여 확대 필요", "과제 제출 노력 중"],
    },
    {
      name: "역량",
      chips: ["비판적 사고력", "문제 해결력", "의사소통 능력", "창의적 사고"],
      more: ["정보 활용 능력", "협업 능력", "자기주도성", "공동체 의식", "융합적 사고", "데이터 해석 능력"],
    },
  ];

  const CHANGCHE_GROUPS = {
    자율: [
      {
        name: "역할",
        chips: ["학급 임원", "학급 회의 진행", "1인 1역 수행", "행사 기획"],
        more: ["학생회 활동", "캠페인 주도", "학급 규칙 제안", "학급 게시판 관리", "도우미 활동", "선거 관리"],
      },
      {
        name: "활동",
        chips: ["학급 특색 활동", "학교 축제", "체육대회", "안전 교육"],
        more: ["인성 교육", "환경 캠페인", "민주시민 교육", "학급 신문 제작", "수련활동", "토론회", "학교폭력 예방 교육", "독서 활동"],
      },
      {
        name: "성장",
        chips: ["책임감을 보임", "리더십을 발휘함", "공동체 의식이 성장함", "친구들의 의견을 모음"],
        more: ["갈등을 중재함", "솔선수범함", "문제를 주도적으로 해결함", "협력을 이끎", "규칙의 의미를 깨달음", "배려심이 깊어짐"],
      },
    ],
    동아리: [
      {
        name: "역할",
        chips: ["동아리 부장", "기획 담당", "자료 조사 담당", "발표 담당"],
        more: ["기록 담당", "디자인 담당", "후배 멘토", "회계 담당", "홍보 담당", "실험 담당"],
      },
      {
        name: "활동",
        chips: ["주제 탐구", "실험", "독서 토론", "공연·전시"],
        more: ["대회 참가", "축제 부스 운영", "캠페인", "기관 견학", "프로젝트 발표", "작품 제작", "전문가 특강", "소논문 작성"],
      },
      {
        name: "성장",
        chips: ["전공 관심이 깊어짐", "협업 능력이 성장함", "꾸준히 참여함", "주도적으로 기획함"],
        more: ["문제를 해결함", "탐구를 확장함", "후배를 이끎", "결과를 공유함", "실패에서 배움", "역할을 성실히 수행함"],
      },
    ],
    봉사: [
      {
        name: "활동",
        chips: ["교내 환경 정화", "학습 멘토링", "지역 아동센터", "요양원 봉사"],
        more: ["캠페인", "재능 기부", "헌혈", "도서관 봉사", "급식 도우미", "유기동물 보호소", "장애인 시설", "또래 상담"],
      },
      {
        name: "성장",
        chips: ["꾸준히 참여함", "자발적으로 참여함", "나눔의 의미를 깨달음", "공감 능력이 성장함"],
        more: ["책임감 있게 임함", "지역사회에 관심을 가짐", "진로와 연계함", "봉사를 직접 계획함", "타인을 존중하게 됨", "감사하는 마음을 가짐"],
      },
    ],
    진로: [
      {
        name: "활동",
        chips: ["진로 검사", "진로 상담", "직업 탐색", "학과 탐색"],
        more: ["진로 특강", "대학 탐방", "직업 체험", "전문가 인터뷰", "진로 포트폴리오", "진로 독서", "진로 발표", "모의 면접"],
      },
      {
        name: "성장",
        chips: ["진로 목표가 구체화됨", "적성을 발견함", "주도적으로 탐색함", "진로 계획을 세움"],
        more: ["관련 역량을 기름", "진로를 확장함", "학업 계획을 세움", "롤모델을 찾음", "흥미와 적성을 비교함", "직업 윤리를 고민함"],
      },
    ],
  };

  const CHANGCHE_SECTIONS = ["자율", "동아리", "봉사", "진로"];
  let volumeLimits = null;
  let lastSingleRange = null;

  function formatBytes(value) {
    return `${Number(value || 0).toLocaleString("ko-KR")}B`;
  }

  function limitsFor(section) {
    if (!volumeLimits) return null;
    if (section === "행발") return volumeLimits.행발;
    if (section === "세특") return volumeLimits.세특;
    return volumeLimits.창체;
  }

  async function loadVolumeLimits() {
    if (volumeLimits) return volumeLimits;
    try {
      volumeLimits = await api("/api/volume-limits");
    } catch {
      volumeLimits = null;
    }
    return volumeLimits;
  }

  function setupRange(input, output, section) {
    const limits = limitsFor(section);
    if (!input || !limits) return;
    input.min = String(Math.max(100, Math.round(limits.hard_max * 0.3 / 10) * 10));
    input.max = String(limits.hard_max);
    input.value = String(limits.max);
    if (output) output.textContent = formatBytes(input.value);
  }

  function selectedSingleSection() {
    return document.querySelector('input[name="singleSection"]:checked')?.value || "행발";
  }

  const changcheMemos = {};
  let changcheMemoSection = "";

  function updateSingleSectionUi() {
    const section = selectedSingleSection();
    const block = CHANGCHE_SECTIONS.includes(section) ? "창체" : section;
    document.querySelectorAll("[data-single-block]").forEach((el) => {
      el.hidden = el.dataset.singleBlock !== block;
    });
    const label = document.getElementById("singleChangcheLabel");
    if (label) label.textContent = `${section} 활동 메모`;
    const memo = document.getElementById("singleChangche");
    if (memo && CHANGCHE_SECTIONS.includes(section) && changcheMemoSection !== section) {
      if (changcheMemoSection) changcheMemos[changcheMemoSection] = memo.value;
      memo.value = changcheMemos[section] || "";
      changcheMemoSection = section;
    }
    const changcheBox = document.getElementById("changcheChips");
    if (changcheBox && CHANGCHE_SECTIONS.includes(section) && changcheBox.dataset.chipSet !== section) {
      changcheBox.dataset.chipSet = section;
      renderChipBox(changcheBox);
    }
    setupRange(document.getElementById("singleTarget"), document.getElementById("singleTargetValue"), section);
  }

  const expandedTraitGroups = new Set();

  function chipGroupsFor(box) {
    const set = box.dataset.chipSet;
    if (set === "행발") return TRAIT_GROUPS;
    if (set === "세특") return SETUK_GROUPS;
    return CHANGCHE_GROUPS[set] || [];
  }

  function traitChip(chip, { growth = false, extra = false } = {}) {
    const classes = ["admin-trait-chip"];
    if (growth) classes.push("is-growth");
    if (extra) classes.push("is-extra");
    return `<button type="button" class="${classes.join(" ")}" data-trait="${escapeAttr(chip)}">${escapeHtml(chip)}</button>`;
  }

  function renderChipBox(box) {
    const set = box.dataset.chipSet;
    box.innerHTML = chipGroupsFor(box).map((group) => {
      const key = `${set}:${group.name}`;
      const open = expandedTraitGroups.has(key);
      const more = group.more || [];
      const moreGrowth = group.moreGrowth || [];
      const toggle = more.length || moreGrowth.length
        ? `<button type="button" class="admin-trait-more" aria-expanded="${open}">${open ? "접기" : "더 보기"}</button>`
        : "";
      return `<div class="admin-trait-row${open ? " is-open" : ""}" data-group="${escapeAttr(key)}">
        <span class="admin-trait-name">${escapeHtml(group.name)}</span>
        <div class="admin-trait-chips">${[
          ...group.chips.map((chip) => traitChip(chip)),
          ...more.map((chip) => traitChip(chip, { extra: true })),
          ...(group.growth || []).map((chip) => traitChip(chip, { growth: true })),
          ...moreGrowth.map((chip) => traitChip(chip, { growth: true, extra: true })),
        ].join("")}${toggle}</div>
      </div>`;
    }).join("");
    syncChipBox(box);
  }

  function renderTraitChips() {
    document.querySelectorAll("[data-chip-target]").forEach((box) => {
      if (box.dataset.chipSet) renderChipBox(box);
    });
  }

  function chipItems(text) {
    return (text || "").split(/[,\n]/).map((item) => item.trim()).filter(Boolean);
  }

  function syncChipBox(box) {
    const current = new Set(chipItems(document.getElementById(box.dataset.chipTarget)?.value));
    box.querySelectorAll(".admin-trait-chip").forEach((chip) => {
      chip.classList.toggle("is-on", current.has(chip.dataset.trait));
    });
  }

  function syncTraitChips() {
    document.querySelectorAll("[data-chip-target]").forEach(syncChipBox);
  }

  function toggleChip(box, trait) {
    const area = document.getElementById(box.dataset.chipTarget);
    if (!area) return;
    if (chipItems(area.value).includes(trait)) {
      // 줄 구분은 살리고 해당 항목만 뺀다.
      area.value = area.value.split("\n").map((line) => line.split(",").map((item) => item.trim())
        .filter((item) => item && item !== trait).join(", ")).filter(Boolean).join("\n");
    } else {
      const base = area.value.replace(/[,\s]+$/, "");
      area.value = base ? `${base}, ${trait}` : trait;
    }
    syncChipBox(box);
  }

  async function findSingleStandards() {
    const list = document.getElementById("singleStandards");
    const subject = document.getElementById("singleSubject")?.value.trim();
    if (!list) return;
    if (!subject) {
      showToast("과목을 먼저 입력하세요.");
      return;
    }
    const params = new URLSearchParams({
      subject,
      career: document.getElementById("singleCareer")?.value.trim() || "",
      assessment_type: document.getElementById("singleAssessment")?.value.trim() || "",
      topic: document.getElementById("singleTopic")?.value.trim() || "",
      content: document.getElementById("singleContent")?.value.trim() || "",
      limit: "5",
    });
    try {
      const data = await api(`/api/curriculum/standards?${params}`);
      if (!data.resolved || !data.standards?.length) {
        list.innerHTML = `<li class="admin-muted">맞는 성취기준을 찾지 못했습니다.</li>`;
      } else {
        list.innerHTML = data.standards
          .map(
            (item) =>
              `<li><span class="std-code">${escapeHtml(item.code)}</span>${escapeHtml(item.text)}${
                item.unit ? ` <span class="admin-muted">(${escapeHtml(item.unit)})</span>` : ""
              }</li>`
          )
          .join("");
      }
      list.hidden = false;
    } catch (error) {
      showToast(error.message);
    }
  }

  function renderByteMeter(meter, label, volume) {
    if (!meter || !volume) return;
    const hard = volume.hard_max || volume.max || 1;
    const fill = meter.querySelector(".admin-byte-fill");
    const target = meter.querySelector(".admin-byte-target");
    if (fill) fill.style.width = `${Math.min(100, (volume.bytes / hard) * 100)}%`;
    if (target) {
      target.style.left = `${(volume.min / hard) * 100}%`;
      target.style.width = `${Math.max(0, ((volume.max - volume.min) / hard) * 100)}%`;
    }
    meter.dataset.state = volume.bytes > hard ? "over" : volume.bytes < volume.min ? "low" : "ok";
    if (label) {
      label.textContent = `${formatBytes(volume.bytes)} · 목표 ${formatBytes(volume.min)}~${formatBytes(volume.max)} · 한도 ${formatBytes(hard)}`;
    }
  }

  function renderIssueList(el, report) {
    if (!el) return;
    const issues = (report?.issues || []).filter((issue) => issue.severity !== "info");
    if (!issues.length) {
      el.innerHTML = `<li class="is-ok">문제 없음</li>`;
      return;
    }
    el.innerHTML = issues
      .map(
        (issue) =>
          `<li class="is-${issue.severity === "error" ? "error" : "warning"}">${escapeHtml(issue.message)}${
            issue.detail ? ` <span class="admin-muted">${escapeHtml(issue.detail)}</span>` : ""
          }</li>`
      )
      .join("");
  }

  function renderSingleResult(data) {
    document.getElementById("singleEmpty").hidden = true;
    document.getElementById("singleOutput").hidden = false;
    document.getElementById("singleResultActions").hidden = false;
    if (typeof data.text === "string") document.getElementById("singleText").value = data.text;
    if (data.volume && lastSingleRange) {
      data.volume = { ...data.volume, min: lastSingleRange.min, max: lastSingleRange.max };
    }
    const meter = document.querySelector("#singleOutput .admin-byte-meter");
    renderByteMeter(meter, document.getElementById("singleByteLabel"), data.volume);
    renderIssueList(document.getElementById("singleIssues"), data.report);
  }

  function buildSinglePayload() {
    const section = selectedSingleSection();
    const payload = {
      section,
      target_bytes: Number(document.getElementById("singleTarget")?.value) || null,
      direction: document.getElementById("singleDirection")?.value.trim() || "",
    };
    if (section === "행발") {
      payload.notes = document.getElementById("singleHaengbal")?.value.trim() || "";
      if (!payload.notes) throw fieldError("학생 특성을 입력하세요.", "singleHaengbal");
    } else if (section === "세특") {
      payload.subject = document.getElementById("singleSubject")?.value.trim() || "";
      if (!payload.subject) throw fieldError("과목을 입력하세요.", "singleSubject");
      const content = document.getElementById("singleContent")?.value.trim() || "";
      if (!content) throw fieldError("활동 내용을 입력하세요.", "singleContent");
      payload.info = {
        career: document.getElementById("singleCareer")?.value.trim() || "",
        assessment_type: document.getElementById("singleAssessment")?.value.trim() || "",
        topic: document.getElementById("singleTopic")?.value.trim() || "",
        content,
        activities: [content],
        notes: content,
      };
    } else {
      payload.notes = document.getElementById("singleChangche")?.value.trim() || "";
      if (!payload.notes) throw fieldError("활동 메모를 입력하세요.", "singleChangche");
    }
    return payload;
  }

  function fieldError(message, fieldId) {
    const error = new Error(message);
    error.fieldId = fieldId;
    return error;
  }

  let singleLastPayload = null;
  let singleLastKey = "";

  async function runSingleWrite(payload) {
    const btn = document.getElementById("singleSubmitBtn");
    if (btn) btn.disabled = true;
    try {
      const data = await withBusy(
        "작성",
        `${payload.section}을 작성하고 있습니다.`,
        "검사 후 문제가 있으면 한 번 고쳐 씁니다. 30초~1분 걸립니다.",
        () => api("/api/generate/single", { method: "POST", body: { ...payload } })
      );
      singleLastPayload = payload;
      singleLastKey = data.section_key;
      lastSingleRange = data.volume ? { min: data.volume.min, max: data.volume.max } : null;
      renderSingleResult(data);
      loadUsage().catch(() => {});
    } catch (error) {
      showToast(error.message);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  async function inspectSingleText() {
    const text = document.getElementById("singleText")?.value || "";
    if (!text.trim() || !singleLastPayload) return;
    try {
      const data = await api("/api/inspect/text", {
        method: "POST",
        body: { text, section: singleLastPayload.section, subject: singleLastPayload.subject || "" },
      });
      renderSingleResult({ volume: data.volume, report: data.report });
      showToast("검사 완료");
    } catch (error) {
      showToast(error.message);
    }
  }

  function setWriteMode(mode) {
    document.getElementById("writeSingle").hidden = mode !== "single";
    document.getElementById("writeClass").hidden = mode !== "class";
    sessionStorage.setItem("sgb_write_mode", mode);
    updateNavActive();
    if (currentTab === "write") syncHash();
  }

  function updateClassTargetUi() {
    const section = document.querySelector('input[name="writeSection"]:checked')?.value || "전체";
    const field = document.getElementById("classTargetField");
    if (!field) return;
    field.hidden = section === "전체" || !limitsFor(section);
    if (!field.hidden) setupRange(document.getElementById("classTarget"), document.getElementById("classTargetValue"), section);
  }

  function renderClassPendingSummary(students) {
    const el = document.getElementById("classPendingSummary");
    if (!el) return;
    let people = 0;
    let items = 0;
    for (const student of (students || []).filter(inFlowScope)) {
      if (student.status === "done") continue;
      const pending = pendingItems(student);
      if (!pending.length) continue;
      people += 1;
      items += pending.length;
    }
    const scopeLabel = flowScopeLabel();
    const prefix = scopeLabel ? `${scopeLabel} · ` : "";
    el.textContent = people
      ? `${prefix}작성할 학생 ${people}명 · 항목 ${items}개`
      : `${prefix}남은 작성 항목이 없습니다.`;
    const runBtn = document.getElementById("runBatchBtn");
    if (runBtn) runBtn.disabled = !people;
  }

  async function runInspector(event) {
    event.preventDefault();
    const text = document.getElementById("inspectText")?.value || "";
    if (!text.trim()) {
      showToast("검사할 문장을 넣으세요.");
      return;
    }
    const section = document.getElementById("inspectSection")?.value || "세특";
    try {
      const data = await api("/api/inspect/text", {
        method: "POST",
        body: { text, section, student_name: document.getElementById("inspectName")?.value.trim() || "" },
      });
      document.getElementById("inspectEmpty").hidden = true;
      document.getElementById("inspectOutput").hidden = false;
      renderByteMeter(
        document.querySelector("#inspectOutput .admin-byte-meter"),
        document.getElementById("inspectByteLabel"),
        data.volume
      );
      renderIssueList(document.getElementById("inspectIssues"), data.report);
    } catch (error) {
      showToast(error.message);
    }
  }

  function inspectTipsSection(section) {
    return CHANGCHE_SECTIONS.includes(section) ? "창체" : section;
  }

  async function initWritePanels() {
    renderTraitChips();
    await loadVolumeLimits();
    updateSingleSectionUi();
    updateClassTargetUi();
    const savedMode = sessionStorage.getItem("sgb_write_mode");
    setWriteMode(savedMode === "class" ? "class" : "single");
    const inspectSection = document.getElementById("inspectSection");
    loadWritingTipsPanel(inspectTipsSection(inspectSection?.value || "세특"), document.getElementById("inspectTips"));
  }

  document.querySelectorAll("[data-write-mode]").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (!document.getElementById("panelDetail")?.hidden && !confirmLeaveDetail()) return;
      setWriteMode(btn.dataset.writeMode);
      switchTab("write");
    });
  });
  document.getElementById("singleSectionChips")?.addEventListener("change", updateSingleSectionUi);
  document.querySelectorAll("[data-chip-target]").forEach((box) => {
    box.addEventListener("click", (event) => {
      const more = event.target.closest(".admin-trait-more");
      if (more) {
        // 다시 그리지 않고 그 줄만 펼친다.
        const row = more.closest(".admin-trait-row");
        const name = row?.dataset.group;
        const open = !expandedTraitGroups.has(name);
        if (open) expandedTraitGroups.add(name);
        else expandedTraitGroups.delete(name);
        row?.classList.toggle("is-open", open);
        more.setAttribute("aria-expanded", String(open));
        more.textContent = open ? "접기" : "더 보기";
        return;
      }
      const chip = event.target.closest(".admin-trait-chip");
      if (chip) toggleChip(box, chip.dataset.trait);
    });
    document.getElementById(box.dataset.chipTarget)?.addEventListener("input", () => syncChipBox(box));
  });
  document.getElementById("singleTarget")?.addEventListener("input", (event) => {
    document.getElementById("singleTargetValue").textContent = formatBytes(event.target.value);
  });
  document.getElementById("classTarget")?.addEventListener("input", (event) => {
    document.getElementById("classTargetValue").textContent = formatBytes(event.target.value);
  });
  document.getElementById("singleStandardsBtn")?.addEventListener("click", findSingleStandards);
  document.getElementById("singleForm")?.addEventListener("submit", (event) => {
    event.preventDefault();
    let payload;
    try {
      payload = buildSinglePayload();
    } catch (error) {
      showToast(error.message);
      const field = error.fieldId && document.getElementById(error.fieldId);
      if (field) {
        field.focus();
        field.scrollIntoView({ block: "center", behavior: "smooth" });
      }
      return;
    }
    runSingleWrite(payload);
  });
  document.getElementById("singleRetryBtn")?.addEventListener("click", () => {
    if (singleLastPayload) runSingleWrite(singleLastPayload);
  });
  document.getElementById("singleInspectBtn")?.addEventListener("click", inspectSingleText);
  document.getElementById("singleText")?.addEventListener("input", () => {
    const meter = document.querySelector("#singleOutput .admin-byte-meter");
    if (!meter || !lastSingleRange || !singleLastKey) return;
    const text = document.getElementById("singleText").value;
    let bytes = 0;
    for (const ch of text) bytes += ch === "\n" ? 2 : ch.charCodeAt(0) > 127 ? 3 : 1;
    const hard = limitsFor(singleLastPayload?.section)?.hard_max || lastSingleRange.max;
    renderByteMeter(meter, document.getElementById("singleByteLabel"), { bytes, ...lastSingleRange, hard_max: hard });
  });
  document.getElementById("singleCopyBtn")?.addEventListener("click", async () => {
    const text = document.getElementById("singleText")?.value || "";
    try {
      await navigator.clipboard.writeText(text);
      showToast("복사했습니다");
    } catch {
      document.getElementById("singleText")?.select();
      showToast("복사하지 못했습니다. 직접 선택해 복사하세요.");
    }
  });
  document.getElementById("inspectForm")?.addEventListener("submit", runInspector);
  document.getElementById("inspectSection")?.addEventListener("change", (event) => {
    loadWritingTipsPanel(inspectTipsSection(event.target.value), document.getElementById("inspectTips"));
  });

  async function bootstrap() {
    initDevOnlyUi();
    setupFilePickers();
    initStudentFormControls();
    restoreWriteSectionChoice();
    document.getElementById("writeSectionChoices")?.addEventListener("change", () => {
      updateWriteSectionUi();
      updateClassTargetUi();
    });
    updateWriteSectionUi();
    updateStudentMemoPanels();
    bindCurriculumInputs();
    const expectedPanels = ["panelWrite", "panelStyle", "panelStudents", "panelAssess", "panelReview", "panelInspect"];
    const missing = expectedPanels.filter((id) => !document.getElementById(id));
    if (missing.length) {
      showToast("관리자 UI가 오래됐습니다. 브라우저 캐시를 초기화하고 새로고침하세요.");
    }
    try {
      const me = await api("/api/auth/me", { rawError: true });
      showApp();
      await refreshAll(me);
    } catch (error) {
      setToken("");
      showGate();
      if (error?.status && error.status !== 401 && loginError) {
        loginError.textContent =
          error.status === 503
            ? error.message || "서버 점검 중이거나 설정이 완료되지 않았습니다."
            : "세션을 확인하지 못했습니다. 다시 로그인해 주세요.";
      }
    }
  }

  bootstrap();
})();
