// 글자 인식(OCR)으로 읽은 시험지 글을 문항별로 나누기.
// OCR 글은 ①②③ 같은 보기 기호가 "@", "(2)", "03" 처럼 깨져서 나오므로, 일반 시험지 분석기 대신 이 함수를 쓴다.
// 결과 형식은 parseExamText와 같다: [{examQuestionNumber, domain, stem, passage, choices}]

export const AREA_NAMES = ["의사소통능력", "수리능력", "문제해결능력", "자기개발능력", "자원관리능력", "대인관계능력",
  "정보능력", "기술능력", "조직이해능력", "직업윤리", "자기관리능력", "디지털능력"];

const NOISE = [
  /직업기초능력평가|직업공통능력평가/, /실전\s*모의고사/, /^시험시간/, /\d+\s*\/\s*\d+\s*$/, /^\(?\s*계속\s*\)?$/,
  /그릿마인드랩/, /^문제의\s*답을/, /^-?\s*끝\s*-?$/, /수고하셨습니다/, /^혼합형|^학교맞춤|^영역구분형/,
  /QR\s*코드/, /정확하게\s*기입/
];
const isNoise = (l) => NOISE.some(re => re.test(l));

// 보기 줄 앞머리: ①~⑤ 또는 OCR이 깨뜨린 모양(@, @), (2), 02, 69), 6, 0, ( 등)
const CHOICE_HEAD = /^(?:[①②③④⑤]|\(\s*[0-9@©®ⓒOo○◎]{0,3}\s*\)?|[@©®ⓒ○◎]{1,2}[”"'’)\]]*|0\d\)?|6\d\)?|[0-9](?=\s))\s*/;

function areaOf(line) {
  if (!/번/.test(line)) return null;
  return AREA_NAMES.find(n => line.replace(/\s/g, "").includes(n)) || null;
}

export function splitOcrExam(text, opts = {}) {
  const lines = String(text || "").split(/\r?\n/).map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const out = [];
  let domain = "", expected = 1, cur = null, group = null;
  const groups = [];
  const flush = () => { if (cur) out.push(cur); cur = null; };

  for (const line of lines) {
    if (isNoise(line)) continue;
    const area = areaOf(line);
    if (area && line.length < 30) { domain = area; continue; }

    const g = line.match(/^\[\s*(\d{1,2})\s*[-~∼]\s*(\d{1,2})\s*\]/);
    if (g) { flush(); group = { a: +g[1], b: +g[2], lines: [] }; groups.push(group); continue; }

    const m = line.match(/^(\d{1,2})\s*[.,]\s*(\S.*)$/);
    // 표지의 유의사항(1. 2. 3.)을 문항으로 잡지 않도록, 영역 제목이나 [1-2] 묶음이 나온 뒤부터 문항으로 본다
    if (m && (domain || group || opts.anywhere)) {
      const n = +m[1];
      if (n >= expected && n <= expected + 2 && (!cur || n > cur.examQuestionNumber)) {
        flush();
        if (group && n > group.b) group = null;
        cur = { examQuestionNumber: n, domain, raw: [m[2]], group: group && n >= group.a && n <= group.b ? group : null };
        expected = n + 1;
        continue;
      }
    }
    if (cur) cur.raw.push(line);
    else if (group) group.lines.push(line);
  }
  flush();
  if (!out.length && !opts.anywhere) return splitOcrExam(text, { anywhere: true });

  return out.map(q => {
    const raw = q.raw;
    // 발문: 물음표로 끝나는 줄까지 (최대 3줄)
    let k = 0;
    while (k < raw.length - 1 && k < 2 && !/[?？]\s*$/.test(raw[k])) k++;
    const stem = raw.slice(0, k + 1).join(" ");
    const rest = raw.slice(k + 1);
    // 보기: 뒤에서부터 보기 머리가 있는 줄을 최대 5개 찾고, 그 사이 줄은 앞 보기의 이어지는 줄로
    const heads = [];
    rest.forEach((l, i) => { if (CHOICE_HEAD.test(l)) heads.push(i); });
    const starts = heads.slice(-5);
    let choices = [], passageLines = rest;
    if (starts.length >= 3) {
      passageLines = rest.slice(0, starts[0]);
      choices = starts.map((s, j) => rest.slice(s, j + 1 < starts.length ? starts[j + 1] : rest.length).join(" ").replace(CHOICE_HEAD, "").trim());
    }
    const passage = [...(q.group ? q.group.lines : []), ...passageLines].join("\n");
    return { examQuestionNumber: q.examQuestionNumber, domain: q.domain || "", stem, passage, choices,
      source: "", answer: "", difficulty: "미정", type: "미정", subType: "", needsImage: false, ocr: true };
  });
}
