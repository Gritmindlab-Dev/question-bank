# 그릿마인드랩 문제은행 관리자

NCS 모의고사 문항을 영역별로 모아 관리하고, 학교에 납품한 모의고사 기록을 함께 관리하는 내부용 웹 페이지입니다.

- 사이트: https://gritmindlab-dev.github.io/question-bank/
- 호스팅: GitHub Pages (`main` 브랜치에 합치면 1~2분 뒤 반영)
- 데이터: Firebase 프로젝트 `grit-qbank-5777a` (Firestore, 이메일 로그인, 무료 요금제)
- 계정: 회원가입 화면은 없고, Firebase 콘솔 Authentication에서 직접 추가합니다.

## 화면 구성

| 탭 | 하는 일 |
| --- | --- |
| (구)직업기초능력 | 10개 영역 문항 목록, 상세보기, 문제 추가, 일괄 붙여넣기, 해설 일괄 입력, 중복 검사, HWPX(한글) 내보내기 |
| 직업공통능력 | 2026 개편 7개 영역 문항 (같은 화면, 영역 체계만 다름) |
| 납품 관리 | 학교별 납품 기록: 견적서로 등록(PDF 끌어다 놓기, 이미지 견적서 글자 인식), 견적, 담당자, 일정, 문항 구성, 첨부 파일, 엑셀 가져오기와 내보내기, 납품견적 복사하기 |

정해 둔 규칙
- 이미 분류된 문항의 영역은 자동으로 바꾸지 않습니다.
- 응시 인원 = 납품 부수, 시험 시간 = 문항 수 + 10분
- 보고서 발송 예정일 = 응시일(없으면 응시 예정일) + 영업일 14일
- 같은 학교에 같은 문항이 다시 나가면 경고합니다.

## 파일 구성

```
index.html            화면과 스타일
app.js                문제은행 (로그인, 목록, 상세보기, 등록, 중복 검사, OCR, 파일 읽기)
delivery.js           납품 관리 (목록, 편집, 견적서 읽기, 첨부 파일, 엑셀)
ocr-split.mjs         글자 인식한 시험지 텍스트를 문항으로 나누기
duplicate-check.mjs   문항 유사도 계산 (70% 이상이면 중복 후보)
duplicate-merge.mjs   중복 문항 합치기
hwpx-export.mjs       선택한 문항을 한글(HWPX) 시험지로 만들기
hwpx-template/        HWPX 서식 (경상대 50제 시험지 기준)
firebase-config.js    Firebase 웹 앱 설정
firestore.rules       Firestore 보안 규칙 (로그인한 사용자만 읽기, 쓰기)
*.test.mjs, tests/    자동 테스트
```

## Firestore 구조

- `questions/{문항ID}`: 문항 (ID 앞자리는 영역 코드, 예: COM-0001)
- `deliveries/{납품번호}`: 납품 기록 (예: D2026-001)
- `deliveries/{납품번호}/files/{파일ID}_{n}`: 첨부 파일을 700KB씩 나눠 담은 조각 (무료 요금제라 Storage 대신 사용, 파일당 50MB까지)

보안 규칙을 바꿀 때는 Firebase 콘솔 → Firestore → 규칙 탭에 `firestore.rules` 내용을 붙여넣고 게시합니다.

## 개발

```bash
node --test          # 자동 테스트 전체
```

- 외부 라이브러리(pdf.js, mammoth, JSZip, Tesseract.js, SheetJS)는 CDN에서 필요할 때 불러옵니다.
- 수정하면 브라우저 캐시 때문에 `index.html`의 `app.js?v=...`와 `app.js`의 `delivery.js?v=...` 버전 값을 함께 올립니다.
- 작업은 새 브랜치에서 하고, Pull Request로 `main`에 합칩니다.

## 한계

- 중복 검사는 전체 문항을 브라우저에서 비교하므로, 문항이 수천 개를 넘으면 느려질 수 있습니다.
- 이미지 견적서, 시험지 글자 인식은 인쇄 상태에 따라 틀릴 수 있어 결과를 확인해야 합니다.
