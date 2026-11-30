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

![ETL 파이프라인 AS-IS / TO-BE](/images/portfolio/etl-mapreduce.svg)

주황 선은 배치 흐름, 빨간 점선은 실패 경로입니다. 빨간 박스는 병목, 파란 테두리는 바꾸거나 추가한 부분입니다.

## 문제

- Airflow Gantt Chart를 보니 **환율 적용과 Transform이 대부분의 시간을 차지**했습니다.
- 환율 테이블은 매시간 쌓여 계속 커지고 있었고, 최신 환율을 고르는 Self-Join이 이 테이블을 반복 스캔했습니다.
- 매체 API 하나가 IP 단위로 요청 수를 제한했는데, 요청 래퍼는 이를 고려하지 않은 지수 백오프로 재시도하고 있어 고객이 늘수록 수집 시간이 길어졌습니다.
- Transform은 파일 하나를 워커 하나가 처리했습니다. 다음 단계는 SQS가 다 비어야 시작되므로, 큰 파일 하나가 늦으면 전체가 늦어졌습니다.

## 해결

- Self-Join을 `ROW_NUMBER()`로 바꿔 반복 스캔을 없앴습니다. Warehouse를 키우는 것만으로는 거의 줄지 않았는데, 병목이 연산이 아니라 I/O 패턴에 있었기 때문입니다.

![작업 전 Snowflake Query Profile](/images/portfolio/shots/queryprofile-before.webp)

- 요청 수 제한이 있는 매체는 IP 단위라 수평 확장도 소용이 없었습니다. 매체 스펙에 맞춰 대기 시간 상한과 jitter로 요청 간격을 흩뜨리고, 재시도 횟수를 늘렸습니다.
- 오래 걸리던 매체부터 **점진적으로 Map-Reduce를 적용**했습니다. Extract에서 비동기 스트리밍으로 받으며 바로 Chunk로 저장하고, Transform 워커들이 Chunk를 병렬 처리한 뒤 Reduce에서 병합합니다. 원래 빠르던 매체는 파일 단위 그대로 두었습니다.
- Chunk로 나누면 Chunk 사이의 중복을 잡지 못하므로, 해당 매체는 dedup을 Reduce 단계로 옮겼습니다.
- 병렬 처리는 팀이 이미 운영하던 Airflow, ECS, SQS 위에 얹어, 운영 방식이 바뀌지 않게 했습니다. 기존 DLQ도 Chunk 단위로 재처리되어 실패한 Chunk만 다시 처리합니다.

## 결과

- 환율 적용 시간이 **87분 → 12분**, Transform이 37분 → 4분, 매체 API 수집이 34분 → 11분으로 줄었습니다.
- 전체 ETL 실행 시간이 **4시간 34분 → 1시간 50분**으로 줄었고, Snowflake 비용을 76% 절감했습니다.
