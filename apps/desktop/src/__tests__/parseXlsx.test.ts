import { describe, expect, it, vi } from 'vitest';
import * as XLSX from 'xlsx';

// document_parsing pulls in Electron/IPC-only modules at import time; only
// parseXlsx is under test here.
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() }, app: { getPath: vi.fn(() => '/tmp') } }));

import { parseXlsx } from '../ipc/document_parsing';

function workbookBuffer(sheets: Record<string, unknown[][]>): Buffer {
    const wb = XLSX.utils.book_new();
    for (const [name, rows] of Object.entries(sheets)) {
        XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), name);
    }
    return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

describe('parseXlsx (SheetJS 0.20.x)', () => {
    it('extracts every sheet as CSV under a sheet header', async () => {
        const buffer = workbookBuffer({
            Glucose: [
                ['Hormone', 'Cell', 'Effect'],
                ['Insulin', 'Beta', 'Lowers glucose'],
            ],
            Drugs: [['Glipizide', 'Closes K-ATP channels']],
        });

        const text = await parseXlsx(buffer);

        expect(text).toContain('--- Sheet: Glucose ---');
        expect(text).toContain('Hormone,Cell,Effect');
        expect(text).toContain('Insulin,Beta,Lowers glucose');
        expect(text).toContain('--- Sheet: Drugs ---');
        expect(text).toContain('Glipizide,Closes K-ATP channels');
    });

    it('quotes cells that contain commas', async () => {
        const text = await parseXlsx(workbookBuffer({ S: [['a, b', 'c']] }));
        expect(text).toContain('"a, b",c');
    });

    it('does not let a __proto__ header pollute Object.prototype', async () => {
        await parseXlsx(workbookBuffer({ S: [['__proto__', 'polluted'], ['x', 'yes']] }));
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
});
