type EcSpec = { ecPerBlock: number; blocks: number[] };

const EC_M: Record<number, EcSpec> = {
  1: { ecPerBlock: 10, blocks: [16] },
  2: { ecPerBlock: 16, blocks: [28] },
  3: { ecPerBlock: 26, blocks: [44] },
  4: { ecPerBlock: 18, blocks: [32, 32] },
  5: { ecPerBlock: 24, blocks: [43, 43] },
  6: { ecPerBlock: 16, blocks: [27, 27, 27, 27] },
  7: { ecPerBlock: 18, blocks: [31, 31, 31, 31] },
  8: { ecPerBlock: 22, blocks: [38, 38, 39, 39] },
  9: { ecPerBlock: 22, blocks: [36, 36, 36, 37, 37] },
  10: { ecPerBlock: 26, blocks: [43, 43, 43, 43, 44] },
};

const ALIGNMENT: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
};

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let value = 1;
  for (let i = 0; i < 255; i += 1) {
    EXP[i] = value;
    LOG[value] = i;
    value <<= 1;
    if (value & 0x100) value ^= 0x11d;
  }
  for (let i = 255; i < 512; i += 1) EXP[i] = EXP[i - 255];
}

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return EXP[LOG[a] + LOG[b]];
}

function rsGenerator(degree: number): number[] {
  let poly = [1];
  for (let i = 0; i < degree; i += 1) {
    const next = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j += 1) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], EXP[i]);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data: readonly number[], degree: number): number[] {
  const gen = rsGenerator(degree);
  const rem = [...data, ...new Array<number>(degree).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const coef = rem[i];
    if (coef === 0) continue;
    for (let j = 1; j <= degree; j += 1) {
      rem[i + j] ^= gfMul(gen[j], coef);
    }
  }
  return rem.slice(data.length);
}

function getBit(value: number, index: number): boolean {
  return ((value >>> index) & 1) !== 0;
}

export type QrCode = {
  version: number;
  size: number;
  modules: boolean[][];
};

export function encodeQr(text: string, options: { mask?: number } = {}): QrCode {
  const bytes = Buffer.from(text, 'utf8');
  let version = 0;
  let spec: EcSpec | null = null;
  for (let candidate = 1; candidate <= 10; candidate += 1) {
    const candidateSpec = EC_M[candidate];
    const dataCodewords = candidateSpec.blocks.reduce((sum, size) => sum + size, 0);
    const countBits = candidate <= 9 ? 8 : 16;
    const capacityBits = dataCodewords * 8;
    const neededBits = 4 + countBits + bytes.length * 8;
    if (neededBits <= capacityBits) {
      version = candidate;
      spec = candidateSpec;
      break;
    }
  }
  if (!spec) throw new Error('QR text is too long');
  const dataCodewords = spec.blocks.reduce((sum, size) => sum + size, 0);
  const bits: number[] = [];
  const pushBits = (value: number, count: number) => {
    for (let i = count - 1; i >= 0; i -= 1) bits.push((value >>> i) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const byte of bytes) pushBits(byte, 8);
  const capacityBits = dataCodewords * 8;
  for (let i = 0; i < 4 && bits.length < capacityBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const dataBytes: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j += 1) byte = (byte << 1) | bits[i + j];
    dataBytes.push(byte);
  }
  for (let pad = 0; dataBytes.length < dataCodewords; pad += 1) {
    dataBytes.push(pad % 2 === 0 ? 0xec : 0x11);
  }
  const blocks: number[][] = [];
  const ecBlocks: number[][] = [];
  let offset = 0;
  for (const blockSize of spec.blocks) {
    const block = dataBytes.slice(offset, offset + blockSize);
    offset += blockSize;
    blocks.push(block);
    ecBlocks.push(rsRemainder(block, spec.ecPerBlock));
  }
  const finalBytes: number[] = [];
  const maxData = Math.max(...spec.blocks);
  for (let i = 0; i < maxData; i += 1) {
    for (const block of blocks) {
      if (i < block.length) finalBytes.push(block[i]);
    }
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) finalBytes.push(block[i]);
  }

  const size = 17 + version * 4;
  const modules: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const setFunction = (x: number, y: number, dark: boolean) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    modules[y][x] = dark;
    isFunction[y][x] = true;
  };

  for (const [ox, oy] of [
    [0, 0],
    [size - 7, 0],
    [0, size - 7],
  ] as const) {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const x = ox + dx;
        const y = oy + dy;
        if (x < 0 || y < 0 || x >= size || y >= size) continue;
        const inside = dx >= 0 && dx <= 6 && dy >= 0 && dy <= 6;
        const dark =
          inside &&
          (dx === 0 || dx === 6 || dy === 0 || dy === 6 || (dx >= 2 && dx <= 4 && dy >= 2 && dy <= 4));
        setFunction(x, y, dark);
      }
    }
  }
  for (let i = 8; i < size - 8; i += 1) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }
  const centers = ALIGNMENT[version];
  for (const cy of centers) {
    for (const cx of centers) {
      const overlapsFinder =
        (cx <= 8 && cy <= 8) || (cx <= 8 && cy >= size - 9) || (cx >= size - 9 && cy <= 8);
      if (overlapsFinder) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const dark = Math.max(Math.abs(dx), Math.abs(dy)) !== 1;
          setFunction(cx + dx, cy + dy, dark);
        }
      }
    }
  }
  const drawFormat = (mask: number) => {
    const data = (0b00 << 3) | mask;
    let rem = data;
    for (let i = 0; i < 10; i += 1) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bitsValue = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i += 1) setFunction(8, i, getBit(bitsValue, i));
    setFunction(8, 7, getBit(bitsValue, 6));
    setFunction(8, 8, getBit(bitsValue, 7));
    setFunction(7, 8, getBit(bitsValue, 8));
    for (let i = 9; i < 15; i += 1) setFunction(14 - i, 8, getBit(bitsValue, i));
    for (let i = 0; i < 8; i += 1) setFunction(size - 1 - i, 8, getBit(bitsValue, i));
    for (let i = 8; i < 15; i += 1) setFunction(8, size - 15 + i, getBit(bitsValue, i));
    setFunction(8, size - 8, true);
  };
  drawFormat(0);
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i += 1) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bitsValue = (version << 12) | rem;
    for (let i = 0; i < 18; i += 1) {
      const bit = getBit(bitsValue, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, bit);
      setFunction(b, a, bit);
    }
  }

  let bitIndex = 0;
  const totalBits = finalBytes.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert += 1) {
      for (let j = 0; j < 2; j += 1) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (isFunction[y][x]) continue;
        if (bitIndex < totalBits) {
          modules[y][x] = getBit(finalBytes[bitIndex >>> 3], 7 - (bitIndex & 7));
          bitIndex += 1;
        } else {
          modules[y][x] = false;
        }
      }
    }
  }

  const maskFn = (mask: number, x: number, y: number): boolean => {
    switch (mask) {
      case 0:
        return (x + y) % 2 === 0;
      case 1:
        return y % 2 === 0;
      case 2:
        return x % 3 === 0;
      case 3:
        return (x + y) % 3 === 0;
      case 4:
        return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0;
      case 5:
        return ((x * y) % 2) + ((x * y) % 3) === 0;
      case 6:
        return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
      default:
        return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
    }
  };

  const applyMask = (mask: number, invert: boolean) => {
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        if (isFunction[y][x]) continue;
        if (maskFn(mask, x, y)) modules[y][x] = invert ? !modules[y][x] : !modules[y][x];
      }
    }
  };

  const finderPatterns = (history: number[]): number => {
    const n = history[1];
    const core = n > 0 && history[2] === n && history[3] === n * 3 && history[4] === n && history[5] === n;
    return (
      (core && history[0] >= n * 4 && history[6] >= n ? 1 : 0) +
      (core && history[6] >= n * 4 && history[0] >= n ? 1 : 0)
    );
  };
  const addHistory = (history: number[], run: number) => {
    if (history[0] === 0) run += size;
    history.pop();
    history.unshift(run);
  };
  const terminateAndCount = (runColor: boolean, run: number, history: number[]): number => {
    let length = run;
    if (runColor) {
      addHistory(history, length);
      length = 0;
    }
    length += size;
    addHistory(history, length);
    return finderPatterns(history);
  };
  const penalty = (): number => {
    let score = 0;
    const scanLine = (get: (index: number) => boolean) => {
      let runColor = false;
      let runLength = 0;
      const history = [0, 0, 0, 0, 0, 0, 0];
      for (let i = 0; i < size; i += 1) {
        const color = get(i);
        if (color === runColor) {
          runLength += 1;
          if (runLength === 5) score += 3;
          else if (runLength > 5) score += 1;
        } else {
          addHistory(history, runLength);
          if (!runColor) score += finderPatterns(history) * 40;
          runColor = color;
          runLength = 1;
        }
      }
      score += terminateAndCount(runColor, runLength, history) * 40;
    };
    for (let y = 0; y < size; y += 1) scanLine((x) => modules[y][x]);
    for (let x = 0; x < size; x += 1) scanLine((y) => modules[y][x]);
    for (let y = 0; y < size - 1; y += 1) {
      for (let x = 0; x < size - 1; x += 1) {
        const color = modules[y][x];
        if (color === modules[y][x + 1] && color === modules[y + 1][x] && color === modules[y + 1][x + 1]) {
          score += 3;
        }
      }
    }
    let dark = 0;
    for (const row of modules) for (const cell of row) if (cell) dark += 1;
    const total = size * size;
    const k = Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1;
    score += k * 10;
    return score;
  };

  let bestMask = 0;
  let bestPenalty = Infinity;
  for (let mask = 0; mask < 8; mask += 1) {
    applyMask(mask, true);
    drawFormat(mask);
    const score = penalty();
    if (score < bestPenalty) {
      bestPenalty = score;
      bestMask = mask;
    }
    applyMask(mask, true);
  }
  if (options.mask !== undefined) bestMask = options.mask;
  applyMask(bestMask, true);
  drawFormat(bestMask);
  return { version, size, modules };
}

export function renderQrTerminal(modules: readonly boolean[][]): string {
  const margin = 2;
  const size = modules.length;
  const total = size + margin * 2;
  const dark = (x: number, y: number): boolean => {
    const mx = x - margin;
    const my = y - margin;
    if (mx < 0 || my < 0 || mx >= size || my >= size) return false;
    return modules[my][mx];
  };
  const lines: string[] = [];
  for (let y = 0; y < total; y += 2) {
    let line = '';
    for (let x = 0; x < total; x += 1) {
      const top = dark(x, y);
      const bottom = y + 1 < total ? dark(x, y + 1) : false;
      if (top && bottom) line += '█';
      else if (top) line += '▀';
      else if (bottom) line += '▄';
      else line += ' ';
    }
    lines.push(line);
  }
  return lines.join('\n');
}
