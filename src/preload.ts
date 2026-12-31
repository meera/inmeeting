import { contextBridge, ipcRenderer } from "electron";
import type { Bridge } from "./bridge";

const bridge: Bridge = {
  permissions: () => ipcRenderer.invoke("permissions"),
  askMicrophone: () => ipcRenderer.invoke("ask-microphone"),
  largestScreen: () => ipcRenderer.invoke("largest-screen"),
  captureMode: (mode) => ipcRenderer.invoke("capture-mode", mode),
  startFile: (extension) => ipcRenderer.invoke("file-start", extension),
  writeChunk: (chunk) => ipcRenderer.send("file-chunk", chunk),
  finishFile: (durationSeconds) => ipcRenderer.invoke("file-finish", durationSeconds),
  listRecordings: () => ipcRenderer.invoke("recordings-list"),
  saveImages: (id, poster, thumb, sizes) => ipcRenderer.invoke("recording-images", id, poster, thumb, sizes),
  getAutoRecord: () => ipcRenderer.invoke("auto-record-get"),
  setAutoRecord: (on) => ipcRenderer.invoke("auto-record-set", on),
  getTips: () => ipcRenderer.invoke("tips-get"),
  saveTips: (tips) => ipcRenderer.invoke("tips-save", tips),
  onTip: (listener) => void ipcRenderer.on("tip-text", (_event, text: string) => listener(text)),
  deleteRecording: (id) => ipcRenderer.invoke("recording-delete", id),
  setDuration: (id, seconds) => ipcRenderer.invoke("recording-duration", id, seconds),
  setView: (view) => ipcRenderer.invoke("view-set", view),
  pledgeAccepted: () => ipcRenderer.invoke("pledge-accepted"),
  openPledge: () => ipcRenderer.invoke("pledge-open"),
  acceptPledge: () => ipcRenderer.invoke("pledge-accept"),
  showTip: (visible) => ipcRenderer.invoke("tip-show", visible),
  quit: () => ipcRenderer.send("quit"),
};

contextBridge.exposeInMainWorld("inmeeting", bridge);
