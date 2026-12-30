// The language of the page. An address with a language, such as /de/contribute/, is always in that language. An English one
// leads on to the language that the person has chosen here before, or to the first one of the browser that the site has.
// The build puts this script and the links of the choice into the pages, see src/site-pages.mjs.

(() => {
  const STORED = "launch-sites-language";
  const { src, dataset } = document.currentScript;
  const languages = ["en", ...dataset.languages.split(" ")];
  const root = new URL("./", src).pathname;
  const query = new URLSearchParams(location.search);

  const readChoice = () => {
    try {
      return localStorage.getItem(STORED);
    } catch {
      return null;
    }
  };
  const wanted = [readChoice(), ...navigator.languages.map((tag) => tag.toLowerCase().split("-")[0])].find((code) => languages.includes(code));
  // With the link of an e-mail the page stays: it finishes the signing in.
  const isFixed = document.documentElement.lang !== "en" || query.has("language") || query.has("oobCode");
  if (!isFixed && wanted && wanted !== "en" && location.pathname.startsWith(root)) {
    location.replace(`${root}${wanted}/${location.pathname.slice(root.length)}${location.search}${location.hash}`);
  }

  document.addEventListener("click", ({ target }) => {
    const link = target.closest?.("#language a");
    if (!link) return;
    try {
      localStorage.setItem(STORED, link.hreflang);
    } catch {
      // Then the address alone says it.
    }
    // The place on the map stays.
    link.hash = location.hash;
  });
})();
