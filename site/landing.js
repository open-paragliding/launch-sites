// The copy button of the prompt. Without this script the button stays hidden and the text can be selected.
for (const button of document.querySelectorAll("button[data-copy]")) {
  const source = document.getElementById(button.dataset.copy);
  const status = button.closest("figure").querySelector("[role=status]");
  if (!navigator.clipboard) continue;
  button.hidden = false;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(source.textContent);
      button.textContent = "Copied";
      status.textContent = "The prompt is copied.";
    } catch {
      getSelection().selectAllChildren(source);
      status.textContent = "The prompt is selected: copy it with the keyboard.";
    }
    setTimeout(() => {
      button.textContent = "Copy";
    }, 2500);
  });
}
