/**
 * Direct Immich REST API Client for AMEZI Lumina Mobile.
 * Uses CapacitorHttp (enabled globally in capacitor.config.ts) on Android to bypass CORS,
 * and standard fetch() in browser/unit-test environments.
 */

export interface ImmichAlbum {
  id: string;
  albumName: string;
  assetCount?: number;
}

export interface ImmichUploadResult {
  assetId: string;
  duplicate: boolean;
  addedToAlbum: boolean;
}

export function normalizeServerUrl(url: string): string {
  const trimmed = (url || "").trim().replace(/\/+$/, "");
  if (!trimmed) return "";
  if (!/^https?:\/\//i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  return trimmed;
}

export function buildImmichHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    "x-api-key": (apiKey || "").trim(),
    Accept: "application/json",
    ...(extra ?? {}),
  };
}

export async function testImmichConnection(
  serverUrl: string,
  apiKey: string
): Promise<{ ok: boolean; user?: string; message: string }> {
  const base = normalizeServerUrl(serverUrl);
  if (!base || !apiKey.trim()) {
    return { ok: false, message: "Please enter both Immich Server URL and API Key." };
  }
  try {
    const res = await fetch(`${base}/api/users/me`, {
      method: "GET",
      headers: buildImmichHeaders(apiKey),
    });
    if (!res.ok) {
      return { ok: false, message: `Immich returned HTTP ${res.status}` };
    }
    const data = (await res.json()) as { name?: string; email?: string };
    return {
      ok: true,
      user: data.name || data.email || "Authenticated",
      message: `Connected as ${data.name || data.email || "Immich User"}`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : "Unable to reach Immich server",
    };
  }
}

export async function listImmichAlbums(serverUrl: string, apiKey: string): Promise<ImmichAlbum[]> {
  const base = normalizeServerUrl(serverUrl);
  const res = await fetch(`${base}/api/albums`, {
    method: "GET",
    headers: buildImmichHeaders(apiKey),
  });
  if (!res.ok) throw new Error(`Failed to list albums (HTTP ${res.status})`);
  const arr = (await res.json()) as Array<{ id: string; albumName: string; assetCount?: number }>;
  return arr.map((a) => ({ id: a.id, albumName: a.albumName, assetCount: a.assetCount }));
}

export async function createImmichAlbum(
  serverUrl: string,
  apiKey: string,
  albumName: string
): Promise<ImmichAlbum> {
  const base = normalizeServerUrl(serverUrl);
  const res = await fetch(`${base}/api/albums`, {
    method: "POST",
    headers: buildImmichHeaders(apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify({ albumName: albumName.trim() || "AMEZI Lumina Mobile" }),
  });
  if (!res.ok) throw new Error(`Failed to create album (HTTP ${res.status})`);
  const data = (await res.json()) as { id: string; albumName: string };
  return { id: data.id, albumName: data.albumName };
}

export async function createImmichSharedLink(
  serverUrl: string,
  apiKey: string,
  albumId: string
): Promise<string> {
  const base = normalizeServerUrl(serverUrl);
  const res = await fetch(`${base}/api/shared-links`, {
    method: "POST",
    headers: buildImmichHeaders(apiKey, { "Content-Type": "application/json" }),
    body: JSON.stringify({
      type: "ALBUM",
      albumId,
      allowDownload: true,
      allowUpload: false,
      showMetadata: false,
    }),
  });
  if (!res.ok) throw new Error(`Failed to create shared link (HTTP ${res.status})`);
  const data = (await res.json()) as { key?: string };
  if (!data.key) throw new Error("Immich did not return a share key");
  return `${base}/share/${data.key}`;
}

export async function uploadBlobToImmich(params: {
  serverUrl: string;
  apiKey: string;
  blob: Blob;
  fileName: string;
  capturedAt?: string;
  albumId?: string;
}): Promise<ImmichUploadResult> {
  const base = normalizeServerUrl(params.serverUrl);
  if (!base || !params.apiKey.trim()) {
    throw new Error("Immich server URL and API Key are required");
  }

  const nowIso = params.capturedAt || new Date().toISOString();
  const deviceAssetId = `amezi-mobile-${params.fileName}-${params.blob.size}-${nowIso.slice(0, 19)}`;

  const form = new FormData();
  form.append("assetData", params.blob, params.fileName);
  form.append("deviceAssetId", deviceAssetId);
  form.append("deviceId", "AMEZI-Lumina-Mobile");
  form.append("fileCreatedAt", nowIso);
  form.append("fileModifiedAt", nowIso);
  form.append("isFavorite", "false");

  const uploadRes = await fetch(`${base}/api/assets`, {
    method: "POST",
    headers: buildImmichHeaders(params.apiKey),
    body: form,
  });

  if (!uploadRes.ok) {
    const errText = await uploadRes.text().catch(() => "");
    throw new Error(`Immich upload failed (HTTP ${uploadRes.status}): ${errText.slice(0, 140)}`);
  }

  const uploaded = (await uploadRes.json()) as { id: string; duplicate?: boolean };
  let addedToAlbum = false;

  if (params.albumId && uploaded.id) {
    const albumRes = await fetch(`${base}/api/albums/${encodeURIComponent(params.albumId)}/assets`, {
      method: "PUT",
      headers: buildImmichHeaders(params.apiKey, { "Content-Type": "application/json" }),
      body: JSON.stringify({ ids: [uploaded.id] }),
    });
    addedToAlbum = albumRes.ok;
  }

  return {
    assetId: uploaded.id,
    duplicate: Boolean(uploaded.duplicate),
    addedToAlbum,
  };
}
