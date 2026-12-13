export function money(value: number) {
  return `${Number(value).toLocaleString('es-ES', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

export function parseAmount(value: string) {
  const n = Number(String(value).replace(',', '.').trim());
  return Number.isFinite(n) ? n : 0;
}

function partsFromDate(value: string) {
  const text = value.trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
  const local = text.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  if (local) return { year: Number(local[3]), month: Number(local[2]), day: Number(local[1]) };
  return null;
}

function isRealDate(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day);
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day;
}

export function toDisplayDate(value?: string | null) {
  if (!value) return '';
  const parts = partsFromDate(String(value));
  if (!parts || !isRealDate(parts.year, parts.month, parts.day)) return String(value);
  const day = String(parts.day).padStart(2, '0');
  const month = String(parts.month).padStart(2, '0');
  return `${day}-${month}-${parts.year}`;
}

export function toIsoDate(value: string) {
  const parts = partsFromDate(value);
  if (!parts || !isRealDate(parts.year, parts.month, parts.day)) return null;
  const month = String(parts.month).padStart(2, '0');
  const day = String(parts.day).padStart(2, '0');
  return `${parts.year}-${month}-${day}`;
}

export function formatDate(value?: string | null) {
  return toDisplayDate(value);
}
