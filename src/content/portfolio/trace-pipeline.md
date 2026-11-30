---
title: Trace 데이터 분석 파이프라인
company: 넛지헬스케어
period: "2026"
order: 7
group: project
tags: [Airflow, AWS Glue, Spark, BigQuery]
summary:
  - 보존 기간이 짧은 Tempo trace를 BigQuery로 옮기는 파이프라인을 세 가지 안으로 비교해 설계했습니다
  - 관리 포인트가 가장 적은 Airflow와 Glue Spark 구조를 골랐습니다
---

![Trace 파이프라인 검토안과 채택안](/images/portfolio/trace-pipeline.svg)

주황 선은 배치 흐름입니다. 문제 표시는 검토 후 제외한 안, NEW 표시는 직접 만든 부분입니다.

## 배경

Tempo의 trace 데이터는 2일만 보존돼, abuse 대응 같은 장기 분석을 하려면 BigQuery로 옮겨야 했습니다. 파일 기반 ETL과 OTel 직접 export를 운영 부담, 비용, 확장성으로 비교했습니다.

## 검토

- **Athena 기반 ETL**: Tempo 블록에 parquet 외의 파일이 섞여 있어 분리 전처리가 필요했습니다. 여기에 Glue Catalog, STS Transfer, 계정 간 IAM 체인이 겹쳐 **실패 지점이 너무 많다**고 판단해 제외했습니다.
- **Alloy에서 BigQuery로 직접 export**: 기술적으로는 가능했지만, 필터를 바꾸려면 테넌트 쪽 설정을 다시 배포해야 하고, 백엔드 서버와 CPU를 나눠 쓰며, 테넌트에 GCP 인증정보를 배포해야 했습니다. 운영 현실성을 우선해 제외했습니다.

## 해결

- Airflow DAG가 Glue Spark job을 실행해 parquet만 골라 필터하고 펼친 뒤 GCS에 적재하고, BigQuery External Table로 분석 환경에 노출했습니다.
- 실행 모드는 Python Shell과 Spark를 실측해 비교했습니다. 작은 테넌트는 Python Shell이 쌌지만, 하루 1.5TB 테넌트에서는 Spark가 훨씬 빠르고 쌌습니다.
- 테넌트 규모별로 나누면 비용을 더 낮출 수 있었지만, **실행 경로를 하나로 유지**하는 쪽을 골라 전부 Spark로 통일했습니다. 작은 테넌트의 비용이 조금 늘어나는 것은 감수했습니다.

## 결과

- 관리할 인프라가 Athena, Glue Catalog, STS 조합에서 Airflow와 Glue Spark로 줄었습니다.
- 필터를 바꿀 때 테넌트 재배포 없이 DAG 설정만 고치면 됩니다.
- 백엔드 서버에는 아무 영향을 주지 않고, 데이터 팀이 다른 팀의 협조 없이 테넌트를 추가할 수 있습니다.
