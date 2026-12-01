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

ab180 저장소는 비공개라 링크 대신 PR 번호와 머지 날짜를 적었습니다.

### 파이프라인 구조

| 시기 | 내용 | PR |
|---|---|---|
| 2025.04 | Transform 전용 ECS 클러스터 분리 | #987 |
| 2025.05 | 클러스터별 태스크 수 이원화 | #1032 |
| 2025.06 | Transform이 빨리 끝나도록 비용 데이터 CSV 분리 저장 | #1036 |
| 2025.07 | Cost Integration 완료 후 Publisher Integration 자동 트리거 | #1094 |
| 2025.08 | Moloco 비용 데이터 CSV 분리 저장 | #1140 |
| 2025.08 | Status Update 전용 클러스터와 SQS 분리 | #1145 |
| 2025.09 | 크롤링 DAG(Extract & Transform)와 인덱싱 DAG(Load & Index) 분리 | #1167 |

### Transform을 Snowflake SQL에서 Python으로 이관

| 시기 | 매체 | PR |
|---|---|---|
| 2025.03 | Facebook | #963 |
| 2025.05 | TikTok | #1039 |
| 2025.06 | Kakao KeywordAd | #1072 |
| 2025.07 | Criteo | #1014 |
| 2025.08 | Ironsource | #1125 |
| 2025.08 | Google Ads | #1122 |

### 성능

| 시기 | 내용 | PR |
|---|---|---|
| 2025.05 | 환율 적용 쿼리 최적화 (Self-Join을 `ROW_NUMBER()`로) | #1020 |

자세한 내용은 [광고 비용 ETL 파이프라인 병목 해소](/portfolio/etl-mapreduce/)에 있습니다.

### 요청 제한과 수집 안정성

| 시기 | 내용 | PR |
|---|---|---|
| 2025.04 | Liftoff 리포트 Rate Limit 방지 | #990 |
| 2025.05 | Async Client 주입 구조로 리팩터링 | #1011 |
| 2025.05 | Naver SA 재시도 횟수 증가와 429 처리 | #1054 |
| 2025.06 | 메시지 그룹 ID 조정으로 매체 동시 요청 수 제한 | #1060, #1068 |
| 2025.08 | 스트리밍 응답 500 에러 처리 | #1130 |
| 2025.08 | 매체 5xx를 일시적 서버 오류로 분류 | #1132 |
| 2025.09 | 스트림 다운로드 재시도 | #1155 |
| 2025.09 | 매체별 동시 메시지 처리 수 제한 | #1151 |

### 신규 매체 연동과 API 버전 대응

| 시기 | 내용 | PR |
|---|---|---|
| 2025.01 | Meta Marketing API v19 → v21 | #907 |
| 2025.01 | Criteo API v2023-10 → v2024-10 | #925 |
| 2025.02 | Mistplay 비용 연동 | #953 |
| 2025.03 | Pointclick 비용 연동 | #974 |
| 2025.05 | Google Ads API v19 | #1034 |
| 2025.06 | Naver ADVoost 비용 연동 | #1055 |
| 2025.06 | 카카오 콘텐츠매체 비용 연동 | #1075 |
| 2025.07 | Meta Marketing API v21 → v23 | #1126 |
| 2025.08 | Criteo API 2025-07 | #1128 |

### 데이터 정합성

| 시기 | 내용 | PR |
|---|---|---|
| 2025.02 | Airflow 단계에서 고객사 중복 처리 | #945 |
| 2025.03 | 국가 코드 UK를 gb로 통일 | #976 |
| 2025.03 | Mintegral 비용을 트래킹 링크 기준과 맞춤 | #977 |
| 2025.04 | Appier 앱 필터링 | #986 |
| 2025.05 | RTBHouse 중복 방지 | #1052 |
| 2025.06 | Meta 클릭을 "링크 클릭" 기준으로 변경 | #1085 |
| 2025.07 | TikTok 잘못된 모바일 앱 ID 방어 | #1070 |
| 2025.07 | Moloco 중복 데이터 방지 | #1111 |

### 토큰과 오류 상태

| 시기 | 내용 | PR |
|---|---|---|
| 2025.01 | TikTok 계정 오류 처리 | #914 |
| 2025.06 | Mistplay 계정 없음 처리 | #1057 |
| 2025.07 | Naver DA 권한 없음을 인증 오류로 표시 | #1088 |
| 2025.07 | Naver SA 403 권한 없음 처리 | #1107 |
| 2025.07 | Transform에서 이미 처리한 오류는 DLQ로 보내지 않음 | #1092 |
| 2025.08 | Apple Search Ads 400 invalid_request를 토큰 오류로 분류 | #1133 |

## 관련 글

- [광고 비용 ETL 파이프라인 병목 해소](/portfolio/etl-mapreduce/)
- [외부 API 문서 변경 감지 알림 개선](/portfolio/doc-change-tracker/)
