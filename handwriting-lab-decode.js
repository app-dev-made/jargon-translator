/**
 * CTC prefix beam decoder for the experimental handwriting model.
 * Input values are log probabilities, shaped [frames, classes].
 * No dictionary or language-model substitutions are applied: names and
 * unusual words remain possible outputs rather than being rewritten.
 */
function logAdd(a, b) {
  if (a === -Infinity) return b;
  if (b === -Infinity) return a;
  const hi = Math.max(a, b);
  return hi + Math.log1p(Math.exp(-Math.abs(a - b)));
}

function total(beam) {
  return logAdd(beam.blank, beam.nonBlank);
}

export function beamDecode(data, frames, classes, beamWidth = 16) {
  if (!data || !Number.isInteger(frames) || frames < 1 ||
      !Number.isInteger(classes) || classes < 2 ||
      data.length < frames * classes) {
    throw new Error('Invalid handwriting model output.');
  }
  if (!Number.isInteger(beamWidth) || beamWidth < 1 || beamWidth > 64) {
    throw new Error('Invalid handwriting decoder configuration.');
  }

  let beams = new Map([['', { text: '', blank: 0, nonBlank: -Infinity }]]);

  for (let t = 0; t < frames; t++) {
    const next = new Map();
    const get = text => {
      let beam = next.get(text);
      if (!beam) {
        beam = { text, blank: -Infinity, nonBlank: -Infinity };
        next.set(text, beam);
      }
      return beam;
    };
    const offset = t * classes;
    for (const beam of beams.values()) {
      const prefixTotal = total(beam);
      const blank = data[offset] ?? -Infinity;
      const same = get(beam.text);
      same.blank = logAdd(same.blank, prefixTotal + blank);

      const last = beam.text.length ? beam.text.charCodeAt(beam.text.length - 1) - 31 : -1;
      for (let c = 1; c < classes; c++) {
        const probability = data[offset + c] ?? -Infinity;
        if (probability === -Infinity) continue;
        const character = String.fromCharCode(c + 31);
        if (c === last) {
          // Repeating the final character without an intervening blank
          // leaves the collapsed prefix unchanged.
          same.nonBlank = logAdd(same.nonBlank, beam.nonBlank + probability);
          // A repeated character is emitted only from a blank-ending path.
          const extended = get(beam.text + character);
          extended.nonBlank = logAdd(extended.nonBlank, beam.blank + probability);
        } else {
          const extended = get(beam.text + character);
          extended.nonBlank = logAdd(extended.nonBlank, prefixTotal + probability);
        }
      }
    }
    beams = new Map(
      [...next.entries()]
        .sort((a, b) => {
          const score = total(b[1]) - total(a[1]);
          return score || a[0].localeCompare(b[0]);
        })
        .slice(0, beamWidth)
    );
  }

  let best = null;
  let bestScore = -Infinity;
  for (const beam of beams.values()) {
    const score = total(beam);
    if (best === null || score > bestScore) {
      best = beam;
      bestScore = score;
    }
  }
  return best?.text ?? '';
}
