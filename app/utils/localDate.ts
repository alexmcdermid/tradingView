// yyyy-MM-dd in the browser's time zone. toISOString would give the UTC date, which is tomorrow in the evening.
export function toLocalIsoDate(date: Date) {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}
