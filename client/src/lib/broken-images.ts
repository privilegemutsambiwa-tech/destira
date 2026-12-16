// A photo that fails to load (an expired link, a slow network dropping the
// request) must never show the browser's broken-image icon and its alt text
// over a card. One listener for the whole app: a failed <img> is marked and
// hidden (index.css, img[data-broken]), so whatever sits behind it shows
// instead: the card's gradient, an initial, the page. If the same element
// later loads a working src, the mark comes off.
export function initBrokenImages() {
  if (typeof document === "undefined") return;
  document.addEventListener(
    "error",
    (e) => {
      const el = e.target;
      if (el instanceof HTMLImageElement) el.setAttribute("data-broken", "");
    },
    true,
  );
  document.addEventListener(
    "load",
    (e) => {
      const el = e.target;
      if (el instanceof HTMLImageElement && el.hasAttribute("data-broken")) el.removeAttribute("data-broken");
    },
    true,
  );
}
