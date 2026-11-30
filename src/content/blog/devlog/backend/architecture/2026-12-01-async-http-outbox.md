---
title: "서비스 간 이벤트 전송을 Async HTTP와 Outbox로 바꿨습니다"
writer: James
date: "2026-12-01T10:00:00+09:00"
categories: [devlog, backend]
tags: [devlog, architecture, outbox, redis, message broker]
pin: false
---

> Storm Parse 이벤트 전송 구조
> - 동기 HTTP 제거 — 이 글
> - Message Broker 전환 — 필요해지면

## TL;DR

### 상황

- 문서 파싱 API인 parse-router는 파싱이 끝날 때마다 사용량, 토큰, 메트릭 이벤트를 이벤트 수집 서버인 Templar Archives로 보냅니다.
- 이 전송이 작업 처리 스레드에서 동기 HTTP로 일어나고 있었습니다.

### 요약

이벤트를 parse-router 자신의 Redis outbox에 넣고 바로 다음 일로 넘어가게 했습니다. 전용 스레드가 outbox에서 꺼내 HTTP로 보냅니다.

Message Broker와 Redis Stream도 검토했지만, 지금 요구사항에는 운영 복잡도 대비 이득이 가장 큰 Async HTTP와 Outbox를 골랐습니다. 소비자나 fanout이 늘어나면 Broker로 옮깁니다.

![동기 HTTP와 Async HTTP + Outbox](/images/blog/outbox-flow.svg)

## 동기 HTTP는 수집 서버의 장애를 요청 경로로 끌어옵니다

```
User Request
   ↓
parse-router
   ↓ HTTP
Templar Archives
   ↓
응답이 올 때까지 기다림
```

이벤트 전송은 파싱 결과와 상관없는 부가 작업인데, 동기 HTTP로 묶이면 수집 서버의 상태가 그대로 파싱 작업에 전해집니다.

- 수집 서버가 느리면 parse-router의 처리 스레드도 그만큼 묶입니다.
- 수집 서버가 죽으면 timeout까지 기다리고, 재시도하면 스레드를 더 오래 잡습니다.
- 호출이 여러 단계로 이어지면 timeout이 연쇄적으로 번집니다.

지금 이 때문에 장애가 나고 있지는 않았습니다. 다만 확장성과 내결함성을 생각하면, 부가 작업이 본 작업을 막지 않는 구조까지는 미리 갖추는 것이 맞다고 판단했습니다.

## 세 가지 안을 비교했습니다

| | Async HTTP + Outbox | Message Broker | Redis Stream |
|---|---|---|---|
| 예 | outbox 저장 후 worker가 HTTP 전송 | RabbitMQ, Kafka | Consumer Group |
| 추가 인프라 | 없음 | Broker 운영 | 공용 Redis 필요 |
| 재시도, DLQ | 직접 구현 | Broker가 지원 | ack, pending으로 지원 |
| fanout, replay | 불리 | 유리 | 가능 |
| 장애 격리 | 요청 경로와 분리 | 가장 강함 | 요청 경로와 분리 |
| 운영 부담 | 낮음 | 높음 | 낮지만 소유권이 애매 |

### Message Broker는 지금 범위에서 과합니다

Broker를 두면 producer와 consumer의 수명이 완전히 분리되고, 소비자가 죽어도 메시지가 남으며, 재시도와 DLQ와 fanout을 Broker가 맡아 줍니다. 장기적으로는 가장 좋은 구조입니다.

다만 지금 이벤트를 받는 곳은 Templar Archives 하나뿐이고, replay나 이벤트 영속성 요구도 없습니다. Broker를 운영하고 분산 환경에서 디버깅하는 비용이 이 문제를 풀어서 얻는 이득보다 큽니다. 고객사마다 반입하는 온프레미스에도 Broker를 하나씩 더 깔아야 합니다.

### Redis Stream은 소유권이 애매해집니다

Redis Stream은 ack, consumer group, pending 메시지 관리를 지원해 가벼운 Broker처럼 쓸 수 있고, 이미 Redis를 쓰고 있다면 도입 비용도 낮습니다.

문제는 서비스마다 Redis가 따로 있고 공용 Redis가 없다는 점입니다. 서비스 사이의 메시지 통로로 쓰려면 어느 한 서비스의 Redis가 공용 인프라 역할을 해야 합니다.

- 어느 Redis가 Broker인지 모호해집니다.
- 한 서비스의 Redis가 사실상 공용 Message Broker가 되어, 서비스 경계와 운영 책임이 흐려집니다.

### Spring 이벤트는 프로세스 경계를 넘지 못합니다

`ApplicationEventPublisher`와 `@EventListener`는 같은 JVM 안에서만 동작합니다. parse-router에서 Templar Archives로 가는 서비스 간 통신에는 쓸 수 없습니다.

## Async HTTP와 Outbox를 선택했습니다

요청 처리와 서비스 간 통신의 수명을 분리하는 것이 목표였고, 이를 가장 적은 부품으로 해결하는 안을 골랐습니다.

```
User Request
   ↓
parse-router
   ↓
outbox 저장
   ↓
바로 다음 일로

outbox-consumer
   ↓ HTTP
Templar Archives
```

### outbox는 parse-router 자신의 Redis에 둡니다

Redis Stream을 제외한 이유와 다르게, 여기서는 parse-router가 이미 쓰는 자기 Redis에 LIST 하나를 둡니다. 쓰는 쪽과 읽는 쪽이 모두 parse-router 안에 있으므로 소유권 문제가 생기지 않습니다.

- 발행: 처리 스레드는 이벤트 JSON을 `LPUSH`하고 바로 돌아옵니다.
- 소비: 전용 `outbox-consumer` 스레드가 `BRPOP`으로 하나씩 꺼내 HTTP로 보냅니다. `BRPOP`은 이벤트가 없으면 블로킹으로 기다리므로, 주기적으로 조회하는 polling 비용이 거의 없습니다.
- 종료: 애플리케이션이 내려갈 때 소비 스레드에 인터럽트를 걸고, 진행 중인 전송이 끝나기를 잠시 기다립니다.

### 전달 보장은 at-most-once로 두었습니다

이름은 outbox지만, DB 트랜잭션과 이벤트 저장을 원자적으로 묶는 transactional outbox는 아닙니다. 이벤트를 꺼낸 뒤 전송 전에 Pod가 죽으면 그 이벤트는 사라집니다.

- outbox에 넣는 것 자체가 실패하면 예외를 처리 스레드로 올리지 않고, 로그와 `outbox.published.failed` 카운터만 남깁니다. 이벤트 하나 때문에 파싱 결과를 실패로 돌리지 않습니다.
- 전송은 지수 백오프로 재시도하고, 끝내 실패하면 `outbox.delivery.failed` 카운터와 로그를 남깁니다. DLQ는 두지 않았습니다.

여기서 다루는 이벤트는 사용량 조회와 운영 지표의 원천입니다. 과금 정산은 이 경로가 아니라 계정 서버와 직접 주고받는 Credit 예약과 확정 흐름이 맡습니다. 그래서 드물게 이벤트가 빠지는 것보다, 이벤트 때문에 파싱이 늦어지거나 실패하는 쪽이 더 큰 문제라고 판단했습니다.

### outbox에도 상한을 둡니다

수집 서버가 오래 죽어 있으면 outbox가 계속 쌓입니다. parse-router의 Redis는 작업 상태도 함께 들고 있어서, outbox가 Redis를 채우면 파싱 작업이 영향을 받습니다.

그래서 outbox에 상한을 두고, 넘으면 `LTRIM`으로 가장 오래된 이벤트부터 버립니다. TTL은 키 단위라 리스트 전체가 한 번에 사라지므로 쓰지 않았습니다. 실제로 부하 테스트에서 Redis가 가득 차 작업이 멈춘 적이 있어, 이 상한은 그때 함께 넣었습니다. 자세한 내용은 [부하 테스트로 찾은 Redis 포화와 작업 유실](/portfolio/loadtest-redis/)에 정리했습니다.

## 다음 단계는 Message Broker입니다

아래 요구가 생기면 RabbitMQ나 Kafka 같은 Broker로 옮기는 것이 맞습니다.

- 이벤트를 받는 소비자가 늘어나는 경우
- 같은 이벤트를 여러 곳에 보내는 fanout이 필요한 경우
- replay, DLQ, 이벤트 영속성이 필요한 경우

발행하는 쪽은 `OutboxEventPublisher` 인터페이스 뒤에 있으므로, 그때는 구현만 Broker producer로 바꾸면 됩니다.

## 참고

- [Pattern: Transactional outbox](https://microservices.io/patterns/data/transactional-outbox.html): 이 글의 outbox와 무엇이 다른지 비교할 기준.
- [Redis BRPOP](https://redis.io/docs/latest/commands/brpop/): 블로킹 소비의 동작.
- [Redis Streams](https://redis.io/docs/latest/develop/data-types/streams/): consumer group과 pending 메시지 관리.
- [Spring Retry](https://github.com/spring-projects/spring-retry): `@Retryable`과 `@Recover`.
