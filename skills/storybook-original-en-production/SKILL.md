---
name: storybook-original-en-production
description: Produce original English-first Zayn Storybook picture-book videos for young children with bespoke cut-paper scenes, natural licensed ElevenLabs narration, accurate captions, offline Full HD rendering and rights/QC evidence. Use for new original stories, batches, or replacing a synthetic-voice draft, not for adapting third-party books.
---

# Original English Storybook Production

Use this profile for original stories instead of preserving a licensed book's artwork. The approved natural-narration quality baseline: expressive continuous narration, eight purposeful scenes, consistent bespoke art, readable synchronized captions, restrained camera motion and a warm ending. Do not imitate copyrighted books, illustrators, characters, voices, music or recordings.

**Defaults:** English-first, ages 4–7, 1920×1080, 24 fps H.264/AAC. Stage privately unless the owner explicitly approves publishing. Do not change existing stories, R2/D1, release dates, crons or workflows just because new assets are ready. Paid calls require approval of the method and budget. Never silently replace the selected narrator or use placeholder art.

## Workflow

1. **Write and review.** Choose a concrete emotional, friendship or wonder/STEM learning objective. Write one complete story with a clear problem, compassionate resolution and warm memorable takeaway. Aim for 8 distinct beats and about 250–330 spoken English words, natural American English and speech-friendly punctuation. A batch must have distinct premises, conflicts, resolutions, art and scripts. An approved storyboard or pilot can authorize its explicitly specified batch; changes in voice, cost, rights or release scope require separate confirmation.
2. **Lock visual continuity.** Fix species, proportions, silhouette, accessories, colors, expressions and world rules before creating artwork. Author 8 original scene-specific plates showing each action, not a static background with text swaps. Save editable sources and text-free PNG per scene. Review every panel together. Follow the [visual specification](references/production-spec.md#visual-direction-and-shot-design).
3. **Generate narration once per episode.** Use the approved voice, fixed budget and [speech procedure](references/production-spec.md#narration-and-alignment). Submit the full exact story in one request with timestamps, not 8 unrelated syntheses. Keep raw audio and timing evidence. Reuse verified successful recordings; never automatically retry ambiguous paid requests. Keys must stay out of repo, chat, logs, files and shell history.
4. **Post-produce offline.** Inspect narration, apply pitch-preserving tempo correction only as needed, normalize with two-pass measurement, align every caption and cut visual scenes on real speech boundaries. Build Full HD master from the [render contract](references/production-spec.md#offline-render-contract). No music/SFX by default. A teaser needs matching narration: reuse only a verbatim contiguous excerpt, or get authorization for separate TTS.
5. **Verify and deliver.** Follow [release-quality gates](references/qc-and-provenance.md). Full decode, exact transcript, synchronized readable captions, scene-specific frame samples and rights ledger are required. Listen to the actual audio before calling it approved for release. Provide private MP4, raw/normalized narration, SRT, editable art, render manifest, QC contact sheet and rights evidence. Report ready/blocked/failed episodes honestly.

## Integration and release boundary

This original profile is independent of existing archival and Edu-Motion pipelines. Editorial JSON is not automatically a runnable Remotion manifest. If authorized to integrate, examine the actual repository uploader/renderer and test the handoff; use the existing schema only after validating private assets. Mark child-directed format Made for Kids accurately at every publishing layer. Release requires separate authorization, rights clearance and QA; do not mutate quotas, schedules, production storage or publication state silently.

Use the bundled [offline renderer](references/production-spec.md#run-the-reusable-offline-renderer) and [technical checker](references/qc-and-provenance.md#run-the-offline-technical-check), or an equivalent validated renderer; test against a sample episode and report differences. No private drafts, voice recordings, generation/account IDs, receipts or production credentials belong in a public commit.
