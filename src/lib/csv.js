/**
 * Client-side CSV generation utilities with UTF-8 BOM, RFC 4180 escaping,
 * and formula-injection (CSV injection) protection.
 */

/**
 * Sanitizes a cell against formula injection in spreadsheet applications (Excel, Calc, Sheets).
 * Cells starting with =, +, -, or @ are prefixed with a single quote.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeCsvValue(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/^[=+\-@]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

/**
 * Formats a single CSV cell according to RFC 4180 with formula-injection protection.
 * Double quotes are escaped as `""`, and cells containing commas, double quotes,
 * or newlines are wrapped in double quotes.
 *
 * @param {unknown} value
 * @returns {string}
 */
export function formatCsvCell(value) {
  const sanitized = sanitizeCsvValue(value);
  if (/[",\r\n]/.test(sanitized)) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

/**
 * Generates an RFC 4180 compliant CSV string starting with a UTF-8 BOM (\uFEFF)
 * to ensure spreadsheet software (e.g., Microsoft Excel) opens it with UTF-8 encoding.
 *
 * @param {Array<Array<unknown>>} rows
 * @returns {string}
 */
export function generateCsv(rows) {
  const BOM = '\uFEFF';
  const csvBody = rows
    .map((row) => row.map((cell) => formatCsvCell(cell)).join(','))
    .join('\r\n');
  return `${BOM}${csvBody}`;
}

/**
 * Triggers a browser file download of the generated CSV file.
 *
 * @param {string} filename
 * @param {Array<Array<unknown>>} rows
 */
export function downloadCsv(filename, rows) {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  const csvString = generateCsv(rows);
  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
