// Safe CSV parser & formula-injection-proof serializer

/**
 * Neutralizes spreadsheet formula injection (CWE-1236) before quoting CSV cells.
 */
export function escapeCsvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    s = `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function serializeCsv(headers: string[], rows: Array<Record<string, unknown>>): string {
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => escapeCsvCell(row[h])).join(','));
  }
  return lines.join('\r\n') + '\r\n';
}

export interface ParsedRosterRow {
  rowNumber: number;
  name: string;
  rollNumber: number;
  className: string;
  error?: string;
}

export function parseRosterCsv(csvText: string): { rows: ParsedRosterRow[]; validCount: number; errorCount: number } {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { rows: [], validCount: 0, errorCount: 0 };
  }

  const headerLine = lines[0]!.toLowerCase();
  const hasHeader = headerLine.includes('name') && headerLine.includes('roll');
  const startIdx = hasHeader ? 1 : 0;

  const rows: ParsedRosterRow[] = [];
  const seenKeys = new Set<string>();
  let validCount = 0;
  let errorCount = 0;

  for (let i = startIdx; i < lines.length; i++) {
    const line = lines[i]!;
    const cols = splitCsvLine(line);
    const rowNumber = i + 1;
    const name = (cols[0] ?? '').trim();
    const rollRaw = (cols[1] ?? '').trim();
    const className = (cols[2] ?? '').trim();
    const rollNumber = Number(rollRaw);

    let error: string | undefined;
    if (!name) {
      error = `Row ${rowNumber}: missing learner name`;
    } else if (!Number.isInteger(rollNumber) || rollNumber <= 0) {
      error = `Row ${rowNumber}: invalid roll number "${rollRaw}"`;
    } else if (!className) {
      error = `Row ${rowNumber}: missing class`;
    } else {
      const dupKey = `${className.toLowerCase()}::${rollNumber}`;
      if (seenKeys.has(dupKey)) {
        error = `Row ${rowNumber}: roll number ${rollNumber} already exists in ${className}`;
      } else {
        seenKeys.add(dupKey);
      }
    }

    if (error) errorCount += 1;
    else validCount += 1;

    rows.push({ rowNumber, name, rollNumber: Number.isFinite(rollNumber) ? rollNumber : 0, className, error });
  }

  return { rows, validCount, errorCount };
}

function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]!;
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      result.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current);
  return result;
}
