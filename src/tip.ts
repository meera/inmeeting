// The guidance overlay page: shows whichever line the main process sends.
import "./bridge";

window.inmeeting.onTip((text) => {
  const line = document.getElementById("tip");
  if (line) line.textContent = text;
});
