/**
 * Parses QR code payloads from AMEZI Lumina Desktop ("Mobile Sync" Pairing QR)
 * or plain server URLs (LAN / Tailscale / Immich).
 */

import { normalizeServerUrl } from "./immichService";

export interface ParsedQrPairing {
  ok: boolean;
  url: string;
  pinRequired: boolean;
  label: string;
  error?: string;
}

export function parseQrPairingPayload(rawText: string): ParsedQrPairing {
  const text = (rawText || "").trim();
  if (!text) {
    return { ok: false, url: "", pinRequired: false, label: "", error: "Empty QR code" };
  }

  // 1. AMEZI PC Pairing JSON: {"type":"amezi_pc_pair","url":"http://172.16.1.176:8765","pinRequired":false}
  if (text.startsWith("{")) {
    try {
      const obj = JSON.parse(text) as { type?: string; url?: string; pinRequired?: boolean };
      if (obj && typeof obj.url === "string" && obj.url.trim()) {
        const clean = normalizeServerUrl(obj.url);
        if (/^https?:\/\//i.test(clean)) {
          return {
            ok: true,
            url: clean,
            pinRequired: Boolean(obj.pinRequired),
            label: obj.type === "amezi_pc_pair" ? "AMEZI PC Studio" : "Server URL",
          };
        }
      }
    } catch {
      // fall through to URL check
    }
  }

  // 2. Plain HTTP/HTTPS URL or host:port
  if (/^https?:\/\/\S+/i.test(text)) {
    return {
      ok: true,
      url: normalizeServerUrl(text),
      pinRequired: false,
      label: "Server URL",
    };
  }

  if (/^[\w.-]+:\d{2,5}(\/.*)?$/.test(text)) {
    return {
      ok: true,
      url: normalizeServerUrl(`http://${text}`),
      pinRequired: false,
      label: "Server URL",
    };
  }

  return {
    ok: false,
    url: "",
    pinRequired: false,
    label: "",
    error: "QR code does not contain a valid AMEZI PC Server URL",
  };
}
