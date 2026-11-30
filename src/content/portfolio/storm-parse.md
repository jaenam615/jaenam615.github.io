---
title: Storm Parse 개발, 운영
company: 사이오닉에이아이
period: "2026.05 — now"
order: 0
group: project
tags: [Kotlin, Spring Boot, Redis, Object Storage, vLLM]
summary:
  - 문서를 LLM으로 읽어 마크다운과 표 데이터로 바꾸는 파싱 API의 주 담당자로, SaaS 운영과 고객사 온프레미스 반입을 맡고 있습니다
  - 같은 코드베이스로 SaaS와 고객사 8곳의 폐쇄망 환경을 운영하고, 월 최대 52만 페이지를 처리합니다
---

## 배경

Storm Parse는 PDF, HWP, Office, Excel 문서를 검색과 추론에 쓸 수 있는 마크다운과 표 데이터로 바꾸는 API입니다. 내부 기능에서 출발해 외부 고객이 직접 쓰는 공개 API 상품이 되었고, 같은 API spec으로 SaaS와 고객사 폐쇄망을 함께 지원해야 했습니다.

초기 상품 구조는 팀 리드와 함께 만들었고, 입사 후에는 주 담당자로 SaaS 운영, 온프레미스 반입, 파싱 품질과 안정성 개선을 맡고 있습니다.

## 성과

- SaaS에서 월 최대 52만 페이지를 처리하고, 고객사 8곳에 온프레미스로 반입했습니다.
- 반입 초기에는 고객사 요구에 맞춰 주 1~2회 릴리스했고, 안정화되면서 빈도가 점차 줄었습니다.
- 대량 요청 시 작업이 멈추던 장애를 고치고, 멈춘 작업을 스스로 정리하는 구조를 넣었습니다.

## 전체 구조

![Storm Parse 전체 구조](/images/portfolio/storm-parse-arch.svg)

- 접수는 바로 응답하고, prepare, preHandler, infer, afterInfer 단계를 Virtual Thread 실행기에서 이어 갑니다. Credit은 preHandler에서 예약하고, 결과에 따라 afterInfer에서 확정하거나 취소합니다.
- 추론은 페이지 단위로 하고, 실패한 페이지만 다른 모델로 다시 보냅니다. 문서 하나가 한 페이지 때문에 통째로 실패하지 않습니다.
- Redis에는 작업 상태와 결과 위치만 두고, 결과 본문은 Object Storage에 둡니다. 문서 크기와 상관없이 작업당 Redis 사용량이 일정합니다.
- 별도 Python 서비스였던 레이아웃 처리를 같은 프로세스로 옮겨, 배포 단위와 서비스 간 통신을 줄였습니다.

## 멀티 배포

![SaaS와 온프레미스 컴포넌트 조립](/images/portfolio/storm-parse-deploy.svg)

- Spring profile과 site 값으로 인증, 모델, 저장소, 프롬프트를 조립합니다. 새 고객사는 코드 분기 없이 설정과 site 값 추가로 붙습니다.
- 고객사 환경에 들어간 뒤에는 로그를 볼 수 없어서, **설정이 틀리면 설치 현장에서 부팅이 실패**하도록 바꿨습니다.

## Excel 처리

![Excel 시트 라우팅](/images/portfolio/storm-parse-excel.svg)

- Excel을 전부 LLM으로 읽으면 느리고 비싸며, 숫자가 많은 표에서 값이 틀릴 수 있습니다. 시트마다 DB형 여부를 판정해 **정형 시트는 LLM 없이 변환**하고, 그대로 parquet로 저장해 Knowledge Base에서 SQL 테이블로 쓰게 했습니다.

## 관련 글

- [Excel 파싱 데드락 해결](/portfolio/parse-deadlock/)
- [부하 테스트로 찾은 Redis 포화와 작업 유실](/portfolio/loadtest-redis/)
- [온프렘 설정 신뢰성 재설계](/portfolio/onprem-failfast/)
- [Python 레이아웃 서비스 Kotlin 이관](/portfolio/doclayout-kotlin/)
