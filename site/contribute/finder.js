// The field above the map that takes the name of a launch, its id or a position, with the results below it while one types.

import { readId } from "./form.js";
import { plural, t } from "./i18n.js";
import { isLikePosition, isNumberPair, positionProblem, readTypedPosition } from "./positions.js";
import { fold, MIN_LETTERS } from "./search.js";

const NOTHING_FOUND = t("No launch has this name. Is it missing? Find its place on the map and tap it there to add it.");

/**
 * @param elements `form`, its `input` and `list`, `said` for what a list cannot show, `problem` for a wrong position
 * @param search gives for a text a promise of the options, `{ name, detail, open }`
 * @param openPosition is called with a position
 */
export function finder({ form, input, list, said, problem }, { search, optionOfPosition }) {
  let options = [];
  let active = -1;
  /** The search for the text in the field. */
  let running = Promise.resolve();
  /** The newest search; an answer to an older one is not shown. */
  let newest = null;

  function say(text, isShown = false) {
    said.textContent = text;
    said.classList.toggle("hidden-text", !isShown);
  }
  function tellProblem(text) {
    problem.textContent = text;
    if (text) input.setAttribute("aria-invalid", "true");
    else input.removeAttribute("aria-invalid");
  }

  function mark(index) {
    active = index;
    for (const [at, item] of [...list.children].entries()) item.setAttribute("aria-selected", String(at === active));
    if (active < 0) input.removeAttribute("aria-activedescendant");
    else {
      input.setAttribute("aria-activedescendant", list.children[active].id);
      list.children[active].scrollIntoView({ block: "nearest" });
    }
  }

  function close() {
    // The person has left the search that still runs.
    if (newest) say("");
    newest = null;
    list.hidden = true;
    options = [];
    list.replaceChildren();
    input.setAttribute("aria-expanded", "false");
    mark(-1);
  }

  function open(index) {
    const option = options[index];
    close();
    say("");
    input.blur();
    option.open();
  }

  function show(next) {
    options = next;
    list.replaceChildren(...options.map(({ name, detail }, index) => {
      const item = document.createElement("li");
      item.id = `go-option-${index}`;
      item.setAttribute("role", "option");
      const [title, more] = [document.createElement("span"), document.createElement("span")];
      title.append(name);
      title.dir = "auto";
      more.append(detail ?? "");
      more.className = "detail";
      item.append(title, " ", more);
      item.addEventListener("click", () => open(index));
      return item;
    }));
    list.hidden = false;
    list.scrollTop = 0;
    input.setAttribute("aria-expanded", "true");
    // Enter opens the first one, so it is marked.
    mark(0);
  }

  async function update() {
    const text = input.value;
    tellProblem("");
    close();
    const place = readTypedPosition(text);
    if (place) {
      say("");
      show([optionOfPosition(place)]);
      return;
    }
    // Two numbers are no name, and what is wrong with them is said when the person has typed them.
    if (fold(text).length < MIN_LETTERS || isNumberPair(text) || /^\s*(?:https?|geo):/iu.test(text)) {
      say("");
      return;
    }
    say(t("Searching …"), true);
    const own = {};
    newest = own;
    const result = await search(text).catch(() => null);
    // The person has typed on, or has left the field.
    if (newest !== own) return;
    newest = null;
    if (result?.length > 0) {
      say(plural(result.length, "{count} result", "{count} results"));
      show(result);
      return;
    }
    // Half a position is no name that is missing.
    if (!result) say(t("The names of the launches could not be loaded. Try again."), true);
    else if (readId(text.trim())) say(t("No launch has this id."), true);
    else say(isLikePosition(text) ? "" : NOTHING_FOUND, true);
  }
  const start = () => {
    running = update();
  };

  input.addEventListener("input", start);
  input.addEventListener("click", () => {
    if (list.hidden && input.value !== "") start();
  });
  // A click on the list leaves the field where it is.
  list.addEventListener("mousedown", (event) => event.preventDefault());
  input.addEventListener("blur", close);
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      // The first press closes the list, the second empties the field.
      if (list.hidden) input.value = "";
      close();
      say("");
      tellProblem("");
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      const direction = event.key === "ArrowDown" ? 1 : -1;
      if (!list.hidden) mark((active + direction + options.length) % options.length);
      else if (input.value !== "") start();
    } else return;
    event.preventDefault();
  });
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const text = input.value;
    if (text.trim() === "") return;
    // The button takes the focus, and with it the list.
    if (list.hidden) {
      input.focus();
      start();
    }
    const asked = running;
    await asked;
    // The person has typed on, or has left the field and come back.
    if (running !== asked) return;
    if (active >= 0) open(active);
    else if (isLikePosition(text) && !readId(text.trim())) tellProblem(positionProblem(text).map((sentence) => t(sentence)).join(" "));
  });
}
