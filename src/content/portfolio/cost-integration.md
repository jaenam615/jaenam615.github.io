---
title: Cost Integration 개발, 운영
company: 에이비일팔공
period: "2025.01 — 2025.09"
order: 8.5
group: project
tags: [Python, Airflow, ECS, SQS, Snowflake, Druid]
summary:
  - 광고 매체의 비용 데이터를 가져와 Airbridge 성과 지표와 잇는 Cost Integration의 개발과 운영을 맡았습니다
  - 9개월 동안 PR 135개를 머지하며 매체 연동, 수집 안정성, Transform 구조, DAG 분리를 진행했습니다
---

## 배경

Cost Integration은 Google Ads, Meta, TikTok, Apple Search Ads, Naver, Kakao 같은 광고 매체의 API에서 비용, 노출, 클릭 데이터를 가져와 Airbridge의 성과 지표와 합치는 배치 파이프라인입니다. 고객사가 매체 계정을 연결하면 4시간마다 최근 7일 구간을 다시 수집해, 매체 쪽에서 늦게 바뀐 값까지 반영합니다.

매체마다 인증 방식, 요청 제한, 리포트 형식, 시간대, 통화가 모두 달라서, 이를 공통 스키마로 맞추고 Snowflake와 Druid까지 안정적으로 싣는 것이 핵심입니다.

## 전체 구조

![Cost Integration 전체 구조](/images/portfolio/cost-integration-arch.svg)

- **Worker 단계**는 ECS Fargate 워커가 SQS FIFO 메시지를 받아 처리합니다. Airflow가 단계마다 메시지를 넣고 ECS 서비스를 늘린 뒤, 큐가 비면 0으로 줄이고 다음 단계로 넘어갑니다.
  - **Extract**: Preprocess에서 토큰을 갱신하고 계정별로 미리 조회한 결과로 수집 job을 만들고, Main Process에서 매체 API를 호출해 원본 응답을 S3에 저장합니다.
  - **Transform**: 원본을 Python에서 공통 스키마로 바꾸고 시간대를 맞춥니다. 큰 파일은 Chunk로 나눠 여러 워커가 처리하고, 실패한 Chunk만 DLQ에서 다시 처리합니다.
  - 매체별 차이는 LogicContainer(Processor, RequestWrapper, Transformer, RowValidator) 구현 안에 가둬, 공통 흐름은 그대로 두고 매체만 추가할 수 있습니다.
- **Snowflake 단계**는 Airflow load_index DAG가 SQL로 처리합니다.
  - **Load**: 변환 결과를 COPY하고 Chunk 결과를 합친 뒤 환율을 적용합니다. insert 전후 검증과 지표 급변 감지를 거쳐, 다시 수집한 구간만 delete & insert 합니다.
  - **Indexing**: Snowflake에서 언로드해 Druid에 색인하고 건수를 대조합니다. 필터용 dimension value도 함께 색인합니다.

## 직접 한 일

ab180 저장소는 비공개라 링크 대신 PR 번호를 적었습니다. 9개월 동안 PR 135개를 머지했습니다.

### 파이프라인 구조

- Transform 전용 ECS 클러스터를 분리하고, 클러스터마다 태스크 수를 따로 조절하게 했습니다. (#987, #1032)
- 큰 비용 데이터를 CSV로 나눠 저장해 Transform을 여러 워커가 나눠 처리하게 했습니다. (#1036, #1140)
- Status Update 전용 클러스터와 SQS를 분리했습니다. (#1145)
- 하나였던 DAG를 크롤링 DAG(Extract & Transform)와 인덱싱 DAG(Load & Index)로 나눴습니다. (#1167)
- Cost Integration이 끝나면 Publisher Integration이 이어서 실행되도록 연결했습니다. (#1094)

### Transform을 Snowflake SQL에서 Python으로 이관

- Facebook, TikTok, Kakao, Criteo, Ironsource, Google Ads의 Transform을 Python으로 옮겼습니다. (#963, #1039, #1072, #1014, #1125, #1122)

### 성능

- 환율 적용 쿼리의 Self-Join을 `ROW_NUMBER()`로 바꿔 반복 스캔을 없앴습니다. (#1020) 자세한 내용은 [광고 비용 ETL 파이프라인 병목 해소](/portfolio/etl-mapreduce/)에 있습니다.

### 요청 제한과 수집 안정성

- 매체별 요청 제한에 맞춰 재시도와 요청 간격을 조정하고, 매체별 동시 처리 수를 제한했습니다. (#990, #1054, #1151)
- 스트리밍 다운로드 오류와 매체 5xx를 일시적 오류로 분류해 재시도하게 했습니다. (#1130, #1132, #1155)

### 그 밖의 운영

- 신규 매체 연동, 매체 API 버전 업그레이드
- 매체별 중복 데이터 방지와 지표 기준 정합성 맞춤
- 토큰 만료와 권한 오류를 연동 상태에 반영

## 관련 글

- [광고 비용 ETL 파이프라인 병목 해소](/portfolio/etl-mapreduce/)
- [외부 API 문서 변경 감지 알림 개선](/portfolio/doc-change-tracker/)
