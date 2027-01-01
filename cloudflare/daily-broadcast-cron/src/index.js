/**
 * Cloudflare Worker: Zayn Storybook Master Scheduler & Webhook Trigger
 * Runs reliably on exact Cron triggers without GitHub Actions queue delays.
 */

async function dispatchWorkflow(env, workflowFile, inputs = null) {
  const githubRepo = env.GITHUB_REPO || "ramustha/storybook-video-generator";
  const githubToken = env.GITHUB_TOKEN;

  if (!githubToken) {
    console.error(`❌ GITHUB_TOKEN secret is not set in Cloudflare Worker!`);
    return { success: false, error: "Missing GITHUB_TOKEN" };
  }

  const url = `https://api.github.com/repos/${githubRepo}/actions/workflows/${workflowFile}/dispatches`;

  const body = {
    ref: "main",
    ...(inputs ? { inputs } : {}),
  };

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Accept": "application/vnd.github+json",
      "Authorization": `Bearer ${githubToken}`,
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "ZaynStorybook-Cloudflare-CronTrigger",
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  });

  if (res.status === 204) {
    console.log(`✔ Successfully dispatched ${workflowFile}!`);
    return { success: true };
  } else {
    const errText = await res.text();
    console.error(`❌ Dispatch ${workflowFile} failed with HTTP ${res.status}: ${errText}`);
    return { success: false, status: res.status, error: errText };
  }
}

export default {
  async scheduled(event, env, ctx) {
    const cron = event.cron;
    const scheduledDate = new Date(event.scheduledTime || Date.now());
    const utcHour = scheduledDate.getUTCHours();
    console.log(`⏰ Triggered by Cloudflare Cron: "${cron}" at ${scheduledDate.toISOString()} (UTC Hour: ${utcHour})`);

    // 1. Wave 1 Daily Unified Bilingual Announcement (00:15 UTC = 07:15 WIB)
    if (cron === "15 0 * * *" || cron === "30 0 * * *") {
      ctx.waitUntil(
        dispatchWorkflow(env, "daily-broadcast.yml", {
          action: "announcement",
          slot: "daily",
          book: "auto",
          lang: "auto",
          dry_run: false,
        })
      );
    }
    // 2. H-2 Morning Check (23:30 UTC = 06:30 WIB) & Daily Morning Broadcast (01:30 UTC = 08:30 WIB)
    else if (cron === "30 1,23 * * *" || cron === "30 1 * * *") {
      if (utcHour === 23) {
        ctx.waitUntil(
          dispatchWorkflow(env, "readiness-check.yml", {
            slot: "morning",
            dry_run: false,
          })
        );
      } else {
        ctx.waitUntil(
          dispatchWorkflow(env, "daily-broadcast.yml", {
            action: "broadcast",
            slot: "morning",
            book: "auto",
            lang: "en",
            dry_run: false,
          })
        );
      }
    }
    // 3A. Compilation: fold 12:30 UTC into the existing social-wave cron to stay within five triggers.
    // Keep the separately planned dedicated cron handler available for a future coordinated migration.
    else if ((cron === "30 5,12,13 * * *" && utcHour === 12) || cron === "30 12 * * 5,0") {
      const utcDay = scheduledDate.getUTCDay();
      const delayMs = Date.now() - scheduledDate.getTime();
      if (!Number.isFinite(event.scheduledTime) || utcHour !== 12 || scheduledDate.getUTCMinutes() !== 30 || delayMs < 0 || delayMs > 30 * 60 * 1000 || (utcDay !== 5 && utcDay !== 0)) {
        console.log("Skipping compilation outside its Friday/Sunday 19:30 WIB dispatch window.");
        return;
      }
      ctx.waitUntil(
        dispatchWorkflow(env, "daily-broadcast.yml", {
          action: "broadcast",
          slot: "compilation",
          book: "auto",
          lang: utcDay === 5 ? "id" : "en",
          dry_run: false,
        })
      );
    }
    // 3. Production Wave 2 (05:30 UTC = 12:30 WIB) & Wave 3 (13:30 UTC = 20:30 WIB).
    // The future 16:30 UTC Wave 2 handler is retained but is not scheduled in wrangler.toml.
    else if (cron === "30 13,16 * * *" || cron === "30 5,13 * * *" || cron === "30 5,12,13 * * *") {
      const isWave2 = cron === "30 13,16 * * *" ? utcHour !== 13 : utcHour < 10;
      ctx.waitUntil(
        dispatchWorkflow(env, "daily-broadcast.yml", {
          action: isWave2 ? "wave2" : "wave3",
          slot: isWave2 ? "morning" : "evening",
          book: "auto",
          lang: isWave2 ? "en" : "id",
          dry_run: false,
        })
      );
    }
    // 3B. Daily 17:00 WIB H-2 Evening Check + Dedicated Full-Motion Schedule (Sun EN / Wed ID: 13:00 H-2 / 14:00 Before / 15:00 Broadcast / 17:00 After WIB)
    else if (cron === "0 6,7,8,10 * * *" || cron === "0 7,8,10 * * 0") {
      const utcDay = scheduledDate.getUTCDay();
      const isMotionDay = utcDay === 0 || utcDay === 3; // Sunday = EN, Wednesday = ID
      const motionLang = utcDay === 0 ? "en" : "id";
      if (utcHour === 6 && isMotionDay) {
        ctx.waitUntil(
          dispatchWorkflow(env, "readiness-check.yml", {
            slot: "motion",
            dry_run: false,
          })
        );
      } else if ((utcHour === 7 || utcHour === 8) && isMotionDay) {
        ctx.waitUntil(
          dispatchWorkflow(env, "daily-broadcast.yml", {
            action: utcHour === 7 ? "motion-before" : "broadcast",
            slot: "motion",
            book: "auto",
            lang: motionLang,
            dry_run: false,
          })
        );
      } else if (utcHour === 10) {
        ctx.waitUntil(
          dispatchWorkflow(env, "readiness-check.yml", {
            // Production retains the separate morning H-2 run. Change to "all" only with the future EN schedule migration.
            slot: "evening",
            dry_run: false,
          })
        );
        if (isMotionDay) {
          ctx.waitUntil(
            dispatchWorkflow(env, "daily-broadcast.yml", {
              action: "motion-after",
              slot: "motion",
              book: "auto",
              lang: motionLang,
              dry_run: false,
            })
          );
        }
      }
    }
    // 4. Consolidated 00:00 / 12:00 / 15:00 / 19:00 UTC trigger
    else if (cron === "0 0,12,15,19 * * *" || cron === "0 0,12,19 * * *") {
      if (utcHour === 0) {
        ctx.waitUntil(
          dispatchWorkflow(env, "daily-story-ingest.yml", {
            book: "auto",
            batch_size: "1",
            force: false,
            dry_run: false,
            skip_qc: false,
          })
        );
        if (scheduledDate.getUTCDay() === 1) {
          ctx.waitUntil(dispatchWorkflow(env, "weekly-analytics.yml"));
          ctx.waitUntil(
            dispatchWorkflow(env, "storage-cleanup.yml", {
              dry_run: false,
              keep_latest: "1",
              min_age_hours: "48",
            })
          );
        }
      } else if (utcHour === 12) {
        ctx.waitUntil(
          dispatchWorkflow(env, "daily-broadcast.yml", {
            action: "broadcast",
            slot: "evening",
            book: "auto",
            lang: "id",
            dry_run: false,
          })
        );
      } else if (utcHour === 15) {
        // 15:00 UTC = 22:00 WIB (3 PM UK / 10 AM US East) global prime EN broadcast
        ctx.waitUntil(
          dispatchWorkflow(env, "daily-broadcast.yml", {
            action: "broadcast",
            slot: "morning",
            book: "auto",
            lang: "en",
            dry_run: false,
          })
        );
      } else {
        ctx.waitUntil(
          dispatchWorkflow(env, "buffer-prerender.yml", {
            days: "3",
            force: false,
            dry_run: false,
          })
        );
      }
    }
    // Legacy individual cron fallbacks (kept for manual Cloudflare Dashboard tests)
    else if (cron === "0 12 * * *" || cron === "30 11 * * *") {
      ctx.waitUntil(
        dispatchWorkflow(env, "daily-broadcast.yml", {
          action: "broadcast",
          slot: "evening",
          book: "auto",
          lang: "id",
          dry_run: false,
        })
      );
    }
    else if (cron === "0 0 * * *" || cron === "0 0 * * 1,4") {
      ctx.waitUntil(
        dispatchWorkflow(env, "daily-story-ingest.yml", {
          book: "auto",
          batch_size: "1",
          force: false,
          dry_run: false,
          skip_qc: false,
        })
      );

      if (scheduledDate.getUTCDay() === 1) {
        ctx.waitUntil(dispatchWorkflow(env, "weekly-analytics.yml"));
        ctx.waitUntil(
          dispatchWorkflow(env, "storage-cleanup.yml", {
            dry_run: false,
            keep_latest: "1",
            min_age_hours: "48",
          })
        );
      }
    }
    else if (cron === "0 19 * * *") {
      ctx.waitUntil(
        dispatchWorkflow(env, "buffer-prerender.yml", {
          days: "3",
          force: false,
          dry_run: false,
        })
      );
    }
    else {
      const slot = utcHour < 6 ? "morning" : "evening";
      ctx.waitUntil(
        dispatchWorkflow(env, "daily-broadcast.yml", {
          action: "broadcast",
          slot: slot,
          book: "auto",
          lang: "auto",
          dry_run: false,
        })
      );
    }
  },

  // Manual HTTP trigger support (e.g. curl https://zayn-storybook-cron-trigger.../?workflow=daily-broadcast.yml)
  async fetch(request, env) {
    const url = new URL(request.url);
    const authKey = request.headers.get("X-Trigger-Key") || url.searchParams.get("key");

    if (env.TRIGGER_KEY && authKey !== env.TRIGGER_KEY) {
      return new Response("Unauthorized", { status: 401 });
    }

    const workflow = url.searchParams.get("workflow") || "daily-broadcast.yml";
    const action = url.searchParams.get("action") || "broadcast";
    const slot = url.searchParams.get("slot") || "auto";
    const book = url.searchParams.get("book") || "auto";
    const lang = url.searchParams.get("lang") || "auto";
    const dryRun = url.searchParams.get("dry_run") === "true";

    let inputs = null;
    if (workflow === "daily-broadcast.yml") {
      inputs = { action, slot, book, lang, dry_run: dryRun };
    } else if (workflow === "daily-story-ingest.yml") {
      inputs = {
        book,
        batch_size: url.searchParams.get("batch_size") || "4",
        force: url.searchParams.get("force") === "true",
        dry_run: dryRun,
        skip_qc: url.searchParams.get("skip_qc") === "true",
        run_buffer: url.searchParams.get("run_buffer") !== "false",
      };
    } else if (workflow === "buffer-prerender.yml") {
      inputs = {
        days: url.searchParams.get("days") || "3",
        force: url.searchParams.get("force") === "true",
        dry_run: dryRun,
      };
    }

    const result = await dispatchWorkflow(env, workflow, inputs);
    return new Response(JSON.stringify(result), {
      status: result.success ? 200 : (result.status || 500),
      headers: { "Content-Type": "application/json" },
    });
  },
};
