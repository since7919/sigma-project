/**
 * services/xlsx_reader.js
 * ──────────────────────────────────────────────────────────────
 * ExcelJS 기반 메모리 전용 XLSX 파서 및 UPD_DTIME 정규화 단일 헬퍼
 * - 디스크 추출(extract) 미사용: Buffer -> Workbook.xlsx.load() 전용
 * - SheetJS(xlsx)의 Prototype Pollution / ReDoS 취약점 대체
 */
const ExcelJS = require('exceljs');

function normalizeUpdDtime(val) {
    if (val === undefined || val === null || val === '') return null;
    if (val instanceof Date && !isNaN(val.getTime())) {
        return Math.round(((val.getTime() / 86400000) + 25569) * 1e6) / 1e6;
    }
    if (typeof val === 'number' && !isNaN(val)) {
        return val;
    }
    const str = String(val).trim();
    if (!str) return null;
    const asNum = Number(str);
    if (!isNaN(asNum)) return asNum;
    const isoLike = str.includes('T') ? str : str.replace(' ', 'T') + 'Z';
    const d = new Date(isoLike);
    if (!isNaN(d.getTime())) {
        return Math.round(((d.getTime() / 86400000) + 25569) * 1e6) / 1e6;
    }
    return null;
}

function unwrapCellValue(val) {
    if (val === null || val === undefined) return null;
    if (val instanceof Date) return val;
    if (typeof val === 'object') {
        if (val.result !== undefined) return val.result;
        if (Array.isArray(val.richText)) return val.richText.map(t => t.text || '').join('');
        if (val.text !== undefined) return val.text;
    }
    return val;
}

async function parseXlsxBuffer(buffer) {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.from(buffer));
    const ws = wb.worksheets[0];
    if (!ws) return [];

    const headers = [];
    ws.getRow(1).eachCell({ includeEmpty: false }, (cell, colNumber) => {
        const key = String(unwrapCellValue(cell.value) ?? '').trim();
        if (key && key !== '__proto__' && key !== 'constructor' && key !== 'prototype') {
            headers[colNumber] = key;
        }
    });

    const rows = [];
    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        if (rowNumber === 1) return;
        const obj = {};
        let hasValue = false;
        headers.forEach((key, colNumber) => {
            if (!key) return;
            const v = unwrapCellValue(row.getCell(colNumber).value);
            if (v !== null && v !== undefined && v !== '') hasValue = true;
            obj[key] = v;
        });
        if (hasValue) rows.push(obj);
    });

    return rows;
}

module.exports = {
    parseXlsxBuffer,
    normalizeUpdDtime
};
