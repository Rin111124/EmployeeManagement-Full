'use strict';

// Run parsers in a short-lived worker. Only extracted text is returned.
const { Worker, parentPort, workerData, isMainThread } = require('node:worker_threads');
const { extname } = require('node:path');
const AppError = require('../../utils/AppError');
const MAX_CHARS = 180000;
const MAX_PAGES = 150;
const MAX_XML = 4 * 1024 * 1024;
let active = 0;

async function word(buffer) {
    const { fromBufferPromise } = require('yauzl');
    const { SaxesParser } = require('saxes');
    const zip = await fromBufferPromise(buffer, { lazyEntries: true });
    try {
        if (zip.entryCount > 1000) throw new Error('Too many entries');
        for await (const entry of zip.eachEntry()) {
            if (entry.fileName !== 'word/document.xml') continue;
            if (entry.uncompressedSize > MAX_XML || entry.isEncrypted()) throw new Error('Invalid Word file');
            const stream = await zip.openReadStreamPromise(entry);
            const parser = new SaxesParser({ xmlns: true });
            let inText = false;
            let text = '';
            let size = 0;
            parser.on('doctype', () => { throw new Error('Doctype is not supported'); });
            parser.on('opentag', tag => {
                inText = tag.local === 't';
                if (['tab', 'br', 'cr'].includes(tag.local)) text += ' ';
            });
            parser.on('text', value => { if (inText) text += value; });
            parser.on('closetag', tag => {
                inText = false;
                if (tag.local === 'p') text += '\n';
            });
            stream.setEncoding('utf8');
            for await (const chunk of stream) {
                size += Buffer.byteLength(chunk);
                if (size > MAX_XML) throw new Error('Document too large');
                parser.write(chunk);
            }
            parser.close();
            return [text];
        }
        throw new Error('Missing Word document');
    } finally {
        zip.close();
    }
}

async function parse(bytes, extension) {
    if (extension === '.txt') return [new TextDecoder('utf-8', { fatal: true }).decode(bytes)];
    if (extension === '.docx') return word(Buffer.from(bytes));
    if (Buffer.from(bytes.subarray(0, 5)).toString() !== '%PDF-') throw new Error('Invalid PDF');
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(bytes, { isEvalSupported: false, useWorkerFetch: false, disableFontFace: true });
    try {
        if (pdf.numPages > MAX_PAGES) throw new Error('Too many pages');
        const pages = [];
        let length = 0;
        for (let index = 1; index <= pdf.numPages; index++) {
            const page = await pdf.getPage(index);
            const { items } = await page.getTextContent();
            const text = items.map(item => (item.str || '') + (item.hasEOL ? '\n' : ' ')).join('');
            length += text.length;
            if (length > MAX_CHARS) throw new Error('Too much text');
            pages.push(text);
            page.cleanup();
        }
        return pages;
    } finally {
        await pdf.loadingTask.destroy();
    }
}

if (!isMainThread && workerData?.policy) {
    parse(workerData.bytes, workerData.extension)
        .then(pages => parentPort.postMessage(pages))
        .catch(() => parentPort.postMessage(null));
}

async function readDocument(file) {
    const extension = extname(file?.originalname || '').toLowerCase();
    if (!file?.buffer?.length || !['.pdf', '.docx', '.txt'].includes(extension)) {
        throw new AppError('Hãy chọn tệp PDF, DOCX hoặc TXT có nội dung.', 400);
    }
    if (active >= 2) throw new AppError('Đang xử lý tài liệu khác. Vui lòng thử lại sau.', 429);
    const worker = new Worker(__filename, {
        workerData: { policy: true, bytes: new Uint8Array(file.buffer), extension },
        resourceLimits: { maxOldGenerationSizeMb: 160 },
    });
    active++;
    let timer;
    try {
        const pages = await new Promise(resolve => {
            timer = setTimeout(() => resolve(null), 15000);
            worker.once('message', resolve);
            worker.once('error', () => resolve(null));
            worker.once('exit', () => resolve(null));
        });
        if (!pages || pages.join('').length > MAX_CHARS || pages.some(text => text.includes('\0'))) {
            throw new AppError('Không đọc được tệp. Kiểm tra định dạng, mật khẩu hoặc giới hạn 150 trang và 180.000 ký tự.', 422);
        }
        const sections = [];
        for (const [index, page] of pages.entries()) {
            let rest = page.normalize('NFC').replace(/\s+/g, ' ').trim();
            while (rest) {
                let cut = Math.min(850, rest.length);
                if (rest.length > cut) {
                    const boundary = rest.lastIndexOf('. ', cut);
                    cut = boundary > 400 ? boundary + 1 : Math.max(600, rest.lastIndexOf(' ', cut));
                }
                sections.push({
                    section_id: 'S' + (sections.length + 1),
                    section_title: (extension === '.pdf' ? 'Trang ' + (index + 1) + ' · ' : '') + 'Đoạn ' + (sections.length + 1),
                    content: rest.slice(0, cut).trim(),
                });
                rest = rest.slice(cut).trim();
            }
        }
        if (!sections.length) throw new AppError('Không có chữ để tra cứu. Cần nhận dạng văn bản trước khi nhập bản quét.', 422);
        return sections;
    } finally {
        clearTimeout(timer);
        await worker.terminate();
        active--;
    }
}

module.exports = readDocument;
