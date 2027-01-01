/** The uploader must have an affirmative classification decision, not truthiness. */
export type YoutubePrivacy = "public" | "unlisted" | "private";

export function requireAudience(value: unknown): boolean {
  if (typeof value !== "boolean") {
    throw new Error("YouTube audience is unknown: explicitly declare madeForKids true/false in the manifest, or use --made-for-kids / --not-made-for-kids.");
  }
  return value;
}

export function resolveYoutubeAudience(
  args: readonly string[],
  manifest?: { madeForKids?: unknown; isMadeForKids?: unknown; pipelineTrack?: unknown } | null,
  compilation = false
): boolean {
  const decisions: boolean[] = [];
  if (args.includes("--made-for-kids")) decisions.push(true);
  if (args.includes("--not-made-for-kids")) decisions.push(false);
  for (const field of ["madeForKids", "isMadeForKids"] as const) {
    if (manifest && Object.prototype.hasOwnProperty.call(manifest, field)) {
      decisions.push(requireAudience(manifest[field]));
    }
  }
  // These are explicitly child-directed tracks in this repository, not inferred from keywords.
  if (compilation || manifest?.pipelineTrack === "edu-motion") decisions.push(true);
  if (!decisions.length) return requireAudience(undefined);
  if (decisions.some(value => value !== decisions[0])) {
    throw new Error("Conflicting YouTube Made for Kids declarations; review the content classification before uploading.");
  }
  return decisions[0];
}

export function youtubeStatus(privacy: YoutubePrivacy, madeForKids: unknown, publishAt?: string) {
  const selfDeclaredMadeForKids = requireAudience(madeForKids);
  if (!["private", "unlisted", "public"].includes(privacy)) throw new Error("Invalid YouTube privacy.");
  if (publishAt) {
    const time = new Date(publishAt);
    if (!Number.isFinite(time.getTime()) || time.getTime() <= Date.now()) {
      throw new Error("YouTube scheduled publication must be a valid future date.");
    }
    return { privacyStatus: "private", selfDeclaredMadeForKids, publishAt: time.toISOString() };
  }
  return { privacyStatus: privacy, selfDeclaredMadeForKids };
}

/** Update only the writable existing status properties, preserving unrelated settings. */
export async function updateYoutubeVideoStatus(
  youtube: any, id: string, privacy: YoutubePrivacy, madeForKids: unknown, publishAt?: string
) {
  const status = youtubeStatus(privacy, madeForKids, publishAt);
  const listed = await youtube.videos.list({ part: ["status"], id: [id] });
  const current = listed.data?.items?.find((v: any) => v.id === id)?.status;
  if (!current) throw new Error("Cannot verify existing YouTube video status; no update sent.");
  const preserve: Record<string, unknown> = {};
  for (const key of ["license", "embeddable", "publicStatsViewable", "containsSyntheticMedia"]) {
    if (current[key] !== undefined && current[key] !== null) preserve[key] = current[key];
  }
  return youtube.videos.update({ part: ["status"], requestBody: { id, status: {...preserve, ...status} } });
}
