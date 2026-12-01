---
title: Cost Integration 개발, 운영
company: 에이비일팔공
period: "2025.01 — 2025.09"
order: 8.5
group: project
tags: [Python, Airflow, ECS, SQS, Snowflake, Druid]
summary:
  - 광고 매체의 비용 데이터를 가져와 Airbridge 성과 지표와 잇는 Cost Integration의 개발과 운영을 맡았습니다
  - 하나로 묶여 있던 배치를 Worker 단계와 Snowflake 단계로 나누고, Transform을 병렬화해 전체 ETL을 4시간 34분에서 1시간 50분으로 줄였습니다
---

## 배경

Cost Integration은 Google Ads, Meta, TikTok, Apple Search Ads, Naver, Kakao 같은 광고 매체의 API에서 비용, 노출, 클릭 데이터를 가져와 Airbridge의 성과 지표와 합치는 배치 파이프라인입니다. 고객사가 매체 계정을 연결하면 4시간마다 최근 7일 구간을 다시 수집해, 매체 쪽에서 늦게 바뀐 값까지 반영합니다.

매체마다 인증 방식, 요청 제한, 리포트 형식, 시간대, 통화가 모두 달라서, 이를 공통 스키마로 맞추고 Snowflake와 Druid까지 안정적으로 싣는 것이 핵심입니다.

## 성과

- 전체 ETL 실행 시간을 **4시간 34분 → 1시간 50분**으로 줄이고, Snowflake 비용을 76% 절감했습니다.
- 환율 적용 87분 → 12분, Transform 37분 → 4분, 매체 API 수집 34분 → 11분으로 줄었습니다.
- 수집과 적재를 서로 다른 DAG로 나눠, 이전 배치의 적재와 색인이 끝나기를 기다리지 않고 다음 수집을 시작할 수 있게 했습니다.

## 전체 구조

![Cost Integration 전체 구조](/images/portfolio/cost-integration-arch.svg)

- **Worker 단계**는 ECS Fargate 워커가 SQS FIFO 메시지를 받아 처리합니다. Airflow가 단계마다 메시지를 넣고 ECS 서비스를 늘린 뒤, 큐가 비면 0으로 줄이고 다음 단계로 넘어갑니다.
  - **Extract**: Preprocess에서 토큰을 갱신하고 계정별로 미리 조회한 결과로 수집 job을 만들고, Main Process에서 매체 API를 호출해 원본 응답을 S3에 저장합니다.
  - **Transform**: 원본을 Python에서 공통 스키마로 바꾸고 시간대를 맞춥니다. 큰 파일은 Chunk로 나눠 여러 워커가 처리하고, 실패한 Chunk만 DLQ에서 다시 처리합니다.
  - 매체별 차이는 LogicContainer(Processor, RequestWrapper, Transformer, RowValidator) 구현 안에 가둬, 공통 흐름은 그대로 두고 매체만 추가할 수 있습니다.
- **Snowflake 단계**는 Airflow load_index DAG가 SQL로 처리합니다.
  - **Load**: 변환 결과를 COPY하고 Chunk 결과를 합친 뒤 환율을 적용합니다. insert 전후 검증과 지표 급변 감지를 거쳐, 다시 수집한 구간만 delete & insert 합니다.
  - **Indexing**: Snowflake에서 언로드해 Druid에 색인하고 건수를 대조합니다. 필터용 dimension value도 함께 색인합니다.

## 아키텍처 변경

### 수집 DAG와 적재 DAG 분리

- 원래는 DAG 하나가 수집부터 Snowflake 적재, Druid 색인, 상태 갱신까지 모두 처리했고, SLA가 3시간 45분이었습니다. 한 번에 하나의 실행만 돌기 때문에, 수집이 끝나도 적재와 색인이 끝날 때까지 다음 수집을 시작할 수 없었습니다.
- 이를 **Extract & Transform DAG**와 **Load & Index DAG**로 나눴습니다. 수집 DAG는 끝날 때 자신의 실행 시각을 넘겨 적재 DAG를 실행하고, 적재 DAG는 그 시각의 결과만 읽습니다.
- 이전 배치의 적재가 도는 동안 다음 수집이 시작될 수 있고, 수집 DAG의 SLA를 105분으로 줄여 수집 주기를 더 당길 수 있는 구조가 되었습니다. 특정 시각의 결과만 골라 다시 적재하기도 쉬워졌습니다.
- 나누면 이전 배치의 상태 갱신과 다음 배치의 수집이 같은 큐에서 겹칠 수 있어서, 먼저 **상태 갱신 전용 SQS와 ECS 서비스**를 따로 두었습니다.

### 수집과 변환의 클러스터 분리

- 수집은 매체의 요청 제한에 묶여 있어 태스크를 늘려도 빨라지지 않고, 변환은 CPU를 쓰는 일이라 늘릴수록 빨라집니다. 같은 서비스에서 같은 수로 돌던 둘을 **ECS 서비스부터 나누고**, 수집 30개, 변환 60개처럼 태스크 수를 따로 정하게 했습니다.

### Transform을 Snowflake SQL에서 Python으로

- 매체별 변환이 Snowflake SQL 안에 있어 웨어하우스 시간을 쓰고, 매체별 로직을 단위 테스트하기 어려웠습니다. Facebook, Google Ads, TikTok, Kakao, Criteo, Ironsource 등의 변환을 **워커의 Python 코드로 옮겨**, Snowflake는 이미 변환된 CSV를 COPY만 하게 했습니다.
- Google Ads 국가 코드처럼 Snowflake 테이블과 조인하던 값은 코드 안의 매핑으로 바꿔 조인을 없앴습니다.

### Map-Reduce 방식의 병렬 Transform

- 큰 리포트를 받는 매체는 응답을 받으면서 바로 여러 CSV로 나눠 저장하고, Transform 워커 여러 대가 나눠 처리한 뒤 Snowflake에서 합치게 했습니다. 파일 하나가 전체를 늦추던 문제가 사라졌고, 실패하면 해당 Chunk만 다시 처리합니다.

### 매체별 동시 처리 수 제한

- 동시 요청에 민감한 매체는 SQS FIFO의 메시지 그룹 ID를 광고 계정 해시로 N개 그룹에 나눠, **그 매체를 동시에 처리하는 메시지 수의 상한**을 두었습니다. 같은 계정은 항상 같은 그룹에 들어가 순서도 지켜집니다.
- 여기에 요청 간격, jitter, 재시도 상한을 매체 스펙에 맞춰, IP 단위 요청 제한이 있는 매체에서도 수집이 실패하지 않게 했습니다.

## 성능 개선

- 최신 환율을 고르던 Self-Join을 `ROW_NUMBER()`로 바꿔, 계속 커지는 환율 테이블을 반복 스캔하지 않게 했습니다. 환율 적용이 87분에서 12분으로 줄었습니다.
- 자세한 분석과 측정은 [광고 비용 ETL 파이프라인 병목 해소](/portfolio/etl-mapreduce/)에 정리했습니다.

## 운영

- 신규 매체 연동과 매체 API 버전 업그레이드를 맡았습니다.
- 매체별 중복 데이터를 막고, 지표 기준을 매체 화면과 맞췄습니다.
- 매체별 토큰 만료와 권한 오류를 구분해 연동 상태에 반영했습니다.
- 매체 API 문서가 바뀌면 의미 있는 변경만 골라 알리는 감지 체계를 만들었습니다. ([외부 API 문서 변경 감지 알림 개선](/portfolio/doc-change-tracker/))

## 관련 글

- [광고 비용 ETL 파이프라인 병목 해소](/portfolio/etl-mapreduce/)
- [외부 API 문서 변경 감지 알림 개선](/portfolio/doc-change-tracker/)
