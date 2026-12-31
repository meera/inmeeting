// The "Your tips" screen: the user writes the lines they want to see during a meeting.
import "./bridge";

const api = window.inmeeting;
const text = document.getElementById("tips-text") as HTMLTextAreaElement;
const saved = document.getElementById("tips-saved") as HTMLElement;

export async function loadTips() {
  text.value = (await api.getTips()).join("\n");
  saved.textContent = "";
}

document.getElementById("tips-save")?.addEventListener("click", async () => {
  const kept = await api.saveTips(text.value.split("\n"));
  text.value = kept.join("\n");
  saved.textContent = kept.length === 1 ? "Saved 1 tip." : `Saved ${kept.length} tips.`;
});
