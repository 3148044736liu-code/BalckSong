class TideRecorder extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.buffer = new Int16Array(options?.processorOptions?.liveASR ? 32000 : 160000);
    this.used = 0;
    this.seq = 0;
    this.first = 0;
    this.closed = false;
    this.energy = 0;
    this.meterCount = 0;
    this.port.onmessage = (event) => {
      if (event.data === "stop") {
        this.flush();
        this.closed = true;
        this.port.postMessage({ type: "stopped" });
      }
    };
  }
  flush() {
    if (!this.used) return;
    const pcm = this.buffer.slice(0, this.used);
    this.port.postMessage(
      {
        type: "chunk",
        seq: this.seq++,
        frame: this.first,
        rate: sampleRate,
        pcm: pcm.buffer,
      },
      [pcm.buffer],
    );
    this.used = 0;
  }
  process(inputs) {
    if (this.closed) return false;
    const channels = inputs[0] ?? [];
    const channel = channels[0];
    if (!channel?.length) {
      this.flush();
      return true;
    }
    for (let i = 0; i < channel.length; i++) {
      if (!this.used) this.first = currentFrame + i;
      const mixed =
        channels.reduce((sum, c) => sum + (c[i] ?? 0), 0) / channels.length;
      const value = Math.max(-1, Math.min(1, mixed));
      this.buffer[this.used++] = Math.round(
        value * (value < 0 ? 32768 : 32767),
      );
      this.energy += value * value;
      this.meterCount++;
      if (this.used === this.buffer.length) this.flush();
    }
    if (this.meterCount >= 3200) {
      this.port.postMessage({
        type: "level",
        value: Math.sqrt(this.energy / this.meterCount),
      });
      this.energy = 0;
      this.meterCount = 0;
    }
    return true;
  }
}
registerProcessor("tide-recorder", TideRecorder);
