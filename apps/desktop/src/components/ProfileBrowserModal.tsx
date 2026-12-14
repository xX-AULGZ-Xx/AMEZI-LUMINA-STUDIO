import React, { useEffect, useMemo, useState } from "react";
import type { CameraProfileEntry } from "../types/studio";

const FAV_STORAGE_KEY = "amezi_favorite_profiles";

function loadFavorites(): string[] {
  try {
    const raw = localStorage.getItem(FAV_STORAGE_KEY);
    if (!raw) return ["camera_match", "capture_one_film", "film_portra_400"];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === "string") : [];
  } catch {
    return ["camera_match", "capture_one_film", "film_portra_400"];
  }
}

function saveFavorites(ids: string[]): void {
  try {
    localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // ignore storage quota errors
  }
}

function getProfileAccentGradient(p: CameraProfileEntry): string {
  const id = p.id.toLowerCase();
  if (id === "camera_match") return "linear-gradient(90deg, #38bdf8, #818cf8)";
  if (id.includes("capture_one")) return "linear-gradient(90deg, #f59e0b, #fb7185)";
  if (id.includes("portra") || id.includes("gold")) return "linear-gradient(90deg, #fbbf24, #f97316)";
  if (id.includes("cinestill")) return "linear-gradient(90deg, #06b6d4, #ef4444)";
  if (id.includes("acros") || id.includes("mono") || id.includes("bw")) return "linear-gradient(90deg, #52525b, #e4e4e7)";
  if (id.includes("velvia") || id.includes("vivid")) return "linear-gradient(90deg, #22c55e, #3b82f6)";
  if (id.includes("classic_chrome") || id.includes("classic_neg")) return "linear-gradient(90deg, #14b8a6, #d97706)";
  if (id.startsWith("dcp:")) return "linear-gradient(90deg, #a855f7, #ec4899)";
  if (id.startsWith("icc:")) return "linear-gradient(90deg, #10b981, #06b6d4)";
  return "linear-gradient(90deg, #64748b, #94a3b8)";
}

interface ProfileBrowserModalProps {
  open: boolean;
  profiles: CameraProfileEntry[];
  activeProfileId: string;
  cameraModel?: string | null;
  cameraDefaultProfileId?: string | null;
  onSelectProfile: (profileId: string) => void;
  onHoverProfile: (profileId: string | null) => void;
  onImportProfile: () => void;
  onSetCameraDefault?: (profileId: string) => Promise<void> | void;
  onClose: () => void;
}

export const ProfileBrowserModal: React.FC<ProfileBrowserModalProps> = ({
  open,
  profiles,
  activeProfileId,
  cameraModel,
  cameraDefaultProfileId,
  onSelectProfile,
  onHoverProfile,
  onImportProfile,
  onSetCameraDefault,
  onClose,
}) => {
  const [search, setSearch] = useState("");
  const [activeGroup, setActiveGroup] = useState<string>("All");
  const [favorites, setFavorites] = useState<string[]>(() => loadFavorites());
  const [savingDefault, setSavingDefault] = useState(false);
  const [savedDefaultToast, setSavedDefaultToast] = useState(false);

  useEffect(() => {
    if (!open) {
      onHoverProfile(null);
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        onHoverProfile(null);
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      onHoverProfile(null);
    };
  }, [open, onClose, onHoverProfile]);

  const groups = useMemo(() => {
    const uniq = Array.from(new Set(profiles.map((p) => p.group)));
    return ["All", "★ Favorites", ...uniq];
  }, [profiles]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return profiles.filter((p) => {
      if (activeGroup === "★ Favorites" && !favorites.includes(p.id)) return false;
      if (activeGroup !== "All" && activeGroup !== "★ Favorites" && p.group !== activeGroup) return false;
      if (q && !p.name.toLowerCase().includes(q) && !p.group.toLowerCase().includes(q) && !p.id.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [profiles, activeGroup, favorites, search]);

  const groupedFiltered = useMemo(() => {
    const map = new Map<string, CameraProfileEntry[]>();
    for (const p of filtered) {
      const list = map.get(p.group) ?? [];
      list.push(p);
      map.set(p.group, list);
    }
    return Array.from(map.entries());
  }, [filtered]);

  if (!open) return null;

  const toggleFavorite = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    const next = favorites.includes(id) ? favorites.filter((x) => x !== id) : [...favorites, id];
    setFavorites(next);
    saveFavorites(next);
  };

  const activeEntry = profiles.find((p) => p.id === activeProfileId);
  const isAlreadyCameraDefault = Boolean(cameraModel && cameraDefaultProfileId === activeProfileId);

  return (
    <div
      style={{
        position: "fixed",
        top: 56,
        right: 12,
        bottom: 12,
        width: 340,
        zIndex: 1200,
        background: "var(--bg-1, #14171d)",
        border: "1px solid var(--border, #2a2f3a)",
        borderRadius: 10,
        boxShadow: "0 18px 48px rgba(0, 0, 0, 0.55)",
        display: "flex",
        flexDirection: "column",
        overflow: "hidden",
      }}
      onMouseLeave={() => onHoverProfile(null)}
    >
      {/* Header */}
      <div
        style={{
          padding: "10px 12px",
          borderBottom: "1px solid var(--border, #2a2f3a)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          background: "var(--bg-2, #1b2028)",
        }}
      >
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 12.5, fontWeight: 700, color: "var(--text-0, #f3f4f6)" }}>
            Profile Browser
          </div>
          <div style={{ fontSize: 10.5, color: "var(--text-2, #9ca3af)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            Hover to preview at 60fps{cameraModel ? ` · ${cameraModel}` : ""}
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <button
            className="btn"
            style={{ padding: "3px 8px", fontSize: 10.5 }}
            onClick={onImportProfile}
            title="Import Adobe .dcp or Capture One .icc / .icm camera profile"
          >
            + .dcp / .icc
          </button>
          <button
            className="btn"
            style={{ padding: "3px 7px", fontSize: 12, lineHeight: 1 }}
            onClick={() => {
              onHoverProfile(null);
              onClose();
            }}
            title="Close Profile Browser (Esc)"
          >
            ×
          </button>
        </div>
      </div>

      {/* Search & Group Filter Pills */}
      <div style={{ padding: "8px 10px", borderBottom: "1px solid var(--border, #2a2f3a)", display: "flex", flexDirection: "column", gap: 7 }}>
        <input
          type="text"
          className="input"
          placeholder="Search profiles (Portra, Capture One, Canon, .dcp, .icc)..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ width: "100%", fontSize: 11.5, padding: "5px 8px" }}
          autoFocus
        />
        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
          {groups.map((g) => {
            const selected = activeGroup === g;
            return (
              <button
                key={g}
                onClick={() => setActiveGroup(g)}
                style={{
                  padding: "2px 7px",
                  fontSize: 10.5,
                  borderRadius: 999,
                  border: selected ? "1px solid var(--accent, #38bdf8)" : "1px solid var(--border, #2a2f3a)",
                  background: selected ? "rgba(56, 189, 248, 0.16)" : "var(--bg-2, #1b2028)",
                  color: selected ? "var(--accent, #38bdf8)" : "var(--text-1, #cbd5e1)",
                  cursor: "pointer",
                }}
              >
                {g}
              </button>
            );
          })}
        </div>
      </div>

      {/* Profile List */}
      <div style={{ flex: 1, overflowY: "auto", padding: "8px 10px", display: "flex", flexDirection: "column", gap: 10 }}>
        {groupedFiltered.length === 0 ? (
          <div style={{ textAlign: "center", padding: "28px 12px", fontSize: 11.5, color: "var(--text-2, #9ca3af)" }}>
            No matching profiles found.
          </div>
        ) : (
          groupedFiltered.map(([group, list]) => (
            <div key={group} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <div
                style={{
                  fontSize: 10,
                  fontWeight: 700,
                  textTransform: "uppercase",
                  letterSpacing: 0.5,
                  color: "var(--text-2, #9ca3af)",
                  paddingLeft: 2,
                }}
              >
                {group} ({list.length})
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                {list.map((p) => {
                  const isActive = p.id === activeProfileId;
                  const isFav = favorites.includes(p.id);
                  const isCamDef = Boolean(cameraModel && cameraDefaultProfileId === p.id);
                  return (
                    <div
                      key={p.id}
                      onMouseEnter={() => onHoverProfile(p.id)}
                      onMouseLeave={() => onHoverProfile(null)}
                      onClick={() => onSelectProfile(p.id)}
                      style={{
                        position: "relative",
                        borderRadius: 7,
                        border: isActive
                          ? "1.5px solid var(--accent, #38bdf8)"
                          : "1px solid var(--border, #2a2f3a)",
                        background: isActive ? "rgba(56, 189, 248, 0.12)" : "var(--bg-2, #1b2028)",
                        cursor: "pointer",
                        overflow: "hidden",
                        transition: "border-color 0.12s ease, background 0.12s ease",
                      }}
                    >
                      <div style={{ height: 4, background: getProfileAccentGradient(p) }} />
                      <div style={{ padding: "6px 7px", display: "flex", flexDirection: "column", gap: 3 }}>
                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 4 }}>
                          <span
                            style={{
                              fontSize: 11,
                              fontWeight: isActive ? 700 : 500,
                              color: isActive ? "var(--text-0, #f8fafc)" : "var(--text-1, #e2e8f0)",
                              lineHeight: 1.25,
                              wordBreak: "break-word",
                            }}
                          >
                            {p.name}
                          </span>
                          <button
                            onClick={(e) => toggleFavorite(p.id, e)}
                            title={isFav ? "Remove from Favorites" : "Add to Favorites"}
                            style={{
                              background: "transparent",
                              border: "none",
                              padding: 0,
                              cursor: "pointer",
                              fontSize: 12,
                              lineHeight: 1,
                              color: isFav ? "#fbbf24" : "var(--text-2, #64748b)",
                              flexShrink: 0,
                            }}
                          >
                            {isFav ? "★" : "☆"}
                          </button>
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: 4, flexWrap: "wrap" }}>
                          {p.id.startsWith("dcp:") && (
                            <span style={{ fontSize: 9, padding: "1px 4px", borderRadius: 3, background: "rgba(168,85,247,0.2)", color: "#d8b4fe" }}>
                              DCP 3D
                            </span>
                          )}
                          {p.id.startsWith("icc:") && (
                            <span style={{ fontSize: 9, padding: "1px 4px", borderRadius: 3, background: "rgba(16,185,129,0.2)", color: "#6ee7b7" }}>
                              ICC/ICM
                            </span>
                          )}
                          {isCamDef && (
                            <span style={{ fontSize: 9, padding: "1px 4px", borderRadius: 3, background: "rgba(56,189,248,0.2)", color: "#7dd3fc" }}>
                              Default
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Footer: Set as Default for Camera */}
      <div
        style={{
          padding: "8px 10px",
          borderTop: "1px solid var(--border, #2a2f3a)",
          background: "var(--bg-2, #1b2028)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
        }}
      >
        <div style={{ minWidth: 0, fontSize: 10.5, color: "var(--text-2, #9ca3af)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          Active: <strong style={{ color: "var(--text-0, #f3f4f6)" }}>{activeEntry?.name ?? activeProfileId}</strong>
        </div>
        {cameraModel && onSetCameraDefault && (
          <button
            className="btn"
            disabled={savingDefault || isAlreadyCameraDefault}
            style={{
              padding: "3px 8px",
              fontSize: 10.5,
              flexShrink: 0,
              opacity: isAlreadyCameraDefault ? 0.7 : 1,
            }}
            onClick={async () => {
              setSavingDefault(true);
              try {
                await onSetCameraDefault(activeProfileId);
                setSavedDefaultToast(true);
                window.setTimeout(() => setSavedDefaultToast(false), 2000);
              } finally {
                setSavingDefault(false);
              }
            }}
            title={`Automatically apply "${activeEntry?.name ?? activeProfileId}" when importing RAW files from ${cameraModel}`}
          >
            {savedDefaultToast
              ? "✓ Saved Default"
              : isAlreadyCameraDefault
                ? "✓ Camera Default"
                : `Set Default (${cameraModel.split(" ").slice(-2).join(" ")})`}
          </button>
        )}
      </div>
    </div>
  );
};
