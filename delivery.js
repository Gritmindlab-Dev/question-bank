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

// Firebase 오류를 알기 쉬운 말로
export function friendlyError(e) {
  const code = (e && e.code) || "";
  const m = (e && e.message) || String(e || "");
  if (code === "permission-denied" || /insufficient permissions|PERMISSION_DENIED/i.test(m))
    return "Firebase 보안 규칙에 납품 기록 권한이 아직 없어요. Firebase 콘솔 → Firestore → 규칙에 deliveries 규칙을 붙여 넣고 [게시]해 주세요.";
  if (/undefined/i.test(m)) return "비어 있는 값 때문에 저장이 막혔어요: " + m;
  return m;
}
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const ymd = (d) => { const z = n => String(n).padStart(2, "0"); return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate()); };
const today = () => ymd(new Date());

export function blankDelivery() {
  return {
    id: "", school: "", target: "", contactName: "", contactPhone: "", contactEmail: "",
    examTitle: "", framework: "old", edition: "기본형", mode: "OMR", copies: "", applicants: "", questionCount: "", examType: "", contactAddress: "",
    orderDate: today(), deliveryDate: "", examPlannedDate: "", examDate: "", timeLimit: "",
    items: [],
    explanation: { included: true, methods: ["해설지(PDF/한글)"], date: "", link: "", note: "" },
    reports: { student: false, school: false, sent: false, sentDate: "", dueDate: "" },
    files: { examLink: "", answerLink: "", etcLink: "" },
    quote: { link: "", date: "", bizType: "과세", supply: "", vat: "", total: "", lines: [] },
    attachments: [],
    amount: "", status: "접수", memo: ""
  };
}

// ---------- 첨부 파일 (Firestore에 나눠 저장: deliveries/{id}/files/{fileId}_{n}) ----------
export const FILE_KINDS = ["견적서", "시험지", "정답 및 해설", "학생용 결과보고서", "학교용 결과보고서", "기타"];
export const MAX_FILE_MB = 50;
const CHUNK = 700 * 1024; // base64 글자 수 기준 (문서 1개 1MB 제한 아래)
export function splitChunks(str, size = CHUNK) {
  const out = [];
  for (let i = 0; i < str.length; i += size) out.push(str.slice(i, i + size));
  return out.length ? out : [""];
}
async function fileToBase64(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
  return btoa(bin);
}
function base64ToBlob(b64, type) {
  const bin = atob(b64); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  return new Blob([arr], { type: type || "application/octet-stream" });
}
const fmtSize = (n) => n > 1048576 ? (n / 1048576).toFixed(1) + "MB" : Math.max(1, Math.round(n / 1024)) + "KB";

// 응시일 기준 정렬 키 (응시일이 없으면 맨 뒤)
// 응시일이 없으면 응시 예정일로
export function examDay(d) { return (d && (d.examDate || d.examPlannedDate)) || ""; }
export function examSortKey(d) { return examDay(d) || "9999-99-99"; }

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
    institution: d.school || "", when: examDay(d) || d.deliveryDate || d.orderDate || "",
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

// 견적 계산: 과세면 부가세 10%, 면세면 0. 합계 = 공급가액 + 부가세
export function calcQuote(q) {
  const supply = q.supply === "" || q.supply == null ? "" : Math.round(Number(q.supply) || 0);
  if (supply === "") return { ...q, supply: "", vat: "", total: "" };
  const vat = q.bizType === "면세" ? 0 : Math.round(supply * 0.1);
  return { ...q, supply, vat, total: supply + vat };
}
// 목록·합계에 쓰는 금액 (견적 합계, 없으면 예전 '금액' 칸)
export function totalAmount(d) {
  const t = d && d.quote && d.quote.total;
  if (t !== "" && t != null) return Number(t) || 0;
  return Number(d && d.amount) || 0;
}
const won = (n) => (Number(n) || 0).toLocaleString() + "원";

// 견적서 PDF 글에서 학교·견적일·부수·금액 찾기
export function parseQuoteText(text) {
  const t = String(text || "").replace(/[ \t]+/g, " ");
  const num = (v) => v ? Number(String(v).replace(/[^\d]/g, "")) : "";
  const pick = (re) => { const m = t.match(re); return m ? m[1].trim() : ""; };
  const q = {};
  q.school = pick(/발주자\s*(.+?)\s*(?:등록번호|\n|$)/);
  q.title = pick(/견적명\s*(.+?)\s*(?:공급자|\n|$)/);
  const dm = t.match(/견적일\s*(\d{4})\s*[년.\-/]\s*(\d{1,2})\s*[월.\-/]\s*(\d{1,2})/);
  q.date = dm ? dm[1] + "-" + dm[2].padStart(2, "0") + "-" + dm[3].padStart(2, "0") : "";
  q.supply = num(pick(/(?:소\s*계|공급가액)\s*[\\₩]?\s*([\d,]+)/));
  q.vat = num(pick(/부\s*가\s*세\s*[\\₩]?\s*([\d,]+)/));
  q.total = num(pick(/(?:총\s*계|합\s*계|견적금액)\s*[\\₩]?\s*([\d,]+)/));
  if (q.supply === "" && q.total !== "") q.supply = q.vat ? q.total - q.vat : q.total;
  q.bizType = q.vat ? "과세" : "면세";
  const cm = t.split("\n").map(l => l.match(/모의고사.*?(\d+)\s*부(?![가-힣])/)).find(Boolean) || t.match(/(\d+)\s*부(?![가-힣])/);
  q.copies = cm ? Number(cm[1]) : "";
  const qm = (q.title || "").match(/(\d+)\s*제/) || t.match(/(\d+)\s*제/);
  q.questionCount = qm ? Number(qm[1]) : "";
  q.studentReport = /학생용\s*(?:1p\s*)?보고서|학생용[^\n]*보고서|보고서[^\n]*학생용/.test(t);
  q.schoolReport = /학교용\s*보고서|학교용[^\n]*보고서|보고서[^\n]*학교용/.test(t);
  // 견적 항목: "…항목… 18 부 14,000) 252,000)" → {name, qty, unit, unitPrice, amount}
  q.lines = t.split("\n").map(l => {
    const m = l.match(/^(.*?)(\d[\d,]*)\s*(부|명|개|회|식|권|건|시간|과목|세트|부수)\s*[\\₩]?\s*([\d][\d,.]*)\)?\s*[\\₩]?\s*([\d][\d,.]*)\)?\s*$/);
    if (!m) return null;
    const qty = num(m[2]), unitPrice = num(m[4]), amount = num(m[5]);
    if (!qty || !unitPrice || qty * unitPrice !== amount) return null;
    return { name: m[1].replace(/\s+/g, " ").trim(), qty, unit: m[3], unitPrice, amount };
  }).filter(Boolean);
  return q;
}
// 영업일 더하기 (토·일 제외): 응시일 + 영업일 14일 = 보고서 발송 예정일
export function addBusinessDays(dateStr, n) {
  const m = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return "";
  const d = new Date(+m[1], +m[2] - 1, +m[3]);
  let left = n;
  while (left > 0) { d.setDate(d.getDate() + 1); const w = d.getDay(); if (w !== 0 && w !== 6) left--; }
  const z = (x) => String(x).padStart(2, "0");
  return d.getFullYear() + "-" + z(d.getMonth() + 1) + "-" + z(d.getDate());
}
export const REPORT_BUSINESS_DAYS = 14;
export function reportDueDate(d) { return addBusinessDays(examDay(d), REPORT_BUSINESS_DAYS); }
// 시험 시간 = 문항 수 + 10분
export function timeLimitFor(count) { return count ? Number(count) + 10 : ""; }
// 문항 수: 직접 넣은 값, 없으면 문항 구성 개수
export function questionCountOf(d) { return Number(d && d.questionCount) || ((d && d.items) || []).length || 0; }

// 견적 항목 짧은 이름: "모의고사NCS모의고사기본50제…" → "모의고사", "보고서NCS보고서학생용…" → "보고서(학생용)"
export function shortLineName(name) {
  const n = String(name || "");
  const base = (n.match(/^(모의고사|보고서|해설|강의|특강|풀이|교재|OMR|CBT)/) || [])[1] || n.slice(0, 12);
  const extra = (n.match(/(학생용|학교용|교사용|기본형|맞춤형)/) || [])[1];
  return extra && base !== "모의고사" ? base + "(" + extra + ")" : base;
}
export function linesSummary(lines) {
  return (lines || []).map(l => shortLineName(l.name) + " " + (Number(l.unitPrice) || 0).toLocaleString() + "원/" + l.unit).join(", ");
}

export function answerKeyText(items, getQ) {
  const marks = ["①", "②", "③", "④", "⑤"];
  return items.map(it => {
    const q = getQ(it.qid);
    const a = q && q.answer ? (marks[parseInt(q.answer, 10) - 1] || q.answer) : "?";
    return it.no + "-" + a;
  }).join("  ");
}

export const CSV_HEAD = ["납품번호", "학교 및 기관", "대상", "시험명", "시험유형", "체계", "형태", "시험방식", "문항수", "납품부수", "응시인원", "발주일", "발송일", "응시예정일", "응시일", "해설", "해설방식", "해설제공일", "학생용보고서", "학교용보고서", "보고서발송예정일", "보고서발송일", "상태", "견적일", "사업자구분", "공급가액", "부가세", "합계", "견적단가", "담당자", "연락처", "이메일", "배송주소", "문항구성(번호-ID)", "첨부파일", "메모"];

// CSV 한 줄씩 나누기 (따옴표·줄바꿈 포함 칸 처리, 맨 앞 BOM 제거)
export function parseCsv(text) {
  text = String(text || "").replace(/^\uFEFF/, "");
  const rows = []; let row = [], cell = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += c;
    } else if (c === '"') q = true;
    else if (c === ",") { row.push(cell); cell = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell); rows.push(row); row = []; cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
// 날짜 칸: 2026-12-20 / 2026.12.20 / 2026. 12. 20 / 2026/12/20 / 26.12.20 → 2026-12-20
export function normDate(v) {
  const m = String(v || "").trim().match(/^(\d{2}|\d{4})\s*[.\-/년]\s*(\d{1,2})\s*[.\-/월]\s*(\d{1,2})/);
  if (!m) return "";
  const y = m[1].length === 2 ? "20" + m[1] : m[1];
  return y + "-" + m[2].padStart(2, "0") + "-" + m[3].padStart(2, "0");
}
const yes = (v) => /^(o|y|yes|true|1|예|있음|포함|○|v)$/i.test(String(v || "").trim());
// CSV 한 줄 → 납품 기록 (빈 칸은 기존 값 유지)
export function csvRecordToDelivery(rec, before) {
  const d = before ? JSON.parse(JSON.stringify(before)) : blankDelivery();
  d.explanation = { ...blankDelivery().explanation, ...(d.explanation || {}) };
  d.reports = { ...blankDelivery().reports, ...(d.reports || {}) };
  d.quote = { ...blankDelivery().quote, ...(d.quote || {}) };
  const has = (k) => rec[k] !== undefined && String(rec[k]).trim() !== "";
  const set = (k, fn) => { if (has(k)) fn(String(rec[k]).trim()); };
  set("학교·기관", v => d.school = v); set("학교 및 기관", v => d.school = v); set("학교", v => d.school = v);
  set("대상", v => d.target = v); set("시험명", v => d.examTitle = v);
  set("시험유형", v => d.examType = v);
  set("체계", v => d.framework = /공통/.test(v) ? "new" : "old");
  set("형태", v => d.edition = /맞춤/.test(v) ? "맞춤형(학교 로고)" : "기본형");
  set("시험방식", v => d.mode = /OMR/i.test(v) && /CBT/i.test(v) ? "OMR+CBT" : (/CBT/i.test(v) ? "CBT" : "OMR"));
  set("납품부수", v => d.copies = Number(v.replace(/[^\d.]/g, "")) || "");
  set("응시인원", v => d.applicants = Number(v.replace(/[^\d.]/g, "")) || "");
  set("문항수", v => d.questionCount = Number(v.replace(/[^\d.]/g, "")) || "");
  set("발주일", v => d.orderDate = normDate(v) || d.orderDate);
  set("납품일", v => d.deliveryDate = normDate(v));
  set("응시일", v => d.examDate = normDate(v));
  set("응시예정일", v => d.examPlannedDate = normDate(v));
  set("발송일", v => d.deliveryDate = normDate(v));
  set("해설", v => d.explanation.included = yes(v));
  set("해설방식", v => d.explanation.methods = v.split(/[\/,]/).map(x => x.trim()).filter(Boolean));
  set("해설제공일", v => d.explanation.date = normDate(v));
  set("해설링크", v => d.explanation.link = v);
  set("학생용보고서", v => d.reports.student = yes(v));
  set("학교용보고서", v => d.reports.school = yes(v));
  set("보고서발송일", v => { d.reports.sentDate = normDate(v); if (d.reports.sentDate) d.reports.sent = true; });
  set("상태", v => d.status = STATUSES.includes(v) ? v : d.status);
  set("견적일", v => d.quote.date = normDate(v));
  set("사업자구분", v => d.quote.bizType = /면세/.test(v) ? "면세" : "과세");
  set("공급가액", v => d.quote.supply = Number(v.replace(/[^\d.]/g, "")) || "");
  set("견적서링크", v => d.quote.link = v);
  set("담당자", v => d.contactName = v); set("연락처", v => d.contactPhone = v);
  set("이메일", v => d.contactEmail = v); set("배송주소", v => d.contactAddress = v);
  set("메모", v => d.memo = v);
  set("문항구성(번호-ID)", v => {
    d.items = v.split(/\s+/).map(t => t.match(/^(\d+)\s*-\s*(.+)$/)).filter(Boolean).map(m => ({ no: parseInt(m[1], 10), qid: m[2].trim().toUpperCase() }));
  });
  d.quote = calcQuote(d.quote);
  linksToMemo(d);
  return d;
}

// 같은 학교 다음 회차: 견적, 학교, 담당자, 부수, 시험 조건은 그대로, 문항, 일정, 파일, 상태는 새로
export function nextRoundTitle(t) {
  t = String(t || "");
  if (/(\d+)\s*회/.test(t)) return t.replace(/(\d+)(\s*회)/, (m, n, r) => (parseInt(n, 10) + 1) + r);
  return t ? t + " 2회차" : "";
}
export function copyDelivery(src, todayStr = today()) {
  const c = JSON.parse(JSON.stringify(src));
  const b = blankDelivery();
  return { ...b, ...c,
    id: "", examTitle: nextRoundTitle(c.examTitle),
    orderDate: todayStr, deliveryDate: "", examPlannedDate: "", examDate: "",
    items: [], attachments: [], status: "접수", memo: "",
    explanation: { ...b.explanation, ...(c.explanation || {}), date: "", link: "", note: "" },
    reports: { ...b.reports, student: !!(c.reports || {}).student, school: !!(c.reports || {}).school },
    files: { ...b.files },
    quote: { ...b.quote, ...(c.quote || {}), link: "" },
    copiedFrom: c.id || "" };
}

// 예전 링크 칸, 해설 메모를 메모 하나로 옮김 (내용은 지우지 않고 메모에 붙임)
export function linksToMemo(d) {
  const ex = d.explanation || {}, q = d.quote || {}, f = d.files || {};
  const parts = [["견적서 링크", q.link], ["해설 링크", ex.link], ["해설", ex.note], ["시험지 링크", f.examLink], ["정답 및 해설 링크", f.answerLink], ["기타 링크", f.etcLink]]
    .map(([k, v]) => [k, String(v || "").trim()]).filter(([, v]) => v);
  const memo = String(d.memo || "");
  const add = parts.filter(([, v]) => !memo.includes(v)).map(([k, v]) => k + ": " + v);
  if (add.length) d.memo = (memo ? memo.replace(/\s+$/, "") + "\n" : "") + add.join("\n");
  if (d.quote) d.quote.link = "";
  if (d.explanation) { d.explanation.link = ""; d.explanation.note = ""; }
  d.files = { examLink: "", answerLink: "", etcLink: "" };
  return d;
}

// 파일 끌어다 놓기: el 위에 파일을 놓으면 onFiles(files) 호출
export function makeDropZone(el, onFiles, accept) {
  if (!el || el.dataset.dropReady) return;
  el.dataset.dropReady = "1";
  let depth = 0;
  el.addEventListener("dragenter", (e) => { if (![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); depth++; el.classList.add("dvdragover"); });
  el.addEventListener("dragover", (e) => { if (![...(e.dataTransfer?.types || [])].includes("Files")) return; e.preventDefault(); e.dataTransfer.dropEffect = "copy"; });
  el.addEventListener("dragleave", () => { depth = Math.max(0, depth - 1); if (!depth) el.classList.remove("dvdragover"); });
  el.addEventListener("drop", (e) => {
    e.preventDefault(); e.stopPropagation(); depth = 0; el.classList.remove("dvdragover");
    let files = Array.from(e.dataTransfer?.files || []);
    if (accept) files = files.filter(f => accept.test(f.name));
    if (files.length) onFiles(files);
  });
}

export function initDelivery(ctx) {
  // ctx: { db, fs:{collection,doc,setDoc,updateDoc,onSnapshot,deleteDoc}, getQuestions, getSelectedOrdered,
  //        clearSelection, openQuestion, domainColor, onShow }
  const { db, fs } = ctx;
  let deliveries = [];
  let unsub = null;
  let editing = null;      // 편집 중인 납품 (복사본)
  let editingIsNew = false;
  // ---------- 체크한 납품으로 납품견적 복사하기 ----------
  function renderSelBar() {
    const bar = $("dvSelBar"); if (!bar) return;
    const list = [...selected].map(id => deliveries.find(d => d.id === id)).filter(Boolean);
    if (!list.length) { bar.hidden = true; bar.innerHTML = ""; return; }
    const one = list.length === 1 ? list[0] : null;
    bar.hidden = false;
    bar.innerHTML = '<span class="dvselinfo">' + (one
        ? '<b>' + esc(one.id) + '</b> ' + esc(one.school || "") + ' ' + esc(one.examTitle || "") + ' 선택됨'
        : '<b>' + list.length + '건</b> 선택됨') + '</span>' +
      '<button class="btn small primary" type="button" id="dvNextRound"' + (one ? '' : ' disabled title="한 건만 선택하면 쓸 수 있어요"') + '>납품견적 복사하기</button>' +
      '<button class="btn small ghost" type="button" id="dvSelExport">엑셀 내보내기</button>' +
      '<button class="btn small ghost" type="button" id="dvSelClear">선택 해제</button>';
    if (one) $("dvNextRound").addEventListener("click", () => openNextRound(one));
    $("dvSelExport").addEventListener("click", () => exportXlsx("selected"));
    $("dvSelClear").addEventListener("click", () => { selected.clear(); renderList(); });
  }
  function openNextRound(src) {
    const c = copyDelivery(src);
    const ov = $("dvRoundOverlay");
    const q = src.quote || {};
    const won_ = (v) => v ? Number(v).toLocaleString() + "원" : "-";
    const keep = [
      ["학교 및 기관", src.school], ["담당자", [src.contactName, src.contactPhone].filter(Boolean).join(", ")],
      ["견적", won_(totalAmount(src)) + (linesSummary(q.lines) ? " (" + linesSummary(q.lines) + ")" : "")],
      ["부수, 응시 인원", (src.copies || "-") + "부, " + (src.applicants || "-") + "명"],
      ["문항 수, 시험 시간", (questionCountOf(src) || "-") + "문항, " + (src.timeLimit || "-") + "분"]];
    ov.innerHTML = '<div class="modal"><button type="button" class="modalCloseX" data-close aria-label="닫기">×</button>' +
      '<h2>납품견적 복사하기</h2><div class="modalsub"><b>' + esc(src.id) + '</b> ' + esc(src.school || "") + ' ' + esc(src.examTitle || "") + '을(를) 바탕으로 새 납품을 만들어요.</div>' +
      '<div class="dvround"><div class="dvroundh">그대로 가져와요</div>' + keep.map(([k, v]) => '<div class="dvroundrow"><span>' + esc(k) + '</span><b>' + esc(v || "-") + '</b></div>').join("") + '</div>' +
      '<div class="dvround"><div class="dvroundh">새로 적어요</div>' +
        '<div class="formrow"><label>시험명</label><input type="text" id="dvRoundTitle" value="' + esc(c.examTitle) + '"></div>' +
        '<div class="formrow"><label>시험 유형</label><input type="text" id="dvRoundType" value="' + esc(c.examType || "") + '" placeholder="예: 의수문자기 50제 피듈"></div></div>' +
      '<div class="dvround dvroundempty"><div class="dvroundh">비워 둬요</div>문항 구성, 일정(발송일, 응시일 등), 첨부 파일, 메모. 발주일은 오늘, 상태는 접수로 시작해요.</div>' +
      '<div class="modalbtns"><button class="btn ghost" type="button" data-close>취소</button><button class="btn primary" type="button" id="dvRoundOk">만들기</button></div></div>';
    ov.classList.add("open");
    const close = () => { ov.classList.remove("open"); ov.innerHTML = ""; };
    ov.querySelectorAll("[data-close]").forEach(b => b.addEventListener("click", close));
    ov.onclick = (e) => { if (e.target === ov) close(); };
    setTimeout(() => { const t = $("dvRoundType"); if (t) { t.focus(); t.select(); } }, 0);
    $("dvRoundOk").addEventListener("click", async () => {
      const btn = $("dvRoundOk"); btn.disabled = true; btn.textContent = "만드는 중…";
      try {
        c.examTitle = $("dvRoundTitle").value.trim();
        c.examType = $("dvRoundType").value.trim();
        c.id = nextDeliveryId(deliveries, c.orderDate);
        await persistDelivery(c, null);
        if (!deliveries.find(d => d.id === c.id)) deliveries.push(c);
        close();
        selected.clear();
        renderList();
        const box = $("dvBulkPanel");
        if (box) box.innerHTML = '<div class="okBox">' + esc(c.id) + ' ' + esc(c.school || "") + ' ' + esc(c.examTitle || "") + '을(를) 만들었어요. 응시일, 문항은 목록에서 눌러 채우면 돼요.</div>';
        const tr = document.querySelector('[data-dvid="' + c.id + '"]'); if (tr) tr.classList.add("dvjustmade");
      } catch (e) { console.error(e); btn.disabled = false; btn.textContent = "만들기"; alertBox(friendlyError(e)); }
    });
    function alertBox(t) { const m = ov.querySelector(".modalsub"); if (m) m.innerHTML = '<span style="color:var(--danger)">' + esc(t) + '</span>'; }
  }

  const $ = (id) => document.getElementById(id);
  const getQ = (qid) => ctx.getQuestions().find(q => q.id === qid);

  function start() {
    if (unsub) return;
    unsub = fs.onSnapshot(fs.collection(db, DELIVERY_COL), (snap) => {
      deliveries = snap.docs.map(d => ({ ...d.data(), id: d.id }));
      ctx.onChange && ctx.onChange();
      if (!editing) renderList();
      fillYearFilter();
    }, (err) => {
      console.error(err);
      $("deliveryList").innerHTML = '<div class="dupBox"><b>납품 기록을 불러오지 못했어요.</b> ' + esc(friendlyError(err)) + '</div>';
    });
  }
  function stop() { if (unsub) { unsub(); unsub = null; } deliveries = []; }

  // ---------- 목록 ----------
  function fillYearFilter() {
    const sel = $("dvYear"); const cur = sel.value;
    const years = [...new Set(deliveries.map(d => (examDay(d) || d.orderDate || "").slice(0, 4)).filter(Boolean))].sort().reverse();
    sel.innerHTML = '<option value="">연도 전체</option>' + years.map(y => '<option>' + y + '</option>').join("");
    sel.value = years.includes(cur) ? cur : "";
  }
  function filtered() {
    const kw = $("dvSearch").value.trim().toLowerCase();
    const yr = $("dvYear").value, st = $("dvStatus").value;
    return sortedAll().filter(d => {
      if (yr && !(examDay(d) || d.orderDate || "").startsWith(yr)) return false;
      if (st && d.status !== st) return false;
      if (kw && ![d.id, d.school, d.examTitle, d.examType, d.target, d.contactName, d.memo].join(" ").toLowerCase().includes(kw)) return false;
      return true;
    });
  }
  function sortedAll() {
    const sort = $("dvSort").value;
    const cmp = {
      examAsc: (a, b) => examSortKey(a).localeCompare(examSortKey(b)) || a.id.localeCompare(b.id),
      examDesc: (a, b) => examDay(b).localeCompare(examDay(a)) || b.id.localeCompare(a.id),
      order: (a, b) => (b.orderDate || "").localeCompare(a.orderDate || "") || b.id.localeCompare(a.id)
    }[sort] || ((a, b) => 0);
    return deliveries.slice().sort(cmp);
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
    const totalWon = list.reduce((n, d) => n + totalAmount(d), 0);
    $("dvSummary").innerHTML = '납품 <b>' + list.length + '</b>건, 학교 및 기관 <b>' + schools + '</b>곳, 총 <b>' + totalCopies.toLocaleString() + '</b>부, 출제 문항 <b>' + totalQ + '</b>개, 견적 합계 <b>' + won(totalWon) + '</b>';
    if (viewMode === "school") { renderSchoolView(list); return; }
    if (!list.length) {
      $("deliveryList").innerHTML = '<div class="emptyrow" style="background:var(--card);border:1px solid var(--line);border-radius:12px;">' +
        (deliveries.length ? "조건에 맞는 납품 기록이 없어요." : "아직 납품 기록이 없어요. [＋ 납품 등록]을 누르거나, 문제 목록에서 문항을 골라 [납품 등록]을 눌러 보세요.") + '</div>';
      return;
    }
    const fmt = (v) => v ? esc(v.replace(/-/g, ".")) : '<span style="color:var(--muted)">-</span>';
    const allChecked = list.length && list.every(d => selected.has(d.id));
    let html = '<table class="qtable dvtable"><thead><tr><th style="width:28px;"><input type="checkbox" id="dvSelAll"' + (allChecked ? " checked" : "") + '></th><th>발주일</th><th>발송일</th><th>응시일</th><th>학교 및 기관</th><th>시험명</th><th class="dvtypecol">시험 유형</th><th>문항</th><th>부수</th><th>견적</th><th>상태</th></tr></thead><tbody>';
    list.forEach(d => {
      const ex = d.explanation || {};
      const files = (d.attachments || []).length;
      html += '<tr data-dvid="' + esc(d.id) + '" title="' + esc(d.id) + '">' +
        '<td class="dvselcell"><input type="checkbox" data-dvsel="' + esc(d.id) + '"' + (selected.has(d.id) ? " checked" : "") + '></td>' +
        '<td class="datecell">' + fmt(d.orderDate) + '</td>' +
        '<td class="datecell">' + fmt(d.deliveryDate) + '</td>' +
        '<td class="datecell"><b>' + (d.examDate ? fmt(d.examDate) : (d.examPlannedDate ? '<span class="dvplanned">' + fmt(d.examPlannedDate) + ' 예정</span>' : fmt(""))) + '</b></td>' +
        '<td><b>' + esc(d.school || "-") + '</b>' + (d.target ? ' <span class="subdom">' + esc(d.target) + '</span>' : '') + '</td>' +
        '<td>' + esc(d.examTitle || "-") + (files ? ' <span class="dvkind" title="첨부 파일">📎' + files + '</span>' : '') + '</td>' +
        '<td class="dvtypecol">' + (d.examType ? '<b>' + esc(d.examType) + '</b>' : '<span style="color:var(--muted)">' + (d.framework === "new" ? "직업공통" : "(구)직업기초") + ', ' + esc((d.edition || "").replace("(학교 로고)", "")) + ', ' + esc(d.mode || "") + '</span>') + '</td>' +
        '<td class="datecell">' + (questionCountOf(d) || "-") + '</td>' +
        '<td class="datecell">' + (d.copies !== "" && d.copies != null ? Number(d.copies).toLocaleString() : "-") + '</td>' +
        '<td class="datecell">' + (totalAmount(d) ? won(totalAmount(d)) : '<span style="color:var(--muted)">-</span>') + '</td>' +
        '<td>' + statusChip(d.status) + '</td></tr>';
    });
    html += '</tbody></table>';
    $("deliveryList").innerHTML = html;
    $("deliveryList").querySelectorAll("[data-dvid]").forEach(tr => tr.addEventListener("click", (e) => {
      if (e.target.closest(".dvselcell")) return;
      openEditor(tr.getAttribute("data-dvid"));
    }));
    $("deliveryList").querySelectorAll("[data-dvsel]").forEach(cb => cb.addEventListener("change", () => {
      const id = cb.getAttribute("data-dvsel"); cb.checked ? selected.add(id) : selected.delete(id); updateSelCount();
    }));
    const all = $("dvSelAll");
    if (all) all.addEventListener("change", () => { list.forEach(d => all.checked ? selected.add(d.id) : selected.delete(d.id)); renderList(); });
    updateSelCount();
  }
  function updateSelCount() {
    [...selected].forEach(id => { if (!deliveries.find(d => d.id === id)) selected.delete(id); });
    const b = $("dvExportSel"); if (b) b.textContent = "선택 내보내기 (" + selected.size + ")";
    renderSelBar();
  }

  // ---------- 학교별 보기 ----------
  let viewMode = "list";
  const selected = new Set();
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
      const la = by[a].map(d => examDay(d) || d.orderDate || "").sort().pop() || "";
      const lb = by[b].map(d => examDay(d) || d.orderDate || "").sort().pop() || "";
      return lb.localeCompare(la) || a.localeCompare(b);
    });
    let html = '<div class="dvschools">';
    names.forEach(name => {
      const ds = by[name].slice().sort((a, b) => examSortKey(a).localeCompare(examSortKey(b)));
      const copies = ds.reduce((n, d) => n + (Number(d.copies) || 0), 0);
      const qset = new Set(ds.flatMap(d => (d.items || []).map(i => i.qid)));
      html += '<div class="dvschool"><div class="dvschoolhead"><b>' + esc(name) + '</b>' +
        '<span>납품 ' + ds.length + '건, ' + copies.toLocaleString() + '부, 출제 문항 ' + qset.size + '개, ' + won(ds.reduce((n, d) => n + totalAmount(d), 0)) + '</span></div>' +
        '<table class="qtable dvtable"><tbody>' + ds.map(d =>
          '<tr data-dvid="' + esc(d.id) + '"><td class="idcell">' + esc(d.id) + '</td><td>' + esc(d.examTitle || "-") + (d.target ? ' <span class="subdom">' + esc(d.target) + '</span>' : '') + '</td>' +
          '<td class="datecell">응시 ' + esc(d.examDate || (d.examPlannedDate ? d.examPlannedDate + "(예정)" : "-")) + '</td><td class="datecell">' + (Number(d.copies) || 0).toLocaleString() + '부</td><td class="datecell">' + questionCountOf(d) + '문항</td>' +
          '<td>' + statusChip(d.status) + '</td></tr>').join("") + '</tbody></table></div>';
    });
    html += '</div>';
    $("deliveryList").innerHTML = html;
    $("deliveryList").querySelectorAll("[data-dvid]").forEach(tr => tr.addEventListener("click", () => openEditor(tr.getAttribute("data-dvid"))));
  }

  // ---------- 편집 ----------
  function openEditor(id, presetQids, preset) {
    const found = id ? deliveries.find(d => d.id === id) : null;
    editingIsNew = !found;
    editing = found ? JSON.parse(JSON.stringify(found)) : (preset || blankDelivery());
    editing = { ...blankDelivery(), ...editing,
      explanation: { ...blankDelivery().explanation, ...(editing.explanation || {}) },
      reports: { ...blankDelivery().reports, ...(editing.reports || {}) },
      files: { ...blankDelivery().files, ...(editing.files || {}) },
      quote: { ...blankDelivery().quote, ...(editing.quote || {}) },
      attachments: editing.attachments || [] };
    linksToMemo(editing);
    // 예전 '금액'만 있는 기록은 공급가액 칸으로 보여줌
    if (editing.quote.supply === "" && editing.amount !== "" && editing.amount != null) {
      editing.quote = calcQuote({ ...editing.quote, supply: editing.amount, bizType: "면세" });
    }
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
    // 해설은 항상 제공. 방식은 모의고사 칸의 드롭다운 하나로
    ex.included = true;
    const curMethod = (ex.methods || [])[0] || EXPLAIN_METHODS[0];
    $("deliveryEditor").innerHTML =
      '<div class="dvhead"><button class="btn ghost small" id="dvBack">← 납품 목록</button>' +
      '<h2>' + (editingIsNew ? "새 납품 등록" : esc(d.id) + "  " + esc(d.school || "")) + '</h2>' +
      '<div style="flex:1"></div>' +
      (editingIsNew ? '' : '<button class="btn danger small" id="dvDelete">삭제</button>') +
      '<button class="btn primary" id="dvSave">저장</button></div>' +

      '<div class="dvgrid">' +
      '<section class="dvcard dvquote"><h3>견적 <span class="dvcount">견적서 PDF를 올리면 학교, 금액, 단가, 부수가 자동으로 채워져요</span></h3>' +
        '<div class="dvupload dvwide"><b style="font-size:12.5px;">견적서 파일 올리기</b><input type="file" id="dvQuoteFile" multiple><span class="dvdrophint">또는 여기로 끌어다 놓기</span><span class="dvcount">올린 견적서는 아래 첨부 파일에 보관돼요</span></div>' +
        '<div class="formgrid2">' +
          field("견적일", "quote.date", { type: "date" }) +
          field("사업자 구분", "quote.bizType", { type: "select", options: [["과세", "과세 (부가세 10%)"], ["면세", "면세"]] }) +
          field("공급가액 (원)", "quote.supply", { type: "number" }) +
          '<div class="formrow"><label>부가세 / 합계</label><div class="dvquotesum" id="dvQuoteSum"></div></div>' +
          field("시험 유형 (목록에 표시)", "examType", { placeholder: "예: 의수문자기 50제 피듈" }) +
        '</div>' +
        '<div id="dvQuoteLines"></div>' +
        '<div id="dvPrevPrice"></div>' +
      '</section>' +

      '<section class="dvcard"><h3>학교 및 기관</h3>' +
        field("학교 및 기관명", "school", { placeholder: "예: 수도전기공업고등학교", list: "dvSchoolList" }) +
        '<datalist id="dvSchoolList">' + schoolNames().map(n => '<option value="' + esc(n) + '">').join("") + '</datalist>' +
        field("대상 (학년, 과정)", "target", { placeholder: "예: 3학년 전기과" }) +
        '<div class="formgrid2">' + field("담당자", "contactName") + field("연락처", "contactPhone") + '</div>' +
        field("이메일", "contactEmail") +
        field("배송 주소", "contactAddress", { placeholder: "예: 전북 군산시 ○○로 00, ○○고등학교 교무실 (받는 분)" }) +
        '<div class="dvcontactbar"><button type="button" class="btn small ghost" id="dvLoadContact">담당자 불러오기</button><span class="dvcount" id="dvContactNote"></span></div>' +
      '</section>' +

      '<section class="dvcard"><h3>모의고사</h3>' +
        field("시험명", "examTitle", { placeholder: "예: 2026 NCS 실전 모의고사 1회" }) +
        '<div class="formgrid2">' +
          field("체계", "framework", { type: "select", options: [["old", "(구)직업기초능력"], ["new", "직업공통능력"]] }) +
          field("형태", "edition", { type: "select", options: ["기본형", "맞춤형(학교 로고)"] }) +
          field("시험 방식", "mode", { type: "select", options: ["OMR", "CBT", "OMR+CBT"] }) +
          field("납품 부수", "copies", { type: "number" }) +
          field("응시 인원", "applicants", { type: "number" }) +
          field("문항 수", "questionCount", { type: "number" }) +
          field("시험 시간(분)", "timeLimit", { type: "number" }) +
          '<div class="formrow"><label>해설</label><select id="dvExplainMethod">' + EXPLAIN_METHODS.map(m => '<option' + (m === curMethod ? " selected" : "") + '>' + esc(m) + '</option>').join("") + '</select></div>' +
          '<div class="formrow"><label>보고서</label><select id="dvReportType">' +
            [["none", "없음"], ["student", "학생용"], ["school", "학교용"], ["both", "학생용 + 학교용"]].map(([v, t]) => {
              const cur = d.reports.student && d.reports.school ? "both" : d.reports.student ? "student" : d.reports.school ? "school" : "none";
              return '<option value="' + v + '"' + (v === cur ? " selected" : "") + '>' + t + '</option>';
            }).join("") + '</select></div>' +
          '<div class="formrow dvstatusrow">' + field("상태", "status", { type: "select", options: STATUSES }).replace('<div class="formrow">', '').replace(/<\/div>$/, '') + '</div>' +
        '</div>' +
      '</section>' +

      '<section class="dvcard"><h3>일정</h3><div class="formgrid2">' +
        field("발주일(견적일)", "orderDate", { type: "date" }) +
        field("발송일", "deliveryDate", { type: "date" }) +
        field("응시 예정일", "examPlannedDate", { type: "date" }) +
        field("응시일", "examDate", { type: "date" }) +
        '<div class="formrow"><label>보고서 발송 예정일(응시일+영업일' + REPORT_BUSINESS_DAYS + '일)</label><div class="dvdue" id="dvDue"></div></div>' +
        field("보고서 발송일", "reports.sentDate", { type: "date" }) +
        field("해설 제공일", "explanation.date", { type: "date" }) +
      '</div></section>' +

      '</div>' +

      '<section class="dvcard"><h3>문항 구성 <span class="dvcount" id="dvItemCount">' + d.items.length + '문항</span></h3>' +
        '<div class="dvadd">' +
          '<input type="text" id="dvAddIds" placeholder="문항 ID 입력 (여러 개는 띄어쓰기나 쉼표로: COM-0001 COM-0002)">' +
          '<button class="btn small" id="dvAddBtn">추가</button>' +
          '<button class="btn small ghost" id="dvAddSelected">문제 목록에서 선택한 문항 추가</button>' +
          '<button class="btn small ghost" id="dvRenumber">번호 1부터 다시 매기기</button>' +
          '<button class="btn small primary" id="dvMakeExam">이 구성으로 시험지 만들기(한글)</button>' +
        '</div>' +
        '<div class="dvanalyzebar"><b>시험지 파일로 문항 채우기</b> <span class="dvcount">예전에 납품한 시험지(PDF/DOCX)를 올리면 문제를 나눠서 문제은행 문항과 맞춰 드려요</span>' +
          '<input type="file" id="dvExamFile" accept=".pdf,.docx"><span class="dvdrophint">또는 여기로 끌어다 놓기</span></div>' +
        '<div id="dvAnalyze"></div>' +
        '<div id="dvItems"></div>' +
        '<div class="dvkey"><b>정답표</b> <span id="dvKey"></span></div>' +
      '</section>' +

      '<section class="dvcard"><h3>첨부 파일 <span class="dvcount">시험지, 해설, 결과보고서 등 (파일당 ' + MAX_FILE_MB + 'MB까지, 견적서는 위 견적 칸에서)</span></h3>' +
        '<div class="dvupload"><select id="dvFileKind">' + FILE_KINDS.filter(k => k !== "견적서").map(k => '<option>' + k + '</option>').join("") + '</select>' +
        '<input type="file" id="dvFileInput" multiple><span class="dvdrophint">또는 여기로 끌어다 놓기</span><span id="dvFileStatus" class="dvcount"></span></div>' +
        '<div id="dvFiles"></div>' +
      '</section>' +

      '<section class="dvcard"><h3>메모 <span class="dvcount">링크도 여기에 적어 두세요</span></h3>' + field("", "memo", { type: "textarea", rows: 4 }) + '</section>' +
      '<div id="dvMsg"></div>';

    renderItems();
    renderQuoteSum();
    renderFiles();
    if (analysis) renderAnalysis();
    const root = $("deliveryEditor");
    root.querySelectorAll("[data-k]").forEach(el => {
      el.addEventListener(el.type === "checkbox" ? "change" : "input", () => {
        const keys = el.getAttribute("data-k").split(".");
        let o = editing; keys.slice(0, -1).forEach(k => { o[k] = o[k] || {}; o = o[k]; });
        o[keys[keys.length - 1]] = el.type === "checkbox" ? el.checked : el.value;
        const k = el.getAttribute("data-k");
        if (k === "school") {
          renderItems();
          const note = fillContact(editing, false);
          if (note) {
            ["contactName", "contactPhone", "contactEmail", "contactAddress", "target"].forEach(f => { const x = document.querySelector('[data-k="' + f + '"]'); if (x) x.value = editing[f] || ""; });
            $("dvContactNote").textContent = note;
          }
        }
        if (k === "questionCount") {
          editing.timeLimit = timeLimitFor(+el.value);
          const tl = document.querySelector('[data-k="timeLimit"]'); if (tl) tl.value = editing.timeLimit;
        }
        if (k === "copies") {
          editing.applicants = el.value;
          const ap = document.querySelector('[data-k="applicants"]'); if (ap) ap.value = el.value;
        }
        if (k === "examTitle") {
          const m = el.value.match(/(\d+)\s*제/);
          if (m) { setQuestionCount(+m[1]); }
        }
        if (k === "examDate" || k === "examPlannedDate") renderDue();
        // 보고서 발송일을 넣으면 발송한 것으로 보고 상태도 '보고서 발송'으로
        if (k === "reports.sentDate") {
          editing.reports.sent = !!el.value;
          if (el.value && STATUSES.indexOf(editing.status) < STATUSES.indexOf("보고서 발송")) { editing.status = "보고서 발송"; const st = document.querySelector('[data-k="status"]'); if (st) st.value = editing.status; }
          renderDue();
        }
        if (el.getAttribute("data-k").startsWith("quote.")) renderQuoteSum();
      });
    });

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
    $("dvMakeExam").addEventListener("click", makeExam);
    $("dvLoadContact").addEventListener("click", () => {
      const has = editing.contactName || editing.contactPhone || editing.contactEmail || editing.contactAddress;
      if (!lastContactFor(editing.school, editing.id)) { $("dvContactNote").textContent = editing.school ? "이 학교로 저장된 담당자가 아직 없어요. 한 번 입력해서 저장하면 다음부터 불러올 수 있어요." : "학교 및 기관명을 먼저 넣어 주세요."; return; }
      if (has && !confirm("지금 입력된 담당자를 지난 담당자 정보로 바꿀까요?")) return;
      const note = fillContact(editing, true);
      ["contactName", "contactPhone", "contactEmail", "contactAddress", "target"].forEach(f => { const x = document.querySelector('[data-k="' + f + '"]'); if (x) x.value = editing[f] || ""; });
      $("dvContactNote").textContent = note;
    });
    $("dvExplainMethod").addEventListener("change", (e) => { editing.explanation.methods = [e.target.value]; editing.explanation.included = true; });
    $("dvReportType").addEventListener("change", (e) => {
      const v = e.target.value;
      editing.reports.student = v === "student" || v === "both";
      editing.reports.school = v === "school" || v === "both";
    });
    $("dvExamFile").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; if (f) analyzeExamFile(f); });
    if ($("dvFileInput")) $("dvFileInput").addEventListener("change", (e) => uploadFiles(Array.from(e.target.files || [])));
    const onQuoteFiles = async (files) => {
      const pdf = files.find(f => /\.pdf$/i.test(f.name));
      // 견적서를 먼저 읽어 학교·금액 등을 채운 뒤 저장·첨부
      const filled = pdf ? await applyQuoteFile(editing, pdf, (t) => msg("견적서 " + t)) : null;
      if (filled) renderEditor();
      await uploadFiles(files, "견적서");
      if (filled) msg("견적서를 읽어 채웠어요: " + filled);
    };
    $("dvQuoteFile").addEventListener("change", (e) => onQuoteFiles(Array.from(e.target.files || [])));
    makeDropZone(root.querySelector(".dvquote .dvupload"), onQuoteFiles);
    makeDropZone(root.querySelector(".dvanalyzebar"), (files) => analyzeExamFile(files[0]), /\.(pdf|docx)$/i);
    makeDropZone($("dvFileInput") && $("dvFileInput").closest(".dvupload"), (files) => uploadFiles(files));
  }

  // 같은 학교의 가장 최근 담당자 (담당자·연락처·이메일·대상)
  function lastContactFor(school, exceptId) {
    const key = normSchool(school);
    if (!key) return null;
    const hit = deliveries.filter(x => x.id !== exceptId && normSchool(x.school) === key && (x.contactName || x.contactPhone || x.contactEmail || x.contactAddress))
      .sort((a, b) => (b.orderDate || "").localeCompare(a.orderDate || "") || (b.updatedAt || 0) - (a.updatedAt || 0))[0];
    return hit ? { contactName: hit.contactName || "", contactPhone: hit.contactPhone || "", contactEmail: hit.contactEmail || "", contactAddress: hit.contactAddress || "", target: hit.target || "", from: hit.id } : null;
  }
  // 담당자 칸이 비어 있으면 지난 담당자로 채움 (force면 덮어씀). 채웠으면 설명 문구를 돌려줌
  function fillContact(d, force) {
    const c = lastContactFor(d.school, d.id);
    if (!c) return "";
    const empty = !d.contactName && !d.contactPhone && !d.contactEmail && !d.contactAddress;
    if (!force && !empty) return "";
    d.contactName = c.contactName; d.contactPhone = c.contactPhone; d.contactEmail = c.contactEmail; d.contactAddress = c.contactAddress;
    if (!d.target && c.target) d.target = c.target;
    return "지난 납품(" + c.from + ")의 담당자를 불러왔어요: " + [c.contactName, c.contactPhone, c.contactEmail].filter(Boolean).join(", ");
  }

  // 예전에 쓴 학교명 (납품 기록 + 문항 사용 이력) — 같은 학교를 같은 이름으로 적도록 자동완성
  function schoolNames() {
    const names = [...deliveries.map(d => d.school), ...ctx.getQuestions().flatMap(q => (q.usageLog || []).map(u => u.institution))]
      .map(n => String(n || "").trim()).filter(Boolean);
    return [...new Set(names)].sort((a, b) => a.localeCompare(b));
  }

  // 같은 학교의 지난 견적 단가 (다음 견적 참고용)
  function prevPricesFor(d) {
    const key = normSchool(d.school);
    const others = deliveries.filter(x => x.id !== d.id && x.quote && (x.quote.lines || []).length)
      .sort((a, b) => (b.quote.date || b.orderDate || "").localeCompare(a.quote.date || a.orderDate || ""));
    const same = key ? others.filter(x => normSchool(x.school) === key) : [];
    return { same: same.slice(0, 3), recent: others.slice(0, 3) };
  }
  function renderQuoteLines() {
    const box = $("dvQuoteLines"); if (!box) return;
    const lines = (editing.quote && editing.quote.lines) || [];
    box.innerHTML = lines.length ? '<table class="qtable dvitems dvqlines"><thead><tr><th>견적 항목</th><th>수량</th><th>단가</th><th>금액</th></tr></thead><tbody>' +
      lines.map(l => '<tr><td title="' + esc(l.name) + '">' + esc(shortLineName(l.name)) + ' <span class="subdom">' + esc(l.name.slice(0, 40)) + '</span></td><td class="datecell">' + l.qty + l.unit + '</td><td class="datecell"><b>' + won(l.unitPrice) + '</b></td><td class="datecell">' + won(l.amount) + '</td></tr>').join("") +
      '</tbody></table>' : '';
    const pb = $("dvPrevPrice"); if (!pb) return;
    const { same, recent } = prevPricesFor(editing);
    const list = same.length ? same : recent;
    pb.innerHTML = list.length ? '<div class="dvprev"><b>' + (same.length ? "이 학교 지난 견적" : "최근 다른 견적") + '</b>' +
      list.map(x => '<div>' + esc(x.quote.date || x.orderDate || "") + ', ' + esc(x.school) + ', ' + esc(linesSummary(x.quote.lines)) + ', 합계 ' + won(totalAmount(x)) + '</div>').join("") + '</div>' : '';
  }
  function setQuestionCount(n) {
    editing.questionCount = n; editing.timeLimit = timeLimitFor(n);
    const qc = document.querySelector('[data-k="questionCount"]'); if (qc) qc.value = n;
    const tl = document.querySelector('[data-k="timeLimit"]'); if (tl) tl.value = editing.timeLimit;
  }
  function renderDue() {
    const box = $("dvDue"); if (!box) return;
    const due = reportDueDate(editing);
    editing.reports.dueDate = due;
    const late = due && !editing.reports.sentDate && due < today();
    box.innerHTML = due ? '<b' + (late ? ' style="color:var(--danger)"' : '') + '>' + esc(due) + '</b>' + (!editing.examDate ? ' <span class="dvcount">(응시 예정일 기준)</span>' : '') + (late ? ' <span class="dvwarn">지남</span>' : '') : '<span style="color:var(--muted)">응시(예정)일을 넣으면 자동으로 계산돼요</span>';
  }
  function renderQuoteSum() {
    renderDue();
    renderQuoteLines();
    const box = $("dvQuoteSum"); if (!box) return;
    editing.quote = calcQuote(editing.quote);
    const q = editing.quote;
    box.innerHTML = q.supply === "" ? '<span style="color:var(--muted)">공급가액을 넣으면 자동 계산돼요</span>'
      : '부가세 <b>' + won(q.vat) + '</b>, 합계 <b>' + won(q.total) + '</b>';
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
    if ($("dvItemCount")) $("dvItemCount").textContent = d.items.length + "문항";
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
    if (!d.school.trim()) { msg("학교 및 기관명을 입력해 주세요.", true); return false; }
    const nos = d.items.map(i => i.no);
    if (new Set(nos).size !== nos.length) { msg("문항 번호가 겹쳐요. [번호 1부터 다시 매기기]를 눌러 정리해 주세요.", true); return false; }
    const btn = $("dvSave"); btn.disabled = true; btn.textContent = "저장 중...";
    try {
      const before = editingIsNew ? null : deliveries.find(x => x.id === d.id);
      if (editingIsNew) d.id = nextDeliveryId(deliveries, d.orderDate);
      const n = await persistDelivery(d, before);
      editingIsNew = false;
      savedSnapshot = JSON.stringify(d);
      renderEditor();
      msg("저장했어요 (" + d.id + "). 문항 " + n + "개의 사용 이력에 반영했어요.");
      return true;
    } catch (e) {
      console.error(e);
      if (editingIsNew) d.id = "";
      msg("저장하지 못했어요: " + friendlyError(e), true);
      return false;
    } finally { const b = $("dvSave"); if (b) { b.disabled = false; b.textContent = "저장"; } }
  }

  // 납품 기록 저장 + 문항 사용 이력 동기화 (편집 저장·일괄 등록·CSV 가져오기 공통). 바뀐 문항 수를 돌려줌
  async function persistDelivery(d, before) {
    d.school = (d.school || "").trim();
    d.items = (d.items || []).slice().sort((a, b) => a.no - b.no);
    const now = Date.now();
    d.quote = calcQuote(d.quote || blankDelivery().quote);
    d.reports = { ...blankDelivery().reports, ...(d.reports || {}) };
    d.reports.dueDate = reportDueDate(d);
    d.explanation = { ...blankDelivery().explanation, ...(d.explanation || {}), included: true };
    if (!(d.explanation.methods || []).length) d.explanation.methods = [EXPLAIN_METHODS[0]];
    d.amount = d.quote.total === "" ? (d.amount ?? "") : d.quote.total;
    const num = (v) => v === "" || v == null ? "" : Number(v);
    const docData = JSON.parse(JSON.stringify({ ...d, copies: num(d.copies), applicants: num(d.applicants), questionCount: num(d.questionCount), amount: num(d.amount),
      updatedAt: now, createdAt: before ? (before.createdAt || now) : now }));
    await fs.setDoc(fs.doc(db, DELIVERY_COL, d.id), docData);
    if (!deliveries.find(x => x.id === d.id)) deliveries.push({ ...docData });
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
    return n;
  }

  // ---------- 시험지 파일 분석 ----------
  let analysis = null; // {file, rows:[{no,item,q,sim,accept,register}]}
  async function analyzeExamFile(file) {
    const box = $("dvAnalyze");
    box.innerHTML = '<div class="emptyrow" style="padding:14px;">' + esc(file.name) + ' 분석 중… (문항이 많으면 조금 걸려요)</div>';
    try {
      const rows = await ctx.analyzeExamFile(file, (t) => { box.innerHTML = '<div class="emptyrow" style="padding:14px;">' + esc(file.name) + ' — ' + esc(t) + '<br><span class="dvcount">그림으로 된 PDF라 글자를 하나씩 읽고 있어요. 쪽수가 많으면 몇 분 걸려요. 창을 닫지 말아 주세요.</span></div>'; });
      const th = ctx.simThreshold || 0.7;
      // 글자 인식 결과는 오타가 있을 수 있어 '새로 등록'을 기본으로 고르지 않음
      analysis = { file, ocr: rows.some(r => r.ocr), rows: rows.map(r => ({ ...r, accept: !!r.q && r.sim >= th, register: !r.ocr && (!r.q || r.sim < 0.5) })) };
      renderAnalysis();
    } catch (e) { console.error(e); box.innerHTML = '<div class="dupBox"><b>분석하지 못했어요.</b> ' + esc(e.message || e) + '</div>'; }
    const inp = $("dvExamFile"); if (inp) inp.value = "";
  }
  function renderAnalysis() {
    const box = $("dvAnalyze"); if (!box || !analysis) return;
    const th = ctx.simThreshold || 0.7;
    const rows = analysis.rows;
    const nMatch = rows.filter(r => r.accept).length, nReg = rows.filter(r => !r.accept && r.register).length;
    let html = '<div class="dvanalysis">' + (analysis.ocr ? '<div class="dvocrnote">그림으로 된 PDF라 <b>글자 인식(OCR)</b>으로 읽었어요. 오타가 있을 수 있어서, 문제은행에 없는 문항은 기본으로 "제외"해 두었어요. 일치도 50~70%는 직접 확인해 주세요.</div>' : '') +
      '<div class="dvanalysishead"><b>' + esc(analysis.file.name) + '</b> — ' + rows.length + '문항 인식, 문제은행과 일치 <b>' + nMatch + '</b>, 새로 등록 <b>' + nReg + '</b>, 제외 <b>' + (rows.length - nMatch - nReg) + '</b></div>' +
      '<table class="qtable dvitems"><thead><tr><th>번호</th><th>파일에서 인식한 문제</th><th>문제은행 문항</th><th>일치도</th><th>처리</th></tr></thead><tbody>';
    rows.forEach((r, i) => {
      const pct = Math.round(r.sim * 100);
      const cls = r.q && r.sim >= th ? "ok" : (r.q && r.sim >= 0.5 ? "mid" : "none");
      html += '<tr><td class="datecell">' + esc(r.no) + '</td>' +
        '<td class="dvstem">' + esc((r.item.stem || "").slice(0, 70)) + '</td>' +
        '<td class="dvstem">' + (r.q ? '<span class="idcell">' + esc(r.q.id) + '</span> ' + esc((r.q.stem || "").slice(0, 40)) : '<span style="color:var(--muted)">비슷한 문항 없음</span>') + '</td>' +
        '<td><span class="dvsim ' + cls + '">' + (r.q ? pct + "%" : "-") + '</span></td>' +
        '<td style="white-space:nowrap;font-size:12px;">' +
          (r.q ? '<label class="dvcheck"><input type="radio" name="dvA' + i + '" data-ai="' + i + '" data-act="accept"' + (r.accept ? " checked" : "") + '> 이 문항으로</label>' : '') +
          '<label class="dvcheck"><input type="radio" name="dvA' + i + '" data-ai="' + i + '" data-act="register"' + (!r.accept && r.register ? " checked" : "") + '> 새로 등록</label>' +
          '<label class="dvcheck"><input type="radio" name="dvA' + i + '" data-ai="' + i + '" data-act="skip"' + (!r.accept && !r.register ? " checked" : "") + '> 제외</label>' +
        '</td></tr>';
    });
    html += '</tbody></table>' +
      '<div class="dvanalysisfoot">' +
        '<label class="dvcheck"><input type="checkbox" id="dvAttachExam" checked> 이 파일을 첨부 파일(시험지)로도 보관</label>' +
        '<div style="flex:1"></div><button class="btn small ghost" id="dvAnalyzeCancel">취소</button>' +
        '<button class="btn small primary" id="dvAnalyzeApply">문항 구성에 반영</button></div></div>';
    box.innerHTML = html;
    box.querySelectorAll("[data-ai]").forEach(el => el.addEventListener("change", () => {
      const r = analysis.rows[+el.getAttribute("data-ai")]; const act = el.getAttribute("data-act");
      r.accept = act === "accept"; r.register = act === "register"; renderAnalysis();
    }));
    $("dvAnalyzeCancel").addEventListener("click", () => { analysis = null; box.innerHTML = ""; });
    $("dvAnalyzeApply").addEventListener("click", applyAnalysis);
  }
  async function applyAnalysis() {
    const rows = analysis.rows;
    const nReg = rows.filter(r => !r.accept && r.register).length;
    if (editing.items.length && !confirm("지금 문항 구성(" + editing.items.length + "문항)을 파일 분석 결과로 바꿀까요?")) return;
    if (nReg && !confirm("문제은행에 없는 " + nReg + "문항을 새로 등록할까요? (출처: " + (editing.examTitle || analysis.file.name) + ")")) return;
    const btn = $("dvAnalyzeApply"); btn.disabled = true;
    try {
      const items = []; const used = new Set(); let made = 0;
      for (const r of rows.slice().sort((a, b) => a.no - b.no)) {
        let qid = null;
        if (r.accept && r.q) qid = r.q.id;
        else if (r.register) {
          btn.textContent = "새 문항 등록 중… " + (++made) + "/" + nReg;
          qid = await ctx.registerQuestion(r.item, { source: editing.examTitle || analysis.file.name.replace(/\.[^.]+$/, ""), framework: editing.framework, createdDate: editing.orderDate });
        }
        if (qid && !used.has(qid)) { used.add(qid); items.push({ no: r.no, qid }); }
      }
      editing.items = items;
      if (editing.questionCount === "" || editing.questionCount == null) editing.questionCount = items.length;
      if (editing.timeLimit === "" || editing.timeLimit == null) editing.timeLimit = timeLimitFor(editing.questionCount);
      const attach = $("dvAttachExam") && $("dvAttachExam").checked;
      const file = analysis.file;
      analysis = null; $("dvAnalyze").innerHTML = "";
      renderEditor();
      if (attach) await uploadFiles([file], "시험지");
      msg("문항 구성에 " + items.length + "문항을 넣었어요" + (made ? " (새로 등록 " + made + "문항)" : "") + ". [저장]을 눌러야 납품 기록과 문항 사용 이력에 반영돼요.");
    } catch (e) { console.error(e); msg("반영하지 못했어요: " + friendlyError(e), true); btn.disabled = false; btn.textContent = "문항 구성에 반영"; }
  }

  // 견적서 PDF를 읽어 납품 기록(d)에 채우기. 채운 내용 설명을 돌려줌 (못 읽으면 null)
  async function applyQuoteFile(d, file, onProgress) {
    let q;
    try { q = parseQuoteText(await (ctx.readPdfText ? ctx.readPdfText(file, onProgress) : ctx.extractPdfText(file))); } catch (e) { console.error(e); return null; }
    if (q.supply === "" && !q.date && !q.school) return null;
    d.quote = calcQuote({ ...d.quote, date: q.date || d.quote.date, bizType: q.bizType, supply: q.supply !== "" ? q.supply : d.quote.supply, lines: q.lines.length ? q.lines : (d.quote.lines || []) });
    if (q.school) d.school = q.school;
    const cnote = fillContact(d, false);
    if (!d.examTitle && q.title) d.examTitle = q.title;
    // 규칙: 응시 인원 = 납품 부수, 시험 시간 = 문항 수(○○제) + 10분
    if (q.copies) { d.copies = q.copies; d.applicants = q.copies; }
    if (q.questionCount) { d.questionCount = q.questionCount; d.timeLimit = timeLimitFor(q.questionCount); }
    d.reports = { ...blankDelivery().reports, ...(d.reports || {}) };
    if (q.studentReport) d.reports.student = true;
    if (q.schoolReport) d.reports.school = true;
    if (q.date && (!d.orderDate || d.orderDate === today())) d.orderDate = q.date;
    const parts = [q.school || d.school, "견적일 " + (q.date || "-"), q.bizType, "공급가액 " + won(d.quote.supply), "부가세 " + won(d.quote.vat), "합계 " + won(d.quote.total)];
    if (q.copies) parts.push(q.copies + "부(응시 인원 " + d.applicants + "명)");
    if (q.questionCount) parts.push("문항 수 " + q.questionCount + ", 시험 시간 " + d.timeLimit + "분");
    if (q.studentReport || q.schoolReport) parts.push([q.studentReport ? "학생용" : "", q.schoolReport ? "학교용" : ""].filter(Boolean).join(", ") + " 보고서 체크");
    if (q.lines.length) parts.push("단가 " + linesSummary(q.lines));
    if (cnote) parts.push("담당자 " + (d.contactName || d.contactPhone));
    if (q.total !== "" && q.total !== d.quote.total) parts.push("(견적서 총계 " + won(q.total) + "와 계산이 달라요. 확인해 주세요)");
    return parts.join(", ");
  }

  // (예전 방식) 견적서 PDF를 읽어 견적 칸 채우기
  async function fillQuoteFromPdf(file) {
    try {
      const q = parseQuoteText(await ctx.extractPdfText(file));
      if (q.supply === "" && !q.date) { msg("견적서는 첨부했어요. 다만 금액을 읽지 못해서 견적 칸은 직접 입력해 주세요.", true); return; }
      const d = editing;
      d.quote = calcQuote({ ...d.quote, date: q.date || d.quote.date, bizType: q.bizType, supply: q.supply !== "" ? q.supply : d.quote.supply });
      if ((!d.school || d.school.startsWith("저장 테스트")) && q.school) d.school = q.school;
      if (!d.examTitle && q.title) d.examTitle = q.title;
      if ((d.copies === "" || d.copies == null) && q.copies) d.copies = q.copies;
      const filled = ["견적일 " + (q.date || "-"), q.bizType, "공급가액 " + won(q.supply), "부가세 " + won(q.vat), "합계 " + won(d.quote.total)];
      if (q.total !== "" && q.total !== d.quote.total) filled.push("(견적서 총계 " + won(q.total) + "와 계산이 달라요. 확인해 주세요)");
      await save();
      msg("견적서를 읽어 채웠어요: " + filled.join(", ") + (q.copies ? ", " + q.copies + "부" : ""));
    } catch (e) { console.error(e); msg("견적서는 첨부했지만 내용을 읽지 못했어요: " + friendlyError(e), true); }
  }

  // ---------- 첨부 파일 ----------
  function renderFiles() {
    const box = $("dvFiles"); if (!box) return;
    const list = editing.attachments || [];
    if (!list.length) { box.innerHTML = '<div class="emptyrow" style="padding:12px;">첨부한 파일이 없어요.</div>'; return; }
    box.innerHTML = '<table class="qtable dvitems"><tbody>' + list.map((f, i) =>
      '<tr><td><span class="dvkind">' + esc(f.kind) + '</span></td><td>' + esc(f.name) + '</td><td class="datecell">' + fmtSize(f.size) + '</td>' +
      '<td class="datecell">' + esc((f.uploadedAt || "").slice(0, 10)) + '</td>' +
      '<td style="white-space:nowrap;"><button class="btn small ghost" data-dl="' + i + '">내려받기</button><button class="btn small ghost" data-rmf="' + i + '">삭제</button></td></tr>').join("") +
      '</tbody></table>';
    box.querySelectorAll("[data-dl]").forEach(b => b.addEventListener("click", () => downloadFile(list[+b.getAttribute("data-dl")], b)));
    box.querySelectorAll("[data-rmf]").forEach(b => b.addEventListener("click", () => removeFile(+b.getAttribute("data-rmf"))));
  }
  const filesCol = (dId) => "deliveries/" + dId + "/files";
  async function persistAttachments() {
    const now = Date.now();
    await fs.updateDoc(fs.doc(db, DELIVERY_COL, editing.id), { attachments: editing.attachments, updatedAt: now });
    const saved = JSON.parse(savedSnapshot || "null");
    if (saved) { saved.attachments = editing.attachments; savedSnapshot = JSON.stringify(saved); }
  }
  async function storeFile(dId, file, kind, onProgress) {
    const fileId = "f" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const parts = splitChunks(await fileToBase64(file));
    for (let n = 0; n < parts.length; n++) {
      await fs.setDoc(fs.doc(db, filesCol(dId), fileId + "_" + n), { data: parts[n], n, of: parts.length });
      onProgress && onProgress(n + 1, parts.length);
    }
    return { id: fileId, kind, name: file.name, size: file.size, type: file.type || "", chunks: parts.length, uploadedAt: new Date().toISOString() };
  }
  async function uploadFiles(files, kindArg) {
    const kind = kindArg || ($("dvFileKind") ? $("dvFileKind").value : "기타");
    if (editingIsNew) {
      msg("파일을 올리기 전에 납품 기록을 먼저 저장할게요…");
      if (!(await save())) return;
    }
    const st = $("dvFileStatus") || { set textContent(v) {} };
    for (const file of files) {
      if (file.size > MAX_FILE_MB * 1048576) { msg(file.name + ": " + MAX_FILE_MB + "MB보다 커서 올릴 수 없어요. 구글 드라이브에 올리고 링크 칸에 넣어 주세요.", true); continue; }
      try {
        st.textContent = file.name + " 올리는 중…";
        const meta = await storeFile(editing.id, file, kind, (n, of) => { st.textContent = file.name + " 올리는 중… " + n + "/" + of; });
        editing.attachments = [...(editing.attachments || []), meta];
        await persistAttachments();
        renderFiles();
      } catch (e) { console.error(e); msg(file.name + "을(를) 올리지 못했어요: " + friendlyError(e), true); }
    }
    st.textContent = ""; ["dvFileInput", "dvQuoteFile"].forEach(id => { const inp = $(id); if (inp) inp.value = ""; });
  }
  async function downloadFile(f, btn) {
    const old = btn.textContent; btn.disabled = true; btn.textContent = "받는 중…";
    try {
      let b64 = "";
      for (let n = 0; n < f.chunks; n++) {
        const snap = await fs.getDoc(fs.doc(db, filesCol(editing.id), f.id + "_" + n));
        if (!snap.exists()) throw new Error("파일 조각이 없어요 (" + (n + 1) + "/" + f.chunks + ")");
        b64 += snap.data().data;
      }
      const a = document.createElement("a");
      a.href = URL.createObjectURL(base64ToBlob(b64, f.type)); a.download = f.name;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) { msg("내려받지 못했어요: " + friendlyError(e), true); }
    finally { btn.disabled = false; btn.textContent = old; }
  }
  async function deleteFileChunks(dId, f) {
    for (let n = 0; n < (f.chunks || 1); n++) await fs.deleteDoc(fs.doc(db, filesCol(dId), f.id + "_" + n));
  }
  async function removeFile(i) {
    const f = editing.attachments[i];
    if (!confirm(f.name + " 파일을 삭제할까요?")) return;
    try {
      await deleteFileChunks(editing.id, f);
      editing.attachments = editing.attachments.filter((_, j) => j !== i);
      await persistAttachments(); renderFiles();
    } catch (e) { msg("파일을 삭제하지 못했어요: " + friendlyError(e), true); }
  }

  // 문항 구성 순서 그대로 한글(HWPX) 시험지 + 정답표 만들기 (문제은행의 한글 내보내기 사용)
  function makeExam() {
    const d = editing;
    const items = d.items.slice().sort((a, b) => a.no - b.no);
    if (!items.length) { msg("문항 구성이 비어 있어요.", true); return; }
    const gaps = items.some((it, i) => it.no !== i + 1);
    if (gaps) { msg("시험지 번호는 1번부터 순서대로 매겨져요. 지금 번호가 1부터 이어지지 않아서, [번호 1부터 다시 매기기]를 먼저 눌러 주세요.", true); return; }
    const list = items.map(it => getQ(it.qid));
    const missing = items.filter((it, i) => !list[i]).map(it => it.qid);
    if (missing.length) { msg("문제은행에 없는 문항이 있어요: " + missing.join(", "), true); return; }
    ctx.openHwpx(list, {
      hwpx_title: [d.school, d.examTitle].filter(Boolean).join(" ") || "그릿마인드랩 NCS 모의고사",
      hwpx_sub: d.framework === "new" ? "직업공통능력평가" : "직업기초능력평가",
      hwpx_time: d.timeLimit || ""
    });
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
      for (const f of (before.attachments || [])) await deleteFileChunks(d.id, f);
      await fs.deleteDoc(fs.doc(db, DELIVERY_COL, d.id));
      deliveries = deliveries.filter(x => x.id !== d.id);
      closeEditor();
      ctx.onChange && ctx.onChange();
    } catch (e) { msg("삭제하지 못했어요: " + friendlyError(e), true); }
  }

  // ---------- 견적서로 납품 등록 (견적서 여러 개도 한 번에) ----------
  async function quoteImport(files) {
    const box = $("dvBulkPanel");
    const log = [];
    const draw = (head) => { box.innerHTML = '<div class="dvanalysis"><b>' + esc(head) + '</b><div class="dvbulklog">' + log.map(esc).join("<br>") + '</div></div>'; };
    draw("견적서 " + files.length + "개 읽는 중…");
    let last = null, ok = 0;
    for (const file of files) {
      try {
        const d = blankDelivery();
        const filled = /\.pdf$/i.test(file.name) ? await applyQuoteFile(d, file, (t) => draw("견적서 읽는 중: " + file.name + " " + t)) : null;
        if (!d.school) d.school = file.name.replace(/\.[^.]+$/, "");
        d.status = "접수";
        d.id = nextDeliveryId(deliveries, d.orderDate);
        await persistDelivery(d, null);
        try {
          const att = await storeFile(d.id, file, "견적서");
          d.attachments = [att];
          await fs.updateDoc(fs.doc(db, DELIVERY_COL, d.id), { attachments: d.attachments });
        } catch (e) { log.push("  ⚠ 견적서 첨부 실패: " + friendlyError(e)); }
        log.push("✓ " + d.id + " — " + (filled || (file.name + " (내용을 읽지 못해 파일만 첨부했어요)")));
        last = d.id; ok++;
      } catch (e) { console.error(e); log.push("✕ " + file.name + ": " + friendlyError(e)); }
      draw("견적서로 납품 등록 — " + ok + "/" + files.length);
    }
    const inp = $("dvQuoteImport"); if (inp) inp.value = "";
    if (files.length === 1 && last) { box.innerHTML = ""; openEditor(last); msg("견적서로 납품 기록을 만들었어요. " + (log[0] || "").replace(/^✓ /, "") + " — 이어서 시험지 파일을 올리면 문항까지 채워져요."); }
    else renderListKeepPanel();
  }


  function renderListKeepPanel() {
    const keep = $("dvBulkPanel").innerHTML; renderList(); $("dvBulkPanel").innerHTML = keep;
  }

  // ---------- CSV 가져오기 (구글 시트·엑셀에서 고친 뒤 다시 올리기) ----------
  async function csvImport(file) {
    const box = $("dvBulkPanel");
    let rows;
    if (/\.xlsx?$/i.test(file.name)) {
      const X = await loadXlsx();
      const wb = X.read(await file.arrayBuffer(), { type: "array", cellDates: false });
      const ws = wb.Sheets[wb.SheetNames[0]];
      rows = X.utils.sheet_to_json(ws, { header: 1, raw: false, defval: "" }).map(r => r.map(v => String(v)));
    } else rows = parseCsv(await file.text());
    if (rows.length < 2) { box.innerHTML = '<div class="dupBox">파일에 내용이 없어요.</div>'; return; }
    const head = rows[0].map(h => h.trim());
    const recs = rows.slice(1).filter(r => r.some(c => String(c).trim())).map(r => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
    const plan = recs.map(rec => {
      const id = rec["납품번호"] || "";
      const before = id ? deliveries.find(d => d.id === id) : null;
      return { rec, before, d: csvRecordToDelivery(rec, before) };
    }).filter(p => p.d.school);
    const nNew = plan.filter(p => !p.before).length, nUpd = plan.length - nNew;
    const unknownQ = plan.flatMap(p => p.d.items.filter(i => !getQ(i.qid)).map(i => i.qid));
    box.innerHTML = '<div class="dvanalysis"><b>' + esc(file.name) + '</b> — 새로 추가 <b>' + nNew + '</b>건, 수정 <b>' + nUpd + '</b>건' +
      (unknownQ.length ? '<div class="dvwarn" style="display:inline-block;margin-left:8px;">문제은행에 없는 문항 ID ' + unknownQ.length + '개는 빼고 넣어요</div>' : '') +
      '<div class="dvbulklog">' + plan.slice(0, 30).map(p => (p.before ? "수정 " + esc(p.before.id) : "추가") + ", " + esc(p.d.school) + ", " + esc(p.d.examTitle || "-") + ", 응시 " + esc(p.d.examDate || "-") + ", " + (p.d.copies || 0) + "부").join("<br>") + (plan.length > 30 ? "<br>…" : "") + '</div>' +
      '<div class="dvanalysisfoot"><span class="dvcount">빈 칸은 기존 값을 그대로 둬요. 부가세와 합계는 공급가액으로 다시 계산해요.</span><div style="flex:1"></div><button class="btn small ghost" id="dvCsvCancel">취소</button><button class="btn small primary" id="dvCsvApply">반영하기</button></div></div>';
    $("dvCsvCancel").addEventListener("click", () => { box.innerHTML = ""; });
    $("dvCsvApply").addEventListener("click", async () => {
      const btn = $("dvCsvApply"); btn.disabled = true; let done = 0;
      try {
        for (const p of plan) {
          p.d.items = p.d.items.filter(i => getQ(i.qid));
          if (!p.before) p.d.id = nextDeliveryId(deliveries, p.d.orderDate);
          await persistDelivery(p.d, p.before);
          btn.textContent = "반영 중… " + (++done) + "/" + plan.length;
        }
        box.innerHTML = '<div class="okBox">파일에서 ' + done + '건을 반영했어요.</div>';
      } catch (e) { console.error(e); box.innerHTML = '<div class="dupBox">' + done + '건 반영 후 멈췄어요: ' + esc(friendlyError(e)) + '</div>'; }
      const inp = $("dvCsvFile"); if (inp) inp.value = "";
      renderListKeepPanel();
    });
  }

  // ---------- 엑셀(xlsx) 내보내기 ----------
  const XLSX_URL = "https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js";
  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((res, rej) => {
      const el = document.createElement("script"); el.src = XLSX_URL;
      el.onload = () => res(window.XLSX); el.onerror = () => rej(new Error("엑셀 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요."));
      document.head.appendChild(el);
    });
  }
  function rowOf(d) {
    const ex = d.explanation || {}, rp = d.reports || {}, q = d.quote || {};
    const n = (v) => v === "" || v == null ? "" : Number(v);
    return [d.id, d.school, d.target, d.examTitle, d.examType || "", d.framework === "new" ? "직업공통능력" : "(구)직업기초능력", d.edition, d.mode, questionCountOf(d) || "", n(d.copies), n(d.applicants),
      d.orderDate, d.deliveryDate, d.examPlannedDate || "", d.examDate, ex.included === false ? "X" : "O", (ex.methods || []).join("/"), ex.date, rp.student ? "O" : "", rp.school ? "O" : "", reportDueDate(d), rp.sentDate,
      d.status, q.date, q.bizType, n(q.supply), n(q.vat), totalAmount(d) || "", linesSummary(q.lines), d.contactName, d.contactPhone, d.contactEmail || "", d.contactAddress || "", (d.items || []).map(i => i.no + "-" + i.qid).join(" "), (d.attachments || []).map(f => "[" + f.kind + "] " + f.name).join(" / "), d.memo];
  }
  async function downloadXlsx(name, rows) {
    const X = await loadXlsx();
    const ws = X.utils.aoa_to_sheet(rows);
    ws["!cols"] = rows[0].map((h, i) => ({ wch: Math.min(50, Math.max(8, ...rows.map(r => String(r[i] ?? "").length * 1.6 + 2))) }));
    ws["!autofilter"] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: rows[0].length - 1 } }) };
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "납품기록");
    X.writeFile(wb, name);
  }
  async function exportXlsx(which) {
    const list = which === "selected" ? sortedAll().filter(d => selected.has(d.id)) : sortedAll();
    if (!list.length) { alert(which === "selected" ? "목록에서 내보낼 납품 건을 체크해 주세요." : "내보낼 납품 기록이 없어요."); return; }
    try { await downloadXlsx("납품기록_" + (which === "selected" ? "선택" + list.length + "건_" : "전체_") + today() + ".xlsx", [CSV_HEAD, ...list.map(rowOf)]); }
    catch (e) { alert(friendlyError(e)); }
  }
  async function downloadTemplate() {
    const ex = { "학교 및 기관": "수도전기공업고등학교", "대상": "3학년", "시험명": "2026 NCS 실전 모의고사 1회", "체계": "(구)직업기초능력", "형태": "기본형", "시험방식": "OMR",
      "납품부수": 120, "응시인원": 120, "발주일": "2026-11-20", "발송일": "2026-12-01", "응시예정일": "2026-12-20", "응시일": "", "해설": "O", "해설방식": "해설지(PDF/한글)",
      "학생용보고서": "O", "학교용보고서": "O", "상태": "응시 완료", "견적일": "2026-11-20", "사업자구분": "과세", "공급가액": 1000000, "담당자": "홍길동", "연락처": "010-0000-0000", "메모": "예시 줄 — 지우고 쓰세요" };
    try { await downloadXlsx("납품기록_양식.xlsx", [CSV_HEAD, CSV_HEAD.map(h => ex[h] ?? "")]); } catch (e) { alert(friendlyError(e)); }
  }

  // ---------- 화면 이벤트 ----------
  $("dvNewBtn").addEventListener("click", () => openEditor(null));
  document.querySelectorAll("[data-dvview]").forEach(b => b.addEventListener("click", () => {
    viewMode = b.getAttribute("data-dvview");
    document.querySelectorAll("[data-dvview]").forEach(x => x.classList.toggle("active", x === b));
    renderList();
  }));
  $("dvExportAll").addEventListener("click", () => exportXlsx("all"));
  $("dvTemplateBtn").addEventListener("click", downloadTemplate);
  $("dvQuoteImport").addEventListener("change", (e) => { const f = Array.from(e.target.files || []); if (f.length) { $("dvQuoteDrop").hidden = true; quoteImport(f); } });
  makeDropZone($("dvQuoteDrop"), (files) => { $("dvQuoteDrop").hidden = true; quoteImport(files); }, /\.pdf$/i);
  $("dvQuoteToggle").addEventListener("click", () => { $("dvQuoteDrop").hidden = !$("dvQuoteDrop").hidden; });
  $("dvQuoteClose").addEventListener("click", () => { $("dvQuoteDrop").hidden = true; });
  makeDropZone($("dvCsvFile") && $("dvCsvFile").closest(".dvbulkitem"), (files) => csvImport(files[0]), /\.(xlsx|xls|csv)$/i);
  // 놓을 곳 밖에 떨어뜨려도 브라우저가 파일을 열어 버리지 않게
  ["dragover", "drop"].forEach(t => window.addEventListener(t, (e) => { if ([...(e.dataTransfer?.types || [])].includes("Files")) e.preventDefault(); }));
  $("dvBulkToggle").addEventListener("click", () => {
    const bar = $("dvBulkBar"); const open = bar.style.display === "none";
    bar.style.display = open ? "" : "none";
    $("dvBulkToggle").textContent = "엑셀 " + (open ? "▴" : "▾");
  });
  $("dvCsvFile").addEventListener("change", (e) => { const f = e.target.files && e.target.files[0]; if (f) csvImport(f); });
  ["dvSearch"].forEach(id => $(id).addEventListener("input", renderList));
  ["dvYear", "dvStatus", "dvSort"].forEach(id => $(id).addEventListener("change", renderList));
  $("dvStatus").innerHTML = '<option value="">상태 전체</option>' + STATUSES.map(s => '<option>' + s + '</option>').join("");

  return {
    start, stop,
    count() { return deliveries.length; },
    show() { if (editing) renderEditor(); else renderList(); },
    newFromQuestions(qids) { openEditor(null, qids); },
    isEditing() { return !!editing; },
    confirmLeave() { return !editing || confirmLeave(); }
  };
}
