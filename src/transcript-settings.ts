// The Transcripts part of Settings: on or off, which model, and the spoken language.
import "./bridge";
import type { ModelInfo } from "./bridge";

const api = window.inmeeting;
const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const auto = el<HTMLInputElement>("transcript-auto");
const list = el<HTMLUListElement>("models");
const language = el<HTMLSelectElement>("transcript-language");

let chosen = "";

const LANGUAGES = [
  ["", "Find it by itself"],
  ["en", "English"],
  ["es", "Spanish"],
  ["fr", "French"],
  ["de", "German"],
  ["it", "Italian"],
  ["pt", "Portuguese"],
  ["nl", "Dutch"],
  ["hi", "Hindi"],
  ["mr", "Marathi"],
  ["ar", "Arabic"],
  ["zh", "Chinese"],
  ["ja", "Japanese"],
  ["ko", "Korean"],
  ["ru", "Russian"],
] as const;

function draw(models: ModelInfo[]) {
  list.replaceChildren(
    ...models.map((model) => {
      const ready = model.state === "ready";
      const row = document.createElement("li");
      row.className = "flex min-h-14 items-center gap-4 py-3";
      const radio = document.createElement("input");
      radio.type = "radio";
      radio.name = "model";
      radio.className = "size-6 shrink-0 accent-jay-light";
      radio.checked = model.id === chosen;
      radio.disabled = !ready;
      radio.setAttribute("aria-label", model.name);
      radio.addEventListener("change", async () => {
        chosen = model.id;
        await api.setTranscriptSettings({ model: model.id });
      });
      const text = document.createElement("span");
      text.className = "min-w-0 flex-1";
      const name = document.createElement("span");
      name.className = "block text-lg font-semibold";
      name.textContent = model.name;
      const about = document.createElement("span");
      about.className = "block text-base text-mist";
      about.textContent = ready || model.megabytes === 0 ? model.about : `${model.about} Downloads once: ${model.megabytes} MB.`;
      text.append(name, about);
      row.append(radio, text);

      if (ready) {
        const state = document.createElement("span");
        state.className = "text-base font-bold whitespace-nowrap text-jay-light";
        state.textContent = model.inApp ? "In the app" : "Ready";
        row.append(state);
      } else if (model.state === "downloading") {
        const state = document.createElement("span");
        state.className = "text-base whitespace-nowrap text-mist";
        state.textContent = `Downloading, ${model.percent}%`;
        row.append(state);
      } else {
        const button = document.createElement("button");
        button.className = "h-11 rounded-[10px] border border-navy-edge px-4 text-sm font-semibold hover:bg-brand";
        button.textContent = "Download";
        button.addEventListener("click", () => void api.downloadModel(model.id));
        row.append(button);
      }
      return row;
    }),
  );
}

export async function loadTranscriptSettings() {
  const settings = await api.getTranscriptSettings();
  chosen = settings.model;
  auto.checked = settings.auto;
  language.value = settings.language;
  draw(await api.listModels());
}

language.replaceChildren(
  ...LANGUAGES.map(([code, name]) => {
    const option = document.createElement("option");
    option.value = code;
    option.textContent = name;
    return option;
  }),
);
auto.addEventListener("change", () => void api.setTranscriptSettings({ auto: auto.checked }));
language.addEventListener("change", () => void api.setTranscriptSettings({ language: language.value }));
api.onModels(draw);
