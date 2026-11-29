import fs from "fs/promises";
import { existsSync, readFileSync, createWriteStream } from "fs";
import os from "os";
import path from "path";
import { execFileSync } from "child_process";
import { pipeline } from "stream/promises";
import { Readable } from "stream";
import {
  BackdropPresetId,
  HostCharacterId,
  HostPoseName,
  MotionActionSpec,
  ProceduralLoopSpec,
  StageActorSpec,
  StoryChapterSpec,
  StoryMotionSpec,
  validateStoryMotionSpec,
} from "./edu-motion-spec";

export interface BudiCatalogEntry {
  id?: number;
  slug: string;
  title: string;
  author: string;
  illustrator?: string;
  publisher?: string;
  license?: string;
  readingLevelNumber?: number;
  pages?: number;
  theme?: string;
  synopsis?: string;
  coverUrl?: string;
  budiPageUrl?: string;
  pdfDownloadUrl?: string;
}

export interface NarrativeChapterDraft {
  id?: string;
  titleId: string;
  titleEn: string;
  kickerId: string;
  kickerEn: string;
  ringText: string;
  ringPct: number;
  pose: HostPoseName;
  textId: string;
  textEn: string;
}

export interface EduMotionNarrativeDraft {
  englishTitle: string;
  narratorId?: HostCharacterId;
  introId: string;
  introEn: string;
  chapters: NarrativeChapterDraft[];
  moral: {
    headlineId: string;
    spokenId: string;
    headlineEn: string;
    spokenEn: string;
  };
  outroId: string;
  outroEn: string;
  ctaLabelId?: string;
  ctaLabelEn?: string;
}

export interface VisualThemePlan {
  kind: "cosmos" | "ocean" | "kitchen" | "science" | "meadow";
  preset: BackdropPresetId;
  narratorId: HostCharacterId;
  portraitBg: string;
  landscapeBg: string;
  ambientSpotColor: string;
  accentColors: [string, string, string, string, string];
  actors: StageActorSpec[];
  proceduralLoops: ProceduralLoopSpec[];
}

export interface GenerateEduMotionSpecOptions {
  bookSlug: string;
  outputPath?: string;
  catalogPath?: string;
  themeFallback?: string;
  force?: boolean;
  dryRun?: boolean;
  skipPdf?: boolean;
  skipLlm?: boolean;
  geminiApiKey?: string | null;
  groqApiKey?: string | null;
  openRouterApiKey?: string | null;
}

export interface GenerateEduMotionSpecResult {
  spec: StoryMotionSpec;
  outputPath: string;
  provider: string;
  sourcePagesExtracted: number;
  reusedExisting: boolean;
}

const VALID_POSES = new Set<HostPoseName>(["wave", "point", "shock", "eureka"]);
const VALID_HOSTS = new Set<HostCharacterId>(["zayn", "luna", "bimo"]);
const CHAPTER_SFX = [
  "sfx_01_morning_walk.m4a",
  "sfx_06_forest_leaves.m4a",
  "sfx_09_hair_pop.m4a",
  "sfx_10_running.m4a",
  "sfx_11_head_shine.m4a",
];

function resolveEnvKey(names: string[]): string | null {
  for (const name of names) {
    const val = process.env[name];
    if (val && val.trim()) return val.trim();
  }
  const envPath = path.resolve("./.env");
  if (!existsSync(envPath)) return null;
  try {
    const content = readFileSync(envPath, "utf-8");
    for (const name of names) {
      const match = content.match(new RegExp(`^${name}\\s*=\\s*["']?([^"'\\r\\n]+)["']?`, "m"));
      if (match?.[1]?.trim()) return match[1].trim();
    }
  } catch {
    // Ignore local .env read errors in CI environments
  }
  return null;
}

export function stripEduSlugPrefix(bookSlug: string): string {
  return bookSlug.replace(/^edu-budi-/, "").replace(/^edu-/, "");
}

function titleFromSlug(slug: string): string {
  return stripEduSlugPrefix(slug)
    .split("-")
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(" ");
}

export async function resolveBudiCatalogBook(
  bookSlug: string,
  catalogPath = path.resolve("./config/budi-catalog.json")
): Promise<BudiCatalogEntry | null> {
  if (!existsSync(catalogPath)) return null;
  const raw = JSON.parse(await fs.readFile(catalogPath, "utf-8"));
  const books: BudiCatalogEntry[] = Array.isArray(raw) ? raw : raw.books || [];
  const baseSlug = stripEduSlugPrefix(bookSlug);
  return (
    books.find((b) => b.slug === baseSlug) ||
    books.find((b) => b.slug === bookSlug) ||
    null
  );
}

export async function extractBudiPdfTextFromUrl(
  pdfUrl: string,
  totalPages = 36
): Promise<string[]> {
  if (!pdfUrl) return [];
  const tmpFile = path.join(os.tmpdir(), `budi-edu-${Date.now()}-${Math.random().toString(36).slice(2)}.pdf`);
  try {
    const response = await fetch(pdfUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36",
      },
      redirect: "follow",
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok || !response.body) return [];

    const outStream = createWriteStream(tmpFile);
    // @ts-ignore Readable.fromWeb is available on Node 18+
    await pipeline(Readable.fromWeb(response.body), outStream);

    const fd = await fs.open(tmpFile, "r");
    const header = Buffer.alloc(5);
    await fd.read(header, 0, 5, 0);
    await fd.close();
    if (header.toString("ascii") !== "%PDF-") return [];

    const maxPages = Math.min(Math.max(totalPages || 36, 12), 48);
    try {
      const pages: string[] = [];
      for (let p = 1; p <= maxPages; p++) {
        const txt = execFileSync("pdftotext", ["-f", String(p), "-l", String(p), tmpFile, "-"], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        pages.push(txt);
      }
      if (pages.some((t) => t.length > 20)) return pages;
    } catch {
      // Fallback to macOS PDFKit below
    }

    if (process.platform === "darwin") {
      try {
        const swiftCode = `import Foundation\nimport PDFKit\nlet doc = PDFDocument(url: URL(fileURLWithPath: CommandLine.arguments[1]))!\nvar out: [String] = []\nfor i in 0..<doc.pageCount { out.append(doc.page(at: i)?.string ?? "") }\nlet data = try JSONSerialization.data(withJSONObject: out)\nprint(String(data: data, encoding: .utf8)!)`;
        const raw = execFileSync("swift", ["-e", swiftCode, tmpFile], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
        });
        const parsed = JSON.parse(raw.trim());
        if (Array.isArray(parsed) && parsed.some((t: unknown) => String(t).trim().length > 20)) {
          return parsed.map((t: unknown) => String(t).trim());
        }
      } catch {
        // Ignore PDFKit fallback errors
      }
    }
    return [];
  } catch {
    return [];
  } finally {
    await fs.rm(tmpFile, { force: true }).catch(() => {});
  }
}

export function pickVisualThemeForBook(
  book: BudiCatalogEntry,
  storyText = ""
): VisualThemePlan {
  const corpus = `${book.slug} ${book.title} ${book.theme || ""} ${book.synopsis || ""} ${storyText.slice(0, 1200)}`.toLowerCase();

  if (/(antariksa|langit|bintang|planet|roket|bulan|matahari|awan|terbang|udara|angkasa|space|sky)/.test(corpus)) {
    return {
      kind: "cosmos",
      preset: "science-studio",
      narratorId: "luna",
      portraitBg: "linear-gradient(180deg, #04081F 0%, #0D1B4C 48%, #1E1B4B 100%)",
      landscapeBg: "linear-gradient(180deg, #04081F 0%, #0D1B4C 50%, #1E1B4B 100%)",
      ambientSpotColor: "#38BDF8",
      accentColors: ["#38BDF8", "#FACC15", "#A855F7", "#34D399", "#F472B6"],
      actors: [
        {
          id: "hero-main",
          x: 520,
          y: 520,
          scale: 1,
          opacity: 1,
          svgContent: `<g>
            <ellipse cx="0" cy="64" rx="140" ry="26" fill="#0F172A" opacity="0.35"/>
            <path d="M0,-125 C46,-75 56,-10 48,48 L-48,48 C-56,-10 -46,-75 0,-125 Z" fill="#F8FAFC" stroke="#0F172A" stroke-width="5"/>
            <path d="M0,-125 C20,-96 29,-70 33,-46 L-33,-46 C-29,-70 -20,-96 0,-125 Z" fill="#EF4444" stroke="#0F172A" stroke-width="4"/>
            <circle cx="0" cy="-14" r="24" fill="#38BDF8" stroke="#0F172A" stroke-width="4.5"/>
            <circle cx="-7" cy="-20" r="7" fill="#E0F2FE" opacity="0.85"/>
            <path d="M-48,8 L-86,58 L-44,48 Z" fill="#F59E0B" stroke="#0F172A" stroke-width="4"/>
            <path d="M48,8 L86,58 L44,48 Z" fill="#F59E0B" stroke="#0F172A" stroke-width="4"/>
            <path d="M-24,48 Q0,96 24,48 Z" fill="#FACC15" stroke="#EA580C" stroke-width="3.5"/>
          </g>`,
        },
        {
          id: "hero-secondary",
          x: 255,
          y: 350,
          scale: 0.9,
          opacity: 0.95,
          svgContent: `<g>
            <circle cx="0" cy="0" r="56" fill="#A855F7" stroke="#0F172A" stroke-width="4.5"/>
            <ellipse cx="0" cy="4" rx="94" ry="20" fill="none" stroke="#FDE047" stroke-width="7" transform="rotate(-14)"/>
            <circle cx="-18" cy="-14" r="10" fill="#D8B4FE" opacity="0.6"/>
            <circle cx="20" cy="14" r="13" fill="#7E22CE" opacity="0.5"/>
          </g>`,
        },
        {
          id: "hero-accent",
          x: 785,
          y: 380,
          scale: 0.95,
          opacity: 0.92,
          svgContent: `<g>
            <polygon points="0,-54 15,-16 56,-14 23,11 35,50 0,27 -35,50 -23,11 -56,-14 -15,-16" fill="#FACC15" stroke="#0F172A" stroke-width="4"/>
            <circle cx="-11" cy="-3" r="4.5" fill="#0F172A"/>
            <circle cx="11" cy="-3" r="4.5" fill="#0F172A"/>
            <path d="M-9,10 Q0,18 9,10" fill="none" stroke="#0F172A" stroke-width="3.5" stroke-linecap="round"/>
          </g>`,
        },
        { id: "fx-sparkles", x: 520, y: 450, scale: 1.05, opacity: 0.85, prefab: "sparkle-burst" },
      ],
      proceduralLoops: [
        { kind: "bob", target: "#hero-main", baseX: 520, baseY: 520, ampX: 12, ampY: 16, freqX: 0.9, freqY: 1.4 },
        { kind: "bob", target: "#hero-secondary", baseX: 255, baseY: 350, ampX: 8, ampY: 10, freqX: 0.6, freqY: 0.9, phase: 1.1 },
        { kind: "sway", target: "#hero-accent", anchorX: 785, anchorY: 380, ampDeg: 8, freq: 1.2 },
      ],
    };
  }

  if (/(laut|samudera|pantai|ombak|ikan|karang|teripang|kapal|nelayan|bahari|ocean|sea)/.test(corpus)) {
    return {
      kind: "ocean",
      preset: "underwater-reef",
      narratorId: "zayn",
      portraitBg: "linear-gradient(180deg, #02143A 0%, #03396C 52%, #005B96 100%)",
      landscapeBg: "linear-gradient(180deg, #02143A 0%, #03396C 54%, #005B96 100%)",
      ambientSpotColor: "#38BDF8",
      accentColors: ["#38BDF8", "#FACC15", "#34D399", "#FB7185", "#A78BFA"],
      actors: [
        {
          id: "hero-main",
          x: 520,
          y: 525,
          scale: 1,
          opacity: 1,
          svgContent: `<g>
            <path d="M-125,22 Q-75,68 0,68 Q75,68 125,22 Z" fill="#F97316" stroke="#0F172A" stroke-width="5"/>
            <rect x="-8" y="-110" width="16" height="134" rx="5" fill="#78350F" stroke="#0F172A" stroke-width="4"/>
            <path d="M8,-102 L106,-10 L8,-10 Z" fill="#FEF08A" stroke="#0F172A" stroke-width="4.5"/>
            <path d="M-8,-86 L-84,-10 L-8,-10 Z" fill="#E0F2FE" stroke="#0F172A" stroke-width="4.5"/>
            <path d="M-145,58 Q-70,38 0,58 T145,58" fill="none" stroke="#38BDF8" stroke-width="9" stroke-linecap="round"/>
          </g>`,
        },
        { id: "hero-secondary", x: 255, y: 635, scale: 0.9, opacity: 0.95, prefab: "coral-colony" },
        { id: "hero-accent", x: 775, y: 455, scale: 1.0, opacity: 0.95, prefab: "reef-fish" },
        { id: "fx-sparkles", x: 520, y: 465, scale: 1.0, opacity: 0.85, prefab: "sparkle-burst" },
      ],
      proceduralLoops: [
        { kind: "bob", target: "#hero-main", baseX: 520, baseY: 525, ampX: 14, ampY: 10, freqX: 0.8, freqY: 1.3 },
        { kind: "bob", target: "#hero-accent", baseX: 775, baseY: 455, ampX: 16, ampY: 11, freqX: 1.1, freqY: 1.5, phase: 0.9 },
      ],
    };
  }

  if (/(dapur|masak|makanan|fermentasi|kue|buah|sayur|panen|kuliner|kitchen|food)/.test(corpus)) {
    return {
      kind: "kitchen",
      preset: "nusantara-kitchen",
      narratorId: "luna",
      portraitBg: "linear-gradient(180deg, #1E103D 0%, #3B165F 50%, #581C87 100%)",
      landscapeBg: "linear-gradient(180deg, #1E103D 0%, #3B165F 52%, #581C87 100%)",
      ambientSpotColor: "#FB923C",
      accentColors: ["#FB923C", "#FACC15", "#34D399", "#F472B6", "#38BDF8"],
      actors: [
        {
          id: "hero-main",
          x: 520,
          y: 550,
          scale: 1,
          opacity: 1,
          svgContent: `<g>
            <ellipse cx="0" cy="64" rx="132" ry="26" fill="#0F172A" opacity="0.32"/>
            <path d="M-112,-14 L112,-14 L92,58 Q0,78 -92,58 Z" fill="#F97316" stroke="#0F172A" stroke-width="5"/>
            <ellipse cx="0" cy="-14" rx="112" ry="24" fill="#FDE68A" stroke="#0F172A" stroke-width="5"/>
            <circle cx="-32" cy="-16" r="14" fill="#22C55E" stroke="#0F172A" stroke-width="3.5"/>
            <circle cx="14" cy="-22" r="16" fill="#EF4444" stroke="#0F172A" stroke-width="3.5"/>
            <circle cx="48" cy="-10" r="12" fill="#FACC15" stroke="#0F172A" stroke-width="3.5"/>
          </g>`,
        },
        { id: "hero-secondary", x: 265, y: 575, scale: 0.9, opacity: 0.95, prefab: "tempe-banana-leaf" },
        { id: "hero-accent", x: 770, y: 470, scale: 0.95, opacity: 0.95, prefab: "microbe-buddy" },
        { id: "fx-sparkles", x: 520, y: 455, scale: 1.0, opacity: 0.85, prefab: "sparkle-burst" },
      ],
      proceduralLoops: [
        { kind: "bob", target: "#hero-main", baseX: 520, baseY: 550, ampX: 6, ampY: 8, freqX: 0.8, freqY: 1.2 },
        { kind: "bob", target: "#hero-accent", baseX: 770, baseY: 470, ampX: 12, ampY: 14, freqX: 1.3, freqY: 1.6 },
      ],
    };
  }

  if (/(gedung|sains|eksperimen|museum|mesin|robot|aneh|laboratorium|listrik|cahaya|science)/.test(corpus)) {
    return {
      kind: "science",
      preset: "science-studio",
      narratorId: "bimo",
      portraitBg: "linear-gradient(180deg, #0B132B 0%, #1C2541 52%, #2B3A67 100%)",
      landscapeBg: "linear-gradient(180deg, #0B132B 0%, #1C2541 54%, #2B3A67 100%)",
      ambientSpotColor: "#38BDF8",
      accentColors: ["#38BDF8", "#F59E0B", "#A78BFA", "#34D399", "#F472B6"],
      actors: [
        {
          id: "hero-main",
          x: 520,
          y: 530,
          scale: 1,
          opacity: 1,
          svgContent: `<g>
            <ellipse cx="0" cy="86" rx="146" ry="26" fill="#0F172A" opacity="0.35"/>
            <rect x="-102" y="-92" width="204" height="176" rx="18" fill="#E2E8F0" stroke="#0F172A" stroke-width="5"/>
            <polygon points="-118,-92 0,-150 118,-92" fill="#F59E0B" stroke="#0F172A" stroke-width="5"/>
            <rect x="-72" y="-56" width="44" height="44" rx="8" fill="#38BDF8" stroke="#0F172A" stroke-width="4"/>
            <rect x="28" y="-56" width="44" height="44" rx="8" fill="#A78BFA" stroke="#0F172A" stroke-width="4"/>
            <rect x="-26" y="12" width="52" height="72" rx="10" fill="#FB923C" stroke="#0F172A" stroke-width="4.5"/>
          </g>`,
        },
        {
          id: "hero-secondary",
          x: 245,
          y: 445,
          scale: 0.95,
          opacity: 0.95,
          svgContent: `<g>
            <circle cx="0" cy="0" r="46" fill="#38BDF8" fill-opacity="0.3" stroke="#FACC15" stroke-width="8"/>
            <line x1="34" y1="34" x2="78" y2="78" stroke="#F59E0B" stroke-width="14" stroke-linecap="round"/>
          </g>`,
        },
        {
          id: "hero-accent",
          x: 790,
          y: 440,
          scale: 0.95,
          opacity: 0.95,
          svgContent: `<g>
            <circle cx="0" cy="-16" r="40" fill="#FEF08A" stroke="#0F172A" stroke-width="4.5"/>
            <rect x="-18" y="24" width="36" height="24" rx="6" fill="#94A3B8" stroke="#0F172A" stroke-width="4"/>
            <path d="M-12,-14 L0,-28 L12,-14" fill="none" stroke="#EA580C" stroke-width="4.5" stroke-linecap="round"/>
          </g>`,
        },
        { id: "fx-sparkles", x: 520, y: 455, scale: 1.0, opacity: 0.85, prefab: "sparkle-burst" },
      ],
      proceduralLoops: [
        { kind: "bob", target: "#hero-main", baseX: 520, baseY: 530, ampX: 6, ampY: 8, freqX: 0.7, freqY: 1.1 },
        { kind: "sway", target: "#hero-secondary", anchorX: 245, anchorY: 445, ampDeg: 10, freq: 1.2 },
        { kind: "bob", target: "#hero-accent", baseX: 790, baseY: 440, ampX: 8, ampY: 12, freqX: 1.0, freqY: 1.5 },
      ],
    };
  }

  return {
    kind: "meadow",
    preset: "sunny-meadow",
    narratorId: "zayn",
    portraitBg: "linear-gradient(180deg, #072A4D 0%, #0E4D7A 52%, #126E82 100%)",
    landscapeBg: "linear-gradient(180deg, #072A4D 0%, #0E4D7A 54%, #126E82 100%)",
    ambientSpotColor: "#FACC15",
    accentColors: ["#FACC15", "#34D399", "#38BDF8", "#FB923C", "#F472B6"],
    actors: [
      {
        id: "hero-main",
        x: 520,
        y: 535,
        scale: 1,
        opacity: 1,
        svgContent: `<g>
          <ellipse cx="0" cy="78" rx="140" ry="26" fill="#0F172A" opacity="0.3"/>
          <rect x="-112" y="-68" width="224" height="142" rx="22" fill="#FEF3C7" stroke="#0F172A" stroke-width="5"/>
          <line x1="0" y1="-68" x2="0" y2="74" stroke="#F59E0B" stroke-width="5"/>
          <circle cx="-54" cy="-6" r="26" fill="#34D399" stroke="#0F172A" stroke-width="4"/>
          <polygon points="56,-34 66,-6 94,-4 71,14 79,42 56,26 33,42 41,14 18,-4 46,-6" fill="#FACC15" stroke="#0F172A" stroke-width="4"/>
        </g>`,
      },
      {
        id: "hero-secondary",
        x: 245,
        y: 445,
        scale: 0.92,
        opacity: 0.95,
        svgContent: `<g>
          <circle cx="0" cy="0" r="48" fill="#FDE047" stroke="#0F172A" stroke-width="4.5"/>
          <polygon points="0,-32 10,0 0,32 -10,0" fill="#EF4444" stroke="#0F172A" stroke-width="3"/>
          <circle cx="0" cy="0" r="7" fill="#0F172A"/>
        </g>`,
      },
      {
        id: "hero-accent",
        x: 785,
        y: 445,
        scale: 0.92,
        opacity: 0.95,
        svgContent: `<g>
          <path d="M-38,-36 L38,-36 L26,22 Q0,44 -26,22 Z" fill="#FACC15" stroke="#0F172A" stroke-width="4.5"/>
          <rect x="-14" y="34" width="28" height="22" fill="#F59E0B" stroke="#0F172A" stroke-width="4"/>
          <rect x="-32" y="54" width="64" height="14" rx="6" fill="#78350F" stroke="#0F172A" stroke-width="4"/>
        </g>`,
      },
      { id: "fx-sparkles", x: 520, y: 455, scale: 1.0, opacity: 0.85, prefab: "sparkle-burst" },
    ],
    proceduralLoops: [
      { kind: "bob", target: "#hero-main", baseX: 520, baseY: 535, ampX: 8, ampY: 10, freqX: 0.9, freqY: 1.3 },
      { kind: "sway", target: "#hero-secondary", anchorX: 245, anchorY: 445, ampDeg: 9, freq: 1.1 },
      { kind: "bob", target: "#hero-accent", baseX: 785, baseY: 445, ampX: 10, ampY: 12, freqX: 1.1, freqY: 1.5, phase: 0.7 },
    ],
  };
}

function cleanSnippet(raw: string, maxLen: number): string {
  const flat = raw.replace(/\s+/g, " ").trim();
  if (flat.length <= maxLen) return flat;
  const cut = flat.slice(0, maxLen).replace(/\s+\S*$/, "");
  return /[.!?]$/.test(cut) ? cut : `${cut}.`;
}

export function buildDeterministicNarrativeFallback(
  book: BudiCatalogEntry,
  pageTexts: string[] = []
): EduMotionNarrativeDraft {
  const storyChunks = pageTexts
    .slice(2)
    .map((p) => p.replace(/\s+/g, " ").trim())
    .filter((p) => p.length >= 25 && !/(hak cipta|kementerian|isbn|katalog dalam terbitan|kata pengantar)/i.test(p));

  const title = book.title || titleFromSlug(book.slug);
  const synopsis = (book.synopsis || "").trim();
  const theme = book.theme || "Petualangan Edukatif";

  const pickChunk = (idx: number, fallback: string): string => {
    if (storyChunks.length === 0) return fallback;
    const picked = storyChunks[Math.min(idx, storyChunks.length - 1)];
    return cleanSnippet(picked, 140);
  };

  return {
    englishTitle: title,
    introId: `Halo teman-teman! Hari ini kita bertualang bersama kisah seru berjudul ${title}.`,
    introEn: `Hello friends! Today we are exploring an exciting educational story titled ${title}.`,
    chapters: [
      {
        titleId: "Awal Petualangan",
        titleEn: "The Adventure Begins",
        kickerId: "BAB 1",
        kickerEn: "CHAPTER 1",
        ringText: "25%",
        ringPct: 25,
        pose: "point",
        textId: cleanSnippet(
          synopsis || pickChunk(0, `Kisah ${title} membuka jendela pengetahuan tentang ${theme} dengan cara yang menyenangkan.`),
          145
        ),
        textEn: `The story of ${title} begins with curiosity and wonder, inviting young explorers to learn about ${theme}.`,
      },
      {
        titleId: "Rasa Ingin Tahu",
        titleEn: "Spark of Curiosity",
        kickerId: "BAB 2",
        kickerEn: "CHAPTER 2",
        ringText: "50%",
        ringPct: 50,
        pose: "shock",
        textId: pickChunk(
          Math.floor(storyChunks.length / 3),
          `Di tengah perjalanan, muncul tantangan seru yang membuat kita ingin tahu rahasia di baliknya!`
        ),
        textEn: `Along the way, an unexpected challenge appears and sparks big questions that call for careful observation!`,
      },
      {
        titleId: "Temuan Hebat",
        titleEn: "Big Discovery",
        kickerId: "BAB 3",
        kickerEn: "CHAPTER 3",
        ringText: "75%",
        ringPct: 75,
        pose: "eureka",
        textId: pickChunk(
          Math.floor((storyChunks.length * 2) / 3),
          `Dengan mengamati dengan teliti dan mencoba langkah demi langkah, rahasia menarik pun mulai terungkap!`
        ),
        textEn: `By looking closely and testing smart ideas step by step, a bright discovery unlocks the answer!`,
      },
      {
        titleId: "Semangat Belajar",
        titleEn: "Joy of Learning",
        kickerId: "BAB 4",
        kickerEn: "CHAPTER 4",
        ringText: "100%",
        ringPct: 100,
        pose: "wave",
        textId: pickChunk(
          storyChunks.length - 1,
          `Petualangan ${title} berakhir gembira dan memberi kita ilmu baru yang bisa dipraktikkan setiap hari.`
        ),
        textEn: `The journey of ${title} wraps up with joy, leaving us with fresh knowledge we can share every day.`,
      },
    ],
    moral: {
      headlineId: "Berani Bertanya & Belajar!",
      spokenId: "Rasa ingin tahu, keberanian mencoba, dan semangat belajar membantu kita menemukan keajaiban di sekitar kita.",
      headlineEn: "Stay Curious & Keep Learning!",
      spokenEn: "Curiosity, courage to try, and joyful learning help us discover wonders all around us.",
    },
    outroId: `Seru sekali ya kisah ${title}? Tekan subscribe dan nantikan petualangan berikutnya di Zayn Storybook!`,
    outroEn: `Wasn't ${title} an awesome adventure? Hit subscribe and join our next story on Zayn Storybook!`,
    ctaLabelId: "Subscribe Zayn Storybook",
    ctaLabelEn: "Subscribe to Zayn Storybook",
  };
}

function normalizeNarrativeDraft(
  raw: any,
  fallback: EduMotionNarrativeDraft
): EduMotionNarrativeDraft {
  if (!raw || typeof raw !== "object") return fallback;

  const rawChapters = Array.isArray(raw.chapters) ? raw.chapters : [];
  const chapters: NarrativeChapterDraft[] = [];
  for (let i = 0; i < Math.min(rawChapters.length, 5); i++) {
    const ch = rawChapters[i];
    if (!ch || typeof ch !== "object") continue;
    const textId = String(ch.textId || "").trim();
    const textEn = String(ch.textEn || "").trim();
    if (!textId || !textEn) continue;
    const poseRaw = String(ch.pose || "point").toLowerCase() as HostPoseName;
    const pose: HostPoseName = VALID_POSES.has(poseRaw) ? poseRaw : "point";
    const pctNum = Number(ch.ringPct);
    const ringPct = Number.isFinite(pctNum) ? Math.min(100, Math.max(15, Math.round(pctNum))) : Math.min(100, (i + 1) * 25);
    chapters.push({
      titleId: String(ch.titleId || `Bab ${i + 1}`).trim().slice(0, 40),
      titleEn: String(ch.titleEn || `Chapter ${i + 1}`).trim().slice(0, 40),
      kickerId: String(ch.kickerId || `BAB ${i + 1}`).trim().slice(0, 24),
      kickerEn: String(ch.kickerEn || `CHAPTER ${i + 1}`).trim().slice(0, 24),
      ringText: String(ch.ringText || `${ringPct}%`).trim().slice(0, 8),
      ringPct,
      pose,
      textId,
      textEn,
    });
  }

  const finalChapters = chapters.length >= 3 ? chapters : fallback.chapters;
  const rawHost = String(raw.narratorId || "").toLowerCase() as HostCharacterId;

  return {
    englishTitle: String(raw.englishTitle || fallback.englishTitle).trim(),
    narratorId: VALID_HOSTS.has(rawHost) ? rawHost : undefined,
    introId: String(raw.introId || fallback.introId).trim(),
    introEn: String(raw.introEn || fallback.introEn).trim(),
    chapters: finalChapters,
    moral: {
      headlineId: String(raw.moral?.headlineId || fallback.moral.headlineId).trim(),
      spokenId: String(raw.moral?.spokenId || fallback.moral.spokenId).trim(),
      headlineEn: String(raw.moral?.headlineEn || fallback.moral.headlineEn).trim(),
      spokenEn: String(raw.moral?.spokenEn || fallback.moral.spokenEn).trim(),
    },
    outroId: String(raw.outroId || fallback.outroId).trim(),
    outroEn: String(raw.outroEn || fallback.outroEn).trim(),
    ctaLabelId: String(raw.ctaLabelId || fallback.ctaLabelId || "Subscribe Zayn Storybook").trim(),
    ctaLabelEn: String(raw.ctaLabelEn || fallback.ctaLabelEn || "Subscribe to Zayn Storybook").trim(),
  };
}

function buildNarrativePrompt(book: BudiCatalogEntry, pageTexts: string[]): string {
  const excerpt = pageTexts
    .map((txt, idx) => (txt.trim() ? `[Page ${idx + 1}] ${txt.replace(/\s+/g, " ").trim()}` : ""))
    .filter(Boolean)
    .join("\n")
    .slice(0, 14000);

  return [
    `Create a warm, faithful, COPPA-safe bilingual (Indonesian + English) Edu-Motion story script for kids aged 4-9 based on this official Kemendikdasmen BUDI children's book.`,
    `Return ONLY valid JSON matching this exact schema:`,
    `{`,
    `  "englishTitle": "Natural catchy English title",`,
    `  "narratorId": "zayn" | "luna" | "bimo",`,
    `  "introId": "2 short welcoming Indonesian sentences introducing the book (<= 22 words total)",`,
    `  "introEn": "2 short welcoming English sentences introducing the book (<= 22 words total)",`,
    `  "chapters": [`,
    `    {`,
    `      "titleId": "Short Indonesian card title (<= 4 words)",`,
    `      "titleEn": "Short English card title (<= 4 words)",`,
    `      "kickerId": "Short Indonesian kicker (<= 3 words)",`,
    `      "kickerEn": "Short English kicker (<= 3 words)",`,
    `      "ringText": "25%",`,
    `      "ringPct": 25,`,
    `      "pose": "wave" | "point" | "shock" | "eureka",`,
    `      "textId": "1-2 vivid kid-friendly Indonesian narration sentences (14-24 words)",`,
    `      "textEn": "1-2 vivid kid-friendly English narration sentences (14-24 words)"`,
    `    }`,
    `  ],`,
    `  "moral": {`,
    `    "headlineId": "Positive empowering Indonesian moral headline (<= 6 words)",`,
    `    "spokenId": "1-2 warm Indonesian moral sentences (<= 24 words)",`,
    `    "headlineEn": "Positive empowering English moral headline (<= 6 words)",`,
    `    "spokenEn": "1-2 warm English moral sentences (<= 24 words)"`,
    `  },`,
    `  "outroId": "1-2 cheerful Indonesian sign-off sentences mentioning Zayn Storybook (<= 18 words)",`,
    `  "outroEn": "1-2 cheerful English sign-off sentences mentioning Zayn Storybook (<= 18 words)"`,
    `}`,
    ``,
    `Rules:`,
    `1. Write exactly 4 or 5 chapters in "chapters" covering the real beginning, conflict/curiosity, discovery/action, and joyful ending of the book.`,
    `2. Keep total narration concise so the 9:16 vertical short stays comfortably under 80 seconds.`,
    `3. Never include negative/scary themes or copyright boilerplate; keep language melodic and easy to read aloud.`,
    ``,
    `Book Metadata:`,
    `- Title: ${book.title}`,
    `- Author: ${book.author}`,
    `- Illustrator: ${book.illustrator || "Unknown"}`,
    `- Theme: ${book.theme || "Pendidikan & Cerita Anak"}`,
    `- Synopsis: ${book.synopsis || "N/A"}`,
    excerpt ? `\nExtracted Story Pages:\n${excerpt}` : "",
  ].join("\n");
}

function parseLlmJson(rawText: string): any {
  const cleaned = rawText
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/, "")
    .trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) {
    throw new Error("No JSON object found in LLM response");
  }
  return JSON.parse(cleaned.slice(start, end + 1));
}

async function synthesizeNarrativeWithLlm(
  book: BudiCatalogEntry,
  pageTexts: string[],
  keys: { gemini?: string | null; groq?: string | null; openRouter?: string | null }
): Promise<{ draft: EduMotionNarrativeDraft; provider: string }> {
  const fallback = buildDeterministicNarrativeFallback(book, pageTexts);
  const prompt = buildNarrativePrompt(book, pageTexts);

  if (keys.gemini) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(keys.gemini)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.4,
            responseMimeType: "application/json",
          },
        }),
        signal: AbortSignal.timeout(40000),
      });
      if (res.ok) {
        const data: any = await res.json();
        const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
        if (text) {
          return {
            draft: normalizeNarrativeDraft(parseLlmJson(text), fallback),
            provider: "gemini/gemini-2.5-flash",
          };
        }
      }
    } catch {
      // Fall through to Groq
    }
  }

  if (keys.groq) {
    for (const model of ["openai/gpt-oss-120b", "llama-3.3-70b-versatile"]) {
      try {
        const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${keys.groq}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: "Return ONLY valid JSON for a COPPA-safe bilingual children's storybook." },
              { role: "user", content: prompt },
            ],
            response_format: { type: "json_object" },
            temperature: 0.4,
          }),
          signal: AbortSignal.timeout(40000),
        });
        if (res.ok) {
          const data: any = await res.json();
          const text = data?.choices?.[0]?.message?.content;
          if (text) {
            return {
              draft: normalizeNarrativeDraft(parseLlmJson(text), fallback),
              provider: `groq/${model}`,
            };
          }
        }
      } catch {
        // Try next Groq model
      }
    }
  }

  if (keys.openRouter) {
    for (const model of ["google/gemma-4-31b-it:free", "google/gemma-4-26b-a4b-it:free"]) {
      try {
        const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${keys.openRouter}`,
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: "Return ONLY valid JSON for a COPPA-safe bilingual children's storybook." },
              { role: "user", content: prompt },
            ],
            response_format: { type: "json_object" },
            temperature: 0.4,
          }),
          signal: AbortSignal.timeout(45000),
        });
        if (res.ok) {
          const data: any = await res.json();
          const text = data?.choices?.[0]?.message?.content;
          if (text) {
            return {
              draft: normalizeNarrativeDraft(parseLlmJson(text), fallback),
              provider: `openrouter/${model}`,
            };
          }
        }
      } catch {
        // Try next OpenRouter model
      }
    }
  }

  return { draft: fallback, provider: "deterministic-fallback" };
}

function buildChapterActions(index: number): MotionActionSpec[] {
  const templates: MotionActionSpec[][] = [
    [
      { type: "to", target: "#hero-main", vars: { scale: 1.06, duration: 0.8, ease: "back.out(1.6)" } },
      { type: "to", target: "#fx-sparkles", vars: { opacity: 1, scale: 1.15, duration: 0.6 } },
    ],
    [
      { type: "to", target: "#hero-secondary", vars: { scale: 1.12, duration: 0.7, ease: "power2.out" } },
      { type: "to", target: "#hero-main", vars: { rotation: -4, duration: 0.6, ease: "sine.inOut" } },
    ],
    [
      { type: "to", target: "#hero-accent", vars: { scale: 1.18, duration: 0.7, ease: "back.out(2)" } },
      { type: "to", target: "#hero-main", vars: { rotation: 0, scale: 1.1, duration: 0.7, ease: "power2.out" } },
    ],
    [
      { type: "to", target: ["#hero-main", "#hero-secondary", "#hero-accent"], vars: { scale: 1.05, opacity: 1, duration: 0.8 } },
      { type: "to", target: "#fx-sparkles", vars: { scale: 1.25, opacity: 1, duration: 0.7 } },
    ],
    [
      { type: "to", target: "#hero-main", vars: { scale: 1.08, y: -12, duration: 0.8, ease: "power2.out" } },
      { type: "to", target: "#fx-sparkles", vars: { opacity: 1, scale: 1.3, duration: 0.8 } },
    ],
  ];
  return templates[index % templates.length];
}

export function buildStoryMotionSpecFromNarrative(
  bookSlug: string,
  book: BudiCatalogEntry,
  draft: EduMotionNarrativeDraft,
  storyText = ""
): StoryMotionSpec {
  const visual = pickVisualThemeForBook(book, storyText);
  const hostId = draft.narratorId || visual.narratorId;
  const hostNames: Record<HostCharacterId, { id: string; en: string }> = {
    zayn: { id: "Zayn", en: "Zayn" },
    luna: { id: "Luna", en: "Luna" },
    bimo: { id: "Bimo", en: "Bimo" },
  };

  const cameraSequence = [
    { dx: 0, dy: 0, ds: 1.02, durationSec: 0.9, ease: "power2.out" },
    { dx: 24, dy: -8, ds: 1.08, durationSec: 0.9, ease: "power2.inOut" },
    { dx: -24, dy: -10, ds: 1.1, durationSec: 0.9, ease: "power2.inOut" },
    { dx: 16, dy: 0, ds: 1.06, durationSec: 0.9, ease: "power2.out" },
    { dx: 0, dy: -6, ds: 1.04, durationSec: 0.9, ease: "power2.out" },
  ];

  const storyChapters: StoryChapterSpec[] = draft.chapters.map((ch, idx) => {
    const accent = visual.accentColors[idx % visual.accentColors.length];
    const pinX = idx % 2 === 0 ? 520 : 280;
    const pinY = idx % 2 === 0 ? 480 : 440;
    return {
      id: ch.id || `ch${idx + 1}`,
      section: "story",
      pose: ch.pose,
      sfx: CHAPTER_SFX[idx % CHAPTER_SFX.length],
      sfxVolume: 0.24,
      camera: cameraSequence[idx % cameraSequence.length],
      callout: {
        id: {
          kicker: ch.kickerId,
          title: ch.titleId,
          ringText: ch.ringText,
          ringPct: ch.ringPct,
          accent,
          pinX,
          pinY,
        },
        en: {
          kicker: ch.kickerEn,
          title: ch.titleEn,
          ringText: ch.ringText,
          ringPct: ch.ringPct,
          accent,
          pinX,
          pinY,
        },
      },
      actions: buildChapterActions(idx),
      text: {
        id: ch.textId,
        en: ch.textEn,
      },
    };
  });

  const chapters: StoryChapterSpec[] = [
    {
      id: "intro",
      section: "cover",
      pose: "wave",
      sfx: "sfx_00_opener.m4a",
      sfxVolume: 0.3,
      camera: { dx: 0, dy: 0, ds: 1.0, durationSec: 0.8, ease: "power2.out" },
      text: {
        id: draft.introId,
        en: draft.introEn,
      },
    },
    ...storyChapters,
    {
      id: "moral",
      section: "moral",
      pose: "eureka",
      sfx: "sfx_12_moral_sparkle.m4a",
      sfxVolume: 0.32,
      camera: { dx: 0, dy: 0, ds: 1.0, durationSec: 0.8, ease: "power2.out" },
      text: {
        id: `${draft.moral.headlineId} ${draft.moral.spokenId}`.trim(),
        en: `${draft.moral.headlineEn} ${draft.moral.spokenEn}`.trim(),
      },
    },
    {
      id: "outro",
      section: "outro",
      pose: "wave",
      sfx: "sfx_13_outro_pop.m4a",
      sfxVolume: 0.3,
      camera: { dx: 0, dy: 0, ds: 1.0, durationSec: 0.7, ease: "power2.out" },
      text: {
        id: draft.outroId,
        en: draft.outroEn,
      },
    },
  ];

  const spec: StoryMotionSpec = {
    schemaVersion: 1,
    book: {
      slug: bookSlug,
      budiBookId: book.id,
      budiSlug: book.slug,
      title: book.title || titleFromSlug(bookSlug),
      originalTitle: draft.englishTitle || book.title || titleFromSlug(bookSlug),
      author: book.author || "Kemendikdasmen RI",
      illustrator: book.illustrator || "Tim Ilustrator Kemendikdasmen",
      publisher: book.publisher || "Badan Pengembangan dan Pembinaan Bahasa, Kemendikdasmen RI",
      license: book.license || "CC-BY-NC 4.0",
      readingLevel: book.readingLevelNumber || 2,
      theme: book.theme || "Cerita Edukasi Anak",
      sourceUrl: book.budiPageUrl,
      coverUrl: book.coverUrl,
    },
    narrator: {
      characterId: hostId,
      displayName: hostNames[hostId],
      speakerRole: "narrator",
    },
    pacing: {
      rateOverride: "+0%",
      leadSilenceSec: 0.3,
      sentencePauseSec: 0.52,
      chapterPauseSec: 0.6,
      introPauseSec: 0.65,
      outroPauseSec: 0.55,
      maxVerticalDurationSec: 88.0,
    },
    longFormPacing: {
      rateOverride: "-4%",
      leadSilenceSec: 0.3,
      sentencePauseSec: 0.9,
      chapterPauseSec: 1.2,
      introPauseSec: 1.2,
      outroPauseSec: 1.0,
      minLandscapeDurationSec: 485.0,
    },
    backdrop: {
      preset: visual.preset,
      portraitBg: visual.portraitBg,
      landscapeBg: visual.landscapeBg,
      ambientSpotColor: visual.ambientSpotColor,
    },
    actors: visual.actors,
    proceduralLoops: visual.proceduralLoops,
    chapters,
    moral: draft.moral,
    outro: {
      channelHandle: "@ZaynStorybook",
      ctaLabelId: draft.ctaLabelId || "Subscribe Zayn Storybook",
      ctaLabelEn: draft.ctaLabelEn || "Subscribe to Zayn Storybook",
    },
  };

  return validateStoryMotionSpec(spec);
}

export async function generateEduMotionSpec(
  options: GenerateEduMotionSpecOptions
): Promise<GenerateEduMotionSpecResult> {
  const outputPath =
    options.outputPath || path.resolve("./stories", options.bookSlug, "motion-spec.json");

  if (!options.force && existsSync(outputPath)) {
    const existing = validateStoryMotionSpec(JSON.parse(await fs.readFile(outputPath, "utf-8")));
    return {
      spec: existing,
      outputPath,
      provider: "existing-local",
      sourcePagesExtracted: 0,
      reusedExisting: true,
    };
  }

  const catalogBook = await resolveBudiCatalogBook(options.bookSlug, options.catalogPath);
  const book: BudiCatalogEntry = catalogBook || {
    slug: stripEduSlugPrefix(options.bookSlug),
    title: titleFromSlug(options.bookSlug),
    author: "Kemendikdasmen RI",
    theme: options.themeFallback || "Cerita Edukasi Anak",
  };

  const pageTexts =
    !options.skipPdf && book.pdfDownloadUrl
      ? await extractBudiPdfTextFromUrl(book.pdfDownloadUrl, book.pages)
      : [];

  let draft: EduMotionNarrativeDraft;
  let provider: string;
  if (options.skipLlm) {
    draft = buildDeterministicNarrativeFallback(book, pageTexts);
    provider = "deterministic-fallback";
  } else {
    const gemini =
      options.geminiApiKey !== undefined
        ? options.geminiApiKey
        : resolveEnvKey(["GEMINI_API_KEY", "PERSONAL_GEMINI_API_KEY", "GOOGLE_AI_API_KEY"]);
    const groq =
      options.groqApiKey !== undefined
        ? options.groqApiKey
        : resolveEnvKey(["GROQ_API_KEY", "PERSONAL_GROQ_API_KEY"]);
    const openRouter =
      options.openRouterApiKey !== undefined
        ? options.openRouterApiKey
        : resolveEnvKey(["OPENROUTER_API_KEY"]);

    const synth = await synthesizeNarrativeWithLlm(book, pageTexts, { gemini, groq, openRouter });
    draft = synth.draft;
    provider = synth.provider;
  }

  const spec = buildStoryMotionSpecFromNarrative(
    options.bookSlug,
    book,
    draft,
    pageTexts.join("\n")
  );

  if (!options.dryRun) {
    await fs.mkdir(path.dirname(outputPath), { recursive: true });
    await fs.writeFile(outputPath, JSON.stringify(spec, null, 2), "utf-8");
  }

  return {
    spec,
    outputPath,
    provider,
    sourcePagesExtracted: pageTexts.filter((p) => p.length > 15).length,
    reusedExisting: false,
  };
}
