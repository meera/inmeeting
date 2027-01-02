// Runs on the sound thread. It takes one sound as it is recorded, brings it down to the
// 16,000 samples a second that speech models want, and hands it to the page ten times a
// second as 16-bit numbers. The page passes each piece on to be written to a file.
//
// Bringing the rate down: each output sample is the average of the input samples that
// fall inside it. That is enough for speech, and it keeps high sounds from folding back.
class Pcm extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000;
    this.phase = 0; // How far into the current output sample we are, in input samples.
    this.sum = 0;
    this.count = 0;
    this.out = new Int16Array(1600);
    this.at = 0;
  }

  process(inputs) {
    // A source that is quiet can arrive with no channels. It still counts as time, so
    // the file stays in step with the video.
    const channels = inputs[0] ?? [];
    const frames = channels[0]?.length ?? 128;
    for (let i = 0; i < frames; i++) {
      let sample = 0;
      for (const channel of channels) sample += channel[i];
      this.sum += channels.length > 0 ? sample / channels.length : 0;
      this.count += 1;
      this.phase += 1;
      if (this.phase >= this.step) {
        const value = Math.max(-1, Math.min(1, this.sum / this.count));
        this.out[this.at++] = Math.round(value * 32767);
        this.phase -= this.step;
        this.sum = 0;
        this.count = 0;
        if (this.at === this.out.length) {
          this.port.postMessage(this.out.buffer.slice(0));
          this.at = 0;
        }
      }
    }
    return true;
  }
}

registerProcessor("pcm", Pcm);
