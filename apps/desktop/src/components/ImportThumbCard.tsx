import React, { useEffect, useRef, useState } from "react";
import { Image as ImageIcon } from "lucide-react";
import { studioApi } from "../api/client";

// Phase 160: Global 6-slot concurrency queue so opening 1,000+ photos never starves FastAPI!
const MAX_CONCURRENT = 6;
let activeCount = 0;
interface QueueEntry {
  url: string;
  start: () => void;
  cancelled: boolean;
}
const pendingQueue: QueueEntry[] = [];

function pumpQueue() {
  while (activeCount < MAX_CONCURRENT && pendingQueue.length > 0) {
    const entry = pendingQueue.shift()!;
    if (entry.cancelled) continue;
    activeCount++;
    entry.start();
  }
}

export function clearImportThumbQueue() {
  for (const e of pendingQueue) e.cancelled = true;
  pendingQueue.length = 0;
}

function enqueueThumb(url: string, onGrant: (release: () => void) => void): () => void {
  const entry: QueueEntry = {
    url,
    cancelled: false,
    start: () => {
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        activeCount = Math.max(0, activeCount - 1);
        pumpQueue();
      };
      onGrant(release);
    },
  };
  pendingQueue.push(entry);
  pumpQueue();
  return () => {
    entry.cancelled = true;
  };
}

interface ImportThumbCardProps {
  path: string;
  fileName: string;
}

export const ImportThumbCard: React.FC<ImportThumbCardProps> = ({ path, fileName }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [srcUrl, setSrcUrl] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);
  const releaseRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          io.disconnect();
        }
      },
      { rootMargin: "320px 0px" }
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!inView || failed || loaded) return;
    const baseUrl = studioApi.fsThumbUrl(path);
    const finalUrl = retryCount > 0 ? `${baseUrl}&r=${retryCount}` : baseUrl;
    const cancel = enqueueThumb(finalUrl, (release) => {
      releaseRef.current = release;
      setSrcUrl(finalUrl);
    });
    return () => {
      cancel();
      if (releaseRef.current) {
        releaseRef.current();
        releaseRef.current = null;
      }
    };
  }, [inView, path, retryCount, failed, loaded]);

  const handleLoad = () => {
    setLoaded(true);
    if (releaseRef.current) {
      releaseRef.current();
      releaseRef.current = null;
    }
  };

  const handleError = () => {
    if (releaseRef.current) {
      releaseRef.current();
      releaseRef.current = null;
    }
    if (retryCount < 2) {
      setSrcUrl(null);
      window.setTimeout(() => setRetryCount((c) => c + 1), 350 * (retryCount + 1));
    } else {
      setFailed(true);
    }
  };

  return (
    <div
      ref={boxRef}
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        position: "relative",
        background: "#0c0d10",
      }}
    >
      {!loaded && !failed && (
        <div
          style={{
            position: "absolute",
            inset: 0,
            background:
              "linear-gradient(110deg, #12141a 25%, #1c202a 45%, #12141a 65%)",
            backgroundSize: "220% 100%",
            animation: "ameziShimmer 1.25s ease-in-out infinite",
          }}
        />
      )}
      {failed && (
        <ImageIcon size={22} style={{ color: "rgba(148,163,184,0.4)" }} />
      )}
      {srcUrl && !failed && (
        <img
          src={srcUrl}
          alt={fileName}
          decoding="async"
          onLoad={handleLoad}
          onError={handleError}
          style={{
            maxWidth: "100%",
            maxHeight: "100%",
            objectFit: "contain",
            opacity: loaded ? 1 : 0,
            transition: "opacity 160ms ease-out",
          }}
        />
      )}
    </div>
  );
};
