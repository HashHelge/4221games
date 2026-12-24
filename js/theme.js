// Hell/Dunkel-Umschalter für alle Seiten. Wird im <head> geladen (kein Modul),
// damit beim Laden nichts aufblitzt. Ohne Auswahl gilt die Systemeinstellung.
(function () {
  var KEY = "4221-theme";
  var root = document.documentElement;
  // Pfad zu snow.js aus dem eigenen Skript ableiten (funktioniert auch in Unterordnern auf GitHub Pages)
  var SELF = (document.currentScript && document.currentScript.src) || "js/theme.js";
  var SNOW_URL = SELF.replace(/theme\.js(\?.*)?$/, "snow.js");
  var MSG_URL = SELF.replace(/theme\.js(\?.*)?$/, "messages.js");
  var saved = null;
  try { saved = localStorage.getItem(KEY); } catch (e) {}
  if (saved === "light" || saved === "dark") root.setAttribute("data-theme", saved);

  function current() {
    var t = root.getAttribute("data-theme");
    if (t) return t;
    return window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
  }

  var SUN = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4.5"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>';
  var MOON = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20.5 14.5A8.5 8.5 0 0 1 9.5 3.5a8.5 8.5 0 1 0 11 11z"/></svg>';

  function paint(btn) {
    var dark = current() === "dark";
    btn.innerHTML = dark ? SUN : MOON;
    btn.setAttribute("aria-label", dark ? "Hellen Modus einschalten" : "Dunklen Modus einschalten");
    btn.title = dark ? "Heller Modus" : "Dunkler Modus";
  }

  function init() {
    var btns = document.querySelectorAll("[data-theme-toggle]");
    btns.forEach(function (b) {
      paint(b);
      b.addEventListener("click", function () {
        var next = current() === "dark" ? "light" : "dark";
        root.setAttribute("data-theme", next);
        try { localStorage.setItem(KEY, next); } catch (e) {}
        btns.forEach(paint);
      });
    });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // Schneeflocken (an/aus im Admin-Tool). Als Modul nachgeladen, damit sie auf jeder Seite erscheinen.
  function loadExtras() {
    import(SNOW_URL).catch(function () {});
    import(MSG_URL).catch(function () {});   // Admin-Popup-Nachrichten
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", loadExtras);
  else loadExtras();
})();
