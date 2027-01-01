# Release-quality gates and private input ledger

Staging and QC are not release permission. Use a separate authorized private working directory/Library, not the public repo or production buffer.

## Private input ledger

Use a stable slug, locale and versioned manifest. Typical private layout:

- inputs/<slug>/input-manifest.json, scene_01.png through scene_08.png, narration_en.mp3, alignment_en.json
- source/<slug>/editorial.json, character-bible.json, world-bible.json, editable scene art
- outputs/<slug>/master-en-1080p.mp4, normalized-narration.wav, captions-en.srt, timing.json, result-manifest.json, qa-contact-sheet.jpg, rights-and-qa.md

Adapt field names to actual renderer contract; this is not a drop-in Remotion schema.

- Identity: schema version, slug, title, locale en, ages 4–7, madeForKids true, private-review-only status; exact ordered scene numbers/text/visual direction and SHA-256 of approved joined script.
- Art: eight ordered paths and SHA-256 values, original source identifiers, character/world bible version; explicit originality/rights confirmation, credits/license if applicable.
- Narration: provider, model, voice ID/settings, paid commercial license evidence, request/history ID if present, raw file hash, exact script hash, alignment source/file hash, credit usage (private record only). Never invent IDs or expose credentials or account details.
- Result: renderer/dependency version, input hashes, cue and scene intervals, actual audio/video duration, dimensions/fps/codec, measured loudness/peak, output hashes, QC findings and approval status.

Fail closed on missing or corrupted files, path traversal, invalid scene order, duplicate scene/art/audio across unrelated episodes, stale results or mismatched transcript. Skip successful stages only if input/output hashes still match. Preserve verified results for resumability. Mark ambiguous paid attempts before API calls and never automatically repeat them. Keep source and result manifests traceable.

## Story and rights

- Original text, art, title and characters; no copyrighted adaptation, unlicensed soundtrack, imitated voice, copied illustration or borrowed footage. Public availability, government publication, AI generation or downloading a PDF is not proof of commercial adaptation or distribution permission.
- For any third-party asset, record exact asset/version, rights holder, applicable license, commercial use, adaptation/distribution permission, attribution and relevant territorial restrictions; if uncertain or noncommercial, withhold release. Preserve required credit.
- Verify active paid provider commercial terms for generated media. Commercial-use eligibility does not guarantee exclusive copyright, platform monetization or revenue/RPM. No blanket "copyright-free" guarantee.
- Mark child-directed content accurately, including YouTube Made for Kids. Inspect actual uploader payload and platform result if publishing is separately authorized. Don't evade platform policies or mass-upload repetitive low-value material.

## Per-episode QA

| Gate | Verify |
|---|---|
| Narrative | Complete age-appropriate story; concrete learning objective; warm resolution; accurate educational claims. |
| Art | Eight unique story-matched panels, coherent characters, faces/action in frame, no placeholder/text/watermark, source preserved. |
| Voice | Exact approved words, clear pronunciation, natural pace/emotion, approved licensed voice. Listen before release. |
| Timing | Full original-text coverage; finite monotonic word/cue times, no overlap; cues and scene cuts within media duration, frame-rounding tolerance. |
| Caption | Actual spoken lines, natural phrase boundaries, readable contrast on phone/TV, within safe areas, clear focal subjects. |
| Video | ffprobe confirms 1920×1080 24fps H.264 and 48 kHz AAC mono; duration matches master; complete ffmpeg -xerror -i FILE -f null - succeeds. |
| Sound | Measured integrated loudness near -17 LUFS, true peak near/below -2 dBTP; decode and listen, no clipping or drowned narration. |
| Evidence | Sample every scene as rendered with captions, beginning/middle/end, QA sheet and checksums. Record unverified steps honestly. |
| Release | Separate approval for final assets and publication destination/schedule; no implicit R2 promotion, dispatch or calendar edits. |

## Batch gate

Report planned, ready, blocked and failed independently with reasons. Reject duplicate transcript or repeated static montage with text swapped. Verify source/result manifests and distinct visuals. Stop at quality or budget gate while completing unblocked private work. A teaser rewrite needs matching narration; do not pass a mismatched excerpt. Distinguish technically checked from reviewed and approved.

## Run the offline technical check

From repository root, with FFmpeg and ffprobe available:

    python3 skills/storybook-original-en-production/scripts/check_delivery.py --video /private/master.mp4 --srt /private/captions.srt --transcript /private/approved-en.txt

Provide the approved English transcript as UTF-8, without metadata or scene labels. The check fully decodes the movie, compares the exact SRT transcript (normalizing quotation typography and whitespace only), validates video/audio stream profiles and cue order, measures integrated loudness and true peak, and exits nonzero on a failed gate. Its report does not certify the original audio matches the supplied transcript, actual caption burn-in, illustration originality, rights, listening, or release approval. Review these separately.
