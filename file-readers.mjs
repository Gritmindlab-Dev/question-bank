// 파일 읽기: 날짜, PDF, DOCX 글자 뽑기, 그림으로만 된 PDF 글자 인식(OCR)
// 외부 도구(pdf.js, mammoth, JSZip)는 index.html에서 불러오고, Tesseract는 필요할 때 불러옴

if(window.pdfjsLib){
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
}

export function ymd(d){ const z=n=>String(n).padStart(2,"0"); return d.getFullYear()+"-"+z(d.getMonth()+1)+"-"+z(d.getDate()); }
export function todayStr(){ return ymd(new Date()); }
// PDF 내부 날짜 "D:20240807120655+09'00'" → Date
export function parsePdfDate(s){
  const m = String(s||"").match(/D:(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?(Z|[+-]\d{2}'?\d{2}'?)?/);
  if(!m) return null;
  const [, Y, M="01", D="01", h="00", mi="00", sec="00", tz] = m;
  let iso = Y+"-"+M+"-"+D+"T"+h+":"+mi+":"+sec;
  if(tz && tz!=="Z") iso += tz.replace(/'/g,"").replace(/^([+-]\d{2})(\d{2})$/,"$1:$2"); else iso += "Z";
  const d = new Date(iso);
  return isNaN(d) ? null : d;
}
// 파일의 최종 수정일: { saved: 탐색기에 보이는 '수정한 날짜', inner: 파일 안에 기록된 수정일(PDF/DOCX 정보) }
export async function getFileModifiedDates(file){
  const saved = file.lastModified ? ymd(new Date(file.lastModified)) : "";
  let inner = "";
  try{
    const name = file.name.toLowerCase();
    if(name.endsWith(".pdf") && window.pdfjsLib){
      const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
      const meta = await pdf.getMetadata();
      const d = parsePdfDate(meta && meta.info && (meta.info.ModDate || meta.info.CreationDate));
      if(d) inner = ymd(d);
    } else if(name.endsWith(".docx") && window.JSZip){
      const zip = await window.JSZip.loadAsync(await file.arrayBuffer());
      const core = zip.file("docProps/core.xml");
      if(core){
        const xml = await core.async("string");
        const m = xml.match(/<dcterms:modified[^>]*>([^<]+)</) || xml.match(/<dcterms:created[^>]*>([^<]+)</);
        if(m){ const d = new Date(m[1].trim()); if(!isNaN(d)) inner = ymd(d); }
      }
    }
  }catch(e){ console.warn("파일 내부 날짜를 읽지 못함", e); }
  return { saved, inner };
}

// ---------- 글자 인식(OCR): 그림으로만 된 PDF(인쇄로 만든 PDF, 스캔본)용 ----------
export const TESS = {
  script: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js",
  workerPath: "https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js",
  corePath: "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1",
  langPath: "https://cdn.jsdelivr.net/npm/@tesseract.js-data/kor/4.0.0_best_int"
};
export function loadScriptOnce(src){
  return new Promise((res, rej)=>{
    if([...document.scripts].some(s=>s.src===src)) return res();
    const el = document.createElement("script"); el.src = src; el.onload = res;
    el.onerror = ()=>rej(new Error("글자 인식 도구를 불러오지 못했어요. 인터넷 연결을 확인해 주세요."));
    document.head.appendChild(el);
  });
}
export async function ocrPdfText(file, onProgress){
  await loadScriptOnce(TESS.script);
  const pdf = await window.pdfjsLib.getDocument({ data: await file.arrayBuffer() }).promise;
  const n = pdf.numPages;
  onProgress && onProgress("글자 인식 도구 준비 중…");
  const scheduler = window.Tesseract.createScheduler();
  await Promise.all([0,1].map(async ()=>{
    const w = await window.Tesseract.createWorker("kor", 1, { workerPath: TESS.workerPath, corePath: TESS.corePath, langPath: TESS.langPath });
    await w.setParameters({ tessedit_pageseg_mode: "6" });
    scheduler.addWorker(w); return w;
  }));
  try{
    let done = 0;
    const texts = await Promise.all(Array.from({length:n}, async (_, i)=>{
      const page = await pdf.getPage(i+1);
      const vp = page.getViewport({ scale: 2.5 });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(vp.width); canvas.height = Math.round(vp.height);
      await page.render({ canvasContext: canvas.getContext("2d"), viewport: vp }).promise;
      const { data } = await scheduler.addJob("recognize", canvas);
      canvas.width = canvas.height = 0;
      onProgress && onProgress("글자 인식 중… " + (++done) + " / " + n + "쪽");
      return data.text;
    }));
    return texts.join("\n");
  } finally { await scheduler.terminate(); }
}

// ---------- PDF, DOCX에서 글자 뽑기 ----------
export async function extractPdfText(file){
  const buf = await file.arrayBuffer();
  const pdf = await window.pdfjsLib.getDocument({ data: buf }).promise;
  let text = "";
  for(let i=1;i<=pdf.numPages;i++){
    const page = await pdf.getPage(i);
    const content = await page.getTextContent();

    const items = content.items
      .filter(it => it.str !== undefined)
      .map(it => ({ str: it.str, x: it.transform[4], y: it.transform[5] }));

    items.sort((a,b) => (b.y - a.y) || (a.x - b.x));

    const lines = [];
    let curLine = [];
    let curY = null;
    const Y_TOLERANCE = 3;
    items.forEach(it=>{
      if(curY === null || Math.abs(it.y - curY) <= Y_TOLERANCE){
        curLine.push(it);
        curY = curY===null ? it.y : curY;
      } else {
        lines.push(curLine);
        curLine = [it];
        curY = it.y;
      }
    });
    if(curLine.length) lines.push(curLine);

    const pageText = lines.map(line=>{
      line.sort((a,b)=>a.x-b.x);
      return line.map(it=>it.str).join("");
    }).join("\n");

    text += pageText + "\n";
  }
  return text;
}

export async function extractDocxText(file){
  const buf = await file.arrayBuffer();
  const result = await window.mammoth.extractRawText({ arrayBuffer: buf });
  return result.value;
}
