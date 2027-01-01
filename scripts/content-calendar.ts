import fs from "fs/promises";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { execSync, spawn } from "child_process";
import { notifyTelegramFailure } from "./notify-telegram";
import { db } from "./lib/db";
import { pullCompilationBuffer, pullStory } from "./manage-story-storage";
import { parseCompilationTheme } from "./lib/batch-queue";
import {
  fetchRemoteSlotPublicationMap,
  isSlugTitleFallback,
  loadJsonArraySafe,
  resolveExistingSlotPublications,
} from "./lib/portal-sync";

export interface ScheduledSlot {
  date?: string; // "YYYY-MM-DD" e.g. "2026-11-07"
  dayName: "Senin" | "Selasa" | "Rabu" | "Kamis" | "Jumat" | "Sabtu" | "Minggu";
  timeSlot: string; // e.g. "19:00 WIB"
  slotType: string;
  bookSlug: string;
  lang: "id" | "en";
  format: "landscape" | "vertical" | "both";
  targetPlatforms: string[];
  theme: string;
}

const SUNDAY_FULL_MOTION_PLAN_2026: Array<{
  date: string;
  bookSlug: string;
  theme: string;
}> = [
  {
    date: "2026-11-15",
    bookSlug: "edu-budi-papang-teripang",
    theme: "Full-Motion Edu-Story: Papang Teripang & Terumbu Karang (BUDI Ecosystem)",
  },
  {
    date: "2026-11-22",
    bookSlug: "edu-budi-fermentasi-nusantara",
    theme: "Full-Motion Edu-Story: Rahasia Fermentasi Nusantara (Tempe, Tape & Oncom)",
  },
  {
    date: "2026-11-29",
    bookSlug: "edu-budi-dudung-suka-balap-karung",
    theme: "Full-Motion Edu-Story: Dudung Suka Balap Karung (Permainan Tradisional)",
  },
  {
    date: "2026-12-06",
    bookSlug: "edu-budi-petualang-antariksa",
    theme: "Full-Motion Edu-Story: Petualang Antariksa (Sains & Luar Angkasa)",
  },
  {
    date: "2026-12-13",
    bookSlug: "edu-budi-keajaiban-di-langit",
    theme: "Full-Motion Edu-Story: Keajaiban di Langit (Olahraga & Fenomena Udara)",
  },
  {
    date: "2026-12-20",
    bookSlug: "edu-budi-petualangan-di-gedung-aneh",
    theme: "Full-Motion Edu-Story: Petualangan di Gedung Aneh (Eksplorasi Sains)",
  },
  {
    date: "2026-12-27",
    bookSlug: "edu-budi-dengar-laut-mengalun",
    theme: "Full-Motion Edu-Story: Dengar Laut Mengalun (Tokoh Indonesia & Samudera)",
  },
];

function addUtcDays(dateStr: string, days: number): string {
  const dt = new Date(`${dateStr}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

export const SUNDAY_FULL_MOTION_2026: ScheduledSlot[] = SUNDAY_FULL_MOTION_PLAN_2026.flatMap((entry) => [
  {
    date: entry.date,
    dayName: "Minggu" as const,
    timeSlot: "15:00 WIB",
    slotType: "Sunday Full-Motion Premiere (EN)",
    bookSlug: entry.bookSlug,
    lang: "en" as const,
    format: "both" as const,
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: entry.theme,
  },
  {
    date: addUtcDays(entry.date, 3),
    dayName: "Rabu" as const,
    timeSlot: "15:00 WIB",
    slotType: "Wednesday Full-Motion Premiere (ID)",
    bookSlug: entry.bookSlug,
    lang: "id" as const,
    format: "both" as const,
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: entry.theme,
  },
]);

export const WEEKLY_BEDTIME_MARATHONS_2026: ScheduledSlot[] = [
  {
    date: "2026-12-18",
    dayName: "Jumat",
    timeSlot: "19:30 WIB",
    slotType: "Weekly Bedtime Marathon (ID)",
    bookSlug: "kompilasi-keluarga-ceria",
    lang: "id",
    format: "landscape",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch"],
    theme: "Kompilasi Kehangatan Rumah & Keluarga (~20 Menit Non-Stop)",
  },
  {
    date: "2026-12-20",
    dayName: "Minggu",
    timeSlot: "19:30 WIB",
    slotType: "Weekly Bedtime Marathon (EN)",
    bookSlug: "kompilasi-keluarga-ceria",
    lang: "en",
    format: "landscape",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch"],
    theme: "Cozy Family & Home Stories Marathon (~20 Mins Non-Stop)",
  },
  {
    date: "2026-12-25",
    dayName: "Jumat",
    timeSlot: "19:30 WIB",
    slotType: "Weekly Bedtime Marathon (ID)",
    bookSlug: "kompilasi-fabel-hewan",
    lang: "id",
    format: "landscape",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch"],
    theme: "Kompilasi Fabel Rimba & Hewan Ceria (~20 Menit Non-Stop)",
  },
  {
    date: "2026-12-27",
    dayName: "Minggu",
    timeSlot: "19:30 WIB",
    slotType: "Weekly Bedtime Marathon (EN)",
    bookSlug: "kompilasi-fabel-hewan",
    lang: "en",
    format: "landscape",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch"],
    theme: "Cheerful Animal Fables Marathon (~20 Mins Non-Stop)",
  },
  {
    date: "2027-01-01",
    dayName: "Jumat",
    timeSlot: "19:30 WIB",
    slotType: "Weekly Bedtime Marathon (ID)",
    bookSlug: "kompilasi-dongeng-menenangkan",
    lang: "id",
    format: "landscape",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch"],
    theme: "Kompilasi Petualangan Alam & Bintang Malam (~20 Menit Non-Stop)",
  },
  {
    date: "2027-01-03",
    dayName: "Minggu",
    timeSlot: "19:30 WIB",
    slotType: "Weekly Bedtime Marathon (EN)",
    bookSlug: "kompilasi-dongeng-menenangkan",
    lang: "en",
    format: "landscape",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch"],
    theme: "Soothing Nature & Starry Bedtime Marathon (~20 Mins Non-Stop)",
  },
];

export function isCompilationSlot(slot: {
  bookSlug?: string;
  book_slug?: string;
  slotType?: string;
  slot_type?: string;
}): boolean {
  const slug = slot.bookSlug || slot.book_slug || "";
  const type = (slot.slotType || slot.slot_type || "").toLowerCase();
  return Boolean(parseCompilationTheme(slug)) || type.includes("marathon");
}

export function isFullMotionSlot(slot: {
  slotType?: string;
  slot_type?: string;
  timeSlot?: string;
  time_slot?: string;
}): boolean {
  const type = (slot.slotType || slot.slot_type || "").toLowerCase();
  const time = (slot.timeSlot || slot.time_slot || "").toLowerCase();
  return type.includes("full-motion") || type.includes("full motion") || time.startsWith("15:");
}

export const DAILY_CALENDAR_MONTH_1: ScheduledSlot[] = [
  {
    date: "2026-11-07",
    dayName: "Sabtu",
    timeSlot: "19:30 WIB",
    slotType: "Prime Bedtime Story (Grand Launch Cerita Baru #1)",
    bookSlug: "terlalu-banyak-suara",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Sringeri Srinivas #3: Lelucon Klakson Jalan Raya, Sapi Mogok & Headphone Ajaib",
  },
  {
    date: "2026-11-07",
    dayName: "Sabtu",
    timeSlot: "21:00 WIB",
    slotType: "Bilingual English Bedtime Feature (Grand Launch Cerita Baru #2)",
    bookSlug: "terlalu-banyak-suara",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Too Much Noise! & Sringeri Srinivas Whimsical Solitude",
  },
  {
    date: "2026-11-08",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "topsy-turvy-serba-terbalik",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Topsy Turvy - Upside Down Magic Bedroom!",
  },
  {
    date: "2026-11-08",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "topsy-turvy-serba-terbalik",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Semua Serba Terbalik! Kisah Jenaka Kamar Jungkir Balik & Pesulap Cilik",
  },
  {
    date: "2026-11-09",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "kacamata-nenek",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Grandma's Glasses & The Great Spectacles Hunt",
  },
  {
    date: "2026-11-09",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "kacamata-nenek",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Misteri Kacamata Nenek yang Hilang & Kasih Sayang Cucu",
  },
  {
    date: "2026-11-10",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "jangan-sekarang",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Not Now, Not Now! Learning Patience & Family Warmth",
  },
  {
    date: "2026-11-10",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "jangan-sekarang",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Jangan Sekarang, Tunggu Dulu! Belajar Sabar Menanti Kejutan Indah",
  },
  {
    date: "2026-11-11",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "dengarkan-tubuhku",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Listen to My Body! A Mindful Heartbeat Journey",
  },
  {
    date: "2026-11-11",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "dengarkan-tubuhku",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Mendengarkan Tubuhku! Mengenal Bunyi Ajaib dan Detak Jantung Diri Sendiri",
  },
  {
    date: "2026-11-12",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "di-bawah-tempat-tidurku",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Under My Bed! Conquering Silly Nighttime Shadows",
  },
  {
    date: "2026-11-12",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "di-bawah-tempat-tidurku",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Ada Harimau di Bawah Tempat Tidurku! Kisah Jenaka Menghadapi Rasa Takut",
  },
  {
    date: "2026-11-13",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "tersenyumlah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Smile Please! A Sweet Forest Smile Journey",
  },
  {
    date: "2026-11-13",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "tersenyumlah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Tersenyumlah! Hangatnya Senyum Sahabat Rimba",
  },
  {
    date: "2026-11-14",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "pesta-ulang-tahun",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: The Birthday Party (Family Empathy & Surprise)",
  },
  {
    date: "2026-11-14",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "pesta-ulang-tahun",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Pesta Ulang Tahun! (Kejutan Kamera & Kasih Ibu)",
  },
  {
    date: "2026-11-15",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "ayo-berayun-momo",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9 & Shorts)", "Facebook Watch", "Instagram Reels"],
    theme: "English Read-Aloud: Swing High, Momo! Joyful Playground Adventure",
  },
  {
    date: "2026-11-15",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "ayo-berayun-momo",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Ayo, Berayun, Momo! Petualangan Ceria di Taman Bermain",
  },
  {
    date: "2026-11-16",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "sringeri-srinivas-belajar-tertawa",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Sringeri Srinivas Learns to Laugh",
  },
  {
    date: "2026-11-16",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "sringeri-srinivas-belajar-tertawa",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Sringeri Srinivas Belajar Tertawa (Slapstick Monyet & Pisang)",
  },
  {
    date: "2026-11-17",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "pakai-baju-apa-hari-ini",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: What Shall I Wear Today?",
  },
  {
    date: "2026-11-17",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "pakai-baju-apa-hari-ini",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Pakai Baju Apa Hari Ini? & Percaya Diri",
  },
  {
    date: "2026-11-18",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "bima-tukang-tidur",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Bheema, the Sleepyhead",
  },
  {
    date: "2026-11-18",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "bima-tukang-tidur",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Bima si Tukang Tidur (Keledai Lucu Hobi Tidur Nyenyak)",
  },
  {
    date: "2026-11-19",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "payung-merah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Dolly and Her Little Red Umbrella (Rainy Day Mystery)",
  },
  {
    date: "2026-11-19",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "payung-merah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Dolly dan Payung Merah Kecilnya di Musim Hujan",
  },
  {
    date: "2026-11-20",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "bagaimana-jika",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: What If? A Joyful Bedtime Spark of Curiosity",
  },
  {
    date: "2026-11-20",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "bagaimana-jika",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Bagaimana Jika? Imajinasi Seru Rasa Ingin Tahu Anak",
  },
  {
    date: "2026-11-21",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "pipit-dan-buah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: The Sparrow and The Fruit (Clever Woodland Fable)",
  },
  {
    date: "2026-11-21",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "pipit-dan-buah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Burung Pipit dan Buah Misterius di Kebun",
  },
  {
    date: "2026-11-22",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "cerita-putri-gema",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9 & Shorts)", "Facebook Watch", "Instagram Reels"],
    theme: "English Read-Aloud: Princess Gema's Story (Magic of Voice & Nature)",
  },
  {
    date: "2026-11-22",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "cerita-putri-gema",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Cerita Putri Gema (Keajaiban Suara & Alam)",
  },
  {
    date: "2026-11-23",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "burung-gagak-cerdik",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: The Generous Crow (Kindness & Sharing)",
  },
  {
    date: "2026-11-23",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "burung-gagak-cerdik",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Burung Gagak yang Dermawan (Fabel Klasik Kebaikan Hati)",
  },
  {
    date: "2026-11-24",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "katak-ingin-terbang",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Frog's Starry Wish",
  },
  {
    date: "2026-11-24",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "katak-ingin-terbang",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Impian Bintang Sang Katak (Semangat Pantang Menyerah)",
  },
  {
    date: "2026-11-25",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "vayu-sang-angin",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Vayu, the Wind (Gentle Nature Wonders)",
  },
  {
    date: "2026-11-25",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "vayu-sang-angin",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Vayu Sang Angin! (Menyapa Awan & Taman Bunga)",
  },
  {
    date: "2026-11-26",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "buaya-dan-kupu-kupu",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Sniffles, the Crocodile and Punch, the Butterfly",
  },
  {
    date: "2026-11-26",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "buaya-dan-kupu-kupu",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Si Buaya & Kupu-Kupu Ceria (Persahabatan Tanpa Perbedaan)",
  },
  {
    date: "2026-11-27",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "burung-gajah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: The Elephant Bird",
  },
  {
    date: "2026-11-27",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "burung-gajah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Kisah Burung Gajah (Menemukan Keistimewaan Diri)",
  },
  {
    date: "2026-11-28",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "lalat-di-langit",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: A Fly in the Sky",
  },
  {
    date: "2026-11-28",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "lalat-di-langit",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Lalat Kecil di Langit Luas (Petualangan Angin Sore)",
  },
  {
    date: "2026-11-29",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "gara-gara-ole",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9 & Shorts)", "Facebook Watch", "Instagram Reels"],
    theme: "English Read-Aloud: Because of Ole (Learning Responsibility Joyfully)",
  },
  {
    date: "2026-11-29",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "gara-gara-ole",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Gara-Gara Ole (Belajar Bertanggung Jawab dengan Ceria)",
  },
  {
    date: "2026-11-30",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "kheer-bulan-purnama",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Kheer on a Full Moon Night (Kitchen Family Joy)",
  },
  {
    date: "2026-11-30",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "kheer-bulan-purnama",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Puding Manis di Malam Purnama (Kebersamaan Dapur)",
  },
  {
    date: "2026-12-01",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "uluran-tangan",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: A Helping Hand (Cooperation & Kindness)",
  },
  {
    date: "2026-12-01",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "uluran-tangan",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Sebuah Uluran Tangan (Pentingnya Saling Tolong & Kerja Sama)",
  },
  {
    date: "2026-12-02",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "tersesat-di-malam-hari",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Lost in the Night",
  },
  {
    date: "2026-12-02",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "tersesat-di-malam-hari",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Tersesat di Malam Hari (Melihat Keindahan Bintang Malam)",
  },
  {
    date: "2026-12-03",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "sona-pintar-membantu-ibu",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Smart Sona Helps Her Mother",
  },
  {
    date: "2026-12-03",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "sona-pintar-membantu-ibu",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Sona Cerdas Membantu Ibu (Kemandirian & Cinta Keluarga)",
  },
  {
    date: "2026-12-04",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "hari-hujan-ikan",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: The Day It Rained Fish (River & Nature Kindness)",
  },
  {
    date: "2026-12-04",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "hari-hujan-ikan",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Hari Ketika Hujan Ikan (Menyayangi Makhluk Hidup)",
  },
  {
    date: "2026-12-05",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature",
    bookSlug: "pohon-ajaib",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: The Tree (Friends Under the Leaves)",
  },
  {
    date: "2026-12-05",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "pohon-ajaib",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Prime Bedtime Story: Sang Pohon Sahabat (Persahabatan Hangat di Alam)",
  },
  {
    date: "2026-12-06",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "jangan-dekat-dekat",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9 & Shorts)", "Facebook Watch", "Instagram Reels"],
    theme: "English Read-Aloud: Don't Come Too Close (Safe Boundaries & Hygiene)",
  },
  {
    date: "2026-12-06",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "jangan-dekat-dekat",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Jangan Dekat-Dekat (Mengenal Batas Aman & Kebersihan Diri)",
  },
  {
    date: "2026-12-07",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "aku-anak-kajang",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Aku Anak Kajang: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-07",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "aku-anak-kajang",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Aku Anak Kajang: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-08",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "aku-ingin-sekolah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Aku Ingin Sekolah: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-08",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "aku-ingin-sekolah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Aku Ingin Sekolah: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-09",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "alif-anak-kampung-nelayan",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alif Anak Kampung Nelayan: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-09",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "alif-anak-kampung-nelayan",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alif Anak Kampung Nelayan: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-10",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "amir-si-tukang-semir",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Amir Si Tukang Semir: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-10",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "amir-si-tukang-semir",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Amir Si Tukang Semir: Cerita Edukatif Anak Nusantara",
  },
  {
    date: "2026-12-11",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "kue-lapis-harimau",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Kuliner",
  },
  {
    date: "2026-12-11",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "kue-lapis-harimau",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Kuliner",
  },
  {
    date: "2026-12-12",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "gerubak-takung",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Kearifan Lokal melalui Permainan Tradisional dan Bahasa Daerah",
  },
  {
    date: "2026-12-12",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "gerubak-takung",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Kearifan Lokal melalui Permainan Tradisional dan Bahasa Daerah",
  },
  {
    date: "2026-12-13",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "anak-getuk",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "English Read-Aloud: Anak Getuk (Cerita Pagi Penuh Makna)",
  },
  {
    date: "2026-12-13",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "anak-getuk",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Anak Getuk (Cerita Malam Nusantara)",
  },
  {
    date: "2026-12-14",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "celengan-ruru",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-14",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "celengan-ruru",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-15",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "ela-si-kecil-yang-baik-hati",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alam dan Lingkungan",
  },
  {
    date: "2026-12-15",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "ela-si-kecil-yang-baik-hati",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alam dan Lingkungan",
  },
  {
    date: "2026-12-16",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "jujur-itu-keren",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Keberagaman",
  },
  {
    date: "2026-12-16",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "jujur-itu-keren",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Keberagaman",
  },
  {
    date: "2026-12-17",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "lomba-tebak-cepat",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-17",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "lomba-tebak-cepat",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-18",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "awan-lalat",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alam dan Lingkungan",
  },
  {
    date: "2026-12-18",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "awan-lalat",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alam dan Lingkungan",
  },
  {
    date: "2026-12-19",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "merah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-19",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "merah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-20",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "ansuang-bakeng",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "English Read-Aloud: Ansuang Bakeng (Cerita Pagi Penuh Makna)",
  },
  {
    date: "2026-12-20",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "ansuang-bakeng",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Ansuang Bakeng (Cerita Malam Nusantara)",
  },
  {
    date: "2026-12-21",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "fokus-fokus-lempar",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Perangkulan Anak Berkebutuhan Khusus",
  },
  {
    date: "2026-12-21",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "fokus-fokus-lempar",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Perangkulan Anak Berkebutuhan Khusus",
  },
  {
    date: "2026-12-22",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "adik-kecil-dan-kucing",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-22",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "adik-kecil-dan-kucing",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-23",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "lihat-kebunku",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-23",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "lihat-kebunku",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-24",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "si-rancak-sakit",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alam dan Lingkungan",
  },
  {
    date: "2026-12-24",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "si-rancak-sakit",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Alam dan Lingkungan",
  },
  {
    date: "2026-12-25",
    dayName: "Jumat",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "mimpi-loni",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-25",
    dayName: "Jumat",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "mimpi-loni",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-26",
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "dung-trek-trek-dung",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Seni dan Budaya",
  },
  {
    date: "2026-12-26",
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "dung-trek-trek-dung",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Seni dan Budaya",
  },
  {
    date: "2026-12-27",
    dayName: "Minggu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy & English Read-Aloud",
    bookSlug: "arian-dan-naya",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "English Read-Aloud: Arian dan Naya (Cerita Pagi Penuh Makna)",
  },
  {
    date: "2026-12-27",
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "arian-dan-naya",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Prime Bedtime Story: Arian dan Naya (Cerita Malam Nusantara)",
  },
  {
    date: "2026-12-28",
    dayName: "Senin",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "uli-ingin-sendiri",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-28",
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "uli-ingin-sendiri",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-29",
    dayName: "Selasa",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "daun-daun-istimewa",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Cerita Rakyat",
  },
  {
    date: "2026-12-29",
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "daun-daun-istimewa",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Cerita Rakyat",
  },
  {
    date: "2026-12-30",
    dayName: "Rabu",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "di-mana-sepatuku",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-30",
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "di-mana-sepatuku",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-31",
    dayName: "Kamis",
    timeSlot: "08:30 WIB",
    slotType: "Morning English Feature & Read-Aloud",
    bookSlug: "pemberian-pak-beruang",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  {
    date: "2026-12-31",
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "pemberian-pak-beruang",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube Master (16:9)", "Facebook Watch", "Instagram Reels", "YouTube Shorts"],
    theme: "Anak Indonesia",
  },
  ...SUNDAY_FULL_MOTION_2026,
  ...WEEKLY_BEDTIME_MARATHONS_2026,
];

export const WEEKLY_SCHEDULE: ScheduledSlot[] = [
  {
    dayName: "Senin",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "gara-gara-kucing",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Cerita Humor & Tanggung Jawab Mengawali Pekan",
  },
  {
    dayName: "Selasa",
    timeSlot: "19:00 WIB",
    slotType: "Bilingual English Feature",
    bookSlug: "hari-cukur-rambut",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Read-Aloud: Overcoming Anxieties & Problem Solving",
  },
  {
    dayName: "Rabu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "hari-cukur-rambut",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Cerita Jenaka Keberanian & Menghadapi Rasa Takut",
  },
  {
    dayName: "Kamis",
    timeSlot: "19:00 WIB",
    slotType: "Bilingual English Feature",
    bookSlug: "jas-hujan-merah",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "English Bedtime Story: Learning Patience & Joy of Waiting",
  },
  {
    dayName: "Jumat",
    timeSlot: "19:30 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "pisang-terlalu-banyak",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Kisah Jenaka Pak Srinivas: Mengubah Masalah Menjadi Dodol Manis & Berkah Bersama 🍌✨",
  },
  {
    dayName: "Sabtu",
    timeSlot: "08:30 WIB",
    slotType: "Morning Energy Short",
    bookSlug: "gara-gara-kucing",
    lang: "id",
    format: "vertical",
    targetPlatforms: ["Instagram Reels", "Facebook Reels", "YouTube Shorts", "TikTok"],
    theme: "Weekend Morning Ceria: Alasan Paling Lucu Nggak Bikin PR!",
  },
  {
    dayName: "Sabtu",
    timeSlot: "19:00 WIB",
    slotType: "Weekend Family Special",
    bookSlug: "raja-gemuk-anjing-kurus",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9)", "Facebook Watch (16:9)", "Instagram Reels"],
    theme: "Saturday Night Special: Fat King & Thin Dog Comedy",
  },
  {
    dayName: "Minggu",
    timeSlot: "09:00 WIB",
    slotType: "Weekend Family Special",
    bookSlug: "jas-hujan-merah",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook Watch", "Instagram Reels"],
    theme: "Minggu Pagi Santai: Kisah Kesabaran Menunggu Hujan",
  },
  {
    dayName: "Minggu",
    timeSlot: "14:00 WIB",
    slotType: "Bilingual English Feature",
    bookSlug: "pisang-terlalu-banyak",
    lang: "en",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Sunday Afternoon Read-Aloud: Too Many Bananas & The Sweet Halwa Surprise 🍌🎉",
  },
  {
    dayName: "Minggu",
    timeSlot: "19:00 WIB",
    slotType: "Prime Bedtime Story",
    bookSlug: "raja-gemuk-anjing-kurus",
    lang: "id",
    format: "both",
    targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
    theme: "Kisah Persahabatan & Pola Hidup Sehat Menutup Akhir Pekan",
  },
];

const DAYS_ID = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"] as const;

export async function getTodaySlot(targetDate?: string): Promise<ScheduledSlot[]> {
  const now = new Date();
  const jakartaDateStr =
    targetDate ||
    new Intl.DateTimeFormat("en-CA", {
      timeZone: "Asia/Jakarta",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(now);

  const merged = new Map<string, ScheduledSlot>();
  for (const slot of DAILY_CALENDAR_MONTH_1) {
    if (slot.date !== jakartaDateStr) continue;
    merged.set(`${slot.date}::${slot.timeSlot}::${slot.lang}`, slot);
  }

  try {
    const d1Slots = await db.getCalendar(jakartaDateStr);
    for (const row of d1Slots) {
      const key = `${row.scheduled_date}::${row.time_slot}::${row.lang}`;
      if (merged.has(key)) continue;
      merged.set(key, {
        date: row.scheduled_date,
        dayName: (row.day_name as ScheduledSlot["dayName"]) || "Senin",
        timeSlot: row.time_slot,
        slotType: row.slot_type,
        bookSlug: row.book_slug,
        lang: row.lang as "id" | "en",
        format: (row.format as ScheduledSlot["format"]) || "both",
        targetPlatforms: ["YouTube (16:9 & Shorts)", "Facebook (Watch & Reels)", "Instagram Reels"],
        theme: row.theme || "Scheduled Storybook Feature",
      });
    }
  } catch (err: any) {
    console.warn(`⚠️ D1 calendar lookup failed (${err.message}); using local calendar entries.`);
  }

  if (merged.size > 0) {
    return Array.from(merged.values());
  }

  const dayIndex = now.getDay(); // 0 is Sunday
  const todayName = DAYS_ID[dayIndex];
  return WEEKLY_SCHEDULE.filter((s) => s.dayName === todayName);
}

export function checkPublicationStatus(
  bookSlug: string,
  lang: "id" | "en",
  storiesRoot: string = path.resolve("./stories")
) {
  const storyPath = path.join(storiesRoot, bookSlug, "story.json");
  if (!existsSync(storyPath)) {
    return { yt: false, fb: false, ig: false, ready: false };
  }

  try {
    const raw = readFileSync(storyPath, "utf-8");
    const story = JSON.parse(raw);
    const pub = story.publications || {};

    const yt = !!(pub.youtube?.[lang]?.landscape || pub.youtube?.[lang]?.vertical || story.exports?.[lang]?.landscape?.youtubeId);
    const fb = !!(pub.facebook?.[lang]?.landscape || pub.facebook?.[lang]?.vertical || (lang === "id" && pub.facebook?.landscape));
    const ig = !!(pub.instagram?.[lang] || (lang === "id" && pub.instagram?.id));

    const rawTitle =
      typeof story.title === "object"
        ? story.title?.[lang] || story.title?.id || story.title?.en
        : lang === "en" && story.originalTitle
        ? story.originalTitle
        : story.title;

    const resolvedLocalTitle =
      rawTitle && !isSlugTitleFallback(String(rawTitle), bookSlug) ? String(rawTitle) : undefined;

    return { yt, fb, ig, ready: true, title: resolvedLocalTitle };
  } catch {
    return { yt: false, fb: false, ig: false, ready: false };
  }
}

function sendMacNotification(title: string, message: string, sound = "Glass") {
  try {
    const script = `display notification "${message.replace(/"/g, '\\"')}" with title "${title.replace(
      /"/g,
      '\\"'
    )}" sound name "${sound}"`;
    execSync(`osascript -e '${script}'`);
    return true;
  } catch (err: any) {
    console.warn("⚠️ Could not send macOS notification:", err.message);
    return false;
  }
}

function printHeader() {
  console.log("\n==================================================================");
  console.log("📅 ZAYN STORYBOOK: EDITORIAL BROADCAST & CONTENT CALENDAR");
  console.log("==================================================================");
}

async function showToday() {
  printHeader();
  const now = new Date();
  const dateStr = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);
  const timeStr = new Intl.DateTimeFormat("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).format(now).replace(/\./g, ":");

  console.log(`📍 Hari Ini     : ${dateStr}`);
  console.log(`⏰ Waktu Jakarta : ${timeStr} WIB`);
  console.log("==================================================================\n");

  const todaySlots = await getTodaySlot();

  if (todaySlots.length === 0) {
    console.log("🌴 Hari ini tidak ada jadwal rilis wajib. Hari bebas untuk riset atau batch render.");
    return;
  }

  const remoteMap = await fetchRemoteSlotPublicationMap({
    localAuditRecords: loadJsonArraySafe(path.resolve("./docs/audit-data.json")),
    localCalendarSlots: loadJsonArraySafe(path.resolve("./docs/calendar-data.json")),
  });

  console.log(`🎯 JADWAL TAYANG HARI INI (${todaySlots.length} Tayangan):`);

  todaySlots.forEach((slot, idx) => {
    const localStatus = checkPublicationStatus(slot.bookSlug, slot.lang);
    const remoteStatus = remoteMap.get(`${slot.bookSlug}::${slot.lang.toLowerCase()}`);
    const yt = localStatus.yt || Boolean(remoteStatus?.yt);
    const fb = localStatus.fb || Boolean(remoteStatus?.fb);
    const ig = localStatus.ig || Boolean(remoteStatus?.ig);
    const resolvedTitle = localStatus.title || remoteStatus?.title || slot.bookSlug;
    const syncedRemotely =
      Boolean(remoteStatus) &&
      ((remoteStatus!.yt && !localStatus.yt) ||
        (remoteStatus!.fb && !localStatus.fb) ||
        (remoteStatus!.ig && !localStatus.ig));

    console.log(`\n[Slot ${idx + 1}] ⏰ ${slot.timeSlot} — ${slot.slotType}`);
    console.log(`   📖 Judul Buku    : ${resolvedTitle} (${slot.lang.toUpperCase()})`);
    console.log(`   🎨 Tema / Nilai   : ${slot.theme}`);
    console.log(`   📐 Format Tayang : ${slot.format.toUpperCase()}`);
    console.log(`   📱 Platform      : ${slot.targetPlatforms.join(", ")}`);
    if (syncedRemotely && remoteStatus) {
      console.log(`   📡 Live Sync     : ${remoteStatus.sources.join(" + ")} (local story.json stale)`);
    }
    console.log(`   📊 Status Rilis  :`);
    console.log(`      - YouTube     : ${yt ? "✔ PUBLISHED" : "⏳ PENDING"}`);
    console.log(`      - Facebook    : ${fb ? "✔ PUBLISHED" : "⏳ PENDING"}`);
    console.log(`      - Instagram   : ${ig ? "✔ PUBLISHED" : "⏳ PENDING"}`);

    const allPublished = yt && fb && ig;
    if (allPublished) {
      console.log(`   🎉 SEMUA PLATFORM SUDAH LIVE UNTUK SLOT INI!`);
      if (syncedRemotely) {
        console.log(`   💡 Sync lokal    : npm run story:pull ${slot.bookSlug}`);
      }
    } else {
      console.log(`\n   👉 Perintah 1-Klik untuk Rilis:`);
      console.log(`      npx tsx scripts/publish-all.ts --book ${slot.bookSlug} --lang ${slot.lang}`);
    }
  });

  console.log("\n------------------------------------------------------------------");
  console.log("💡 TIPS GOLDEN HOUR (KIDS CONTENT):");
  console.log("   Jam 19:00 - 20:00 WIB adalah waktu emas anak bersiap tidur.");
  console.log("   Pastikan video sudah siap dan live sebelum jam 19:00 WIB!");
  console.log("------------------------------------------------------------------\n");
}

function showCalendar() {
  printHeader();
  console.log("🗓️ KALENDER PRODUKSI & JADWAL RILIS HARIAN BULAN 1 (7 NOV – 6 DES 2026):");
  console.log("==================================================================");

  let currentWeek = "";
  DAILY_CALENDAR_MONTH_1.forEach((slot, i) => {
    const status = checkPublicationStatus(slot.bookSlug, slot.lang);
    const pubMark = status.yt && status.fb && status.ig ? "✔ [SEMUA LIVE]" : "⏳ [PENDING]";
    console.log(
      `   • [${slot.date} (${slot.dayName}) | ${slot.timeSlot}] ${slot.bookSlug} [${slot.lang.toUpperCase()}] — ${slot.slotType} ${pubMark}`
    );
    console.log(`     "${slot.theme}"`);
  });

  console.log("\n==================================================================");
  console.log("Keterangan:");
  console.log("• Pagi (08:30 WIB): Shorts/Reels keceriaan & humor akhir pekan.");
  console.log("• Malam (19:00/19:30 WIB): Dongeng sebelum tidur (Bedtime story 16:9 & Reels).");
  console.log("• Marathon Mingguan (19:30 WIB): Kompilasi long-form ~15-60 menit penahan retensi.");
  console.log("==================================================================\n");
}

async function triggerReminder() {
  const todaySlots = await getTodaySlot();
  if (todaySlots.length === 0) return;

  const slot = todaySlots[0];
  const title = `Zayn Storybook: Tayang Hari Ini!`;
  const message = `Pukul ${slot.timeSlot}: ${slot.bookSlug} (${slot.lang.toUpperCase()}) - ${slot.slotType}`;

  const sent = sendMacNotification(title, message, "Glass");
  if (sent) {
    console.log(`✔ Notifikasi macOS berhasil dikirimkan: "${message}"`);
  }
}

function setupCrontab() {
  console.log("\n⚙️ SETUP AUTO-REMINDER CRON (Mac OS)");
  console.log("==================================================================");
  const repoDir = process.cwd();
  const cronCommand = `0 18 * * * cd ${repoDir} && /usr/local/bin/node -r tsx/register scripts/content-calendar.ts --remind >> /tmp/zayn-storybook-cron.log 2>&1`;

  console.log("Perintah reminder otomatis disiapkan untuk berjalan setiap hari jam 18:00 WIB");
  console.log("(1 jam sebelum jam tayang utama 19:00 WIB).");
  console.log("\nBaris Crontab:");
  console.log(`  ${cronCommand}\n`);
  console.log("Untuk mengaktifkan ke sistem Mac Anda, jalankan:");
  console.log("  (crontab -l 2>/dev/null; echo \"0 18 * * * cd " + repoDir + " && npx tsx scripts/content-calendar.ts --remind\") | crontab -");
  console.log("==================================================================\n");
}

async function runChildCommand(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    console.log(`\n▶️ Executing: ${bin} ${args.join(" ")}`);
    const proc = spawn(bin, args, { stdio: "inherit" });

    proc.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Command failed with code ${code}: ${bin} ${args.join(" ")}`));
    });
  });
}

async function publishToday(
  dryRun: boolean,
  targetBook?: string,
  targetLang?: "id" | "en",
  slotFilter?: "morning" | "evening" | "motion" | "compilation" | "auto" | "all",
  force: boolean = false,
  skipPromo: boolean = false
) {
  printHeader();
  let slots = await getTodaySlot();
  if (targetBook) {
    slots = [
      {
        dayName: "Senin",
        timeSlot: "Now",
        slotType: "Prime Bedtime Story",
        bookSlug: targetBook,
        lang: targetLang || "id",
        format: "both",
        targetPlatforms: ["All"],
        theme: "Manual Broadcast Dispatch",
      },
    ];
  }

  if (slots.length === 0) {
    console.log("🌴 Hari ini tidak ada jadwal rilis wajib.");
    return;
  }

  if (!targetBook && slotFilter && slotFilter !== "all") {
    if (slotFilter === "motion") {
      const motionSlots = slots.filter((s) => isFullMotionSlot(s));
      if (motionSlots.length === 0) {
        console.log("🌴 Tidak ada jadwal Sunday Full-Motion Premiere hari ini. Lewati.");
        return;
      }
      slots = motionSlots;
      console.log(`🎯 Filter Slot Aktif: [SUNDAY FULL-MOTION] (${slots.length} tayangan)`);
    } else {
      const jakartaHour =
        parseInt(
          new Intl.DateTimeFormat("en-US", {
            timeZone: "Asia/Jakarta",
            hour: "numeric",
            hourCycle: "h23",
          }).format(new Date()),
          10
        ) % 24;

      let targetMode: "morning" | "evening" | "motion" | "compilation" = "evening";
      if (slotFilter === "morning") {
        targetMode = "morning";
      } else if (slotFilter === "evening") {
        targetMode = "evening";
      } else if (slotFilter === "compilation") {
        targetMode = "compilation";
      } else if (slotFilter === "auto") {
        if ((jakartaHour >= 6 && jakartaHour < 14) || jakartaHour >= 21) {
          targetMode = "morning";
        } else if (jakartaHour === 15) {
          targetMode = "motion";
        } else if (jakartaHour >= 16 && jakartaHour <= 20) {
          targetMode = "evening";
        } else {
          console.warn(`\n⚠️ [SLOT AUTO] Current time is ${jakartaHour}:00 WIB, outside scheduled broadcast windows:`);
          console.warn(`   • Global EN Slot Window   : 21:00 - 23:59 WIB (Scheduled 22:00 WIB) or legacy 06:00 - 13:59 WIB`);
          console.warn(`   • Sunday Full-Motion      : 15:00 - 15:59 WIB (Scheduled 15:00 WIB)`);
          console.warn(`   • Evening ID Slot Window  : 16:00 - 20:59 WIB (Scheduled 19:00 WIB)`);
          console.warn(`🛑 Skipping automated broadcast to prevent unscheduled middle-of-the-night releases.\n`);
          return;
        }
      }

      if (targetMode === "motion") {
        const motionSlots = slots.filter((s) => isFullMotionSlot(s));
        if (motionSlots.length === 0) {
          console.log("🌴 Tidak ada jadwal Sunday Full-Motion Premiere pada pukul 15:00 WIB.");
          return;
        }
        slots = motionSlots;
        console.log(`🎯 Filter Slot Aktif: [SUNDAY FULL-MOTION] (${slots.length} tayangan)`);
      } else if (targetMode === "compilation") {
        const compSlots = slots.filter((s) => isCompilationSlot(s));
        if (compSlots.length === 0) {
          console.log("🌴 Tidak ada jadwal Weekly Bedtime Marathon pada hari ini.");
          return;
        }
        slots = compSlots;
        console.log(`🎯 Filter Slot Aktif: [WEEKLY BEDTIME MARATHON] (${slots.length} tayangan)`);
      } else {
        const isMorning = targetMode === "morning";
        const filtered = slots.filter((s) => {
          if (isFullMotionSlot(s) || isCompilationSlot(s)) return false;
          const isMorningSlot =
            s.timeSlot.includes("07:") ||
            s.timeSlot.includes("08:") ||
            s.timeSlot.includes("22:") ||
            s.timeSlot.toLowerCase().includes("pagi") ||
            s.slotType.toLowerCase().includes("morning");
          return isMorning ? isMorningSlot : !isMorningSlot;
        });

        if (filtered.length > 0) {
          slots = filtered;
          console.log(`🎯 Filter Slot Aktif: [${isMorning ? "PAGI / MORNING" : "MALAM / BEDTIME"}] (${slots.length} tayangan)`);
        } else {
          console.log(`ℹ️ Tidak ada slot khusus buku ilustrasi ${isMorning ? "pagi" : "malam"}. Lewati.`);
          return;
        }
      }
    }
  }

  if (!targetBook && targetLang) {
    const langFiltered = slots.filter((s) => s.lang === targetLang);
    if (langFiltered.length === 0) {
      console.log(`🌴 Tidak ada jadwal [${targetLang.toUpperCase()}] untuk filter slot saat ini. Lewati.`);
      return;
    }
    slots = langFiltered;
  }

  for (const slot of slots) {
    console.log(`\n🚀 Memproses Jadwal: ${slot.bookSlug} [${slot.lang.toUpperCase()}] (${slot.timeSlot})`);

    try {
      const storyDir = path.resolve("./stories", slot.bookSlug);
      const storyPath = path.join(storyDir, "story.json");

      // Refresh manifest first so remote CI broadcasts are visible even when story.json exists locally
      try {
        await pullStory(slot.bookSlug, { manifestOnly: true, force: true });
      } catch {
        // Offline or story manifest not yet in R2; continue with local/D1/portal checks
      }

      const localStatus = checkPublicationStatus(slot.bookSlug, slot.lang);
      const resolvedStatus = await resolveExistingSlotPublications({
        bookSlug: slot.bookSlug,
        lang: slot.lang,
        localFlags: localStatus,
        localAuditRecords: loadJsonArraySafe(path.resolve("./docs/audit-data.json")),
        localCalendarSlots: loadJsonArraySafe(path.resolve("./docs/calendar-data.json")),
        queryD1Publications: (slug, lang) => db.getPublishedPublicationsForSlot(slug, lang),
      });

      if (resolvedStatus.allPrimaryLive && !force) {
        console.log(
          `🛡️ [ZERO DUPLICATE GATE] Buku ${slot.bookSlug} (${slot.lang.toUpperCase()}) sudah live across YT/FB/IG (${resolvedStatus.sources.join(" + ")}). Lewati.`
        );
        if (!dryRun && slot.date) {
          try {
            await db.markCalendarSlotCompleted(slot.date, slot.timeSlot, slot.lang);
          } catch {
            // Non-fatal if D1 write token is temporarily unavailable
          }
        }
        continue;
      }

      const compTheme = parseCompilationTheme(slot.bookSlug);
      if (compTheme) {
        console.log(`🎞️ [MARATHON COMPILATION] Processing ${slot.bookSlug} (--theme ${compTheme}) [${slot.lang.toUpperCase()}]...`);
        const compDir = path.resolve("./exports/compilations");
        const compVideoPath = path.join(compDir, `kompilasi-${compTheme}-${slot.lang}-16x9.mp4`);

        await pullCompilationBuffer(slot.bookSlug, slot.lang);
        if (!existsSync(compVideoPath)) {
          console.log(`⚙️ Compilation buffer not found in R2/local. Rendering compilation [${compTheme}]...`);
          await runChildCommand("npx", [
            "tsx",
            "scripts/render-compilation.ts",
            "--theme",
            compTheme,
            "--lang",
            slot.lang,
            "--format",
            slot.format || "landscape",
          ]);
        }

        const ytArgs = ["tsx", "scripts/upload-youtube.ts", "--compilation", compTheme, "--lang", slot.lang, "--made-for-kids"];
        if (dryRun) ytArgs.push("--dry-run");
        if (force) ytArgs.push("--force");
        await runChildCommand("npx", ytArgs);

        const metaArgs = [
          "tsx",
          "scripts/upload-meta.ts",
          "--compilation",
          compTheme,
          "--lang",
          slot.lang,
          "--skip-instagram",
        ];
        if (dryRun) metaArgs.push("--dry-run");
        if (force) metaArgs.push("--force");
        await runChildCommand("npx", metaArgs);

        if (!dryRun && slot.date) {
          try {
            await db.markCalendarSlotCompleted(slot.date, slot.timeSlot, slot.lang);
            console.log(`✔ Marked compilation slot completed in Cloudflare D1 (${slot.date} ${slot.timeSlot})`);
          } catch (d1Err: any) {
            console.warn("⚠️ Failed marking compilation slot in D1:", d1Err.message);
          }
        }
        continue;
      }

      if (!existsSync(storyPath)) {
        console.log(`📥 Story assets not found locally for [${slot.bookSlug}]. Pulling from Cloudflare R2...`);
        await pullStory(slot.bookSlug, { includeVideos: true });
      }

      // Step 1: Cek apakah file video sudah ada di disk. Jika belum, coba pull video pre-rendered dari R2!
      let storyJson = JSON.parse(await fs.readFile(path.join(storyDir, "story.json"), "utf-8"));
      let vertPath = storyJson.exports?.[slot.lang]?.vertical?.path ? path.join(storyDir, storyJson.exports[slot.lang].vertical.path) : null;
      let landPath = storyJson.exports?.[slot.lang]?.landscape?.path ? path.join(storyDir, storyJson.exports[slot.lang].landscape.path) : null;

      let needRender = !vertPath || !existsSync(vertPath) || !landPath || !existsSync(landPath);

      if (needRender) {
        console.log(`🔎 Video belum ada di disk lokal. Mencari buffer video pre-rendered di Cloudflare R2...`);
        try {
          await pullStory(slot.bookSlug, { includeVideos: true });
          // Re-check after pulling videos
          storyJson = JSON.parse(await fs.readFile(path.join(storyDir, "story.json"), "utf-8"));
          vertPath = storyJson.exports?.[slot.lang]?.vertical?.path ? path.join(storyDir, storyJson.exports[slot.lang].vertical.path) : null;
          landPath = storyJson.exports?.[slot.lang]?.landscape?.path ? path.join(storyDir, storyJson.exports[slot.lang].landscape.path) : null;
          needRender = !vertPath || !existsSync(vertPath) || !landPath || !existsSync(landPath);
          if (!needRender) {
            console.log(`⚡ [BUFFER HIT] Ditemukan video pre-rendered di R2! Melewati proses render (~20 menit dihemat!).`);
          }
        } catch {
          // If pull fails or no videos in R2, proceed to render
        }
      }

      if (needRender) {
        console.log(`⚙️ Video belum ada di buffer R2. Menjalankan render Remotion otomatis...`);
        const renderArgs = ["scripts/render-book.ts", "--book", slot.bookSlug, "--lang", slot.lang, "--format", slot.format];
        await runChildCommand("npx", ["tsx", ...renderArgs]);
      }

      // Step 2: Jalankan sync & upload ke semua platform
      console.log(`📡 Mempublikasikan ke platform tujuan...`);
      const publishArgs = ["scripts/publish-all.ts", "--book", slot.bookSlug, "--lang", slot.lang];
      if (dryRun) publishArgs.push("--dry-run");
      if (force) publishArgs.push("--force");
      if (skipPromo) publishArgs.push("--skip-promo");

      await runChildCommand("npx", ["tsx", ...publishArgs]);

      // Step 3: Sinkronkan kembali manifest story.json yang baru ke Cloudflare R2 & D1
      if (!dryRun) {
        console.log(`☁️ Syncing updated story manifest back to Cloudflare R2 & D1...`);
        await runChildCommand("npx", ["tsx", "scripts/manage-story-storage.ts", "push", slot.bookSlug, "--manifest-only"]);
        try {
          if (slot.date) {
            await db.markCalendarSlotCompleted(slot.date, slot.timeSlot, slot.lang);
            console.log(`✔ Marked calendar slot as completed in Cloudflare D1 (${slot.date} ${slot.timeSlot})`);
          }
        } catch (d1Err: any) {
          console.warn("⚠️ Failed marking calendar slot in D1:", d1Err.message);
        }
      }
    } catch (slotErr: any) {
      console.error(`\n❌ Gagal memproses jadwal siaran untuk [${slot.bookSlug}] [${slot.lang}]:`, slotErr.message);
      try {
        console.log(`✈️ Mengirimkan notifikasi kegagalan siaran ke Telegram...`);
        await notifyTelegramFailure({
          bookSlug: slot.bookSlug,
          lang: slot.lang,
          slot: `${slot.dayName}, ${slot.timeSlot} (${slot.slotType})`,
          platform: "Daily Broadcast Pipeline",
          error: slotErr,
          dryRun,
        });
      } catch (tgErr: any) {
        console.warn("⚠️ Telegram failure alert dispatch warning:", tgErr.message);
      }
      throw slotErr;
    }
  }
}

async function main() {
  const args = process.argv.slice(2);

  if (args.includes("--calendar") || args.includes("--all") || args.includes("-a")) {
    showCalendar();
  } else if (args.includes("--remind")) {
    await triggerReminder();
  } else if (args.includes("--cron")) {
    setupCrontab();
  } else if (args.includes("--announce-today") || args.includes("--announce") || args.includes("--teaser")) {
    const dryRun = args.includes("--dry-run");
    const force = args.includes("--force");
    const bookIdx = args.indexOf("--book");
    const book = bookIdx !== -1 && args[bookIdx + 1] !== "auto" ? args[bookIdx + 1] : undefined;
    const langIdx = args.indexOf("--lang");
    const lang =
      langIdx !== -1 && (args[langIdx + 1] === "id" || args[langIdx + 1] === "en")
        ? (args[langIdx + 1] as "id" | "en")
        : undefined;
    const slotIdx = args.indexOf("--slot");
    const slot = slotIdx !== -1 ? (args[slotIdx + 1] as "morning" | "evening" | "auto" | "all") : "auto";

    const { publishAnnouncement } = await import("./publish-announcement");
    await publishAnnouncement({
      bookSlug: book,
      lang,
      slot: slot === "all" ? "auto" : slot,
      dryRun,
      force,
    });
  } else if (args.includes("--publish-today") || args.includes("--run-today")) {
    const dryRun = args.includes("--dry-run");
    const force = args.includes("--force");
    const skipPromo = args.includes("--skip-promo");
    const bookIdx = args.indexOf("--book");
    const book = bookIdx !== -1 && args[bookIdx + 1] !== "auto" ? args[bookIdx + 1] : undefined;
    const langIdx = args.indexOf("--lang");
    const lang = langIdx !== -1 && (args[langIdx + 1] === "id" || args[langIdx + 1] === "en") ? args[langIdx + 1] as "id" | "en" : undefined;
    const slotIdx = args.indexOf("--slot");
    const slot = slotIdx !== -1 ? (args[slotIdx + 1] as "morning" | "evening" | "motion" | "compilation" | "auto" | "all") : "auto";
    await publishToday(dryRun, book, lang, slot, force, skipPromo);
  } else {
    await showToday();
  }
}

if (process.argv[1]?.endsWith("content-calendar.ts") || process.argv[1]?.endsWith("content-calendar.js")) {
  main().catch(async (err) => {
    console.error("❌ Fatal error in Content Calendar Scheduler:", err);
    try {
      await notifyTelegramFailure({
        platform: "Content Calendar Scheduler (Fatal)",
        error: err,
      });
    } catch {}
    process.exit(1);
  });
}
