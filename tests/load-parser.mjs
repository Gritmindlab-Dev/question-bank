// 시험지 분석 함수 모음을 테스트에서 쓰기 좋게 한 객체로 돌려준다.
// exam-parser.mjs, areas.mjs를 그대로 불러오므로 그 파일을 고치면 테스트도 바로 그 코드를 검사한다.
import { DOMAIN_CODE } from '../areas.mjs';
import { parseExamText, guessDomain, detectNeedsImage, parseExplanationText, parseFileNameMeta, isNoise } from '../exam-parser.mjs';

export function loadParser() {
  return { DOMAIN_CODE, parseExamText, guessDomain, detectNeedsImage, parseExplanationText, parseFileNameMeta, isNoise };
}
