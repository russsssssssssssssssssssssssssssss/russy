const FACTORS = {
  k: 1e3, mil: 1e3, tsd: 1e3, tausend: 1e3, thousand: 1e3, mille: 1e3, тыс: 1e3, 千: 1e3,
  m: 1e6, mi: 1e6, mio: 1e6, mn: 1e6, milhao: 1e6, milhoes: 1e6, million: 1e6, millions: 1e6, millon: 1e6, millones: 1e6,
  milione: 1e6, milioni: 1e6, млн: 1e6,
  b: 1e9, bi: 1e9, bn: 1e9, bilhao: 1e9, bilhoes: 1e9, billion: 1e9, billions: 1e9, mrd: 1e9, milliard: 1e9, milliards: 1e9,
  milmillones: 1e9, miliardo: 1e9, miliardi: 1e9, млрд: 1e9,
  万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8,
};

function parseCount(input) {
  const text = String(input ?? '').normalize('NFKC').trim().toLowerCase();
  const match = /^\+?(\d[\d.,\s]*?)\s*([^\d\s.,][^\d]*)?$/u.exec(text);
  if (!match) return NaN;
  const raw = match[1].trim();
  const suffix = match[2] ? match[2].normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s.]/g, '') : '';
  if (!suffix) {
    if (!/^(?:\d{1,3}(?:[.,\s]\d{3})+|\d+)$/.test(raw)) return NaN;
    return Number(raw.replace(/[.,\s]/g, ''));
  }
  const factor = FACTORS[suffix];
  if (!factor) return NaN;
  const number = raw.replace(/\s/g, '');
  const separators = number.match(/[.,]/g) || [];
  let value;
  if (!separators.length) value = Number(number);
  else if (separators.length === 1 || (number.includes('.') && number.includes(','))) {
    const at = Math.max(number.lastIndexOf('.'), number.lastIndexOf(','));
    value = Number(`${number.slice(0, at).replace(/[.,]/g, '')}.${number.slice(at + 1)}`);
  } else return NaN;
  const total = Math.round(value * factor);
  return Number.isSafeInteger(total) ? total : NaN;
}

module.exports = { parseCount };
