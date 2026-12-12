import test from 'node:test';
import assert from 'node:assert/strict';
import { nextDeliveryId, nextUsageLog, priorUseAtSchool, answerKeyText } from './delivery.js';

test('납품번호는 주문 연도별로 이어서 매긴다', () => {
  const list = [{ id: 'D2026-001' }, { id: 'D2026-007' }, { id: 'D2025-010' }];
  assert.equal(nextDeliveryId(list, '2026-03-02'), 'D2026-008');
  assert.equal(nextDeliveryId(list, '2027-01-05'), 'D2027-001');
});

test('사용 이력: 이 납품 기록만 바꾸고 다른 이력은 그대로 둔다', () => {
  const prev = [{ institution: '한신대', when: '2026년 1학기', grade: '' }, { institution: 'A고', deliveryId: 'D2026-001', no: 3 }];
  const d = { id: 'D2026-001', school: 'A고', examDate: '2026-12-20', target: '3학년', examTitle: '1회' };
  const next = nextUsageLog(prev, d, { no: 5, qid: 'COM-0001' });
  assert.equal(next.length, 2);
  assert.deepEqual(next[0], prev[0]);
  assert.equal(next[1].no, 5);
  assert.equal(next[1].when, '2026-12-20');
  assert.deepEqual(nextUsageLog(prev, d, null), [prev[0]]);
});

test('같은 학교 기존 출제를 찾되 지금 편집 중인 납품은 제외한다', () => {
  const q = { usageLog: [{ institution: '수도전기공고', when: '2025-10-01', deliveryId: 'D2025-001' }, { institution: '한신대' }] };
  assert.equal(priorUseAtSchool(q, '수도전기공고', 'D2026-002').length, 1);
  assert.equal(priorUseAtSchool(q, '수도전기공고', 'D2025-001').length, 0);
  assert.equal(priorUseAtSchool(q, 'B고', null).length, 0);
});

test('정답표 문자열', () => {
  const qs = { A: { answer: '3' }, B: { answer: '' } };
  assert.equal(answerKeyText([{ no: 1, qid: 'A' }, { no: 2, qid: 'B' }], id => qs[id]), '1-③  2-?');
});

test('학교명은 줄임말도 같은 학교로 본다', async () => {
  const { normSchool } = await import('./delivery.js');
  assert.equal(normSchool('수도전기 공업고등학교'), normSchool('수도전기공고'));
  const q = { usageLog: [{ institution: '수도전기공업고등학교', deliveryId: 'D2026-001' }] };
  assert.equal(priorUseAtSchool(q, '수도전기공고', 'D2026-002').length, 1);
});

test('견적: 과세는 부가세 10%, 면세는 0', async () => {
  const { calcQuote, totalAmount } = await import('./delivery.js');
  assert.deepEqual([calcQuote({ supply: '1000000', bizType: '과세' }).vat, calcQuote({ supply: 1000000, bizType: '과세' }).total], [100000, 1100000]);
  assert.equal(calcQuote({ supply: 500000, bizType: '면세' }).total, 500000);
  assert.equal(calcQuote({ supply: '', bizType: '과세' }).total, '');
  assert.equal(totalAmount({ amount: 300000 }), 300000);
  assert.equal(totalAmount({ quote: { total: 1100000 }, amount: 5 }), 1100000);
});

test('첨부 파일 나누기: 이어 붙이면 원래대로', async () => {
  const { splitChunks } = await import('./delivery.js');
  const s = 'x'.repeat(2500);
  const parts = splitChunks(s, 1000);
  assert.equal(parts.length, 3);
  assert.equal(parts.join(''), s);
  assert.deepEqual(splitChunks(''), ['']);
});

test('CSV: 따옴표·쉼표·줄바꿈·BOM', async () => {
  const { parseCsv } = await import('./delivery.js');
  const rows = parseCsv('﻿"a","b,c"\r\n"x ""y""","줄\n바꿈"\r\n');
  assert.deepEqual(rows, [['a', 'b,c'], ['x "y"', '줄\n바꿈']]);
});

test('CSV 한 줄 → 납품 기록 (빈 칸은 기존 값 유지, 날짜 정리)', async () => {
  const { csvRecordToDelivery, normDate } = await import('./delivery.js');
  assert.equal(normDate('2026. 12. 3'), '2026-12-03');
  assert.equal(normDate('26.1.5'), '2026-01-05');
  const before = { id: 'D2026-001', school: 'A고', examTitle: '1회', copies: 100, items: [{ no: 1, qid: 'COM-0001' }] };
  const d = csvRecordToDelivery({ '납품번호': 'D2026-001', '학교·기관': '', '응시일': '2026/12/20', '납품부수': '120부', '공급가액': '1,000,000', '사업자구분': '면세', '해설': 'O' }, before);
  assert.equal(d.school, 'A고');
  assert.equal(d.examDate, '2026-12-20');
  assert.equal(d.copies, 120);
  assert.equal(d.quote.total, 1000000);
  assert.equal(d.explanation.included, true);
  assert.deepEqual(d.items, before.items);
  const d2 = csvRecordToDelivery({ '학교·기관': 'B고', '문항구성(번호-ID)': '1-com-0001 2-NUM-0003' }, null);
  assert.deepEqual(d2.items, [{ no: 1, qid: 'COM-0001' }, { no: 2, qid: 'NUM-0003' }]);
});

test('견적서 PDF 글 읽기 (군산기계공고 견적서 형식)', async () => {
  const { parseQuoteText } = await import('./delivery.js');
  const t = '견적명군산기계공업고등학교 NCS모의고사공급자상호그릿마인드랩\n견적서발주자군산기계공업고등학교등록번호190-02-01553\n견적일2026년 10월 30일주소\n모의고사NCS모의고사기본50제NCS 피듈형 의수문자기_고졸채용 기줄직 기본형18부14,000)252,000)\n보고서NCS보고서학생용18명5,000)90,000)\n소계342,000)\n부가세34,200)\n총계376,200)';
  const q = parseQuoteText(t);
  assert.equal(q.school, '군산기계공업고등학교');
  assert.equal(q.date, '2026-10-30');
  assert.deepEqual([q.supply, q.vat, q.total, q.bizType, q.copies], [342000, 34200, 376200, '과세', 18]);
  assert.equal(q.lines.length, 2);
  assert.deepEqual([q.lines[0].qty, q.lines[0].unit, q.lines[0].unitPrice, q.lines[0].amount], [18, '부', 14000, 252000]);
  assert.deepEqual([q.lines[1].unit, q.lines[1].unitPrice], ['명', 5000]);
  const { linesSummary } = await import('./delivery.js');
  assert.equal(linesSummary(q.lines), '모의고사 14,000원/부, 보고서(학생용) 5,000원/명');
});

test('보고서 발송 예정일 = 응시일 + 영업일 14일 (주말 제외), 시험 시간 = 문항 수 + 10', async () => {
  const { addBusinessDays, timeLimitFor, parseQuoteText } = await import('./delivery.js');
  assert.equal(addBusinessDays('2026-12-18', 14), '2027-01-07'); // 금요일 응시 → 14영업일 뒤 목요일
  assert.equal(addBusinessDays('2026-11-04', 14), '2026-11-24');
  assert.equal(addBusinessDays('', 14), '');
  assert.equal(timeLimitFor(50), 60);
  const q = parseQuoteText('모의고사NCS모의고사기본50제NCS 피듈형 기본형18부14,000)252,000)\n보고서NCS보고서학생용1p 학생용 보고서18명5,000)90,000)\n소계342,000)\n부가세34,200)\n총계376,200)');
  assert.equal(q.questionCount, 50);
  assert.equal(q.studentReport, true);
  assert.equal(q.schoolReport, false);
});

test('견적서 규칙: 응시 인원 = 부수, 시험 시간 = 50제 + 10분 (견적명 우선)', async () => {
  const { parseQuoteText } = await import('./delivery.js');
  const q = parseQuoteText('견적명A고 NCS모의고사 30제공급자\n모의고사NCS모의고사기본50제18부14,000)252,000)\n소계252,000)');
  assert.equal(q.questionCount, 30);
});

test('이미지 견적서 글자 인식 결과도 읽음 (14.000 같은 점 표기 포함)', async () => {
  const fs = await import('node:fs');
  const { parseQuoteText } = await import('./delivery.js');
  const q = parseQuoteText(fs.readFileSync(new URL('./tests/quote-ocr-sample.txt', import.meta.url), 'utf8'));
  assert.equal(q.school, '군산기계공업고등학교');
  assert.equal(q.date, '2026-10-30');
  assert.deepEqual([q.supply, q.vat, q.total, q.bizType, q.copies, q.questionCount], [342000, 34200, 376200, '과세', 18, 50]);
  assert.equal(q.studentReport, true);
  assert.deepEqual(q.lines.map(l => [l.qty, l.unitPrice, l.amount]), [[18, 14000, 252000], [18, 5000, 90000]]);
});

test("링크 칸과 해설 메모를 메모로 옮김", async () => {
  const { linksToMemo } = await import("./delivery.js");
  const d = { memo: "기존 메모", quote: { link: "https://q" }, explanation: { link: "https://e", note: "영상 오픈" }, files: { examLink: "", answerLink: "https://a", etcLink: "" } };
  linksToMemo(d);
  assert.equal(d.memo, "기존 메모\n견적서 링크: https://q\n해설 링크: https://e\n해설: 영상 오픈\n정답 및 해설 링크: https://a");
  assert.equal(d.quote.link, undefined); assert.equal(d.explanation.note, undefined); assert.equal(d.files, undefined);
  linksToMemo(d); assert.equal(d.memo.split("\n").length, 5);
});

test("다음 회차 복사: 견적, 학교는 그대로, 문항, 일정, 파일은 비움", async () => {
  const { copyDelivery, nextRoundTitle } = await import("./delivery.js");
  assert.equal(nextRoundTitle("NCS 모의고사 1회"), "NCS 모의고사 2회");
  assert.equal(nextRoundTitle("NCS 모의고사 2회차"), "NCS 모의고사 3회차");
  assert.equal(nextRoundTitle("NCS모의고사"), "NCS모의고사 2회차");
  const src = { id: "D2026-001", school: "A고", contactName: "김", copies: 18, applicants: 18, questionCount: 50, timeLimit: 60, examType: "의수문자기 50제",
    examTitle: "A고 NCS모의고사", orderDate: "2026-10-30", examDate: "2026-12-09", deliveryDate: "2026-11-20", status: "응시 완료", memo: "m",
    items: [{ no: 1, qid: "COM-0001" }], attachments: [{ kind: "견적서", name: "q.pdf" }],
    reports: { student: true, school: false, sent: true, sentDate: "2026-12-29" }, explanation: { methods: ["해설지(PDF/한글)"], date: "2026-12-10" },
    quote: { date: "2026-10-30", bizType: "과세", supply: 342000, vat: 34200, total: 376200, lines: [{ name: "모의고사", qty: 18, unit: 14000 }] } };
  const c = copyDelivery(src, "2026-12-12");
  assert.equal(c.id, ""); assert.equal(c.school, "A고"); assert.equal(c.copies, 18); assert.equal(c.examType, "의수문자기 50제");
  assert.equal(c.quote.total, 376200); assert.equal(c.quote.lines.length, 1);
  assert.equal(c.examTitle, "A고 NCS모의고사 2회차"); assert.equal(c.orderDate, "2026-12-12");
  assert.equal(c.examDate, ""); assert.equal(c.deliveryDate, ""); assert.equal(c.status, "접수"); assert.equal(c.memo, "");
  assert.deepEqual(c.items, []); assert.deepEqual(c.attachments, []);
  assert.equal(c.reports.student, true); assert.equal(c.reports.sentDate, ""); assert.equal(c.explanation.date, "");
  assert.equal(src.items.length, 1);
});
