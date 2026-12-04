class HostProcessor extends AudioWorkletProcessor {
  offset = 0;
  block = new Float32Array(4096);
  process(inputs) {
    const channel = inputs[0]?.[0];
    if (channel) {
      for (const value of channel) {
        this.block[this.offset++] = value;
        if (this.offset === this.block.length) {
          this.port.postMessage(this.block, [this.block.buffer]);
          this.block = new Float32Array(4096);
          this.offset = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("host-pcm", HostProcessor);
