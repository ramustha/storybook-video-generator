import { generateEduMotionSpec } from "../src/motion/generate-edu-motion-spec";
import { pushDraftMotionSpec } from "./manage-story-storage";

async function main() {
  const args = process.argv.slice(2);
  const bookIdx = args.indexOf("--book");
  const bookSlug = bookIdx >= 0 ? args[bookIdx + 1] : undefined;

  if (!bookSlug) {
    console.error(
      "Usage: npx tsx scripts/generate-edu-motion-spec.ts --book <slug> [--push-draft] [--force] [--dry-run] [--skip-pdf] [--skip-llm]"
    );
    process.exit(1);
  }

  const force = args.includes("--force");
  const dryRun = args.includes("--dry-run");
  const skipPdf = args.includes("--skip-pdf");
  const skipLlm = args.includes("--skip-llm");
  const pushDraft = args.includes("--push-draft");

  const result = await generateEduMotionSpec({
    bookSlug,
    force,
    dryRun,
    skipPdf,
    skipLlm,
  });

  console.log(
    `✅ Edu-Motion spec ready for [${bookSlug}] (provider=${result.provider}, pdfPages=${result.sourcePagesExtracted}, chapters=${result.spec.chapters.length}, reused=${result.reusedExisting})`
  );
  console.log(`   Title : ${result.spec.book.title} / ${result.spec.book.originalTitle}`);
  console.log(`   Host  : ${result.spec.narrator.characterId} | Backdrop: ${result.spec.backdrop.preset}`);
  console.log(`   Path  : ${result.outputPath}`);

  if (pushDraft && !dryRun) {
    await pushDraftMotionSpec(bookSlug);
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("❌ Failed generating Edu-Motion spec:", err);
    process.exit(1);
  });
