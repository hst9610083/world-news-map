# 오늘의 세계 지도

세계 20개국의 오늘 뉴스를 지도 위에서 한국어로 보는 사이트예요.
GDELT에서 나라별 기사를 모으고, Claude가 3줄 요약·키워드·제목 번역을 만들어요.
GitHub Actions가 12시간마다 모아서 GitHub Pages에 배포해요.

## 로컬에서 돌리기

```bash
npm install
npm run dev              # 화면: http://localhost:5173
npm run pipeline:free    # 무료 시험 모드: AI 없이 기사 목록만 (키 필요 없음)
npm run pipeline         # AI 요약까지 (.env에 ANTHROPIC_API_KEY 필요, 유료)
npm test                 # 단위 테스트
npm run test:e2e         # 브라우저 테스트
```

`.env`는 `.env.example`을 복사해서 만들어요. `.env`는 git에 올라가지 않아요.
첫 문단 가져오기를 끄려면 `NO_FIRST_PARAGRAPH=1`을 붙여요.

## GitHub Pages에 배포하기

1. GitHub에서 **공개(Public)** 저장소를 만들어요. 공개 저장소는 Actions와 Pages가 무료예요.
2. 이 폴더를 그 저장소에 push해요.
   ```bash
   git remote add origin https://github.com/<아이디>/<저장소>.git
   git push -u origin main
   ```
3. 저장소 **Settings → Pages → Build and deployment → Source**를 **GitHub Actions**로 바꿔요.
4. (선택) AI 요약을 쓰려면 **Settings → Secrets and variables → Actions → New repository secret**에
   `ANTHROPIC_API_KEY`를 넣어요. 넣기 전에 Anthropic 콘솔에서 월 지출 한도를 정해 두세요.
   키가 없으면 **무료 시험 모드**로 돌아요(요약 없이 기사 목록만).
5. (선택) 주기를 바꾸려면 **Variables**에 `CYCLE_HOURS`를 넣고,
   `.github/workflows/pipeline.yml`의 `cron` 줄도 같이 고쳐요.
6. **Actions → pipeline → Run workflow**로 한 번 돌려요. 끝나면 Pages 주소에서 사이트가 열려요.
   그 뒤로는 UTC 00:17, 12:17(한국 09:17, 21:17)에 자동으로 돌아요.

## 알아 둘 것

- 한 나라가 실패하면 그 나라는 직전 데이터를 유지하고, 주기×3(기본 36시간)이 지나면 '준비 중'이 돼요.
- GDELT가 3개국 연달아 응답하지 않으면 5분 쉬었다가 이어서 요청해요. 수집 시간이 40분을 넘으면 남은 나라는 건너뛰어요. 다음 실행은 데이터가 없거나 오래된 나라부터 요청하고, 시작하는 나라도 매번 바뀌어요.
- 지난 7일치 기록(`data/days/`)을 남겨서 화면 위쪽 슬라이더로 넘겨 볼 수 있어요. 하루에 여러 번 돌면 그날 마지막 실행이 남아요. 저장소에는 커밋하지 않고, 실행마다 배포된 사이트에서 내려받아 다시 실어요.
- 기사 원문은 저장하지 않아요. 첫 문단은 요약할 때만 메모리에서 쓰고 버려요.
- 일요일 첫 실행마다 `.github/last-run.txt`를 커밋해요. 저장소가 60일 동안 조용하면 GitHub가 예약 실행을 끄기 때문이에요.
