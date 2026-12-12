// 영역 체계: (구)직업기초능력 10개 / 직업공통능력 7개 (2026 개편)
// q.domain = (구)직업기초능력 영역, q.domainNew = 직업공통능력 영역

export const DOMAIN_CODE = {
  "의사소통능력":"COM","수리능력":"NUM","문제해결능력":"PSV","자원관리능력":"RES","기술능력":"TEC",
  "자기개발능력":"SDV","대인관계능력":"INT","정보능력":"INF","조직이해능력":"ORG","직업윤리":"ETH"
};
export const DOMAIN_COLORS = {
  "의사소통능력":{c:"var(--d1)",bg:"var(--d1-bg)"},"수리능력":{c:"var(--d2)",bg:"var(--d2-bg)"},
  "문제해결능력":{c:"var(--d3)",bg:"var(--d3-bg)"},"자원관리능력":{c:"var(--d4)",bg:"var(--d4-bg)"},
  "기술능력":{c:"var(--d5)",bg:"var(--d5-bg)"},"자기개발능력":{c:"var(--d6)",bg:"var(--d6-bg)"},
  "대인관계능력":{c:"var(--d7)",bg:"var(--d7-bg)"},"정보능력":{c:"var(--d8)",bg:"var(--d8-bg)"},
  "조직이해능력":{c:"var(--d9)",bg:"var(--d9-bg)"},"직업윤리":{c:"var(--d10)",bg:"var(--d10-bg)"}
};

// q.domain    = (구)직업기초능력 영역 ("" 이면 구 체계 분류 없음)
// q.domainNew = 직업공통능력 영역   ("" 또는 없음 = 미분류)
export const OLD_AREAS = ["의사소통능력","수리능력","문제해결능력","자원관리능력","조직이해능력","정보능력","기술능력","자기개발능력","대인관계능력","직업윤리"];
export const NEW_AREAS = ["의사소통능력","수리능력","문제해결능력","자기관리능력","대인관계능력","디지털능력","직업윤리"];
// 직업공통능력에만 있는 영역의 ID 코드 (구 체계 영역이 없는 새 문항용)
export const NEW_DOMAIN_CODE = { "의사소통능력":"COM","수리능력":"NUM","문제해결능력":"PSV","자기관리능력":"SMG","대인관계능력":"INT","디지털능력":"DIG","직업윤리":"ETH" };
export const NEW_DOMAIN_COLORS = {
  "자기관리능력":{c:"var(--d6)",bg:"var(--d6-bg)"}, "디지털능력":{c:"var(--d8)",bg:"var(--d8-bg)"}
};
export function newDomainColor(d){ return DOMAIN_COLORS[d] || NEW_DOMAIN_COLORS[d] || {c:'#888',bg:'#eee'}; }
export function areaLabel(q){ return q.domain || q.domainNew || "미분류"; }
// 영역 필터 값: "old:영역" / "new:영역" / "old:*" / "new:*" / "" (전체)
export function matchDomainFilter(q, f){
  if(!f) return true;
  if(f === "old:*") return !!q.domain;
  if(f === "new:*") return !!q.domainNew;
  if(f.startsWith("old:")) return (q.domain||"") === f.slice(4);
  if(f.startsWith("new:")) return (q.domainNew||"") === f.slice(4);
  return q.domain === f; // 예전 형식 호환
}
