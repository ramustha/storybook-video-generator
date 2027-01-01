# YouTube audience and private original EN pilot

The automated storybook catalog, Shorts publisher, education-motion track and
children's compilations are explicitly child-directed. Their upload calls
declare Made for Kids true. The API status insert and visibility/scheduling
update use `selfDeclaredMadeForKids`, and the browser fallback confirms the
radio selection before advancing. Comments are not attempted on child-directed
uploads. Existing publication records are **not** retroactively changed by this
patch; review already uploaded videos in Studio separately.

For direct CLI use, supply an explicit boolean `madeForKids` in story.json (or
`isMadeForKids` for compatibility), or pass `--made-for-kids` after reviewing
the content. Unknown, malformed and conflicting declarations fail closed before
upload. `--not-made-for-kids` is supported for explicitly non-child-directed
direct uploads only; not an override for a known child-directed track or a
contradictory manifest. A privacy or schedule update carries the declaration
too; future scheduled publication uses private visibility. A failed API update
does not record a false success. A thumbnail-only or snippet-only API operation
does not change audience; `--dry-run` is local and does not authenticate or
modify the manifest.

## Private pilot: plan only

Keep the owner's separately delivered original video package outside Git,
including `UPLOAD-METADATA.json`, long/short MP4s, SRTs, long thumbnail and
vertical cover. Never commit actual private story, media, credentials or
provider receipts. With FFmpeg/ffprobe, Node and installed project dependencies:

```sh
node --import tsx scripts/plan-original-upload.ts --manifest /private/package/UPLOAD-METADATA.json
```

The manifest schema `zayn-private-upload-review-1.0` requires
`PRIVATE_STAGING_REVIEW_REQUIRED`, `noProductionMutation:true`, rights evidence,
and both long and short records containing EN language/audio, madeForKids true,
private privacy, null publishAt, approvalRequired true, title/description/tags,
Education category, duration, filename and SHA-256 for video, thumbnail and SRT.
The offline tool checks files, dimensions, format, duration and caption timing,
then prints the proposed YouTube insert payload (English metadata and en-US
audio, standard license, private, no schedule). It cannot authenticate, upload,
set thumbnails, attach captions or schedule anything. Review the content and
rights first; require a separate explicit decision for a private upload and
verify the authenticated target channel and existing calendar before using the
authorized YouTube integration. EN audio metadata is not a guarantee of US
viewership. Shorts custom cover support depends on the platform.

For TikTok, the short result includes a **manual** export queue with the verified
9:16 MP4, caption and cover. Use TikTok Studio or an official native scheduler
after review. This does not call TikTok APIs or operate any browser upload.
Internal utility direct-post integrations are not an approved substitute:
https://developers.tiktok.com/docs/en/content-sharing-guidelines

Offline tests (no external accounts):
```sh
node --import tsx --test scripts/test-youtube-audience.ts scripts/test-original-upload-plan.ts
```
