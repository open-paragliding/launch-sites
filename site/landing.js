// A click on the map opens the contribution page at that place. Without this script, and for the keyboard, the map
// is a plain link to that page.
for (const link of document.querySelectorAll("a[data-zoom]")) {
  const picture = link.querySelector("img");
  link.addEventListener("click", (event) => {
    // A key press gives no place.
    if (event.target !== picture || event.detail === 0) return;
    const box = picture.getBoundingClientRect();
    const [top, bottom] = [Number(link.dataset.top), Number(link.dataset.bottom)];
    // Miller's projection, as the build draws it.
    const height = top - ((event.clientY - box.top) / box.height) * (top - bottom);
    const lat = ((2.5 * Math.atan(Math.exp(0.8 * height)) - 0.625 * Math.PI) * 180) / Math.PI;
    const lon = ((event.clientX - box.left) / box.width) * 360 - 180;
    link.hash = `map=${link.dataset.zoom}/${lat.toFixed(3)}/${lon.toFixed(3)}`;
  });
}
