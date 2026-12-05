/**
 * Offline-safe GitHub Releases Auto-Update Checker for AMEZI Lumina Mobile (mobile-v* tags).
 */

export const MOBILE_APP_VERSION = "1.3.3";
const GITHUB_REPO = "xX-AULGZ-Xx/AMEZI-LUMINA-STUDIO";

export interface MobileUpdateInfo {
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  apkUrl: string | null;
  releaseUrl: string;
  releaseNotes: string;
  offline?: boolean;
  error?: string;
}

export function parseMobileSemver(tag: string): [number, number, number] {
  const clean = (tag || "").trim().replace(/^mobile-/i, "").replace(/^v/i, "");
  const parts = clean.split(".").map((n) => parseInt(n.replace(/\D.*$/, ""), 10) || 0);
  return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0];
}

export function compareSemver(a: string, b: string): number {
  const pa = parseMobileSemver(a);
  const pb = parseMobileSemver(b);
  for (let i = 0; i < 3; i++) {
    if (pa[i] !== pb[i]) return pa[i] > pb[i] ? 1 : -1;
  }
  return 0;
}

interface GhRelease {
  tag_name?: string;
  html_url?: string;
  body?: string;
  draft?: boolean;
  assets?: Array<{ name?: string; browser_download_url?: string }>;
}

export async function checkForMobileUpdate(
  currentVersion = MOBILE_APP_VERSION
): Promise<MobileUpdateInfo> {
  const fallbackReleaseUrl = `https://github.com/${GITHUB_REPO}/releases`;
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=15`, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
    });

    if (res.ok) {
      const releases = (await res.json()) as GhRelease[];
      const mobileReleases = releases.filter(
        (r) => !r.draft && /^mobile-v?\d/i.test(r.tag_name || "")
      );
      if (mobileReleases.length > 0) {
        mobileReleases.sort((a, b) => compareSemver(b.tag_name || "", a.tag_name || ""));
        const latest = mobileReleases[0];
        const latestTag = latest.tag_name || currentVersion;
        const latestVer = parseMobileSemver(latestTag).join(".");
        const apkAsset = (latest.assets ?? []).find((a) => /\.apk$/i.test(a.name || ""));
        return {
          currentVersion,
          latestVersion: latestVer,
          updateAvailable: compareSemver(latestVer, currentVersion) > 0,
          apkUrl: apkAsset?.browser_download_url ?? null,
          releaseUrl: latest.html_url || fallbackReleaseUrl,
          releaseNotes: (latest.body || "").trim(),
        };
      }
    }

    // Fallback: check GitHub tags (mobile-v*) if no Release object published yet
    const tagRes = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/tags?per_page=25`, {
      method: "GET",
      headers: { Accept: "application/vnd.github+json" },
    });
    if (tagRes.ok) {
      const tags = (await tagRes.json()) as Array<{ name?: string }>;
      const mobileTags = tags.filter((t) => /^mobile-v?\d/i.test(t.name || ""));
      if (mobileTags.length > 0) {
        mobileTags.sort((a, b) => compareSemver(b.name || "", a.name || ""));
        const top = mobileTags[0].name || currentVersion;
        const latestVer = parseMobileSemver(top).join(".");
        return {
          currentVersion,
          latestVersion: latestVer,
          updateAvailable: compareSemver(latestVer, currentVersion) > 0,
          apkUrl: null,
          releaseUrl: `https://github.com/${GITHUB_REPO}/releases/tag/${encodeURIComponent(top)}`,
          releaseNotes: "",
        };
      }
    }

    return {
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      apkUrl: null,
      releaseUrl: fallbackReleaseUrl,
      releaseNotes: "",
    };
  } catch (err) {
    return {
      currentVersion,
      latestVersion: currentVersion,
      updateAvailable: false,
      apkUrl: null,
      releaseUrl: fallbackReleaseUrl,
      releaseNotes: "",
      offline: true,
      error: err instanceof Error ? err.message : "Offline",
    };
  }
}
