/* Lucira "Document" side panel.
 * Adds a small "Document" tab on the left edge of a dashboard. Clicking it slides
 * open a panel showing the dashboard's data-source document; X, Esc or a click on
 * the dimmed dashboard closes it.
 *
 * Use: <script src="/static/lucira-doc-panel.js" data-doc="/static/doc.html" defer></script>
 * data-doc is the URL of the document page (same site, so it stays behind the dashboard's login).
 */
(function () {
  var me = document.currentScript;
  var DOC = (me && me.getAttribute("data-doc")) || "/static/doc.html";
  if (window.top !== window.self) return; // do not add the tab inside embedded copies

  var css =
    "#ldp-tab{position:fixed;left:0;top:50%;transform:translateY(-50%);z-index:2147483000;" +
    "writing-mode:vertical-rl;rotate:180deg;background:#7A5754;color:#FFF8F0;border:0;cursor:pointer;" +
    "font:600 12px/1 'Segoe UI',Calibri,Arial,sans-serif;letter-spacing:.06em;padding:14px 7px;" +
    "border-radius:0 8px 8px 0;box-shadow:2px 2px 10px rgba(0,0,0,.25);display:flex;align-items:center;gap:6px}" +
    "#ldp-tab:hover{background:#5E423F}" +
    "#ldp-tab svg{rotate:90deg}" +
    "#ldp-dim{position:fixed;inset:0;background:rgba(30,20,18,.35);z-index:2147483001;opacity:0;pointer-events:none;transition:opacity .2s}" +
    "#ldp-panel{position:fixed;top:0;left:0;bottom:0;width:min(760px,94vw);background:#FFFCFA;z-index:2147483002;" +
    "transform:translateX(-102%);transition:transform .25s ease;box-shadow:6px 0 28px rgba(0,0,0,.3);display:flex;flex-direction:column}" +
    "#ldp-head{display:flex;align-items:center;gap:10px;padding:10px 12px 10px 18px;background:#7A5754;color:#FFF8F0;" +
    "font:600 14px 'Segoe UI',Calibri,Arial,sans-serif}" +
    "#ldp-head span{flex:1}" +
    "#ldp-head a,#ldp-head button{color:#FFF8F0;background:transparent;border:1px solid rgba(255,248,240,.45);border-radius:6px;" +
    "font:500 12px 'Segoe UI',Calibri,Arial,sans-serif;padding:5px 10px;cursor:pointer;text-decoration:none}" +
    "#ldp-head button{font-size:16px;line-height:1;padding:3px 9px}" +
    "#ldp-frame{flex:1;border:0;width:100%;background:#FFFCFA}" +
    "html.ldp-open #ldp-dim{opacity:1;pointer-events:auto}" +
    "html.ldp-open #ldp-panel{transform:none}" +
    "html.ldp-open #ldp-tab{display:none}" +
    "@media print{#ldp-tab,#ldp-dim,#ldp-panel{display:none!important}}";

  function init() {
    var st = document.createElement("style");
    st.textContent = css;
    document.head.appendChild(st);

    var tab = document.createElement("button");
    tab.id = "ldp-tab";
    tab.type = "button";
    tab.title = "Read this dashboard's document";
    tab.innerHTML =
      '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"/><path d="M14 3v6h6M8 13h8M8 17h6"/></svg>Document';

    var dim = document.createElement("div");
    dim.id = "ldp-dim";

    var panel = document.createElement("aside");
    panel.id = "ldp-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "Dashboard document");
    panel.innerHTML =
      '<div id="ldp-head"><span>Dashboard document</span>' +
      '<a href="' + DOC + '" target="_blank" rel="noopener">Open in new tab</a>' +
      '<button type="button" aria-label="Close">&times;</button></div>';

    var frame = null;
    function open() {
      if (!frame) {
        frame = document.createElement("iframe");
        frame.id = "ldp-frame";
        frame.title = "Dashboard document";
        frame.src = DOC;
        panel.appendChild(frame);
      }
      document.documentElement.classList.add("ldp-open");
    }
    function close() {
      document.documentElement.classList.remove("ldp-open");
    }
    tab.addEventListener("click", open);
    dim.addEventListener("click", close);
    panel.querySelector("button").addEventListener("click", close);
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape") close();
    });

    document.body.appendChild(tab);
    document.body.appendChild(dim);
    document.body.appendChild(panel);
    if (location.hash === "#document") open(); // shareable link straight to the document
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
