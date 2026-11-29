// Downsamples whatever the device gives us (44.1/48 kHz) to 16 kHz mono
// and ships ~256 ms blocks to the main thread.
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.pos = 0;
    this.acc = 0; this.n = 0;
    this.out = new Float32Array(4096);
    this.o = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input.length) return true;
    const len = input[0].length;
    for (let i = 0; i < len; i++) {
      let v = 0;
      for (let c = 0; c < input.length; c++) v += input[c][i];
      v /= input.length;
      // box filter + decimate: average the samples that fall in each 16 kHz slot
      this.acc += v; this.n++;
      this.pos += 1;
      if (this.pos >= this.ratio) {
        this.pos -= this.ratio;
        this.out[this.o++] = this.acc / this.n;
        this.acc = 0; this.n = 0;
        if (this.o === this.out.length) {
          this.port.postMessage(this.out, [this.out.buffer]);
          this.out = new Float32Array(4096);
          this.o = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("capture-16k", Capture);
