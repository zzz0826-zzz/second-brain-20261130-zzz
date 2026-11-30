/**
 * 零依赖二维码生成器（QR Model 2，byte 模式，纠错级别 M，版本 1–10）。
 * 只在浏览器本地把「部署地址」画到 canvas：不请求短链、不请求任何外部二维码服务。
 * 参考 ISO/IEC 18004 的矩阵布局 / RS 纠错 / 掩码规则实现，无第三方依赖。
 */

// 纠错级别 M：每块纠错码字数与块数，索引为版本号（0 未使用）
const ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
const NUM_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
const MAX_VERSION = ECC_PER_BLOCK.length - 1;

function getBit(value: number, i: number): boolean {
  return ((value >>> i) & 1) !== 0;
}

function appendBits(bits: number[], value: number, len: number): void {
  for (let i = len - 1; i >= 0; i--) bits.push((value >>> i) & 1);
}

function rawDataModules(ver: number): number {
  let result = (16 * ver + 128) * ver + 64;
  if (ver >= 2) {
    const numAlign = Math.floor(ver / 7) + 2;
    result -= (25 * numAlign - 10) * numAlign - 55;
    if (ver >= 7) result -= 36;
  }
  return result;
}

function dataCodewords(ver: number): number {
  return Math.floor(rawDataModules(ver) / 8) - ECC_PER_BLOCK[ver]! * NUM_BLOCKS[ver]!;
}

function byteCapacity(ver: number): number {
  const countBits = ver <= 9 ? 8 : 16;
  return Math.floor((dataCodewords(ver) * 8 - 4 - countBits) / 8);
}

function utf8Bytes(text: string): number[] {
  // TextEncoder 在所有支持 module 的浏览器都有；这里再留一个纯 JS 兜底
  if (typeof TextEncoder !== 'undefined') return Array.from(new TextEncoder().encode(text));
  const out: number[] = [];
  for (const ch of encodeURIComponent(text).replace(/%([0-9A-F]{2})/g, (_, hex: string) => {
    out.push(parseInt(hex, 16));
    return '';
  })) out.push(ch.charCodeAt(0));
  return out;
}

function gfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z & 0xff;
}

function rsDivisor(degree: number): number[] {
  const result = Array<number>(degree - 1).fill(0);
  result.push(1);
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < result.length; j++) {
      const multiplied = gfMul(result[j] ?? 0, root);
      result[j] = j + 1 < result.length ? multiplied ^ (result[j + 1] ?? 0) : multiplied;
    }
    root = gfMul(root, 0x02);
  }
  return result;
}

function rsRemainder(data: number[], divisor: number[]): number[] {
  const result = Array<number>(divisor.length).fill(0);
  for (const b of data) {
    const factor = b ^ result.shift()!;
    result.push(0);
    for (let i = 0; i < divisor.length; i++) result[i] = (result[i] ?? 0) ^ gfMul(divisor[i]!, factor);
  }
  return result;
}

function makeCodewords(bytes: number[], ver: number): number[] {
  const eccPerBlock = ECC_PER_BLOCK[ver]!;
  const numBlocks = NUM_BLOCKS[ver]!;
  const totalCodewords = Math.floor(rawDataModules(ver) / 8);
  const dataLen = dataCodewords(ver);

  const bits: number[] = [];
  appendBits(bits, 0b0100, 4); // byte 模式
  appendBits(bits, bytes.length, ver <= 9 ? 8 : 16);
  for (const b of bytes) appendBits(bits, b, 8);

  appendBits(bits, 0, Math.min(4, dataLen * 8 - bits.length)); // 终止符
  appendBits(bits, 0, (8 - (bits.length % 8)) % 8); // 补齐到字节
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let j = 0; j < 8; j++) byte = (byte << 1) | bits[i + j]!;
    data.push(byte);
  }
  for (let pad = 0xec; data.length < dataLen; pad ^= 0xec ^ 0x11) data.push(pad);

  const divisor = rsDivisor(eccPerBlock);
  const shortBlockLen = Math.floor(totalCodewords / numBlocks);
  const numShortBlocks = numBlocks - (totalCodewords % numBlocks);
  const blocks: number[][] = [];
  let k = 0;
  for (let i = 0; i < numBlocks; i++) {
    const len = shortBlockLen - eccPerBlock + (i < numShortBlocks ? 0 : 1);
    const blockData = data.slice(k, k + len);
    k += len;
    const ecc = rsRemainder(blockData, divisor);
    if (i < numShortBlocks) blockData.push(0); // 交织占位，最后剔除
    blocks.push([...blockData, ...ecc]);
  }

  const result: number[] = [];
  for (let i = 0; i < blocks[0]!.length; i++) {
    for (let j = 0; j < blocks.length; j++) {
      // 跳过短块末尾的占位 0（与规范交织顺序一致）
      if (i !== shortBlockLen - eccPerBlock || j >= numShortBlocks) result.push(blocks[j]![i]!);
    }
  }
  return result;
}

function alignmentPositions(ver: number, size: number): number[] {
  if (ver === 1) return [];
  const numAlign = Math.floor(ver / 7) + 2;
  const step = Math.ceil((ver * 4 + numAlign * 2 + 1) / (numAlign * 2 - 2)) * 2;
  const result = [6];
  for (let pos = size - 7; result.length < numAlign; pos -= step) result.splice(1, 0, pos);
  return result;
}

function maskBit(mask: number, x: number, y: number): boolean {
  switch (mask) {
    case 0: return (x + y) % 2 === 0;
    case 1: return y % 2 === 0;
    case 2: return x % 3 === 0;
    case 3: return (x + y) % 3 === 0;
    case 4: return (Math.floor(y / 2) + Math.floor(x / 3)) % 2 === 0;
    case 5: return ((x * y) % 2) + ((x * y) % 3) === 0;
    case 6: return (((x * y) % 2) + ((x * y) % 3)) % 2 === 0;
    default: return (((x + y) % 2) + ((x * y) % 3)) % 2 === 0;
  }
}

/** 构造 QR 矩阵；true 表示深色模块。地址过长时抛出明确错误。 */
export function buildQrMatrix(text: string, forcedMask?: number): boolean[][] {
  const bytes = utf8Bytes(text);
  if (!bytes.length) throw new Error('二维码内容不能为空');
  let ver = 1;
  while (ver <= MAX_VERSION && byteCapacity(ver)! < bytes.length) ver++;
  if (ver > MAX_VERSION) throw new Error('链接过长，无法生成二维码，请直接复制链接');

  const size = ver * 4 + 17;
  const modules: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const isFunction: boolean[][] = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const setFunction = (x: number, y: number, dark: boolean) => {
    if (x < 0 || x >= size || y < 0 || y >= size) return;
    modules[y]![x] = dark;
    isFunction[y]![x] = true;
  };

  // 定时图案
  for (let i = 0; i < size; i++) {
    setFunction(6, i, i % 2 === 0);
    setFunction(i, 6, i % 2 === 0);
  }
  // 定位图案（左上、右上、左下）
  for (const { cx, cy } of [{ cx: 3, cy: 3 }, { cx: size - 4, cy: 3 }, { cx: 3, cy: size - 4 }]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const dist = Math.max(Math.abs(dx), Math.abs(dy));
        setFunction(cx + dx, cy + dy, dist !== 2 && dist !== 4);
      }
    }
  }
  // 校正图案
  const align = alignmentPositions(ver, size);
  for (const [i, ax] of align.entries()) {
    for (const [j, ay] of align.entries()) {
      if ((i === 0 && j === 0) || (i === 0 && j === align.length - 1) || (i === align.length - 1 && j === 0)) continue;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) setFunction(ax + dx, ay + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
      }
    }
  }

  // 格式信息（纠错级别 M = 0b00）
  const drawFormat = (mask: number) => {
    const data = mask; // (0 << 3) | mask
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i <= 5; i++) setFunction(8, i, getBit(bits, i));
    setFunction(8, 7, getBit(bits, 6));
    setFunction(8, 8, getBit(bits, 7));
    setFunction(7, 8, getBit(bits, 8));
    for (let i = 9; i < 15; i++) setFunction(14 - i, 8, getBit(bits, i));
    for (let i = 0; i < 8; i++) setFunction(size - 1 - i, 8, getBit(bits, i));
    for (let i = 8; i < 15; i++) setFunction(8, size - 15 + i, getBit(bits, i));
    setFunction(8, size - 8, true); // 固定深色模块
  };
  drawFormat(0);

  // 版本信息（版本 >= 7）
  if (ver >= 7) {
    let rem = ver;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (ver << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = getBit(bits, i);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunction(a, b, bit);
      setFunction(b, a, bit);
    }
  }

  // 放置数据码字（从右下角蛇形向上）
  const codewords = makeCodewords(bytes, ver);
  let bitIndex = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const upward = ((right + 1) & 2) === 0;
        const y = upward ? size - 1 - vert : vert;
        if (isFunction[y]![x] || bitIndex >= codewords.length * 8) continue;
        modules[y]![x] = getBit(codewords[bitIndex >>> 3]!, 7 - (bitIndex & 7));
        bitIndex++;
      }
    }
  }

  const applyMask = (mask: number) => {
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (!isFunction[y]![x] && maskBit(mask, x, y)) modules[y]![x] = !modules[y]![x];
      }
    }
  };
  const penalty = () => {
    let score = 0;
    const checkRun = (get: (i: number) => boolean) => {
      let color = false;
      let len = 0;
      for (let i = 0; i < size; i++) {
        if (get(i) === color) {
          len++;
          if (len === 5) score += 3;
          else if (len > 5) score++;
        } else {
          color = get(i);
          len = 1;
        }
      }
    };
    for (let y = 0; y < size; y++) checkRun((x) => modules[y]![x]!);
    for (let x = 0; x < size; x++) checkRun((y) => modules[y]![x]!);
    for (let y = 0; y < size - 1; y++) {
      for (let x = 0; x < size - 1; x++) {
        const c = modules[y]![x];
        if (c === modules[y]![x + 1] && c === modules[y + 1]![x] && c === modules[y + 1]![x + 1]) score += 3;
      }
    }
    // 1:1:3:1:1 类定位图案（前后各 4 格同色）
    const scan = (get: (i: number) => boolean) => {
      for (let i = 0; i + 11 <= size; i++) {
        const p = Array.from({ length: 11 }, (_, k) => get(i + k));
        const core = p[0] && !p[1] && p[2] && p[3] && p[4] && !p[5] && p[6];
        const invertedCore = !p[0] && p[1] && !p[2] && !p[3] && !p[4] && p[5] && !p[6];
        const left = p.slice(0, 4).every((v) => !v);
        const right = p.slice(7).every((v) => !v);
        const leftDark = p.slice(0, 4).every((v) => v);
        const rightDark = p.slice(7).every((v) => v);
        if ((core && (left || right)) || (invertedCore && (leftDark || rightDark))) score += 40;
      }
    };
    for (let y = 0; y < size; y++) scan((x) => modules[y]![x]!);
    for (let x = 0; x < size; x++) scan((y) => modules[y]![x]!);
    const total = size * size;
    const dark = modules.reduce((sum, row) => sum + row.filter(Boolean).length, 0);
    score += Math.max(0, Math.ceil(Math.abs(dark * 20 - total * 10) / total) - 1) * 10;
    return score;
  };

  let bestMask = forcedMask ?? 0;
  if (forcedMask === undefined) {
    let bestScore = Infinity;
    for (let mask = 0; mask < 8; mask++) {
      applyMask(mask);
      drawFormat(mask);
      const score = penalty();
      if (score < bestScore) { bestScore = score; bestMask = mask; }
      drawFormat(0);
      applyMask(mask); // 撤销（异或自反）
    }
  }
  applyMask(bestMask);
  drawFormat(bestMask);
  return modules;
}

/** 把链接画到 canvas，含 4 模块静区。失败时抛错，由调用方兜底为复制链接。 */
export function renderQrToCanvas(text: string, canvas: HTMLCanvasElement, dark = '#181616', light = '#ffffff'): void {
  const matrix = buildQrMatrix(text);
  const quiet = 4;
  const total = matrix.length + quiet * 2;
  const scale = Math.max(2, Math.floor(240 / total));
  canvas.width = total * scale;
  canvas.height = total * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('浏览器不支持 Canvas 2D');
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = dark;
  for (let y = 0; y < matrix.length; y++) {
    for (let x = 0; x < matrix.length; x++) {
      if (matrix[y]![x]) ctx.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale);
    }
  }
}
