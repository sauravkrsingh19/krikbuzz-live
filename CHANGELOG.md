# Changelog

## [1.0.0] - 2026-12-24

### Added
- Player scorecard foundation and UI: per-ball 4s/6s and dismissal kinds, batting/bowling aggregates, `GET /api/matches/:id/scorecard`, scorecard card with man of the match.
- Offline scorecard cache and PWA install prompt.
- `/api/ready` readiness endpoint.
- Input validation caps and rate limits for `/ask` and `/api/push/subscribe`.
- Contract coverage for scorecard, validation `422`s, and rate-limit `429`s.

### Changed
- Ball-by-ball labels now read `Over X · Ball Y`.
- WebSocket reconnect retries persistently and resyncs if the server seq resets.

### Fixed
- Live feed no longer freezes after reconnect attempts or Render SQLite resets.
