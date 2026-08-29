/** Convert browser float audio to little-endian PCM sample values for the worker. */
export function toPcm16(
  input: Float32Array,
  inputRate: number,
  outputRate: number,
): Int16Array {
  if (input.length === 0) return new Int16Array();
  const outputLength = Math.round((input.length * outputRate) / inputRate);
  const output = new Int16Array(outputLength);

  for (let index = 0; index < outputLength; index += 1) {
    const position = (index * inputRate) / outputRate;
    const lower = Math.floor(position);
    const upper = Math.min(lower + 1, input.length - 1);
    const fraction = position - lower;
    const sample = input[lower]! * (1 - fraction) + input[upper]! * fraction;
    output[index] = Math.max(
      -32768,
      Math.min(32767, Math.round(sample * 32768)),
    );
  }
  return output;
}
