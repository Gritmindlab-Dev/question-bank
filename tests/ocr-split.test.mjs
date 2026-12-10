import test from 'node:test';
import assert from 'node:assert/strict';
import { splitOcrExam } from '../ocr-split.mjs';

test('글자 인식 결과 나누기: 표지 유의사항은 건너뛰고, 깨진 보기 기호도 보기로 인식', () => {
  const text = [
    '시험 유의사항', '1. 본 NCS 실전 모의고사는 학교맞춤형으로 구성되어 있으며', '2. 답안지에도 수험번호를 기재해야 합니다.',
    '직업기초능력평가', '의사소통능력 1~10번', '[1-2] 다음 제시문을 읽고 물음에 답하시오.', '의사표현의 종류는 여러 기준에 따라 구분할 수 있다.',
    '1. 위 제시문의 과 에 들어갈 말로 가장 적절한 것은?', '02 공식 문서의 유무', '@ 공식 문서의 유무, 의사전달', '@) 상황이나 목적', '(2) 상황이나 목적, 속도', '69 상황이나 목적, 규모',
    '2. 위 제시문을 바탕으로 의사표현 유형으로 가장 적절한 것은?', '<보기>', '존경하는 내빈 여러분', '03 공식적 말하기', '(2) 의례적 말하기', '@@) 친교적 말하기', '@ 상향적 의사소통', '69 하향적 의사소통',
    '(계속)', '수리능력 11~20번', '3. 다음 계산 결과로 옳은 것은?', '0 1', '(2 2', '(3) 3', '@ 4', '6 5'
  ].join('\n');
  const r = splitOcrExam(text);
  assert.deepEqual(r.map(q => q.examQuestionNumber), [1, 2, 3]);
  assert.equal(r[0].domain, '의사소통능력');
  assert.equal(r[2].domain, '수리능력');
  assert.match(r[0].passage, /의사표현의 종류/);
  assert.match(r[1].passage, /의사표현의 종류/);
  assert.equal(r[0].choices.length, 5);
  assert.equal(r[1].choices.length, 5);
  assert.equal(r[1].choices[0], '공식적 말하기');
});
