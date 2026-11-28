"""Phase 23: Self-Contained Mobile-First Client Proofing Web Gallery HTML Renderer."""

from __future__ import annotations

import html


def render_client_gallery_html(token: str, title: str, has_pin: bool, watermark_text: str) -> str:
    safe_title = html.escape(title or "Client Proofing Gallery")
    safe_wm = html.escape(watermark_text or "PROOF")
    safe_token = html.escape(token)
    pin_flag = "true" if has_pin else "false"
    return f"""<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>{safe_title} — AMEZI Proofing</title>
  <style>
    * {{ box-sizing: border-box; margin: 0; padding: 0; }}
    body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: #0f1115; color: #f3f4f6; min-height: 100vh; }}
    header {{ position: sticky; top: 0; z-index: 20; background: rgba(15,17,21,0.92); backdrop-filter: blur(10px); border-bottom: 1px solid #262a33; padding: 14px 18px; display: flex; justify-content: space-between; align-items: center; }}
    header h1 {{ font-size: 16px; font-weight: 600; }}
    header .meta {{ font-size: 12px; color: #9ca3af; }}
    .pin-gate {{ max-width: 340px; margin: 18vh auto; background: #181b22; border: 1px solid #2a2f3a; border-radius: 12px; padding: 24px; text-align: center; }}
    .pin-gate input {{ width: 100%; padding: 10px 12px; border-radius: 8px; border: 1px solid #374151; background: #0f1115; color: #fff; font-size: 16px; text-align: center; margin: 14px 0; }}
    .btn {{ background: #3b82f6; color: #fff; border: none; border-radius: 8px; padding: 9px 16px; font-size: 13px; font-weight: 600; cursor: pointer; }}
    .btn-ghost {{ background: #262a33; color: #e5e7eb; }}
    .grid {{ display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 12px; padding: 16px; }}
    .card {{ background: #171a21; border: 1px solid #262a33; border-radius: 10px; overflow: hidden; display: flex; flex-direction: column; }}
    .card.picked {{ border-color: #ef4444; box-shadow: 0 0 0 1px rgba(239,68,68,0.45); }}
    .thumb-wrap {{ position: relative; aspect-ratio: 4/3; background: #0b0d11; cursor: pointer; overflow: hidden; }}
    .thumb-wrap img {{ width: 100%; height: 100%; object-fit: cover; display: block; }}
    .wm {{ position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; pointer-events: none; font-size: 14px; font-weight: 700; letter-spacing: 2px; color: rgba(255,255,255,0.22); transform: rotate(-22deg); text-shadow: 0 1px 4px rgba(0,0,0,0.45); user-select: none; }}
    .card-body {{ padding: 10px; display: flex; flex-direction: column; gap: 8px; }}
    .row {{ display: flex; align-items: center; justify-content: space-between; gap: 6px; }}
    .fname {{ font-size: 11px; color: #9ca3af; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }}
    .fav-btn {{ background: #262a33; color: #d1d5db; border: none; border-radius: 6px; padding: 4px 10px; font-size: 12px; cursor: pointer; }}
    .fav-btn.active {{ background: #ef4444; color: #fff; }}
    .stars {{ display: inline-flex; gap: 2px; }}
    .star {{ background: none; border: none; color: #4b5563; font-size: 15px; cursor: pointer; padding: 0 1px; }}
    .star.on {{ color: #facc15; }}
    .note-input {{ width: 100%; background: #0f1115; border: 1px solid #2b303b; color: #f3f4f6; border-radius: 6px; padding: 6px 8px; font-size: 12px; }}
    .lightbox {{ position: fixed; inset: 0; background: rgba(0,0,0,0.92); z-index: 50; display: none; align-items: center; justify-content: center; flex-direction: column; padding: 16px; }}
    .lightbox.open {{ display: flex; }}
    .lightbox img {{ max-width: 94vw; max-height: 82vh; object-fit: contain; border-radius: 6px; }}
    .toast {{ position: fixed; bottom: 18px; right: 18px; background: #10b981; color: #fff; padding: 8px 14px; border-radius: 8px; font-size: 12px; font-weight: 600; opacity: 0; transition: opacity 0.2s; pointer-events: none; }}
    .toast.show {{ opacity: 1; }}
  </style>
</head>
<body>
  <header>
    <div>
      <h1>{safe_title}</h1>
      <div class="meta" id="summary">Loading gallery...</div>
    </div>
    <button class="btn btn-ghost" onclick="toggleFilterFav()" id="filterBtn">♥ Favorites Only</button>
  </header>

  <div id="pinGate" class="pin-gate" style="display:none;">
    <h2 style="font-size:16px;margin-bottom:6px;">Enter Gallery PIN</h2>
    <p style="font-size:12px;color:#9ca3af;">Protected by AMEZI Lumina Studio</p>
    <input id="pinInput" type="password" placeholder="PIN" onkeydown="if(event.key==='Enter') unlock()" />
    <div id="pinErr" style="color:#f87171;font-size:12px;margin-bottom:10px;"></div>
    <button class="btn" style="width:100%;" onclick="unlock()">Unlock Gallery</button>
  </div>

  <main class="grid" id="grid"></main>

  <div class="lightbox" id="lightbox" onclick="closeLb()">
    <div style="position:relative;" onclick="event.stopPropagation()">
      <img id="lbImg" src="" alt="" />
      <div class="wm" style="font-size:26px;">{safe_wm}</div>
    </div>
    <div style="margin-top:12px;display:flex;gap:10px;align-items:center;">
      <span id="lbName" style="font-size:13px;color:#d1d5db;"></span>
      <button class="btn btn-ghost" onclick="closeLb()">Close</button>
    </div>
  </div>
  <div class="toast" id="toast">Saved</div>

  <script>
    const TOKEN = "{safe_token}";
    const HAS_PIN = {pin_flag};
    const WM = "{safe_wm}";
    let pinCode = "";
    let allItems = [];
    let favOnly = false;

    function showToast(msg) {{
      const t = document.getElementById("toast");
      t.textContent = msg;
      t.classList.add("show");
      setTimeout(() => t.classList.remove("show"), 1600);
    }}

    async function loadItems() {{
      const q = pinCode ? `?pin=${{encodeURIComponent(pinCode)}}` : "";
      const res = await fetch(`/api/galleries/${{TOKEN}}/items${{q}}`);
      if (res.status === 403) {{
        document.getElementById("pinGate").style.display = "block";
        if (pinCode) document.getElementById("pinErr").textContent = "Invalid PIN. Please try again.";
        return;
      }}
      document.getElementById("pinGate").style.display = "none";
      const data = await res.json();
      allItems = data.items || [];
      render();
    }}

    function unlock() {{
      pinCode = document.getElementById("pinInput").value.trim();
      loadItems();
    }}

    function toggleFilterFav() {{
      favOnly = !favOnly;
      document.getElementById("filterBtn").style.background = favOnly ? "#ef4444" : "#262a33";
      render();
    }}

    async function sendFeedback(vcId, patch) {{
      const q = pinCode ? `?pin=${{encodeURIComponent(pinCode)}}` : "";
      const res = await fetch(`/api/galleries/${{TOKEN}}/feedback${{q}}`, {{
        method: "POST",
        headers: {{ "Content-Type": "application/json" }},
        body: JSON.stringify({{ itemId: vcId, ...patch }}),
      }});
      if (res.ok) {{
        const updated = await res.json();
        allItems = allItems.map(it => it.id === vcId ? {{ ...it, pickFlag: updated.pickFlag, rating: updated.rating, clientNote: updated.clientNote }} : it);
        render();
        showToast("Synced to Studio ✓");
      }}
    }}

    function openLb(id, name) {{
      const q = pinCode ? `?pin=${{encodeURIComponent(pinCode)}}` : "";
      document.getElementById("lbImg").src = `/api/galleries/${{TOKEN}}/image/${{id}}${{q}}`;
      document.getElementById("lbName").textContent = name;
      document.getElementById("lightbox").classList.add("open");
    }}
    function closeLb() {{ document.getElementById("lightbox").classList.remove("open"); }}

    function render() {{
      const favCount = allItems.filter(it => it.pickFlag === "pick").length;
      document.getElementById("summary").textContent = `${{allItems.length}} photos · ♥ ${{favCount}} selected`;
      const list = favOnly ? allItems.filter(it => it.pickFlag === "pick") : allItems;
      const q = pinCode ? `?pin=${{encodeURIComponent(pinCode)}}` : "";
      document.getElementById("grid").innerHTML = list.map(it => {{
        const isPick = it.pickFlag === "pick";
        const stars = [1,2,3,4,5].map(s => `<button class="star ${{it.rating >= s ? 'on' : ''}}" onclick="sendFeedback('${{it.id}}', {{ rating: ${{s}} }})">★</button>`).join("");
        const noteVal = (it.clientNote || "").replace(/"/g, "&quot;");
        return `
          <div class="card ${{isPick ? 'picked' : ''}}">
            <div class="thumb-wrap" onclick="openLb('${{it.id}}', '${{it.fileName}}')">
              <img src="/api/galleries/${{TOKEN}}/image/${{it.id}}${{q}}" loading="lazy" alt="${{it.fileName}}" />
              <div class="wm">${{WM}}</div>
            </div>
            <div class="card-body">
              <div class="row">
                <span class="fname">${{it.fileName}}</span>
                <button class="fav-btn ${{isPick ? 'active' : ''}}" onclick="sendFeedback('${{it.id}}', {{ pickFlag: '${{isPick ? 'unflagged' : 'pick'}}' }})">♥ ${{isPick ? 'Picked' : 'Pick'}}</button>
              </div>
              <div class="row">
                <div class="stars">${{stars}}</div>
              </div>
              <input class="note-input" placeholder="Retouch note (Enter to save)..." value="${{noteVal}}" onchange="sendFeedback('${{it.id}}', {{ clientNote: this.value }})" />
            </div>
          </div>`;
      }}).join("");
    }}

    if (HAS_PIN) {{
      document.getElementById("pinGate").style.display = "block";
    }} else {{
      loadItems();
    }}
  </script>
</body>
</html>"""
