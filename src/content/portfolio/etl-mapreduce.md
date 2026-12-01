---
title: 광고 비용 ETL 파이프라인 병목 해소
company: 에이비일팔공
period: "2025.05"
order: 9
group: project
tags: [Airflow, ECS, SQS, Snowflake]
summary:
  - 환율 적용 쿼리의 Self-Join과 큰 파일 하나가 전체를 늦추던 Transform 구조를 고쳤습니다
  - 전체 ETL 4시간 34분 → 1시간 50분, Snowflake 비용 76% 절감
---

## 배경

광고 매체의 비용 데이터를 배치마다 1억 6천만 건 규모로 수집, 변환, 적재하는 ETL입니다. 고객과 매체가 늘면서 한 번 도는 데 4시간 반이 걸려 배치 주기보다 길어졌습니다.

Airflow Gantt Chart를 보니 **환율 적용과 Transform이 대부분의 시간을 차지**했고, 일부 매체는 수집 단계부터 길어지고 있었습니다.

## 성과

| 구분 | 기존 | 개선 후 | 효과 |
|---|---|---|---|
| 전체 ETL 실행 시간 | 4시간 34분 | 1시간 50분 | 59.9% 단축, 2.5배 |
| 환율 적용 | 87분 | 12분 | 86.2% 단축, 7.3배 |
| Transform | 37분 | 4분 | 89.2% 단축, 9.3배 |
| 매체 API 수집 | 34분 | 11분 | 67.6% 단축, 3.1배 |
| Snowflake 비용 | - | - | 76% 절감 |
| Transform 처리 단위 | 파일 1개를 워커 1개가 | Chunk 단위로 여러 워커가 | 큰 파일 하나가 전체를 늦추지 않음 |
| 실패 재처리 | 파일 전체 | 실패한 Chunk만 | 재처리 범위 축소 |

![ETL 파이프라인 AS-IS / TO-BE](/images/portfolio/etl-mapreduce.svg)

주황 선은 배치 흐름, 빨간 점선은 실패 경로입니다. 문제 표시는 병목입니다.

## 설계 및 구현

### 환율 적용: Self-Join에서 윈도 함수로

![환율 적용 Self-Join / ROW_NUMBER()](/images/portfolio/etl-mapreduce-currency.svg)

- 비용 데이터마다 그 날짜 기준 최신 환율을 붙여야 합니다. 기존 쿼리는 환율 이력을 **두 번 조인**해, 더 최신 이력이 없는 행만 남기는 방식으로 최신 환율을 골랐습니다.
- 환율 이력은 계속 쌓이는 테이블이라, 후보끼리 비교하는 쌍이 갈수록 늘었습니다. Warehouse를 키우는 것만으로는 거의 줄지 않았는데, 병목이 연산이 아니라 **I/O 패턴**에 있었기 때문입니다.
- 환율 이력을 한 번만 조인하고, `ROW_NUMBER()`로 기준, 통화, 날짜별 최신 1건만 남기게 바꿨습니다. 환산 금액과 함께 원본 통화와 금액도 남겨 결과를 되짚을 수 있게 했습니다.

![작업 전 Snowflake Query Profile](/images/portfolio/shots/queryprofile-before.webp)

### Transform: Chunk 단위 Map-Reduce

![Chunk 단위 Map-Reduce](/images/portfolio/etl-mapreduce-chunk.svg)

- 기존에는 파일 하나를 워커 하나가 처리했고, 다음 단계는 큐가 다 비어야 시작됐습니다. 그래서 **큰 파일 하나가 늦으면 배치 전체가 늦어졌습니다**.
- 큰 리포트를 받는 매체는 Extract에서 리포트를 받은 뒤 일정 행 수로 나눠 Chunk로 저장하고, Chunk마다 메시지를 하나씩 만들어 Transform 워커 여러 대가 나눠 처리하게 했습니다.
- Chunk로 나누면 같은 키의 행이 여러 Chunk에 흩어질 수 있어서, Snowflake에 적재할 때 **GROUP BY와 SUM으로 다시 합치는 Reduce 단계**를 두었습니다.
- 실패하면 해당 Chunk 메시지만 다시 처리합니다. 원래 빠르던 매체는 파일 단위 그대로 두고, 오래 걸리던 매체부터 점진적으로 적용했습니다.
- 병렬 처리는 팀이 이미 운영하던 Airflow, ECS, SQS 위에 얹어, 운영 방식이 바뀌지 않게 했습니다.

### 수집: IP 단위 요청 제한 대응

- 매체 API 하나가 IP 단위로 요청 수를 제한했는데, 요청 래퍼는 이를 고려하지 않은 지수 백오프로 재시도하고 있어 고객이 늘수록 수집 시간이 길어졌습니다.
- IP 단위 제한이라 수평 확장도 소용이 없었습니다. 매체 스펙에 맞춰 대기 시간 상한과 jitter로 요청 간격을 흩뜨리고, 재시도 횟수를 늘렸습니다.

## 관련 글

- [Cost Integration 개발, 운영](/portfolio/cost-integration/)
- [매체 리포트 다운로드 재시도 구조 정리](/portfolio/stream-retry/)
