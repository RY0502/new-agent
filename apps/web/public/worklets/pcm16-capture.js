/**
 * AudioWorklet: microphone Float32 audio -> 16-bit little-endian PCM at a target rate.
 *
 * The AudioContext runs at the device's native rate (44.1/48 kHz; Safari and Firefox do
 * not reliably honour a custom AudioContext sampleRate for microphone streams), so this
 * processor downsamples with a simple box filter (averaging) to processorOptions.targetRate
 * and posts ~chunkMs-sized ArrayBuffers to the main thread.
 */
class Pcm16Capture extends AudioWorkletProcessor {
  constructor(options) {
    super();
    const opts = (options && options.processorOptions) || {};
    const targetRate = Math.min(opts.targetRate || 16000, sampleRate);
    this.ratio = sampleRate / targetRate;
    this.chunkSamples = Math.max(1, Math.round((targetRate * (opts.chunkMs || 100)) / 1000));
    this.buffer = new Int16Array(this.chunkSamples);
    this.length = 0;
    this.acc = 0;
    this.count = 0;
    this.phase = 0;
  }

  push(sample) {
    const s = Math.max(-1, Math.min(1, sample));
    this.buffer[this.length++] = s < 0 ? s * 0x8000 : s * 0x7fff;
    if (this.length === this.chunkSamples) {
      this.port.postMessage(this.buffer.buffer, [this.buffer.buffer]);
      this.buffer = new Int16Array(this.chunkSamples);
      this.length = 0;
    }
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i++) {
      this.acc += channel[i];
      this.count++;
      this.phase += 1;
      if (this.phase >= this.ratio) {
        this.push(this.acc / this.count);
        this.phase -= this.ratio;
        this.acc = 0;
        this.count = 0;
      }
    }
    return true;
  }
}

registerProcessor("pcm16-capture", Pcm16Capture);
