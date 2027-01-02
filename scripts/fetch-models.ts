// Fetches the two speech models that come inside the installer into models/. Each one
// is checked against its fingerprint. A model that is already there is left alone.
import { downloadModel, initModels, listModels } from "../src/models";

initModels({ inApp: "models", downloaded: "models" });
for (const id of ["parakeet", "whisper-small"]) {
  if (listModels().find((model) => model.id === id)?.state === "ready") continue;
  console.log(`Fetching ${id}...`);
  await downloadModel(id, () => {});
}
console.log("Models:", listModels().map((model) => `${model.name} ${model.state}`).join(", "));
