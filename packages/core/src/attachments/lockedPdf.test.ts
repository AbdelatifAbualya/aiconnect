// A PDF locked by a password, as a bank sends its statements, is refused when the visitor attaches it. pdf.js reads
// PDFs written here, in its build for Node.js.

import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { after, before, beforeEach, test } from 'node:test';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { UnreadableFileError } from './imagePrep.ts';

// How many times pdf.js was loaded, and whether the page can load it.
let loads = 0;
let isReachable = true;

async function loadPdfJs() {
  loads += 1;
  if (!isReachable) {
    throw new TypeError('Failed to fetch dynamically imported module');
  }
  return { getDocument: (source: { data: Uint8Array }) => pdfjs.getDocument({ ...source, verbosity: 0 }) };
}
Object.assign(globalThis, { lockedPdfTest: { loadPdfJs } });

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL?.endsWith('/pdfPrep.ts') && specifier === './pdfModule.ts') {
      const module = 'export const { loadPdfJs } = globalThis.lockedPdfTest;';
      return { url: `data:text/javascript,${encodeURIComponent(module)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

const { prepareAttachment } = await import('./preparedAttachment.ts');

class SpecFileReader {
  result = '';
  onload: () => void = () => undefined;
  readAsDataURL(blob: Blob) {
    void blob.arrayBuffer().then((bytes) => {
      this.result = `data:${blob.type};base64,${Buffer.from(bytes).toString('base64')}`;
      this.onload();
    });
  }
}

before(() => Object.assign(globalThis, { FileReader: SpecFileReader }));
after(() => Reflect.deleteProperty(globalThis, 'FileReader'));
beforeEach(() => {
  loads = 0;
  isReachable = true;
});

// The /U entry by which a reader checks a password (ISO 32000-1, 7.6.3.4). The first is the one an empty password
// gives with the other entries below, as in a PDF anyone opens and only its owner may edit. No password here gives
// the second.
const OPENS_WITHOUT_PASSWORD = '58144ed773aa41bbab623c3f99ee3543c92b9cd89e8ccec9f4834f45e0715538';
const LOCKED = '00'.repeat(32);

function statement(passwordCheck?: string): File {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] >>',
    ...(passwordCheck
      ? [`<< /Filter /Standard /V 1 /R 2 /P -44 /O <${'07'.repeat(32)}> /U <${passwordCheck}> >>`]
      : []),
  ];
  const body = objects.map((object, index) => `${index + 1} 0 obj ${object} endobj\n`).join('');
  const id = `<${'03'.repeat(16)}>`;
  const encryption = passwordCheck ? `/Encrypt 4 0 R /ID [${id} ${id}]` : '';
  const trailer = `trailer << /Root 1 0 R /Size ${objects.length + 1} ${encryption} >>`;
  return new File([`%PDF-1.4\n${body}${trailer}\n%%EOF\n`], 'statement.pdf');
}

const attached = (file: File) => prepareAttachment(file, 'pdf', 'application/pdf');

test('a PDF locked by a password is refused as unreadable when it is attached', async () => {
  await assert.rejects(attached(statement(LOCKED)), UnreadableFileError);
});

test('an encrypted PDF that opens without a password is attached whole', async () => {
  const file = statement(OPENS_WITHOUT_PASSWORD);
  const { part, source } = await attached(file);
  assert.equal(source, file);
  assert.equal(part.url.split(',')[1], Buffer.from(await file.arrayBuffer()).toString('base64'));
  assert.equal(loads, 1);
});

test('a PDF that is not encrypted is attached without loading pdf.js', async () => {
  await attached(statement());
  assert.equal(loads, 0);
});

test('an encrypted PDF is attached when the page cannot load pdf.js, since a model may read it whole', async () => {
  isReachable = false;
  await attached(statement(OPENS_WITHOUT_PASSWORD));
  assert.equal(loads, 1);
});
