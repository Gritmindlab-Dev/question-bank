// ===================== 납품 관리 (모의고사 납품 기록) =====================
// Firestore 컬렉션 "deliveries" — 납품 1건 = 문서 1개.
// 문항과의 연결: delivery.items = [{no, qid}] (시험지 번호 순서)
//   저장할 때 각 문항의 usageLog에 {institution, when, grade, deliveryId, no} 를 붙이고,
//   문항이 빠지거나 납품이 삭제되면 그 deliveryId 기록만 지운다. (그 밖의 사용 이력은 건드리지 않음)

export const DELIVERY_COL = "deliveries";
export const STATUSES = ["접수", "제작 중", "납품 완료", "응시 완료", "보고서 발송"];
const STATUS_COLOR = {
  "접수": ["#6B7280", "#F1F2F5"], "제작 중": ["#B45309", "#FEF3E2"], "납품 완료": ["#1D4ED8", "#E7EEFD"],
  "응시 완료": ["#7C3AED", "#F1EAFE"], "보고서 발송": ["#0F766E", "#E3F5F2"]
};
const EXPLAIN_METHODS = ["해설지(PDF/한글)", "풀이 영상", "현장 풀이 강의", "온라인(Zoom) 풀이"];

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => { const z = n => String(n).padStart(2, "0"); return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate()); };
const today = () => ymd(new Date());

export function blankDelivery() {
  return {
    id: "", school: "", target: "", contactName: "", contactPhone: "", contactEmail: "",
    examTitle: "", framework: "old", edition: "기본형", mode: "OMR", copies: "", applicants: "",
    orderDate: today(), deliveryDate: "", examDate: "", timeLimit: "",
    items: [],
    explanation: { included: true, methods: ["해설지(PDF/한글)"], date: "", link: "", note: "" },
    reports: { student: false, school: false, sentDate: "" },
    files: { examLink: "", answerLink: "", etcLink: "" },
    amount: "", status: "접수", memo: ""
  };
}

// 납품번호: D연도-001 (주문일 기준 연도)
export function nextDeliveryId(list, orderDate) {
  const year = (orderDate || today()).slice(0, 4);
  const prefix = "D" + year + "-";
  const max = list.filter(d => d.id && d.id.startsWith(prefix))
    .reduce((m, d) => Math.max(m, parseInt(d.id.slice(prefix.length), 10) || 0), 0);
  return prefix + String(max + 1).padStart(3, "0");
}

// 이 납품이 각 문항에 남길 사용 이력 한 줄
export function usageEntryFor(d, item) {
  return {
    institution: d.school || "", when: d.examDate || d.deliveryDate || d.orderDate || "",
    grade: d.target || "", deliveryId: d.id, no: item.no, examTitle: d.examTitle || ""
  };
}

// 문항 usageLog를 새 납품 내용에 맞게 다시 계산 (다른 이력은 보존)
export function nextUsageLog(prevLog, d, item) {
  const kept = (prevLog || []).filter(u => !(u && u.deliveryId === d.id));
  return item ? [...kept, usageEntryFor(d, item)] : kept;
}

// 학교명 비교용: 띄어쓰기 제거 + "공업고등학교→공고, 고등학교→고, 대학교→대, 중학교→중"
export function normSchool(name) {
  return String(name || "").replace(/\s/g, "").replace(/공업고등학교$/, "공고").replace(/고등학교$/, "고").replace(/대학교$/, "대").replace(/중학교$/, "중");
}
// 같은 학교에 이미 나간 적이 있는 문항인지
export function priorUseAtSchool(q, school, exceptDeliveryId) {
  const s = normSchool(school);
  if (!s) return [];
  return (q.usageLog || []).filter(u => {
    if (!u || u.deliveryId === exceptDeliveryId) return false;
    const i = normSchool(u.institution);
    return i && (i === s || i.includes(s) || s.includes(i));
  });
}

export function answerKeyText(items, getQ) {
  const marks = ["①", "②", "③", "④", "⑤"];
  return items.map(it => {
    const q = getQ(it.qid);
    const a = q && q.answer ? (marks[parseInt(q.answer, 10) - 1] || q.answer) : "?";
    return it.no + "-" + a;
  }).join("  ");
}

export function initDelivery(ctx) {
  // ctx: { db, fs:{collection,doc,setDoc,updateDoc,onSnapshot,deleteDoc}, getQuestions, getSelectedOrdered,
  //        clearSelection, openQuestion, domainColor, onShow }
  const { db, fs } = ctx;
  let deliveries = [];
  let unsub = null;
  let editing = null;      // 편집 중인 납품 (복사본)
  let editingIsNew = false;

  const $ = (id) => document.getElementById(id);
  const getQ = (qid) => ctx.getQuestions().find(q => q.id === qid);

  function start() {
    if (unsub) return;
    unsub = fs.onSnapshot(fs.collection(db, DELIVERY_COL), (snap) => {
      deliveries = snap.docs.map(d => ({ ...d.data(), id: d.id }))
        .sort((a, b) => (b.orderDate || "").localeCompare(a.orderDate || "") || b.id.localeCompare(a.id));
      if (!editing) renderList();
      fillYearFilter();
    }, (err) => {
      console.error(err);
      $("deliveryList").innerHTML = '<div class="dupBox"><b>납품 기록을 불러오지 못했어요.</b> Firebase 보안 규칙에 deliveries 컬렉션 권한이 있는지 확인해 주세요.<br><span style="font-family:var(--mono);font-size:11px;">' + esc(err.message) + '</span></div>';
    });
  }
  function stop() { if (unsub) { unsub(); unsub = null; } deliveries = []; }

  // ---------- 목록 ----------
  function fillYearFilter() {
    const sel = $("dvYear"); const cur = sel.value;
    const years = [...new Set(deliveries.map(d => (d.examDate || d.orderDate || "").slice(0, 4)).filter(Boolean))].sort().reverse();
    sel.innerHTML = '<option value="">연도 전체</option>' + years.map(y => '<option>' + y + '</option>').join("");
    sel.value = years.includes(cur) ? cur : "";
  }
  function filtered() {
    const kw = $("dvSearch").value.trim().toLowerCase();
    const yr = $("dvYear").value, st = $("dvStatus").value;
    return deliveries.filter(d => {
      if (yr && !(d.examDate || d.orderDate || "").startsWith(yr)) return false;
      if (st && d.status !== st) return false;
      if (kw && ![d.id, d.school, d.examTitle, d.target, d.contactName, d.memo].join(" ").toLowerCase().includes(kw)) return false;
      return true;
    });
  }
  function statusChip(s) {
    const [c, bg] = STATUS_COLOR[s] || ["#666", "#eee"];
    return '<span class="dvstatus" style="color:' + c + ';background:' + bg + '">' + esc(s || "-") + '</span>';
  }
  function renderList() {
    $("deliveryEditor").style.display = "none";
    $("deliveryListWrap").style.display = "block";
    const list = filtered();
    const totalQ = list.reduce((n, d) => n + (d.items || []).length, 0);
    const totalCopies = list.reduce((n, d) => n + (Number(d.copies) || 0), 0);
    const schools = new Set(list.map(d => normSchool(d.school)).filter(Boolean)).size;
    $("dvSummary").innerHTML = '납품 <b>' + list.length + '</b>건 · 학교·기관 <b>' + schools + '</b>곳 · 총 <b>' + totalCopies.toLocaleString() + '</b>부 · 출제 문항 <b>' + totalQ + '</b>개';
    if (viewMode === "school") { renderSchoolView(list); return; }
    if (!list.length) {
      $("deliveryList").innerHTML = '<div class="emptyrow" style="background:var(--card);border:1px solid var(--line);border-radius:12px;">' +
        (deliveries.length ? "조건에 맞는 납품 기록이 없어요." : "아직 납품 기록이 없어요. [＋ 납품 등록]을 누르거나, 문제 목록에서 문항을 골라 [납품 등록]을 눌러 보세요.") + '</div>';
      return;
    }
    let html = '<table class="qtable dvtable"><thead><tr><th>납품번호</th><th>학교·기관</th><th>시험명</th><th>구성</th><th>문항</th><th>부수</th><th>응시일</th><th>해설</th><th>보고서</th><th>상태</th><th></th></tr></thead><tbody>';
    list.forEach(d => {
      const ex = d.explanation || {};
      const rp = d.reports || {};
      html += '<tr data-dvid="' + esc(d.id) + '">' +
        '<td class="idcell">' + esc(d.id) + '</td>' +
        '<td><b>' + esc(d.school || "-") + '</b>' + (d.target ? '<div class="subdom">' + esc(d.target) + '</div>' : '') + '</td>' +
        '<td>' + esc(d.examTitle || "-") + '</td>' +
        '<td style="font-size:11.5px;white-space:nowrap;">' + (d.framework === "new" ? "직업공통능력" : "(구)직업기초") + '<div class="subdom">' + esc(d.edition || "") + ' · ' + esc(d.mode || "") + '</div></td>' +
        '<td class="datecell">' + (d.items || []).length + '</td>' +
        '<td class="datecell">' + (d.copies !== "" && d.copies != null ? Number(d.copies).toLocaleString() : "-") + '</td>' +
        '<td class="datecell">' + esc(d.examDate || "-") + '</td>' +
        '<td style="font-size:11.5px;">' + (ex.included ? esc((ex.methods || []).join(", ") || "포함") : '<span style="color:var(--muted)">없음</span>') + '</td>' +
        '<td style="font-size:11.5px;">' + ([rp.student ? "학생용" : "", rp.school ? "학교용" : ""].filter(Boolean).join("·") || '<span style="color:var(--muted)">-</span>') + '</td>' +
        '<td>' + statusChip(d.status) + '</td>' +
        '<td><button class="btn small ghost" data-dvopen="' + esc(d.id) + '">열기</button></td></tr>';
    });
    html += '</tbody></table>';
    $("deliveryList").innerHTML = html;
    $("deliveryList").querySelectorAll("[data-dvid]").forEach(tr => tr.addEventListener("click", () => openEditor(tr.getAttribute("data-dvid"))));
  }

  // ---------- 학교별 보기 ----------
  let viewMode = "list";
  function renderSchoolView(list) {
    // 줄임말이 달라도 같은 학교로 묶음 (예: 수도전기공고 = 수도전기공업고등학교). 표시는 가장 긴 이름.
    const groups = {};
    list.forEach(d => { const k = normSchool(d.school) || "(학교 미입력)"; (groups[k] = groups[k] || []).push(d); });
    const by = {};
    Object.values(groups).forEach(ds => {
      const name = ds.map(d => d.school || "(학교 미입력)").sort((a, b) => b.length - a.length)[0];
      by[name] = ds;
    });
    const names = Object.keys(by).sort((a, b) => {
      const la = by[a].map(d => d.examDate || d.orderDate || "").sort().pop() || "";
      const lb = by[b].map(d => d.examDate || d.orderDate || "").sort().pop() || "";
      return lb.localeCompare(la) || a.localeCompare(b);
    });
    let html = '<div class="dvschools">';
    names.forEach(name => {
      const ds = by[name].slice().sort((a, b) => (b.examDate || b.orderDate || "").localeCompare(a.examDate || a.orderDate || ""));
      const copies = ds.reduce((n, d) => n + (Number(d.copies) || 0), 0);
      const qset = new Set(ds.flatMap(d => (d.items || []).map(i => i.qid)));
      html += '<div class="dvschool"><div class="dvschoolhead"><b>' + esc(name) + '</b>' +
        '<span>납품 ' + ds.length + '건 · ' + copies.toLocaleString() + '부 · 출제 문항 ' + qset.size + '개</span></div>' +
        '<table class="qtable dvtable"><tbody>' + ds.map(d =>
          '<tr data-dvid="' + esc(d.id) + '"><td class="idcell">' + esc(d.id) + '</td><td>' + esc(d.examTitle || "-") + (d.target ? ' <span class="subdom">' + esc(d.target) + '</span>' : '') + '</td>' +
          '<td class="datecell">응시 ' + esc(d.examDate || "-") + '</td><td class="datecell">' + (Number(d.copies) || 0).toLocaleString() + '부</td><td class="datecell">' + (d.items || []).length + '문항</td>' +
          '<td>' + statusChip(d.status) + '</td></tr>').join("") + '</tbody></table></div>';
    });
    html += '</div>';
    $("deliveryList").innerHTML = html;
    $("deliveryList").querySelectorAll("[data-dvid]").forEach(tr => tr.addEventListener("click", () => openEditor(tr.getAttribute("data-dvid"))));
  }

  // ---------- 편집 ----------
  function openEditor(id, presetQids) {
    const found = id ? deliveries.find(d => d.id === id) : null;
    editingIsNew = !found;
    editing = found ? JSON.parse(JSON.stringify(found)) : blankDelivery();
    editing = { ...blankDelivery(), ...editing,
      explanation: { ...blankDelivery().explanation, ...(editing.explanation || {}) },
      reports: { ...blankDelivery().reports, ...(editing.reports || {}) },
      files: { ...blankDelivery().files, ...(editing.files || {}) } };
    if (presetQids && presetQids.length) {
      editing.items = presetQids.map((qid, i) => ({ no: i + 1, qid }));
      const qs = presetQids.map(getQ).filter(Boolean);
      if (qs.length && qs.every(q => q.domainNew && !q.domain)) editing.framework = "new";
    }
    savedSnapshot = found ? JSON.stringify(editing) : "";
    ctx.onShow && ctx.onShow();
    $("deliveryListWrap").style.display = "none";
    $("deliveryEditor").style.display = "block";
    renderEditor();
    window.scrollTo({ top: 0 });
  }

  function field(label, key, opts = {}) {
    const v = key.split(".").reduce((o, k) => (o || {})[k], editing) ?? "";
    const type = opts.type || "text";
    if (type === "select") {
      return '<div class="formrow"><label>' + label + '</label><select data-k="' + key + '">' +
        opts.options.map(o => { const [val, txt] = Array.isArray(o) ? o : [o, o]; return '<option value="' + esc(val) + '"' + (String(v) === String(val) ? " selected" : "") + '>' + esc(txt) + '</option>'; }).join("") +
        '</select></div>';
    }
    if (type === "textarea") return '<div class="formrow"><label>' + label + '</label><textarea data-k="' + key + '" rows="' + (opts.rows || 3) + '">' + esc(v) + '</textarea></div>';
    if (type === "checkbox") return '<label class="dvcheck"><input type="checkbox" data-k="' + key + '"' + (v ? " checked" : "") + '> ' + label + '</label>';
    return '<div class="formrow"><label>' + label + '</label><input type="' + type + '" data-k="' + key + '" value="' + esc(v) + '"' + (opts.placeholder ? ' placeholder="' + esc(opts.placeholder) + '"' : '') + (opts.list ? ' list="' + opts.list + '" autocomplete="off"' : '') + '></div>';
  }

  function renderEditor() {
    const d = editing;
    const ex = d.explanation;
    const methodsHtml = EXPLAIN_METHODS.map(m =>
      '<label class="dvcheck"><input type="checkbox" data-method="' + esc(m) + '"' + ((ex.methods || []).includes(m) ? " checked" : "") + '> ' + esc(m) + '</label>').join("");
    $("deliveryEditor").innerHTML =
      '<div class="dvhead"><button class="btn ghost small" id="dvBack">← 납품 목록</button>' +
      '<h2>' + (editingIsNew ? "새 납품 등록" : esc(d.id) + " · " + esc(d.school || "")) + '</h2>' +
      '<div style="flex:1"></div>' +
      (editingIsNew ? '' : '<button class="btn danger small" id="dvDelete">삭제</button>') +
      '<button class="btn primary" id="dvSave">저장</button></div>' +

      '<div class="dvgrid">' +
      '<section class="dvcard"><h3>학교·기관</h3>' +
        field("학교·기관명", "school", { placeholder: "예: 수도전기공업고등학교", list: "dvSchoolList" }) +
        '<datalist id="dvSchoolList">' + schoolNames().map(n => '<option value="' + esc(n) + '">').join("") + '</datalist>' +
        field("대상 (학년·과정)", "target", { placeholder: "예: 3학년 전기과" }) +
        '<div class="formgrid2">' + field("담당자", "contactName") + field("연락처", "contactPhone") + '</div>' +
        field("이메일", "contactEmail") +
      '</section>' +

      '<section class="dvcard"><h3>모의고사</h3>' +
        field("시험명", "examTitle", { placeholder: "예: 2026 NCS 실전 모의고사 1회" }) +
        '<div class="formgrid2">' +
          field("체계", "framework", { type: "select", options: [["old", "(구)직업기초능력"], ["new", "직업공통능력"]] }) +
          field("형태", "edition", { type: "select", options: ["기본형", "맞춤형(학교 로고)"] }) +
          field("시험 방식", "mode", { type: "select", options: ["OMR", "CBT", "OMR+CBT"] }) +
          field("납품 부수", "copies", { type: "number" }) +
          field("응시 인원", "applicants", { type: "number" }) +
          field("시험 시간(분)", "timeLimit", { type: "number" }) +
          field("상태", "status", { type: "select", options: STATUSES }) +
        '</div>' +
      '</section>' +

      '<section class="dvcard"><h3>일정</h3><div class="formgrid2">' +
        field("발주일", "orderDate", { type: "date" }) +
        field("납품일", "deliveryDate", { type: "date" }) +
        field("응시일", "examDate", { type: "date" }) +
        field("금액 (원, 선택)", "amount", { type: "number" }) +
      '</div></section>' +

      '<section class="dvcard"><h3>해설·보고서</h3>' +
        field("해설 제공", "explanation.included", { type: "checkbox" }) +
        '<div class="dvmethods">' + methodsHtml + '</div>' +
        '<div class="formgrid2">' + field("해설 제공일", "explanation.date", { type: "date" }) + field("해설 링크 (영상·파일)", "explanation.link", { placeholder: "https://" }) + '</div>' +
        field("해설 메모", "explanation.note", { placeholder: "예: 8/26 풀이영상 오픈, 학교에 해설지 PDF 메일 발송" }) +
        '<div style="display:flex;gap:16px;flex-wrap:wrap;margin-top:6px;">' + field("학생용 보고서", "reports.student", { type: "checkbox" }) + field("학교용 보고서", "reports.school", { type: "checkbox" }) + '</div>' +
        field("보고서 발송일", "reports.sentDate", { type: "date" }) +
      '</section>' +
      '</div>' +

      '<section class="dvcard"><h3>문항 구성 <span class="dvcount">' + d.items.length + '문항</span></h3>' +
        '<div class="dvadd">' +
          '<input type="text" id="dvAddIds" placeholder="문항 ID 입력 (여러 개는 띄어쓰기·쉼표로: COM-0001 COM-0002)">' +
          '<button class="btn small" id="dvAddBtn">추가</button>' +
          '<button class="btn small ghost" id="dvAddSelected">문제 목록에서 선택한 문항 추가</button>' +
          '<button class="btn small ghost" id="dvRenumber">번호 1부터 다시 매기기</button>' +
        '</div>' +
        '<div id="dvItems"></div>' +
        '<div class="dvkey"><b>정답표</b> <span id="dvKey"></span></div>' +
      '</section>' +

      '<section class="dvcard"><h3>파일·메모</h3><div class="formgrid2">' +
        field("시험지 파일 링크", "files.examLink", { placeholder: "구글드라이브 등 공유 링크" }) +
        field("정답·해설 파일 링크", "files.answerLink", { placeholder: "https://" }) +
      '</div>' + field("기타 링크", "files.etcLink") + field("메모", "memo", { type: "textarea" }) +
      '</section>' +
      '<div id="dvMsg"></div>';

    renderItems();
    const root = $("deliveryEditor");
    root.querySelectorAll("[data-k]").forEach(el => {
      el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
        const keys = el.getAttribute("data-k").split(".");
        let o = editing; keys.slice(0, -1).forEach(k => { o[k] = o[k] || {}; o = o[k]; });
        o[keys[keys.length - 1]] = el.type === "checkbox" ? el.checked : el.value;
        if (el.getAttribute("data-k") === "school") renderItems();
      });
    });
    root.querySelectorAll("[data-method]").forEach(el => el.addEventListener("change", () => {
      const m = el.getAttribute("data-method");
      const set = new Set(editing.explanation.methods || []);
      el.checked ? set.add(m) : set.delete(m);
      editing.explanation.methods = EXPLAIN_METHODS.filter(x => set.has(x));
    }));
    $("dvBack").addEventListener("click", () => { if (confirmLeave()) closeEditor(); });
    $("dvSave").addEventListener("click", save);
    if ($("dvDelete")) $("dvDelete").addEventListener("click", remove);
    $("dvAddBtn").addEventListener("click", addByIds);
    $("dvAddIds").addEventListener("keydown", e => { if (e.key === "Enter") addByIds(); });
    $("dvAddSelected").addEventListener("click", () => {
      const ids = ctx.getSelectedOrdered();
      if (!ids.length) { msg("문제 목록에서 체크한 문항이 없어요. [문제 관리] 탭에서 문항을 체크한 뒤 다시 눌러 주세요.", true); return; }
      addQids(ids);
    });
    $("dvRenumber").addEventListener("click", () => { editing.items.forEach((it, i) => it.no = i + 1); renderItems(); });
  }

  // 예전에 쓴 학교명 (납품 기록 + 문항 사용 이력) — 같은 학교를 같은 이름으로 적도록 자동완성
  function schoolNames() {
    const names = [...deliveries.map(d => d.school), ...ctx.getQuestions().flatMap(q => (q.usageLog || []).map(u => u.institution))]
      .map(n => String(n || "").trim()).filter(Boolean);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
  }

  let savedSnapshot = "";
  function confirmLeave() {
    return JSON.stringify(editing) === savedSnapshot || confirm("저장하지 않은 내용이 있어요. 목록으로 돌아갈까요?");
  }
  function closeEditor() { editing = null; renderList(); }

  function msg(text, isErr) {
    $("dvMsg").innerHTML = '<div class="' + (isErr ? "dupBox" : "okBox") + '">' + esc(text) + '</div>';
  }

  function addQids(ids) {
    const have = new Set(editing.items.map(i => i.qid));
    const missing = [];
    let maxNo = editing.items.reduce((m, i) => Math.max(m, i.no || 0), 0);
    ids.forEach(qid => {
      if (have.has(qid)) return;
      if (!getQ(qid)) { missing.push(qid); return; }
      editing.items.push({ no: ++maxNo, qid }); have.add(qid);
    });
    renderItems();
    if (missing.length) msg("문제은행에 없는 ID: " + missing.join(", "), true); else $("dvMsg").innerHTML = "";
  }
  function addByIds() {
    const ids = $("dvAddIds").value.split(/[\s,]+/).map(s => s.trim().toUpperCase()).filter(Boolean);
    if (!ids.length) return;
    $("dvAddIds").value = "";
    addQids(ids);
  }

  function renderItems() {
    const box = $("dvItems"); if (!box) return;
    const d = editing;
    document.querySelector(".dvcount") && (document.querySelector(".dvcount").textContent = d.items.length + "문항");
    if (!d.items.length) { box.innerHTML = '<div class="emptyrow">아직 문항이 없어요.</div>'; $("dvKey").textContent = ""; return; }
    let html = '<table class="qtable dvitems"><thead><tr><th style="width:56px;">번호</th><th>문항 ID</th><th>영역</th><th>문제</th><th>정답</th><th>확인</th><th></th></tr></thead><tbody>';
    d.items.forEach((it, idx) => {
      const q = getQ(it.qid);
      const area = q ? (d.framework === "new" ? (q.domainNew || q.domain) : (q.domain || q.domainNew)) : "";
      const col = ctx.domainColor(area);
      const prior = q ? priorUseAtSchool(q, d.school, d.id) : [];
      const warn = !q ? '<span class="dvwarn">문제은행에 없음</span>'
        : prior.length ? '<span class="dvwarn" title="' + esc(prior.map(u => [u.institution, u.when, u.examTitle].filter(Boolean).join(" ")).join("\n")) + '">이 학교에 이미 출제됨 (' + esc(prior[0].when || prior[0].institution) + ')</span>'
        : (!q.answer ? '<span class="dvwarn soft">정답 미입력</span>' : '');
      html += '<tr>' +
        '<td><input type="number" class="dvno" data-noidx="' + idx + '" value="' + esc(it.no) + '"></td>' +
        '<td class="idcell"><a href="#" data-openq="' + esc(it.qid) + '">' + esc(it.qid) + '</a></td>' +
        '<td>' + (area ? '<span class="domchip" style="color:' + col.c + ';background:' + col.bg + '">' + esc(area) + '</span>' : '-') + '</td>' +
        '<td class="dvstem">' + esc(q ? (q.stem || "").slice(0, 60) : "") + '</td>' +
        '<td class="datecell">' + esc(q ? (q.answer || "-") : "-") + '</td>' +
        '<td>' + warn + '</td>' +
        '<td style="white-space:nowrap;"><button class="btn small ghost" data-up="' + idx + '" title="위로">↑</button><button class="btn small ghost" data-down="' + idx + '" title="아래로">↓</button><button class="btn small ghost" data-del="' + idx + '" title="빼기">✕</button></td></tr>';
    });
    html += '</tbody></table>';
    box.innerHTML = html;
    $("dvKey").textContent = answerKeyText(d.items, getQ);
    box.querySelectorAll("[data-noidx]").forEach(inp => inp.addEventListener("change", () => {
      d.items[+inp.getAttribute("data-noidx")].no = parseInt(inp.value, 10) || 0;
      d.items.sort((a, b) => a.no - b.no); renderItems();
    }));
    const swap = (i, j) => { if (j < 0 || j >= d.items.length) return; const a = d.items[i]; d.items[i] = d.items[j]; d.items[j] = a; const n = d.items[i].no; d.items[i].no = d.items[j].no; d.items[j].no = n; renderItems(); };
    box.querySelectorAll("[data-up]").forEach(b => b.addEventListener("click", () => swap(+b.getAttribute("data-up"), +b.getAttribute("data-up") - 1)));
    box.querySelectorAll("[data-down]").forEach(b => b.addEventListener("click", () => swap(+b.getAttribute("data-down"), +b.getAttribute("data-down") + 1)));
    box.querySelectorAll("[data-del]").forEach(b => b.addEventListener("click", () => { d.items.splice(+b.getAttribute("data-del"), 1); renderItems(); }));
    box.querySelectorAll("[data-openq]").forEach(a => a.addEventListener("click", (e) => { e.preventDefault(); ctx.openQuestion(a.getAttribute("data-openq")); }));
  }

  // 저장: 납품 문서 + 관련 문항 사용 이력 동기화
  async function save() {
    const d = editing;
    if (!d.school.trim()) { msg("학교·기관명을 입력해 주세요.", true); return; }
    const nos = d.items.map(i => i.no);
    if (new Set(nos).size !== nos.length) { msg("문항 번호가 겹쳐요. [번호 1부터 다시 매기기]를 눌러 정리해 주세요.", true); return; }
    const btn = $("dvSave"); btn.disabled = true; btn.textContent = "저장 중...";
    try {
      const before = editingIsNew ? null : deliveries.find(x => x.id === d.id);
      if (editingIsNew) d.id = nextDeliveryId(deliveries, d.orderDate);
      d.school = d.school.trim();
      d.items = d.items.slice().sort((a, b) => a.no - b.no);
      const now = Date.now();
      const docData = { ...d, copies: d.copies === "" ? "" : Number(d.copies), applicants: d.applicants === "" ? "" : Number(d.applicants), amount: d.amount === "" ? "" : Number(d.amount),
        updatedAt: now, createdAt: before ? (before.createdAt || now) : now };
      await fs.setDoc(fs.doc(db, DELIVERY_COL, d.id), docData);

      // 문항 사용 이력 반영: 이번 구성 + 이전 구성에서 빠진 문항
      const affected = new Set([...d.items.map(i => i.qid), ...((before && before.items) || []).map(i => i.qid)]);
      let n = 0;
      for (const qid of affected) {
        const q = getQ(qid); if (!q) continue;
        const item = d.items.find(i => i.qid === qid);
        const next = nextUsageLog(q.usageLog, d, item);
        if (JSON.stringify(next) !== JSON.stringify(q.usageLog || [])) {
          await fs.updateDoc(fs.doc(db, "questions", qid), { usageLog: next, updatedAt: now });
          q.usageLog = next; n++;
        }
      }
      editingIsNew = false;
      savedSnapshot = JSON.stringify(d);
      renderEditor();
      msg("저장했어요 (" + d.id + "). 문항 " + n + "개의 사용 이력에 반영했어요.");
    } catch (e) {
      console.error(e);
      if (editingIsNew) d.id = "";
      msg("저장하지 못했어요: " + (e.message || e), true);
    } finally { const b = $("dvSave"); if (b) { b.disabled = false; b.textContent = "저장"; } }
  }

  async function remove() {
    const d = editing;
    if (!confirm(d.id + " (" + d.school + ") 납품 기록을 삭제할까요?\n이 납품으로 문항에 붙은 사용 이력도 함께 지워져요. 다른 사용 이력은 그대로예요.")) return;
    try {
      const before = deliveries.find(x => x.id === d.id) || d;
      for (const it of (before.items || [])) {
        const q = getQ(it.qid); if (!q) continue;
        const next = nextUsageLog(q.usageLog, before, null);
        if (next.length !== (q.usageLog || []).length) await fs.updateDoc(fs.doc(db, "questions", it.qid), { usageLog: next, updatedAt: Date.now() });
      }
      await fs.deleteDoc(fs.doc(db, DELIVERY_COL, d.id));
      closeEditor();
    } catch (e) { msg("삭제하지 못했어요: " + (e.message || e), true); }
  }

  // ---------- CSV 내보내기 (엑셀에서 열림) ----------
  function downloadCsv(name, rows) {
    const csv = "﻿" + rows.map(r => r.map(v => '"' + String(v ?? "").replace(/"/g, '""') + '"').join(",")).join("\r\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
  }
  function exportList() {
    const rows = [["납품번호", "학교·기관", "대상", "시험명", "체계", "형태", "시험방식", "문항수", "납품부수", "응시인원", "발주일", "납품일", "응시일", "해설", "해설방식", "해설제공일", "해설링크", "학생용보고서", "학교용보고서", "보고서발송일", "상태", "금액", "담당자", "연락처", "문항구성(번호-ID)", "메모"]];
    filtered().forEach(d => {
      const ex = d.explanation || {}, rp = d.reports || {};
      rows.push([d.id, d.school, d.target, d.examTitle, d.framework === "new" ? "직업공통능력" : "(구)직업기초능력", d.edition, d.mode, (d.items || []).length, d.copies, d.applicants,
        d.orderDate, d.deliveryDate, d.examDate, ex.included ? "O" : "X", (ex.methods || []).join("/"), ex.date, ex.link, rp.student ? "O" : "", rp.school ? "O" : "", rp.sentDate,
        d.status, d.amount, d.contactName, d.contactPhone, (d.items || []).map(i => i.no + "-" + i.qid).join(" "), d.memo]);
    });
    downloadCsv("납품기록_" + today() + ".csv", rows);
  }

  // ---------- 화면 이벤트 ----------
  $("dvNewBtn").addEventListener("click", () => openEditor(null));
  document.querySelectorAll("[data-dvview]").forEach(b => b.addEventListener("click", () => {
    viewMode = b.getAttribute("data-dvview");
    document.querySelectorAll("[data-dvview]").forEach(x => x.classList.toggle("active", x === b));
    renderList();
  }));
  $("dvExportBtn").addEventListener("click", exportList);
  ["dvSearch"].forEach(id => $(id).addEventListener("input", renderList));
  ["dvYear", "dvStatus"].forEach(id => $(id).addEventListener("change", renderList));
  $("dvStatus").innerHTML = '<option value="">상태 전체</option>' + STATUSES.map(s => '<option>' + s + '</option>').join("");

  return {
    start, stop,
    show() { if (editing) renderEditor(); else renderList(); },
    newFromQuestions(qids) { openEditor(null, qids); },
    isEditing() { return !!editing; },
    confirmLeave() { return !editing || confirmLeave(); }
  };
}
