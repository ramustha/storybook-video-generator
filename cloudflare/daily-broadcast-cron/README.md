# Scheduler production parity

This Worker is the canonical source for the current five production cron expressions. The January 1, 2027 production repair added a guarded compilation branch without moving the EN daily broadcast. Syncing this directory to Git is **not** a deployment or authorization to change the D1 calendar.

| WIB (UTC+7) | Current schedule |
| --- | --- |
| 02:00 | Buffer pre-render |
| 06:30 | EN daily readiness (H-2) |
| 07:00 | Ingest; Monday analytics and storage cleanup |
| 07:15 | Daily bilingual announcement |
| 08:30 | EN daily broadcast |
| 12:30 | EN social Wave 2 |
| 13:00 / 14:00 / 15:00 | Motion H-2 / before / broadcast, Sunday EN and Wednesday ID |
| 17:00 | ID evening readiness; motion after on Sunday/Wednesday |
| 19:00 | ID daily broadcast |
| 19:30 | Compilation only on Friday ID and Sunday EN; other days no dispatch |
| 20:30 | ID social Wave 3 |

The five configured expressions deliberately include 12:30 UTC in the social-wave group. The compilation handler verifies weekday, scheduled hour and minute, and rejects missing timestamps or arrivals more than 30 minutes late. It dispatches the existing `daily-broadcast.yml` with `action=broadcast`, `slot=compilation`, `book=auto`, and explicit language. It does not change the regular slot routing. Actual GitHub runner start may still be delayed independently.

## Future EN prime-time migration (not active)

The preceding repository plan proposed EN at 22:00 WIB, Wave 2 at 23:30 WIB, and a 17:00 WIB all-slots readiness check. The future handler for consolidated `0 0,12,15,19 * * *`, `30 13,16 * * *` social waves, and a guarded `30 12 * * 5,0` compilation trigger is intentionally retained in code. Those expressions are **not** in the active configuration. The 17:00 readiness remains `evening`, because the current calendar has a distinct 06:30 EN check. Do not add either an alternative trigger or a duplicate compilation trigger alongside the five active crons. A future migration needs separately approved coordinated changes to D1 calendar, announcement timing, readiness slot (`all`), five-expression cron layout, and verification that there are no duplicate/missed broadcasts.

## Offline verification

From the repository root:

```sh
node --test cloudflare/daily-broadcast-cron/test/scheduler.test.mjs
```

Tests mock every scheduled GitHub dispatch, use fake credentials, and never call the production Worker. **Do not open the Worker editor/preview or visit its HTTP URL to validate a release**: its existing HTTP handler can dispatch real publishing workflows. Inspect the deployment/cron control plane instead. Deployments are a separate, expressly authorized operation; this source synchronization does not deploy or modify any live schedule.
