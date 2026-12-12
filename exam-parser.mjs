// 시험지 텍스트 분석: 일괄 붙여넣기, 파일 올리기, 해설 일괄 입력에서 사용 (화면 코드 없음)
import { DOMAIN_CODE } from "./areas.mjs";

// ---------- 해설 텍스트 → 문항번호별 해설 ----------
export function parseExplanationText(rawText){
  const lines = (rawText||"").split("\n").map(l=>l.trim()).filter(l=>l);
  const result = {};
  let curNum = null;
  let curLines = [];
  function flush(){
    if(curNum!==null && curLines.length){
      result[curNum] = curLines.join("\n").trim();
    }
  }
  lines.forEach(line=>{
    const m = line.match(/^(\d{1,3})[.\)]\s*(.*)$/);
    if(m){
      flush();
      curNum = parseInt(m[1],10);
      curLines = m[2] ? [m[2]] : [];
    } else if(curNum!==null){
      curLines.push(line);
    }
  });
  flush();
  return result;
}

// ---------- 파일 이름에서 기관, 날짜 찾기 ----------
export const KNOWN_INSTITUTION_ALIASES = [
  "한신대","국민대","조선대","서울과기대","수도전기공업고등학교","수도공고","경기영상과학고"
];

export function parseFileNameMeta(filename){
  const base = (filename||"").replace(/\.[^.]+$/, "").trim();
  const result = { institution:"", when:"", grade:"", source: base };

  const aliasHits = KNOWN_INSTITUTION_ALIASES.filter(name=>base.includes(name));
  if(aliasHits.length){
    result.institution = aliasHits.sort((a,b)=>b.length-a.length)[0];
  } else {
    const instMatch = base.match(/[가-힣A-Za-z0-9]+(?:초등학교|중학교|고등학교|전문대학|대학교|대학)/);
    if(instMatch) result.institution = instMatch[0];
  }

  const dateMatch = base.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if(dateMatch){
    result.when = dateMatch[1]+"년 "+dateMatch[2]+"월 "+dateMatch[3]+"일";
  } else {
    const semMatch = base.match(/(\d{4})\s*년\s*(\d)\s*학기/);
    const ymMatch = base.match(/(\d{4})\s*년\s*(\d{1,2})\s*월/);
    // 파일명 속 날짜 코드: 20250304 또는 250304 (앞뒤가 숫자가 아닌 경우만)
    const ymd8 = base.match(/(?:^|[^\d])(20\d{2})(0[1-9]|1[0-2])([0-2]\d|3[01])(?!\d)/);
    const ymd6 = base.match(/(?:^|[^\d])(2\d)(0[1-9]|1[0-2])([0-2]\d|3[01])(?!\d)/);
    if(semMatch) result.when = semMatch[1]+"년 "+semMatch[2]+"학기";
    else if(ymMatch) result.when = ymMatch[1]+"년 "+parseInt(ymMatch[2],10)+"월";
    else if(ymd8) result.when = ymd8[1]+"년 "+parseInt(ymd8[2],10)+"월";
    else if(ymd6) result.when = "20"+ymd6[1]+"년 "+parseInt(ymd6[2],10)+"월";
    else if(base.match(/(?:^|[^\d])(20\d{2})(0[1-9]|1[0-2])(?!\d)/)){
      const ym6 = base.match(/(?:^|[^\d])(20\d{2})(0[1-9]|1[0-2])(?!\d)/);
      result.when = ym6[1]+"년 "+parseInt(ym6[2],10)+"월";
    }
    else{
      const yearOnly = base.match(/(\d{4})\s*년/);
      if(yearOnly) result.when = yearOnly[1]+"년";
    }
  }

  const gradeMatch = base.match(/(\d\s*[~\-]\s*\d|\d)\s*학년/);
  if(gradeMatch) result.grade = gradeMatch[1].replace(/\s+/g,"")+"학년";

  return result;
}

// ---------- 템플릿 형식, 시험지 형식 분석 ----------
export function parseBlock(text){
  const tagRe = /\[(영역|출처|유형|세부유형|문제|지문|보기|정답|난이도)\]/;
  const lines = text.split("\n");
  let cur = null; const data = {영역:"",출처:"",유형:"",세부유형:"",문제:"",지문:"",보기:"",정답:"",난이도:""};
  lines.forEach(line=>{
    const m = line.match(tagRe);
    if(m && line.trim().startsWith("[")){
      cur = m[1];
      const rest = line.replace(tagRe,"").trim();
      if(rest) data[cur] += (data[cur]?"\n":"") + rest;
    } else if(cur){
      data[cur] += (data[cur]?"\n":"") + line;
    }
  });
  Object.keys(data).forEach(k=>data[k]=data[k].trim());
  const choiceLines = data["보기"].split("\n").map(l=>l.trim()).filter(l=>l);
  const choices = choiceLines.map(l=>l.replace(/^[0-9]\)\s*/,"").replace(/^[①②③④⑤]\s*/,"").trim()).filter(v=>v);
  return {
    domain: data["영역"] || "의사소통능력",
    source: data["출처"], stem: data["문제"], passage: data["지문"],
    choices, answer: data["정답"], difficulty: data["난이도"] || "미정",
    type: data["유형"] || "미정", subType: data["세부유형"] || ""
  };
}

export const NOISE_PATTERNS = [
  /^직업기초능력평가$/, /NCS\s*실전모의고사/, /^혼합형/, /^학교맞춤/, /^Copyright/i,
  /^\(계속\s*\)$/, /^\(\s*\)$/, /^-\s*끝\s*-$/, /^문제의 답을 다시/, /^문항\s*수/, /^시험시간/, /^\d+\/\d+$/,
  /QR\s*코드를?\s*스캔/, /^아래\s*QR/, /^학교명,?\s*학번/, /정확하게\s*기입해\s*주시기/,
  /^:\s*\d+$/, /^&?PSAT$/i, /^이\s*름\s*점\s*수$/, /^BIG\s*[34]$/i, /^영역구분형$/,/^:\s*\d+\s*\d+\s*\/\s*\d+$/
];
export const DOMAIN_NAMES = Object.keys(DOMAIN_CODE);
export function detectDomainHeader(line){
  for(const name of DOMAIN_NAMES){
    if(line.includes(name) && /\d+\s*[~\-]\s*\d+\s*번/.test(line)) return name;
    if(line.trim() === name) return name;
  }
  return null;
}
export function isNoise(line){ return NOISE_PATTERNS.some(re=>re.test(line.trim())); }

export const CIRCLED_MARKS = ["①","②","③","④","⑤"];
export const CIRCLED_SPLIT_RE = /([①②③④⑤])/;

export const IMAGE_KEYWORDS = ["그림", "사진", "도표", "배치도", "구성도", "회로도", "도면", "이미지"];
export function detectNeedsImage(stem, passage, choices){
  const combined = (stem||"") + " " + (passage||"");
  if(IMAGE_KEYWORDS.some(kw=>combined.includes(kw))) return true;
  // 그래프·표를 보고 푸는 문항 (표는 PDF 추출 시 줄이 섞이므로 HTML 표로 다시 넣어야 함)
  if(/그래프/.test(stem||"")) return true;
  if(/(다음|아래|위|주어진)\s*(의\s*)?<?\s*표[를는의에와]?\s|<\s*표\s*>|\[\s*표\s*\]/.test(stem||"")) return true;
  // "다음은 ~이다"라고 자료를 가리키는데 지문 글자가 거의 없으면 그림/사진이라 추출되지 않은 것
  if((passage||"").trim().length < 15 && /(다음|아래)(은|는)\s/.test(stem||"") && !/설명(이다|한\s*것)/.test(stem||"")) return true;
  // 표가 글자로 풀려 들어온 지문: "(단위:" 표기, 또는 숫자가 3개 이상인 줄이 3줄 이상
  if (/\(\s*단\s*위\s*[:：]/.test(passage||"")) return true;
  const numericLines = (passage||"").split("\n").filter(l=>(l.match(/\d[\d,.]*/g)||[]).length>=3).length;
  if (numericLines >= 3) return true;
  // 보기가 "×", "÷" 같은 기호만 남았으면 수식(분수 등)이 PDF에서 글자로 추출되지 않은 것
  const symbolOnly = (choices||[]).filter(c=>!/[가-힣A-Za-z0-9]/.test(String(c))).length;
  if(symbolOnly >= 3 && (passage||"").trim().length < 15) return true;
  const captionMatch = (passage||"").match(/<[^<>]{2,40}>/g);
  if(captionMatch){
    const lastCaption = captionMatch[captionMatch.length-1];
    const afterCaption = passage.slice(passage.lastIndexOf(lastCaption) + lastCaption.length).trim();
    if(afterCaption.length < 40) return true;
  }
  return false;
}

export function guessDomain(text, fallback){
  const t = text || "";
  const scores = {
    "의사소통능력": 0, "수리능력": 0, "문제해결능력": 0, "자원관리능력": 0, "기술능력": 0,
    "자기개발능력": 0, "대인관계능력": 0, "정보능력": 0, "조직이해능력": 0, "직업윤리": 0
  };

  [/다음\s*글을\s*읽고/, /일치하지\s*않는/, /일치하는\s*것은/, /제목으로\s*적절/, /경청/, /화법/,
   /빈칸에\s*들어갈\s*단어/, /맞춤법/, /어법/, /문서작성/, /비즈니스\s*레터/, /공지사항/, /안내문/,
   /논리적\s*오류/, /제목의/].forEach(re=>{ if(re.test(t)) scores["의사소통능력"] += 2; });

  [/다음\s*빈칸에\s*들어갈\s*수/, /확률/, /평균/, /방정식/, /증가율/, /감소율/,
   /소금물/, /농도/, /경우의\s*수/, /단위\s*:/, /표를\s*보고/, /자료에\s*대한/].forEach(re=>{ if(re.test(t)) scores["수리능력"] += 2; });
  const qtyMatches = (t.match(/\d+\s*(%|원|명|시간|분|초|㎝|cm|㎏|kg|km|개|점|g|ℓ|㎖|ml|배|㎧)/g)||[]).length;
  if(qtyMatches >= 4) scores["수리능력"] += 3;
  else if(qtyMatches >= 2) scores["수리능력"] += 2;

  [/<\s*조건/, /다음\s*조건/, /명제/, /창의적\s*사고/, /비판적\s*사고/, /논리적\s*사고/, /브레인스토밍/,
   /SWOT/i, /3C\s*분석/, /순위를\s*매기/, /추론할\s*수\s*있는/, /유추할\s*수\s*있는/, /가설\s*설정/,
   /이슈\s*분석/, /원인을\s*분석/, /항상\s*참인/, /반드시\s*옳지/, /조건에\s*따라/,
   /문제해결/, /문제처리/].forEach(re=>{ if(re.test(t)) scores["문제해결능력"] += 2; });

  [/예산/, /인력\s*배치/, /시간관리/, /물적자원/, /최소\s*비용/, /최단\s*시간/, /작업\s*지시서/,
   /인력을\s*배치/].forEach(re=>{ if(re.test(t)) scores["자원관리능력"] += 2; });

  [/매뉴얼/, /기술\s*적용/, /장비/, /설비/, /작동법/, /고장/, /점검/].forEach(re=>{ if(re.test(t)) scores["기술능력"] += 2; });

  [/자기개발/, /경력개발/, /목표\s*설정/, /자아인식/].forEach(re=>{ if(re.test(t)) scores["자기개발능력"] += 2; });

  [/갈등관리/, /리더십/, /협상/, /고객\s*서비스/, /팀워크/, /동기부여/].forEach(re=>{ if(re.test(t)) scores["대인관계능력"] += 2; });

  [/엑셀/, /데이터베이스/, /정보\s*수집/, /컴퓨터활용/, /스프레드시트/, /함수식/].forEach(re=>{ if(re.test(t)) scores["정보능력"] += 2; });

  [/조직도/, /경영전략/, /결재/, /조직구조/, /전결/, /품의서/].forEach(re=>{ if(re.test(t)) scores["조직이해능력"] += 2; });

  [/직업윤리/, /준법/, /근면/, /봉사/, /책임의식/, /정직/].forEach(re=>{ if(re.test(t)) scores["직업윤리"] += 2; });

  let best = null, bestScore = 0;
  Object.keys(scores).forEach(d=>{
    if(scores[d] > bestScore){ bestScore = scores[d]; best = d; }
  });
  return best || fallback;
}

export function trySplitChoices(line, startIdx){
  const marks = CIRCLED_MARKS;
  if(!line.startsWith(marks[startIdx])) return null;
  const parts = line.split(CIRCLED_SPLIT_RE).filter(s=>s!=="");
  let idx = startIdx;
  const texts = [];
  let i = 0;
  while(i < parts.length){
    if(parts[i] === marks[idx]){
      texts.push((parts[i+1]!==undefined ? parts[i+1] : "").trim());
      idx++;
      i += 2;
    } else break;
  }
  return {newIdx: idx, texts};
}

export function parseExamText(rawText, fallbackDomain, source, fallbackType, fallbackSubType){
  rawText = rawText.replace(/➀/g,"①").replace(/➁/g,"②").replace(/➂/g,"③").replace(/➃/g,"④").replace(/➄/g,"⑤");
  const lines = rawText.split("\n").map(l=>l.replace(/\r$/,"").trim()).filter(l=>l);
  let currentDomain = fallbackDomain;
  let anyDomainHeaderSeen = false;
  const items = [];

  let pending = [];
  let choices = [];
  let expectingIdx = 0;
  let choicesComplete = false;
  let lastQNum = null;

  let sharedPassage = "";
  let sharedGroupStart = null;
  let sharedGroupEnd = null;
  let collectingSharedPassage = false;

  function numberOf(lineList){
    for(const l of lineList){
      const m = l.match(/^(\d{1,3})[.\)]\s*\S/);
      if(m) return parseInt(m[1],10);
    }
    return null;
  }

  function finalizeQuestion(){
    const bufText = pending.join("\n").trim();
    if(bufText || choices.length){
      const foundNum = numberOf(pending);
      if(foundNum!==null) lastQNum = foundNum;
      let stem = bufText, passage = "";
      const qIdx = bufText.indexOf("?");
      if(qIdx >= 0){
        stem = bufText.slice(0, qIdx+1).trim();
        passage = bufText.slice(qIdx+1).trim();
      }
      stem = stem.replace(/^\d{1,3}[.\)]\s*/, "").trim();
      if(sharedGroupEnd!==null && sharedPassage){
        passage = sharedPassage + (passage ? ("\n"+passage) : "");
      }
      const domain = anyDomainHeaderSeen ? currentDomain : guessDomain(stem+" "+passage, fallbackDomain);
      items.push({
        domain, source: source || "", stem, passage,
        choices: choices.map(c=>c.trim()).filter(Boolean),
        answer: "", difficulty: "미정",
        type: fallbackType || "미정", subType: fallbackSubType || "",
        needsImage: detectNeedsImage(stem, passage, choices),
        examQuestionNumber: foundNum,
        _domainGuessed: !anyDomainHeaderSeen
      });
      if(sharedGroupEnd!==null && foundNum!==null && foundNum>=sharedGroupEnd){
        sharedGroupEnd = null; sharedGroupStart = null; sharedPassage = "";
      }
    }
    pending = [];
    choices = [];
    expectingIdx = 0;
    choicesComplete = false;
    listNumBefore = null;
  }

  let listNumBefore = null;
  // 다음 ① 줄이 나오기 전(최대 8줄)에 '?'가 있으면 진짜 문항 발문으로 본다
  function questionMarkAhead(fromIdx){
    for(let k=fromIdx; k<lines.length && k<fromIdx+8; k++){
      if(k>fromIdx && lines[k].startsWith(CIRCLED_MARKS[0])) break;
      if(lines[k].includes("?")) return true;
    }
    return false;
  }

  lines.forEach((trimmed, li)=>{
    if(isNoise(trimmed)){
      if(choicesComplete) finalizeQuestion();
      return;
    }
    const domHeader = detectDomainHeader(trimmed);
    if(domHeader){
      if(choicesComplete || choices.length>=3) finalizeQuestion();
      currentDomain = domHeader;
      anyDomainHeaderSeen = true;
      return;
    }

    const groupMatch = trimmed.match(/^\[\s*(\d{1,3})\s*[~\-]\s*(\d{1,3})\s*\]\s*(.*)$/);
    if(groupMatch){
      if(choicesComplete) finalizeQuestion();
      pending = []; choices = []; expectingIdx = 0; choicesComplete = false;
      sharedGroupStart = parseInt(groupMatch[1],10);
      sharedGroupEnd = parseInt(groupMatch[2],10);
      collectingSharedPassage = true;
      sharedPassage = groupMatch[3] ? groupMatch[3].trim() : "";
      return;
    }

    if(collectingSharedPassage){
      const startNumMatch = trimmed.match(/^(\d{1,3})[.\)]\s*\S/);
      if(startNumMatch && parseInt(startNumMatch[1],10) === sharedGroupStart){
        collectingSharedPassage = false;
      } else {
        sharedPassage += (sharedPassage?"\n":"") + trimmed;
        return;
      }
    }

    if(items.length===0 && choices.length===0){
      const firstQMatch = trimmed.match(/^1[.\)]\s*\S/);
      if(firstQMatch && numberOf(pending)===null){
        pending = [];
      }
    }

    // 보기가 다 모였거나(5개), 참/거짓/알 수 없음처럼 3개 이상 모였을 때 다음 번호가 나오면 새 문항 후보
    if(choicesComplete || (choices.length>=3 && expectingIdx>=3)){
      const m = trimmed.match(/^(\d{1,3})[.\)]\s*\S/);
      if(m){
        const n = parseInt(m[1],10);
        const curNum = numberOf(pending);
        const expected = (curNum!==null ? curNum : lastQNum);
        const isListItem = listNumBefore===n-1 && !questionMarkAhead(li);
        if(expected!==null && n===expected+1 && !isListItem){
          finalizeQuestion();
          pending.push(trimmed);
          return;
        }
      }
    }

    // 법조문처럼 ①~⑤가 반복되면, 앞의 ①~⑤는 지문으로 되돌리고 마지막 묶음을 보기로 사용
    if(trimmed.startsWith(CIRCLED_MARKS[0]) && (choicesComplete || expectingIdx>0)){
      choices.forEach((c,k)=>pending.push(CIRCLED_MARKS[k]+c));
      choices = [];
      expectingIdx = 0;
      choicesComplete = false;
    }

    // 지문 속 "1. 2. 3." 같은 번호 목록 추적 (새 문항 번호와 구분하기 위함)
    const listM = trimmed.match(/^(\d{1,3})[.\)]\s*\S/);
    if(listM && numberOf(pending)!==null) listNumBefore = parseInt(listM[1],10);

    const splitResult = !choicesComplete ? trySplitChoices(trimmed, expectingIdx) : null;
    if(splitResult && splitResult.texts.length>0){
      splitResult.texts.forEach(t=>choices.push(t));
      expectingIdx = splitResult.newIdx;
      if(expectingIdx === CIRCLED_MARKS.length) choicesComplete = true;
      return;
    }
    if(choices.length>0 && (choicesComplete || (expectingIdx>0 && expectingIdx<CIRCLED_MARKS.length))){
      choices[choices.length-1] += " " + trimmed;
      return;
    }
    pending.push(trimmed);
  });
  if(pending.length || choices.length) finalizeQuestion();
  return items.filter(it=>it.stem);
}
